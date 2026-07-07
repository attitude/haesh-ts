import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { describe, expect, test } from "bun:test";
import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import ShimDefault, {
	useCallback as shimUseCallback,
	useEffect as shimUseEffect,
} from "../src/react-shim.ts";
import * as Shim from "../src/react-shim.ts";
import { jsx as jsxE } from "../src/jsx-runtime-memo.ts";

// TS can't model `export * from "react"` over @types/react's `export =`, so the
// star-exported surface is asserted through an untyped view. Runtime is real.
const shimStar = Shim as unknown as typeof React;

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	return createRoot(container);
}

describe("approach C′ — react shim (runtime hook-deps canonicalization)", () => {
	test("27. shim useCallback is identity-stable across renders with fresh equal deps; React's own is not", async () => {
		const shimInstances: Array<() => void> = [];
		const reactInstances: Array<() => void> = [];
		let bump: () => void = () => {};
		function Comp() {
			const [, setTick] = useState(0);
			bump = () => setTick((t) => t + 1);
			// FRESH dep object each render — the point of C′
			shimInstances.push(shimUseCallback(() => {}, [{ a: 1 }]));
			reactInstances.push(React.useCallback(() => {}, [{ a: 1 }]));
			return createElement("span", null, "x");
		}
		const root = mount();
		await act(async () => root.render(createElement(Comp)));
		await act(async () => bump());
		expect(shimInstances.length).toBe(2);
		expect(shimInstances[1]).toBe(shimInstances[0]); // shim: deps canon => stable
		expect(reactInstances[1]).not.toBe(reactInstances[0]); // control: fresh dep => new cb
		await act(async () => root.unmount());
	});

	test("28. full non-Babel hybrid: shim callback + memo runtime child skips render; dep change re-renders", async () => {
		let childRenders = 0;
		function Child(_props: { onAction: () => void; config: { theme: string } }) {
			childRenders++;
			return createElement("span", null, "child");
		}
		let bump: () => void = () => {};
		let theme = "dark";
		function Parent() {
			const [, setTick] = useState(0);
			bump = () => setTick((t) => t + 1);
			const onAction = shimUseCallback(() => {}, [{ theme }]); // fresh dep object
			return jsxE(Child, { onAction, config: { theme: "fixed" } }); // fresh equal prop
		}
		const root = mount();
		await act(async () => root.render(jsxE(Parent, {})));
		expect(childRenders).toBe(1);
		await act(async () => bump()); // deps structurally equal => same callback => skip
		expect(childRenders).toBe(1);
		theme = "light"; // dep VALUE changes => new callback identity => re-render
		await act(async () => bump());
		expect(childRenders).toBe(2);
		await act(async () => root.unmount());
	});

	test("29. shim useEffect does not re-fire on fresh structurally-equal dep; re-fires on change", async () => {
		let effectRuns = 0;
		let bump: () => void = () => {};
		let mode = "a";
		function Comp() {
			const [, setTick] = useState(0);
			bump = () => setTick((t) => t + 1);
			shimUseEffect(() => {
				effectRuns++;
			}, [{ mode }]); // fresh dep object each render
			return createElement("span", null, "x");
		}
		const root = mount();
		await act(async () => root.render(createElement(Comp)));
		expect(effectRuns).toBe(1);
		await act(async () => bump()); // equal dep => canon => same ref => no re-fire
		expect(effectRuns).toBe(1);
		mode = "b";
		await act(async () => bump()); // changed dep value => re-fire
		expect(effectRuns).toBe(2);
		await act(async () => root.unmount());
	});

	test("30. export * surface intact; default export is React", () => {
		expect(shimStar.useState).toBe(useState);
		expect(shimStar.Fragment).toBe(React.Fragment);
		expect(shimStar.createElement).toBe(React.createElement);
		expect(ShimDefault.createElement).toBe(React.createElement);
	});
});
