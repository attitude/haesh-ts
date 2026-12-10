import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { describe, expect, test } from "bun:test";
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { __haeshMemo } from "../src/runtime.ts";
import { transform } from "../src/transform.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// The render-count experiments moved to haesh-react's tests. What stays here is
// the Vite path: the transform compiles, and the vite-plugin-haesh re-export
// shims resolve to a working runtime end-to-end.
describe("vite path", () => {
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

	test("runtime shim renders: __haeshMemo via vite-plugin-haesh skips equal re-render", async () => {
		let renderCount = 0;
		const Memoized = __haeshMemo(function Child(_props: { config: { theme: string } }) {
			renderCount++;
			return createElement("span", null, "child");
		});
		const container = document.createElement("div");
		document.body.appendChild(container);
		const root = createRoot(container);
		const render = () => createElement(Memoized, { config: { theme: "dark" } });

		await act(async () => root.render(render()));
		expect(renderCount).toBe(1);
		await act(async () => root.render(render())); // fresh but structurally equal
		expect(renderCount).toBe(1);
		await act(async () => root.unmount());
	});
});
