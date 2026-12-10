import { describe, expect, test } from "bun:test";
import { transform } from "../src/transform.ts";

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
});
