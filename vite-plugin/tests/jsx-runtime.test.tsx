import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { describe, expect, test } from "bun:test";
import { Component, act, createElement, memo, useState } from "react";
import { createRoot } from "react-dom/client";
import { jsx as jsxD } from "../src/jsx-runtime.ts";
import { jsx as jsxE } from "../src/jsx-runtime-memo.ts";
import { __haeshCanon } from "../src/runtime.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	return { root: createRoot(container), container };
}

describe("approach D — props-canonicalizing jsx runtime", () => {
	test("18. vanilla memo child skips render on fresh-but-equal prop values from variables", async () => {
		let count = 0;
		function Child(_props: { config: { theme: string }; items: number[] }) {
			count++;
			return createElement("span", null, "child");
		}
		const Memoized = memo(Child); // plain shallow compare
		const { root } = mount();
		const render = () => {
			const config = { theme: "dark" }; // fresh object each render
			const items = [1, 2, 3]; // fresh array each render
			return jsxD(Memoized, { config, items });
		};
		await act(async () => root.render(render()));
		expect(count).toBe(1);
		await act(async () => root.render(render()));
		expect(count).toBe(1); // canon => stable refs => shallow compare hits
		await act(async () => root.unmount());
	});

	test("19. children/key untouched; canonical data prop; JSX-element prop passes through", () => {
		const inner = createElement("i");
		const el = jsxD("div", { foo: { a: 1 }, icon: inner, children: "hi" }, "k");
		expect(el.key).toBe("k");
		expect(el.props.children).toBe("hi"); // children not canonicalized
		expect(el.props.icon).toBe(inner); // unhashable element passes through unchanged
		// data prop canonicalized to the shared reference
		expect(el.props.foo).toBe(__haeshCanon({ a: 1 }));
	});
});

describe("approach E — auto-memo jsx runtime", () => {
	test("20. unwrapped child skips render on structurally-equal fresh props", async () => {
		let count = 0;
		function Child(_props: { config: { theme: string }; items: number[] }) {
			count++;
			return createElement("span", null, "child");
		}
		const { root } = mount();
		const render = () => jsxE(Child, { config: { theme: "dark" }, items: [1, 2, 3] });
		await act(async () => root.render(render()));
		expect(count).toBe(1);
		await act(async () => root.render(render()));
		expect(count).toBe(1); // auto-memo + haesh props equal
		await act(async () => root.unmount());
	});

	test("21. changed prop re-renders", async () => {
		let count = 0;
		function Child(_props: { config: { theme: string } }) {
			count++;
			return createElement("span", null, "child");
		}
		const { root } = mount();
		await act(async () => root.render(jsxE(Child, { config: { theme: "dark" } })));
		expect(count).toBe(1);
		await act(async () => root.render(jsxE(Child, { config: { theme: "light" } })));
		expect(count).toBe(2);
		await act(async () => root.unmount());
	});

	test("22. stale-closure safety: new captured value in a nested closure re-renders", async () => {
		let seen = 0;
		function Handler(props: { bag: { onPing: () => number } }) {
			seen = props.bag.onPing();
			return createElement("span", null, String(seen));
		}
		const { root } = mount();
		const render = (n: number) => jsxE(Handler, { bag: { onPing: () => n } });
		await act(async () => root.render(render(1)));
		expect(seen).toBe(1);
		await act(async () => root.render(render(2)));
		expect(seen).toBe(2); // source-matching would leave 1
		await act(async () => root.unmount());
	});

	test("23. element type identity stable across renders (no remount => state survives)", async () => {
		let setter: ((v: number) => void) | null = null;
		function Counter(_props: { label: string }) {
			const [v, setV] = useState(0);
			setter = setV;
			return createElement("span", null, String(v));
		}
		const { root, container } = mount();
		const render = () => jsxE(Counter, { label: "x" });
		await act(async () => root.render(render()));
		expect(container.textContent).toBe("0");
		await act(async () => setter!(5));
		expect(container.textContent).toBe("5");
		await act(async () => root.render(render())); // same props => memo cache keeps type
		expect(container.textContent).toBe("5"); // survived => not remounted
		await act(async () => root.unmount());
	});

	test("24. class component passes through unwrapped and renders", async () => {
		class Cls extends Component<{}> {
			render() {
				return createElement("span", null, "cls");
			}
		}
		const el = jsxE(Cls, {});
		expect(el.type).toBe(Cls); // not memo-wrapped
		const { root, container } = mount();
		await act(async () => root.render(el));
		expect(container.textContent).toBe("cls");
		await act(async () => root.unmount());
	});
});
