import { describe, expect, test } from "bun:test";
import { transformSync } from "@babel/core";
import babelPluginHaesh, { type HaeshBabelOptions } from "../src/index.ts";

const both: HaeshBabelOptions = { memo: true, canonicalizeJsxProps: true };
const deps: HaeshBabelOptions = { canonicalizeHookDeps: true };
const all: HaeshBabelOptions = {
	memo: true,
	canonicalizeJsxProps: true,
	canonicalizeHookDeps: true,
};

function run(
	code: string,
	options: HaeshBabelOptions = both,
	filename = "file.tsx"
): string | null {
	const result = transformSync(code, {
		filename,
		parserOpts: { plugins: ["jsx", "typescript"] as any },
		plugins: [[babelPluginHaesh, options]],
		babelrc: false,
		configFile: false,
	});
	if (!result || result.code == null) return null;
	if (!(result.metadata as any)?.haeshModified) return null;
	return result.code;
}

function canonCount(out: string | null): number {
	return (out?.match(/__haeshCanon\(/g) ?? []).length;
}

describe("component wrapping (memo)", () => {
	test("1. export function App is kept and reassigned as App = __haeshMemo(App)", () => {
		const out = run(`export function App() { return <div/> }`);
		expect(out).toContain("export function App(");
		expect(out).toContain("App = __haeshMemo(App);");
	});

	test("2. const Button = (props) => <button/> is wrapped and keeps its name", () => {
		const out = run(`const Button = (props) => <button {...props} />`);
		expect(out).toContain("const Button = __haeshMemo(");
		expect(out).toContain('Button.displayName ??= "Button";');
		expect(run(out!)).toBeNull();
	});

	test("3. export default function App is kept and reassigned as App = __haeshMemo(App)", () => {
		const out = run(`export default function App() { return <div/> }`);
		expect(out).toContain("export default function App(");
		expect(out).toContain("App = __haeshMemo(App);");
	});

	test("4. lowercase function is NOT wrapped (lowercase = not a component)", () => {
		const out = run(`function helper() { return <div/> }`);
		expect(out ?? "").not.toContain("__haeshMemo");
	});

	test("5. function without JSX is NOT wrapped", () => {
		const out = run(`export function Add(a, b) { return a + b }`);
		expect(out).toBeNull();
	});

	test("6. already-HOC'd memo(() => ...) is NOT wrapped again", () => {
		const out = run(`const X = memo(() => <div/>)`);
		expect(out ?? "").not.toContain("__haeshMemo");
	});
});

describe("jsx literal canonicalization (canon)", () => {
	test("7. object/array literal attrs wrapped in __haeshCanon; key/ref not", () => {
		const out = run(
			`function App() { return <div style={{ color: "red" }} data={[1, 2]} key={{a:1}} ref={{b:2}} /> }`
		);
		expect(out).toContain("__haeshCanon(");
		expect(canonCount(out)).toBe(2);
		expect(out).toContain("key={{");
		expect(out).toContain("ref={{");
	});
});

describe("import injection", () => {
	test("8. import injected once with only used names; no components => null", () => {
		const memoed = run(`export function App() { return <div/> }`);
		const importLines = (memoed!.match(/haesh-react\/runtime/g) ?? []).length;
		expect(importLines).toBe(1);
		expect(memoed).toContain("__haeshMemo");
		expect(memoed).not.toContain("__haeshCanon");

		// canon-only file imports only __haeshCanon
		const canonOnly = run(`function App() { return <div style={{ x: 1 }} /> }`, {
			canonicalizeJsxProps: true,
		});
		expect(canonOnly).toContain("__haeshCanon");
		expect(canonOnly).not.toContain("__haeshMemo");

		// no components / no literals => null
		expect(run(`export const answer = 42`)).toBeNull();
	});

	test("8b. runtimeModule option controls the injected import source", () => {
		const out = run(`export function App() { return <div/> }`, {
			memo: true,
			runtimeModule: "custom-runtime",
		});
		expect(out).toContain(`from "custom-runtime"`);
		expect(out).not.toContain("haesh-react/runtime");
	});

	test("8c. an aliased helper import does not count as the bare helper", () => {
		const out = run(
			`import { __haeshCanon as C } from "haesh-react/runtime";\nexport function App(){ return <div style={{a:1}}/> }`
		);
		expect(out).toContain(`import { __haeshCanon as C, __haeshMemo, __haeshCanon } from "haesh-react/runtime"`);
	});

	test("8d. a type-only runtime import is not a merge target", () => {
		const out = run(
			`import type { Foo } from "haesh-react/runtime";\nexport function App(){ return <div style={{a:1}}/> }`
		);
		expect(out).toContain(`import type { Foo } from "haesh-react/runtime"`);
		expect(out).toContain(`import { __haeshMemo, __haeshCanon } from "haesh-react/runtime"`);
	});

	test("8e. a namespace runtime import is not a merge target", () => {
		const out = run(
			`import * as R from "haesh-react/runtime";\nexport function App(){ return <div style={{a:1}}/> }`
		);
		expect(out).toContain(`import * as R from "haesh-react/runtime"`);
		expect(out).toContain(`import { __haeshMemo, __haeshCanon } from "haesh-react/runtime"`);
	});
});

describe("toggles", () => {
	test("9. memo:false disables wrapping; canonicalizeJsxProps:false disables literals", () => {
		const noMemo = run(`export function App() { return <div style={{ x: 1 }} /> }`, {
			canonicalizeJsxProps: true,
		});
		expect(noMemo).not.toContain("__haeshMemo");
		expect(noMemo).toContain("__haeshCanon");

		const noCanon = run(`export function App() { return <div style={{ x: 1 }} /> }`, {
			memo: true,
		});
		expect(noCanon).toContain("__haeshMemo");
		expect(noCanon).not.toContain("__haeshCanon");
	});
});

describe("typescript", () => {
	test("10. TypeScript syntax survives", () => {
		const out = run(`export function App({ x }: { x: number }) { return <div>{x}</div> }`);
		expect(out).toContain("App = __haeshMemo(App);");
	});
});

describe("hook-deps canonicalization", () => {
	test("11. non-primitive deps wrapped; primitive literals untouched", () => {
		const out = run(`function C(){ useCallback(fn, [obj, n, "s", 42, true, null, 1n]) }`, deps);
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
			const out = run(`function C(){ ${hook}(cb, [obj]) }`, deps);
			expect(out).toContain("__haeshCanon(obj)");
		}
		const member = run(`function C(){ React.useMemo(cb, [obj]) }`, deps);
		expect(member).toContain("__haeshCanon(obj)");
	});

	test("13. non-array last arg untouched", () => {
		expect(run(`function C(){ useEffect(cb, deps) }`, deps)).toBeNull();
	});

	test("14. spread element leaves the whole array untouched", () => {
		expect(run(`function C(){ useMemo(cb, [...deps, obj]) }`, deps)).toBeNull();
	});

	test("15. member/call/object dep elements all wrapped", () => {
		const out = run(`function C(){ useMemo(cb, [a.b, f(), {x:1}]) }`, deps);
		expect(canonCount(out)).toBe(3);
	});

	test("15b. a second run leaves already canonicalized deps unchanged", () => {
		const first = run(`function C(){ useEffect(cb, [a]) }`, deps);
		expect(canonCount(first)).toBe(1);
		expect(run(first!, deps)).toBeNull();
	});
});

