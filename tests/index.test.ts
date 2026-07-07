import { expect, test } from "bun:test";
import { createHaesh, type State } from "../src";

test("records: key order does not matter, values do", () => {
	const [æ] = createHaesh();
	expect(æ({ a: 1, b: 2 })).toBe(æ({ b: 2, a: 1 }));
	expect(æ({ a: 1 })).not.toBe(æ({ a: 2 }));
	expect(æ({ a: 1, b: 2 })).not.toBe(æ({ a: 1 }));
	expect(æ({ a: 1, b: 2 })).not.toBe(æ({ a: 1, b: 2, c: 3 }));
});

// Regression: a previous implementation omitted the property name from the object sum.
test("different key names are not equal", () => {
	const [æ] = createHaesh();
	expect(æ({ a: 1 })).not.toBe(æ({ b: 1 }));
	expect(æ({ x: 1, y: 2 })).not.toBe(æ({ p: 1, q: 2 }));
});

// Regression: a previous implementation allowed delimiter injection via crafted key strings.
test("crafted key cannot collide with another object", () => {
	const [æ] = createHaesh();
	expect(æ({ a: 1, b: 2 })).not.toBe(æ({ "a:n1,b": 2 } as any));
	expect(æ({ a: 1 })).not.toBe(æ({ "a:n1": undefined } as any));
});

// Regression: a previous implementation stored nested children non-canonical.
test("nested children are canonical and shared", () => {
	const [æ] = createHaesh();
	const parent = æ({ a: { b: 1 } }) as any;
	expect(parent.a).toBe(æ({ b: 1 }));
	expect(æ({ a: { b: 1 } })).toBe(æ({ a: { b: 1 } }));
	expect(æ({ a: { b: 1 } })).not.toBe(æ({ a: { b: 2 } }));
	// deep, no manual bottom-up construction required
	expect(æ({ a: { b: [1, 2, 3] } })).toBe(æ({ a: { b: [1, 2, 3] } }));
	expect(æ({ a: { b: [1, 2, 3] } })).not.toBe(æ({ a: { b: [1, 2, 4] } }));
});

// Arrays are ordered Tuples by default (a previous implementation sorted them).
test("arrays are ordered tuples", () => {
	const [æ] = createHaesh();
	expect(æ([1, 2, 3])).toBe(æ([1, 2, 3]));
	expect(æ([1, 2, 3])).not.toBe(æ([3, 2, 1]));
	expect(æ([1, 2, 3])).not.toBe(æ([1, 2, 4]));
	expect(æ([1, 2, 3])).not.toBe(æ([1, 2]));
	// returned order is the input order, deterministically
	expect(æ([3, 2, 1])).toEqual([3, 2, 1]);
});

test("sortArrays opt-in: unordered multiset", () => {
	const [æ] = createHaesh({ sortArrays: true });
	expect(æ([1, 2, 3])).toBe(æ([3, 2, 1]));
	expect(æ([1, 2, 3])).not.toBe(æ([1, 2, 4]));
});

test("freeze is opt-in", () => {
	const [fast] = createHaesh();
	expect(Object.isFrozen(fast({ a: 1 }))).toBe(false);

	const [safe] = createHaesh({ freeze: true });
	const v = safe({ a: 1 });
	expect(Object.isFrozen(v)).toBe(true);
	expect(safe({ a: 1 })).toBe(v);
});

test("empty object and empty array are distinct", () => {
	const [æ] = createHaesh();
	expect(æ({})).toBe(æ({}));
	expect(æ([])).toBe(æ([]));
	expect(æ({})).not.toBe(æ([] as any));
});

test("undefined properties matter", () => {
	const [æ] = createHaesh();
	expect(æ({})).not.toBe(æ({ foo: undefined }));
	expect(æ({ foo: undefined })).not.toBe(æ({ bar: undefined }));
	expect(æ({ foo: undefined })).toBe(æ({ foo: undefined }));
});

test("primitive types via arrays", () => {
	const [æ] = createHaesh();
	expect(æ(["x"])).toBe(æ(["x"]));
	expect(æ(["x"])).not.toBe(æ(["y"]));
	expect(æ([true])).not.toBe(æ([false]));
	expect(æ([null])).not.toBe(æ([undefined]));
	expect(æ([1n])).toBe(æ([1n]));
	expect(æ([1n])).not.toBe(æ([2n]));
	expect(æ([1])).not.toBe(æ([1n] as any)); // number 1 vs bigint 1
	expect(æ([() => {}])).toBe(æ([() => {}]));
	expect(æ([() => {}])).not.toBe(æ([() => ""]));
});

test("functions: source mode (default) matches same-source closures", () => {
	const [æ] = createHaesh();
	const make = (n: number) => () => n;
	// same source, different captured value — equal in source mode
	expect(æ([make(1)])).toBe(æ([make(2)]));
});

test("functions: identity mode matches by reference only", () => {
	const [æ] = createHaesh({ functions: "identity" });
	const make = (n: number) => () => n;
	const fn = make(1);
	expect(æ([fn])).toBe(æ([fn]));
	// same source, different instance — NOT equal in identity mode
	expect(æ([make(1)])).not.toBe(æ([make(1)]));
	expect(æ({ on: fn, a: 1 })).toBe(æ({ a: 1, on: fn }));
});

test("null / undefined pass through and stay distinct", () => {
	const [æ] = createHaesh();
	expect(æ(null)).toBe(null);
	expect(æ(undefined)).toBe(undefined);
});

test("top-level primitives throw", () => {
	const [æ] = createHaesh();
	// @ts-expect-error: primitives are not hashable at the top level
	expect(() => æ(1)).toThrow();
	// @ts-expect-error
	expect(() => æ("x")).toThrow();
	// @ts-expect-error
	expect(() => æ(Symbol("a"))).toThrow();
});

// Canonical values are not pinned forever — the WeakRef-backed cache shrinks.
test("GC reclaims unreferenced canonical values", async () => {
	let state: State | undefined;
	const [æ] = createHaesh({ ref: (s) => (state = s) });

	for (let i = 0; i < 5000; i++) æ({ i, tag: "x" + (i % 3) });
	const peak = state!.sum_node_Map.size;
	expect(peak).toBeGreaterThan(1000);

	if (typeof Bun !== "undefined") Bun.gc(true);
	await new Promise((r) => setTimeout(r, 50));
	if (typeof Bun !== "undefined") Bun.gc(true);
	await new Promise((r) => setTimeout(r, 50));

	// Nothing holds the canonical values, so the map must shrink well below peak.
	expect(state!.sum_node_Map.size).toBeLessThan(peak);
});

test("destroy clears state", () => {
	let state: State | undefined;
	const [æ, destroy] = createHaesh({ ref: (s) => (state = s) });
	æ({ a: 1 });
	expect(state!.sum_node_Map.size).toBeGreaterThan(0);
	destroy();
	expect(state!.sum_node_Map.size).toBe(0);
	expect(state!.string_id_Map.size).toBe(0);
});
