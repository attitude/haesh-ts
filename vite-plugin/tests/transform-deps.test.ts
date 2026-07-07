import { describe, expect, test } from "bun:test";
import { transform, type ResolvedOptions } from "../src/transform.ts";

const deps: ResolvedOptions = {
	memo: false,
	canonicalizeJsxProps: false,
	canonicalizeHookDeps: true,
};
const all: ResolvedOptions = {
	memo: true,
	canonicalizeJsxProps: true,
	canonicalizeHookDeps: true,
};

function run(code: string, options: ResolvedOptions = deps, id = "file.tsx"): string | null {
	const result = transform(code, id, options);
	return result ? result.code : null;
}

function canonCount(out: string | null): number {
	return (out?.match(/__haeshCanon\(/g) ?? []).length;
}

describe("approach C — hook-deps canonicalization", () => {
	test("11. non-primitive deps wrapped; primitive literals untouched", () => {
		const out = run(`function C(){ useCallback(fn, [obj, n, "s", 42, true, null, 1n]) }`);
		// obj + n (both non-primitive: object ref and identifier) are wrapped;
		// the five primitive literals are left alone.
		expect(out).toContain("__haeshCanon(obj)");
		expect(out).toContain("__haeshCanon(n)");
		expect(canonCount(out)).toBe(2);
	});

	test("12. all six hooks recognized (bare) plus React.useMemo", () => {
		for (const hook of [
			"useEffect",
			"useLayoutEffect",
			"useInsertionEffect",
			"useMemo",
			"useCallback",
			"useImperativeHandle",
		]) {
			const out = run(`function C(){ ${hook}(cb, [obj]) }`);
			expect(out).toContain("__haeshCanon(obj)");
		}
		const member = run(`function C(){ React.useMemo(cb, [obj]) }`);
		expect(member).toContain("__haeshCanon(obj)");
	});

	test("13. non-array last arg untouched", () => {
		const out = run(`function C(){ useEffect(cb, deps) }`);
		expect(out).toBeNull();
	});

	test("14. spread element leaves the whole array untouched", () => {
		const out = run(`function C(){ useMemo(cb, [...deps, obj]) }`);
		expect(out).toBeNull();
	});

	test("15. member/call/object dep elements all wrapped", () => {
		const out = run(`function C(){ useMemo(cb, [a.b, f(), {x:1}]) }`);
		expect(canonCount(out)).toBe(3);
	});
});

describe("approach F — directive escape hatches", () => {
	test("16. file-level 'use no haesh' => transform returns null", () => {
		const out = run(
			`"use no haesh";\nexport function App(){ return <div style={{a:1}} /> }`,
			all
		);
		expect(out).toBeNull();
	});

	test("17. component-level directive skips that component; others still transform", () => {
		const out = run(
			`export function A(){ "use no haesh"; useMemo(cb, [obj]); return <div style={{a:1}} /> }\n` +
				`export function B(){ useMemo(cb, [obj]); return <div style={{b:2}} /> }`,
			all
		);
		// A untouched: stays a function declaration, not memo-wrapped, no canon inside.
		expect(out).toContain("function A(");
		expect(out).not.toContain("__haeshMemo(function A");
		// B fully transformed.
		expect(out).toContain("__haeshMemo(function B");
		// Only B's hook dep + B's jsx prop are canonicalized (2), none from A.
		expect(canonCount(out)).toBe(2);
	});
});