describe("directive escape hatches", () => {
	test("16. file-level 'use no haesh' => unmodified (null)", () => {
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
		expect(out).toContain("function A(");
		expect(out).not.toContain("A = __haeshMemo(A);");
		expect(out).toContain("B = __haeshMemo(B);");
		expect(canonCount(out)).toBe(2);
	});

	test("17b. component-level directive after another directive still skips that component", () => {
		const out = run(
			`export function A(){ "use strict"; "use no haesh"; return <div style={{a:1}} /> }\n` +
				`export function B(){ return <div style={{b:2}} /> }`,
			all
		);
		expect(out).not.toContain("A = __haeshMemo(A);");
		expect(canonCount(out)).toBe(1);
	});
});

describe("per-file state isolation", () => {
	test("18. same plugin tuple across files: no state leaks between files", () => {
		const opts: HaeshBabelOptions = { memo: true, canonicalizeJsxProps: true };
		const shared: any[] = [[babelPluginHaesh, opts]];
		const runShared = (code: string, filename: string) =>
			transformSync(code, {
				filename,
				parserOpts: { plugins: ["jsx", "typescript"] as any },
				plugins: shared,
				babelrc: false,
				configFile: false,
			});

		// File A: uses memo => import injected, metadata set.
		const a = runShared(`export function App() { return <div/> }`, "a.tsx");
		expect(a!.code).toContain("__haeshMemo");
		expect((a!.metadata as any).haeshModified).toBe(true);

		// File B: nothing to do => unchanged, no import, no stale metadata/flags.
		const b = runShared(`export const answer = 42`, "b.tsx");
		expect(b!.code).not.toContain("__haeshMemo");
		expect(b!.code).not.toContain("haesh-react/runtime");
		expect((b!.metadata as any).haeshModified).toBeUndefined();

		// File C after B: flags weren't stuck false either — transforms again.
		const c = runShared(`export function App() { return <div/> }`, "c.tsx");
		expect(c!.code).toContain("__haeshMemo");
		expect((c!.metadata as any).haeshModified).toBe(true);
	});
});

