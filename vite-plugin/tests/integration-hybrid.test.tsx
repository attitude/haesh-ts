import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { describe, expect, test } from "bun:test";
import { act, createElement, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { jsx as jsxE } from "../src/jsx-runtime-memo.ts";
import { __haeshCanon } from "../src/runtime.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	return createRoot(container);
}

// Full chain: hook-deps canon (approach C, simulated here) => stable callback =>
// identity-mode props hash hit in the auto-memo runtime (approach E) => skipped
// render of the auto-memoized child.
describe("hybrid synthesis (C deps + E runtime)", () => {
	test("26. canonicalized deps keep callback stable => auto-memo child does not re-render", async () => {
		let childRenders = 0;
		function Child(_props: { onAction: () => void }) {
			childRenders++;
			return createElement("span", null, "child");
		}
		function Parent(_props: { tick: number }) {
			const config = { theme: "dark" }; // fresh each render
			// simulate the output of the C transform: dep element canonicalized
			const onAction = useCallback(() => {}, [__haeshCanon(config)]);
			return jsxE(Child, { onAction });
		}
		const root = mount();

		await act(async () => root.render(jsxE(Parent, { tick: 1 })));
		expect(childRenders).toBe(1);
		// Parent re-renders (tick changed), but config canon is stable => same
		// callback ref => Child props equal => Child render skipped.
		await act(async () => root.render(jsxE(Parent, { tick: 2 })));
		expect(childRenders).toBe(1);

		await act(async () => root.unmount());
	});
});
