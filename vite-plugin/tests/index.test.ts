import { describe, expect, test } from "bun:test";
import haesh from "../src/index.ts";

function callConfig(plugin: ReturnType<typeof haesh>): any {
	const hook = plugin.config as any;
	const fn = typeof hook === "function" ? hook : hook.handler;
	return fn.call({}, {}, { command: "serve", mode: "development" });
}

function callTransform(plugin: ReturnType<typeof haesh>, code: string, id: string): any {
	const hook = plugin.transform as any;
	const fn = typeof hook === "function" ? hook : hook.handler;
	return fn.call({}, code, id);
}

describe("preset wiring", () => {
	test("31. no preset: original defaults, no config output", () => {
		const plugin = haesh();
		expect(callConfig(plugin)).toBeUndefined();
		const out = callTransform(plugin, `export function App(){ return <div/> }`, "App.tsx");
		expect(out.code).toContain("__haeshMemo");
	});

	test("32. runtime preset: jsxImportSource config, no alias, transform no-op", () => {
		const plugin = haesh({ preset: "runtime" });
		const config = callConfig(plugin);
		expect(config.esbuild.jsxImportSource).toBe("vite-plugin-haesh/memo");
		expect(config.resolve).toBeUndefined();
		expect(
			callTransform(plugin, `export function App(){ return <div style={{a:1}}/> }`, "App.tsx")
		).toBeNull();
	});

	test("33. runtime-hybrid preset: jsxImportSource + react alias, transform no-op", () => {
		const plugin = haesh({ preset: "runtime-hybrid" });
		const config = callConfig(plugin);
		expect(config.esbuild.jsxImportSource).toBe("vite-plugin-haesh/memo");
		const alias = config.resolve.alias[0];
		expect(alias.find.test("react")).toBe(true);
		expect(alias.find.test("react/jsx-runtime")).toBe(false); // deep imports untouched
		expect(alias.replacement).toBe("vite-plugin-haesh/react");
		expect(typeof alias.customResolver).toBe("function");
		expect(
			callTransform(
				plugin,
				`export function App(){ useMemo(cb, [obj]); return <div style={{a:1}}/> }`,
				"App.tsx"
			)
		).toBeNull();
	});
});
