// Micro-benchmark: per-element-creation cost of the JSX runtimes.
//
//   (a) react/jsx-runtime jsx     — baseline
//   (b) approach D jsx            — props canonicalization
//   (c) approach E jsx            — props canon + auto-memo type (cached)
//   (d) __haeshPropsEqual         — the comparator cost on equal props
//
// Typical props with FRESH style/items objects each call, so the canon path does
// real work every op. Median ns/op over 30 samples of 20k creations.
//
// Run: bun bench.jsx.ts

import { jsx as reactJsx } from "react/jsx-runtime";
import { jsx as jsxD } from "./src/jsx-runtime.ts";
import { jsx as jsxE } from "./src/jsx-runtime-memo.ts";
import { __haeshPropsEqual } from "./src/runtime.ts";

function quantile(sorted: number[], q: number): number {
	const pos = (sorted.length - 1) * q;
	const lo = Math.floor(pos), hi = Math.ceil(pos);
	if (lo === hi) return sorted[lo];
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

let SINK = 0;
function sink(v: unknown): void {
	if (v && typeof v === "object") SINK += 1;
}

const SAMPLES = 30;
const WARMUP = 5;
const OPS = 20000;

type Result = { name: string; med: number };
const results: Result[] = [];

function bench(name: string, run: () => void): Result {
	const perOp: number[] = [];
	for (let s = 0; s < WARMUP + SAMPLES; s++) {
		const start = performance.now();
		run();
		const elapsed = performance.now() - start; // ms
		if (s >= WARMUP) perOp.push((elapsed * 1e6) / OPS); // ns/op
	}
	perOp.sort((a, b) => a - b);
	const med = quantile(perOp, 0.5);
	console.log(`  ${name.padEnd(30)} ${med.toFixed(1).padStart(9)} ns/op`);
	const result = { name, med };
	results.push(result);
	return result;
}

// A plain function component used as the element type (exercises E's memo path).
function Comp(_props: unknown) {
	return null;
}

// Fresh props each call: style + items are new objects; onClick is a fresh closure.
function makeProps(i: number): Record<string, unknown> {
	return {
		style: { color: "red", padding: 4 },
		items: [1, 2, 3],
		onClick: () => i,
		children: "x",
		label: "y",
	};
}

console.log(`jsx runtime benchmark  (${OPS} creations/sample, ${SAMPLES} samples, warmup ${WARMUP})\n`);

const a = bench("(a) react jsx", () => {
	for (let i = 0; i < OPS; i++) sink(reactJsx(Comp, makeProps(i)));
});
bench("(b) approach D jsx", () => {
	for (let i = 0; i < OPS; i++) sink(jsxD(Comp, makeProps(i)));
});
bench("(c) approach E jsx", () => {
	for (let i = 0; i < OPS; i++) sink(jsxE(Comp, makeProps(i)));
});

// (d) comparator cost on structurally-equal props (equal case).
{
	const prev = makeProps(0);
	bench("(d) __haeshPropsEqual (equal)", () => {
		for (let i = 0; i < OPS; i++) SINK += __haeshPropsEqual(prev, makeProps(0)) ? 1 : 0;
	});
}

console.log(`\n  ${"scenario".padEnd(30)} ${"ns/op".padStart(9)} ${"slowdown".padStart(9)}`);
for (const r of results) {
	const slowdown = r.med / a.med;
	console.log(
		`  ${r.name.padEnd(30)} ${r.med.toFixed(1).padStart(9)} ${(slowdown.toFixed(2) + "x").padStart(9)}`
	);
}

console.log(`\n(sink=${SINK})`);
