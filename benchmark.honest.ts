// Honest benchmark for haesh.
//
// It measures three DISTINCT costs that the old benchmark blended into one ratio:
//   1. cold miss              - brand-new structure, full work (sum build + freeze + insert)
//   2. warm hit, same object  - same input reference again, identity fast path
//   3. warm hit, equal object - structurally-equal FRESH object, the actual re-render case
//
// It compares (3) against the things haesh actually replaces: a deep-equal check
// (what useMemo does), a JSON.stringify key, and structuredClone. It also measures
// bare Object.freeze so we can see what making freeze optional would save.
//
// Run: bun run benchmark.honest.ts

import { dequal } from "dequal";
import { createHaesh } from "./src/index.ts";

// --- seeded PRNG (deterministic across runs) --------------------------------
function mulberry32(seed: number) {
	let a = seed >>> 0;
	return function () {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// --- data generation --------------------------------------------------------
const WORDS = ["red", "green", "blue", "small", "large", "alpha", "beta", "gamma", "one", "two"];

function makeValue(rng: () => number, depth: number): unknown {
	if (depth <= 0) {
		const r = rng();
		if (r < 0.4) return WORDS[(rng() * WORDS.length) | 0];
		if (r < 0.7) return (rng() * 1000) | 0;
		if (r < 0.85) return rng() < 0.5;
		return rng() < 0.5 ? null : undefined;
	}
	if (rng() < 0.5) {
		const len = 2 + ((rng() * 4) | 0);
		const arr = new Array(len);
		for (let i = 0; i < len; i++) arr[i] = makeValue(rng, depth - 1);
		return arr;
	}
	const obj: Record<string, unknown> = {};
	const keyCount = 2 + ((rng() * 5) | 0);
	for (let i = 0; i < keyCount; i++) obj["k" + i] = makeValue(rng, depth - 1);
	return obj;
}

// Every top-level record carries a numeric `id` so the sink reads a real, varying
// field (defeats dead-code elimination without a walk).
function makeRecord(rng: () => number, id: number): Record<string, unknown> {
	const obj = makeValue(rng, 3) as Record<string, unknown>;
	const base = Array.isArray(obj) ? { items: obj } : obj;
	base.id = id;
	return base;
}

// structural clone into fresh instances (so warm-equal hits are genuinely new objects)
function clone<T>(v: T): T {
	if (v === null || typeof v !== "object") return v;
	if (Array.isArray(v)) return v.map(clone) as T;
	const out: Record<string, unknown> = {};
	for (const k of Object.keys(v as object)) out[k] = clone((v as Record<string, unknown>)[k]);
	return out as T;
}

// deep-equal baseline: what useMemo + fast-deep-equal does to decide reuse
function deepEqual(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
	const aArr = Array.isArray(a), bArr = Array.isArray(b);
	if (aArr !== bArr) return false;
	if (aArr) {
		const x = a as unknown[], y = b as unknown[];
		if (x.length !== y.length) return false;
		for (let i = 0; i < x.length; i++) if (!deepEqual(x[i], y[i])) return false;
		return true;
	}
	const ak = Object.keys(a as object), bk = Object.keys(b as object);
	if (ak.length !== bk.length) return false;
	for (const k of ak) if (!deepEqual((a as any)[k], (b as any)[k])) return false;
	return true;
}

// --- stats ------------------------------------------------------------------
function quantile(sorted: number[], q: number): number {
	const pos = (sorted.length - 1) * q;
	const lo = Math.floor(pos), hi = Math.ceil(pos);
	if (lo === hi) return sorted[lo];
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

let SINK = 0;
function sink(v: unknown): void {
	if (v === null || typeof v !== "object") return;
	SINK += Array.isArray(v) ? v.length : ((v as any).id ?? 1);
}

// --- harness ----------------------------------------------------------------
// Each sample times one full pass over `items` (opCount ops). We collect S
// per-op timings and report median + p95 in nanoseconds per op.
const SAMPLES = 30;
const WARMUP = 5;

type Result = { name: string; med: number; p95: number };
const results: Result[] = [];

function bench(
	name: string,
	opCount: number,
	makeSample: () => () => void // returns the timed closure for one sample
): Result {
	const perOp: number[] = [];
	for (let s = 0; s < WARMUP + SAMPLES; s++) {
		const run = makeSample();
		const start = performance.now();
		run();
		const elapsed = performance.now() - start; // ms
		if (s >= WARMUP) perOp.push((elapsed * 1e6) / opCount); // ns/op
	}
	perOp.sort((a, b) => a - b);
	const med = quantile(perOp, 0.5);
	const p95 = quantile(perOp, 0.95);
	console.log(
		`  ${name.padEnd(34)} ${med.toFixed(1).padStart(9)} ns/op   (p95 ${p95.toFixed(1)} ns)`
	);
	const result = { name, med, p95 };
	results.push(result);
	return result;
}

// --- dataset ----------------------------------------------------------------
const N = 4000;
const rng = mulberry32(0x1234abcd);
const dataset: Record<string, unknown>[] = [];
for (let i = 0; i < N; i++) dataset.push(makeRecord(rng, i));
// a second pool of structurally-equal-but-distinct instances
const clones = dataset.map(clone);

console.log(`haesh honest benchmark  (N=${N} unique records, ${SAMPLES} samples, warmup ${WARMUP})\n`);

console.log("1. cold miss  (full work)");
bench("cold", N, () => {
	const [ae] = createHaesh();
	return () => {
		for (let i = 0; i < N; i++) sink(ae(dataset[i]));
	};
});

console.log("\n2. warm hit, same input object  (identity fast path)");
bench("warm-same", N, () => {
	const [ae] = createHaesh();
	const canon = dataset.map((d) => ae(d));
	return () => {
		for (let i = 0; i < N; i++) sink(ae(canon[i]));
	};
});

console.log("\n2b. warm hit, same non-canonical input re-hashed  (unchanged props object)");
bench("warm-input (memoized instance)", N, () => {
	const [ae] = createHaesh();
	dataset.forEach((d) => ae(d));
	clones.forEach((c) => ae(c)); // first hash memoizes each instance
	return () => {
		for (let i = 0; i < N; i++) sink(ae(clones[i]));
	};
});

console.log("\n3. warm hit, structurally-equal NEW object  (re-render, worst case)");
bench("warm-equal (deep fresh)", N, () => {
	const [ae] = createHaesh();
	dataset.forEach((d) => ae(d));
	return () => {
		for (let i = 0; i < N; i++) sink(ae(clones[i]));
	};
});
// shallow-fresh top level, children are the canonical refs (spread-props pattern).
// Intended usage: children hit the identity fast path.
bench("warm-shallow (canon kids)", N, () => {
	const [ae] = createHaesh();
	const canon = dataset.map((d) => ae(d));
	const shallow = canon.map((c) => (Array.isArray(c) ? [...c] : { ...(c as object) }));
	return () => {
		for (let i = 0; i < N; i++) sink(ae(shallow[i]));
	};
});

console.log("\n4. memory: are unreferenced canonical values reclaimable?");
{
	let captured: import("./src/index.ts").State | undefined;
	const [ae] = createHaesh({ ref: (s) => (captured = s) });
	// hash TEMPORARY inputs: the input memo intentionally keeps a node alive
	// while its input instance lives, so long-lived inputs would pin nodes
	dataset.forEach((d) => ae(clone(d)));
	console.log(`  after hashing:            nodes=${captured!.sum_node_Map.size} strings=${captured!.string_id_Map.size}`);
	Bun.gc(true);
	await new Promise((r) => setTimeout(r, 60));
	Bun.gc(true);
	await new Promise((r) => setTimeout(r, 60));
	console.log(`  after GC (refs dropped):  nodes=${captured!.sum_node_Map.size} strings=${captured!.string_id_Map.size}`);
}

// Baselines on the re-render workload: what haesh competes against ------------
console.log("\n========== baselines (re-render workload) ==========");
bench("deep-equal (useMemo)", N, () => {
	return () => {
		for (let i = 0; i < N; i++) SINK += deepEqual(clones[i], dataset[i]) ? 1 : 0;
	};
});
bench("dequal (lukeed)", N, () => {
	return () => {
		for (let i = 0; i < N; i++) SINK += dequal(clones[i], dataset[i]) ? 1 : 0;
	};
});
bench("JSON.stringify key", N, () => {
	const map = new Map<string, Record<string, unknown>>();
	dataset.forEach((d) => map.set(JSON.stringify(d), d));
	return () => {
		for (let i = 0; i < N; i++) sink(map.get(JSON.stringify(clones[i])));
	};
});
bench("structuredClone (copy only)", N, () => {
	return () => {
		for (let i = 0; i < N; i++) sink(structuredClone(clones[i]));
	};
});

console.log("\ncreation baselines  (what building the input costs, no haesh at all)");
const flat = dataset.map((d) => ({ ...d }));
const flatArrays = dataset.map((d) => Object.values(d));
const bareObject = bench("bare object {...}", N, () => {
	return () => {
		for (let i = 0; i < N; i++) sink({ ...flat[i] });
	};
});
bench("bare array [...]", N, () => {
	return () => {
		for (let i = 0; i < N; i++) sink([...flatArrays[i]]);
	};
});
bench("frozen object Object.freeze({...})", N, () => {
	const pool = flat.map((d) => ({ ...d }));
	return () => {
		for (let i = 0; i < N; i++) sink(Object.freeze(pool[i]));
	};
});
bench("deep build (fresh full tree)", N, () => {
	return () => {
		for (let i = 0; i < N; i++) sink(clone(dataset[i]));
	};
});

console.log("\n========== summary  (slowdown vs bare object creation) ==========");
console.log(
	`  ${"scenario".padEnd(34)} ${"ns/op".padStart(9)} ${"ops/sec".padStart(13)} ${"slowdown".padStart(9)}`
);
for (const r of results) {
	const opsPerSec = Math.round(1e9 / r.med);
	const slowdown = r.med / bareObject.med;
	console.log(
		`  ${r.name.padEnd(34)} ${r.med.toFixed(1).padStart(9)} ${opsPerSec.toLocaleString("en-US").padStart(13)} ${(slowdown.toFixed(1) + "x").padStart(9)}`
	);
}

console.log(`\n(sink=${SINK})`);