describe("one Babel pass with other plugins", () => {
	const renameFoo = () => ({
		visitor: {
			Identifier(path: any) {
				if (path.node.name === "foo") path.node.name = "BAR";
			},
		},
	});

	function compose(code: string, plugins: any[]): string {
		const result = transformSync(code, {
			filename: "file.jsx",
			plugins: [[babelPluginHaesh, all], ...plugins],
			presets: [["@babel/preset-react", { runtime: "automatic" }]],
			babelrc: false,
			configFile: false,
		});
		return result!.code!;
	}

	test("19. file-level 'use no haesh' leaves the other plugins and presets running", () => {
		const out = compose(
			`"use no haesh";\nconst foo = 1;\nexport function App() { return <div style={{ a: foo }} /> }`,
			[renameFoo]
		);
		expect(out).toContain("const BAR = 1");
		expect(out).not.toContain("<div");
		expect(out).not.toContain("__haesh");
	});

	test("20. modules-commonjs converts the injected runtime import", () => {
		const out = compose(
			`export function App() { return <div style={{ a: 1 }} /> }`,
			["@babel/plugin-transform-modules-commonjs"]
		);
		expect(out).toContain(`require("haesh-react/runtime")`);
		expect(out).not.toMatch(/^import /m);
		expect(out).not.toMatch(/[^.\w]__haeshMemo\(/);
		expect(out).not.toMatch(/[^.\w]__haeshCanon\(/);
	});

	test("21. modules-commonjs converts specifiers added to an existing runtime import", () => {
		const out = compose(
			`import { __haeshCanon } from "haesh-react/runtime";\nexport function App() { return <div style={{ a: 1 }} /> }`,
			["@babel/plugin-transform-modules-commonjs"]
		);
		expect(out).not.toMatch(/^import /m);
		expect(out).not.toMatch(/[^.\w]__haeshMemo\(/);
	});
	test("22. later plugins see the injected helpers as scope bindings", () => {
		const bound: Record<string, boolean> = {};
		const readBindings = () => ({
			visitor: {
				Program: {
					exit(path: any) {
						for (const name of ["__haeshMemo", "__haeshCanon"]) {
							bound[name] = path.scope.hasBinding(name);
						}
					},
				},
			},
		});
		compose(`export function App() { return <div style={{ a: 1 }} /> }`, [readBindings]);
		expect(bound).toEqual({ __haeshMemo: true, __haeshCanon: true });
	});
});
