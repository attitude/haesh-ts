import { describe, expect, test } from "bun:test";
import { transform, type ResolvedOptions } from "../src/transform.ts";

// Slim smoke test: the AST behavior itself is covered in babel-plugin-haesh's
// tests. Here we only verify the Vite wrapper wiring.
const both: ResolvedOptions = { memo: true, canonicalizeJsxProps: true };

describe("vite transform wrapper", () => {
	test("1. wraps components and injects the vite-plugin-haesh/runtime import", () => {
		const out = transform(
			`export function App() { return <div style={{ a: 1 }} /> }`,
			"App.tsx",
			both
		);
		expect(out).not.toBeNull();
		expect(out!.code).toContain("__haeshMemo(function App");
		expect(out!.code).toContain("__haeshCanon(");
		expect(out!.code).toContain(`from "vite-plugin-haesh/runtime"`);
		expect(out!.map).toBeTruthy(); // source map produced
	});

	test("2. returns null when nothing changed", () => {
		expect(transform(`export const answer = 42`, "x.tsx", both)).toBeNull();
		expect(
			transform(
				`"use no haesh";\nexport function App() { return <div style={{a:1}} /> }`,
				"App.tsx",
				both
			)
		).toBeNull();
	});

	test("3. canonicalizeHookDeps flag flows through to the Babel plugin", () => {
		const out = transform(`function C(){ useMemo(cb, [obj]) }`, "C.tsx", {
			memo: false,
			canonicalizeJsxProps: false,
			canonicalizeHookDeps: true,
		});
		expect(out!.code).toContain("__haeshCanon(obj)");
	});
});
