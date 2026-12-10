import { GlobalRegistrator } from "@happy-dom/global-registrator";
if (typeof document === "undefined") GlobalRegistrator.register();

import { describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useHaeshState } from "../src/hooks.ts";
import { __haeshCanon } from "../src/runtime.ts";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mount() {
	const container = document.createElement("div");
	document.body.appendChild(container);
	return createRoot(container);
}

describe("approach H — useHaeshState", () => {
	test("25. canonical state, bail-out on equal, re-render on change, stable setter, updater", async () => {
		let renders = 0;
		let api: { state: { a: number }; set: (v: any) => void } = null as any;
		function Comp() {
			renders++;
			const [state, set] = useHaeshState<{ a: number }>({ a: 1 });
			api = { state, set };
			return createElement("span", null, JSON.stringify(state));
		}
		const root = mount();

		await act(async () => root.render(createElement(Comp)));
		expect(renders).toBe(1);
		expect(api.state).toBe(__haeshCanon({ a: 1 })); // initializer canonicalized
		const firstSetter = api.set;

		// structurally-equal fresh object => canonical ref === current => React bails out
		await act(async () => api.set({ a: 1 }));
		expect(renders).toBe(1); // no re-render
		expect(api.set).toBe(firstSetter); // setter identity stable

		// different value => re-render
		await act(async () => api.set({ a: 2 }));
		expect(renders).toBe(2);
		expect(api.state).toBe(__haeshCanon({ a: 2 }));
		expect(api.set).toBe(firstSetter);

		// functional updater => canonicalized result
		await act(async () => api.set((prev: { a: number }) => ({ a: prev.a + 1 })));
		expect(renders).toBe(3);
		expect(api.state).toBe(__haeshCanon({ a: 3 }));

		await act(async () => root.unmount());
	});
});
