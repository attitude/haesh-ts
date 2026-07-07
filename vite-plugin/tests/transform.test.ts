import { describe, expect, test } from "bun:test";
import { transform, type ResolvedOptions } from "../src/transform.ts";

const both: ResolvedOptions = { memo: true, canonicalizeJsxProps: true };

function run(code: string, id = "file.tsx", options: ResolvedOptions = both): string | null {
	const result = transform(code, id, options);
	return result ? result.code : null;
}

describe("component wrapping (memo)", () => {
	test("1. export function App wrapped as export const App = __haeshMemo(function App", () => {
		const out = run(`export function App() { return <div/> }`);
		expect(out).toContain("__haeshMemo(function App");
		expect(out).toContain("export const App =");
	});

	test("2. const Button = (props) => <button/> is wrapped", () => {
		const out = run(`const Button = (props) => <button {...props} />`);
		expect(out).toContain("__haeshMemo(");
		expect(out).toContain("const Button =");
	});

	test("3. export default function App wrapped", () => {
		const out = run(`export default function App() { return <div/> }`);
		expect(out).toContain("export default __haeshMemo(function App");
	});

	test("4. lowercase function is NOT wrapped (lowercase = not a component)", () => {
		const out = run(`function helper() { return <div/> }`);
		// nothing to wrap besides the JSX literal check — no memo, may still be null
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
		// both object and array wrapped
		const canonCount = (out!.match(/__haeshCanon\(/g) ?? []).length;
		expect(canonCount).toBe(2);
		// key/ref values remain raw object/array literals, not canon-wrapped
		expect(out).toContain("key={{");
		expect(out).toContain("ref={{");
	});
});

describe("import injection", () => {
	test("8. import injected once with only used names; no components => null", () => {
		const memoed = run(`export function App() { return <div/> }`);
		const importLines = (memoed!.match(/vite-plugin-haesh\/runtime/g) ?? []).length;
		expect(importLines).toBe(1);
		expect(memoed).toContain("__haeshMemo");
		expect(memoed).not.toContain("__haeshCanon");

		// canon-only file imports only __haeshCanon
		const canonOnly = run(
			`function App() { return <div style={{ x: 1 }} /> }`,
			"file.tsx",
			{ memo: false, canonicalizeJsxProps: true }
		);
		expect(canonOnly).toContain("__haeshCanon");
		expect(canonOnly).not.toContain("__haeshMemo");

		// no components / no literals => null
		expect(run(`export const answer = 42`)).toBeNull();
	});
});

describe("toggles", () => {
	test("9. memo:false disables wrapping; canonicalizeJsxProps:false disables literals", () => {
		const noMemo = run(`export function App() { return <div style={{ x: 1 }} /> }`, "file.tsx", {
			memo: false,
			canonicalizeJsxProps: true,
		});
		expect(noMemo).not.toContain("__haeshMemo");
		expect(noMemo).toContain("__haeshCanon");

		const noCanon = run(`export function App() { return <div style={{ x: 1 }} /> }`, "file.tsx", {
			memo: true,
			canonicalizeJsxProps: false,
		});
		expect(noCanon).toContain("__haeshMemo");
		expect(noCanon).not.toContain("__haeshCanon");
	});
});

describe("typescript", () => {
	test("10. TypeScript syntax survives", () => {
		const out = run(
			`export function App({ x }: { x: number }) { return <div>{x}</div> }`,
			"file.tsx"
		);
		expect(out).toContain("__haeshMemo(function App");
	});
});
