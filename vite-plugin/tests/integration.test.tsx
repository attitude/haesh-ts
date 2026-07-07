import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register();

import { afterAll, describe, expect, test } from "bun:test";
import { createElement, act, memo } from "react";
import { createRoot } from "react-dom/client";
import { __haeshCanon, __haeshMemo } from "../src/runtime.ts";
import { transform } from "../src/transform.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let renderCount = 0;
function Child(_props: { config: { theme: string }; items: number[] }) {
	renderCount++;
	return createElement("span", null, "child");
}

function mount() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	return createRoot(container);
}

describe("render-count experiment", () => {
	test("unwrapped Child re-renders on structurally-equal fresh props", async () => {
		renderCount = 0;
		const root = mount();
		const render = (extra: number) =>
			createElement(Child, { config: { theme: "dark" }, items: [1, 2, extra] });

		await act(async () => root.render(render(3)));
		expect(renderCount).toBe(1);
		await act(async () => root.render(render(3))); // fresh but equal props
		expect(renderCount).toBe(2); // no memo => re-renders
		await act(async () => root.unmount());
	});

	test("__haeshMemo(Child) skips render on structurally-equal fresh props", async () => {
		renderCount = 0;
		const Memoized = __haeshMemo(Child);
		const root = mount();
		const render = () =>
			createElement(Memoized, { config: { theme: "dark" }, items: [1, 2, 3] });

		await act(async () => root.render(render()));
		expect(renderCount).toBe(1);
		await act(async () => root.render(render())); // fresh but structurally equal
		expect(renderCount).toBe(1); // memo skips
		await act(async () => root.unmount());
	});

	test("__haeshMemo(Child) re-renders when a prop value changes", async () => {
		renderCount = 0;
		const Memoized = __haeshMemo(Child);
		const root = mount();

		await act(async () =>
			root.render(createElement(Memoized, { config: { theme: "dark" }, items: [1, 2, 3] }))
		);
		expect(renderCount).toBe(1);
		await act(async () =>
			root.render(createElement(Memoized, { config: { theme: "light" }, items: [1, 2, 3] }))
		);
		expect(renderCount).toBe(2); // changed value => re-render
		await act(async () => root.unmount());
	});

	// Approach 2 standing alone: no haesh comparator — plain React.memo with its
	// default shallow compare. Canonicalized literals make it hit by reference.
	test("vanilla memo(Child) + __haeshCanon props skips render", async () => {
		renderCount = 0;
		const PlainMemo = memo(Child);
		const root = mount();
		const render = () =>
			createElement(PlainMemo, {
				config: __haeshCanon({ theme: "dark" }),
				items: __haeshCanon([1, 2, 3]),
			});

		await act(async () => root.render(render()));
		expect(renderCount).toBe(1);
		await act(async () => root.render(render())); // fresh literals, canonicalized
		expect(renderCount).toBe(1); // default shallow compare hits by reference
		await act(async () => root.unmount());
	});

	// Safety experiment: same-source closures capturing DIFFERENT values inside an
	// object prop must NOT be treated as equal (identity mode) — the render with
	// the new captured value must happen.
	test("__haeshMemo re-renders when a nested closure captures a new value", async () => {
		let seen = 0;
		const Handler = __haeshMemo(function Handler(props: { bag: { onPing: () => number } }) {
			seen = props.bag.onPing();
			return createElement("span", null, seen);
		});
		const root = mount();
		const render = (n: number) =>
			createElement(Handler, { bag: { onPing: () => n } }); // same source, new capture

		await act(async () => root.render(render(1)));
		expect(seen).toBe(1);
		await act(async () => root.render(render(2)));
		expect(seen).toBe(2); // stale closure would leave 1
		await act(async () => root.unmount());
	});

	test("transform output compiles", () => {
		const out = transform(
			`export function App() { return <div style={{ a: 1 }} /> }`,
			"App.tsx",
			{ memo: true, canonicalizeJsxProps: true }
		);
		expect(out).not.toBeNull();
		expect(out!.code).toContain("__haeshMemo");
		expect(out!.code).toContain("__haeshCanon");
	});
});

afterAll(() => {
	// happy-dom cleanup is best-effort; nothing required here
});
