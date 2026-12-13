import { expect, test } from "bun:test";
import { createHaesh, type Haesh, type ObjectValue, type State, type TableEntry } from "../src";

test("records: key order does not matter, values do", () => {
	const [æ] = createHaesh();
	expect(æ({ a: 1, b: 2 })).toBe(æ({ b: 2, a: 1 }));
	expect(æ({ a: 1 })).not.toBe(æ({ a: 2 }));
	expect(æ({ a: 1, b: 2 })).not.toBe(æ({ a: 1 }));
	expect(æ({ a: 1, b: 2 })).not.toBe(æ({ a: 1, b: 2, c: 3 }));
});

test("records store their keys sorted, small and large", () => {
	const [æ] = createHaesh();
	for (const size of [4, 17, 40]) {
		const names = Array.from({ length: size }, (_, i) => `k${String(i).padStart(2, "0")}`);
		const shuffled = names.map((_, i) => names[(i * 7 + 3) % size]);
		const node = æ(Object.fromEntries(shuffled.map((name) => [name, name])));
		expect(Object.keys(node)).toEqual(names);
		expect(æ(Object.fromEntries(names.map((name) => [name, name])))).toBe(node);
	}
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

test("mixed arrays preserve order and read each getter once", () => {
	const [æ] = createHaesh();
	let reads = 0;
	const input = [0, -0, NaN, 1.5, { id: 2 }, 3];
	Object.defineProperty(input, 4, {
		get() {
			reads++;
			return { id: reads + 1 };
		},
	});
	const result = æ(input);
	expect(reads).toBe(1);
	expect(result).toBe(æ([0, 0, NaN, 1.5, { id: 2 }, 3]));
	expect(result[4]).toBe(æ({ id: 2 }));
	expect(result).not.toBe(æ([0, 0, NaN, 1.5, 3, { id: 2 }]));
});

test("unordered marks an array as a multiset", () => {
	const [æ, , unordered] = createHaesh();
	const input = [1, 2, 3];
	expect(unordered(input)).toBe(input);
	expect(æ(input)).toBe(æ(unordered([3, 2, 1])));
	expect(æ(input)).toEqual([1, 2, 3]);
	expect(æ(input)).not.toBe(æ(unordered([1, 2, 4])));
	expect(æ(input)).not.toBe(æ([1, 2, 3]));
	expect(æ(unordered([]))).not.toBe(æ([]));
	expect(æ(unordered([[1, 2]]))).toBe(æ(unordered([[1, 2]])));
	expect(æ(unordered([[1, 2]]))).not.toBe(æ(unordered([[2, 1]])));

	const [other] = createHaesh();
	expect(other(unordered([1, 2]))).not.toBe(other([2, 1]));
	expect(other(unordered([1, 2]))).toBe(other([1, 2]));

	const tuple = æ([1, 2]);
	const parent = æ({ a: [1, 2], b: 1 });
	expect(() => unordered(tuple)).toThrow(TypeError);
	expect(() => unordered(parent.a)).toThrow(TypeError);
	expect(æ(tuple)).toBe(tuple);
	expect(æ({ a: [1, 2], b: 2 }, parent)).toBe(æ({ a: [1, 2], b: 2 }));
	expect(æ(unordered([...tuple]))).toBe(æ(unordered([2, 1])));
	expect(unordered(other([3, 4]))).toEqual([3, 4]);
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
});

test("functions are matched by instance, never by source", () => {
	const [æ] = createHaesh();
	const make = (n: number) => () => n;
	const fn = make(1);
	const bound = function original() {}.bind(null);
	expect(æ([fn])).toBe(æ([fn]));
	expect(æ([make(1)])).not.toBe(æ([make(1)]));
	expect(æ([bound])).toBe(æ([bound]));
	expect(æ([bound])).not.toBe(æ([function original() {}.bind(null)]));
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
	const peak = state!.node_table.size;
	expect(peak).toBeGreaterThan(1000);

	if (typeof Bun !== "undefined") Bun.gc(true);
	await new Promise((r) => setTimeout(r, 50));
	if (typeof Bun !== "undefined") Bun.gc(true);
	await new Promise((r) => setTimeout(r, 50));

	expect(state!.node_table.size).toBeLessThan(peak);
});

test("destroy clears state", () => {
	let state: State | undefined;
	const [æ, destroy] = createHaesh({ ref: (s) => (state = s) });
	æ({ a: 1 });
	expect(state!.node_table.size).toBeGreaterThan(0);
	destroy();
	expect(state!.node_table.size).toBe(0);
});

test("leaf keys a Date by valueOf and keeps the first instance", () => {
	const [æ] = createHaesh({ leaf: (value: Date | Function) => (value instanceof Date ? value.valueOf() : value) });
	const first = new Date(0);
	const a = æ({ at: first });
	expect(æ({ at: new Date(0) })).toBe(a);
	expect(æ({ at: new Date(0), b: 1 }).at).toBe(first);
	expect(æ({ at: new Date(1) })).not.toBe(a);
	expect(æ({ at: 0 })).not.toBe(a);
	expect(Object.isFrozen(first)).toBe(false);
	const other = new Date(0);
	expect(æ({ at: other })).toBe(a);
	other.setTime(5);
	expect(æ({ at: other })).not.toBe(a);
});

test("the leaf parameter type sets what æ accepts", () => {
	const [dated] = createHaesh({ leaf: (value: Date | Function) => (value instanceof Date ? value.valueOf() : value) });
	const typed: Haesh<Date | Function> = dated;
	expect(() => typed({ at: new Date(0), f: () => 1 })).not.toThrow();
	// @ts-expect-error
	expect(dated({ m: new Map() })).toBeDefined();
	const [plain] = createHaesh();
	// @ts-expect-error
	expect(() => plain({ at: new Date(0) })).toThrow(TypeError);
	const [unannotated] = createHaesh({ leaf: (value) => value });
	// @ts-expect-error
	expect(unannotated({ at: new Date(0) })).toBeDefined();
});

test("the leaf return type rejects what æ throws on", () => {
	// @ts-expect-error
	const [toNull] = createHaesh({ leaf: (_value: Date) => null });
	expect(() => toNull({ at: new Date(0) })).toThrow(TypeError);
	// @ts-expect-error
	const [toRecord] = createHaesh({ leaf: (value: Date) => ({ time: value.getTime() }) });
	expect(() => toRecord({ at: new Date(0) })).toThrow(TypeError);
});

test("a throwing leaf propagates and leaves no state behind", () => {
	let state: State | undefined;
	const refused = new Error("refused");
	const [æ] = createHaesh({
		leaf: (_value: Date | Function) => {
			throw refused;
		},
		ref: (s) => (state = s),
	});
	expect(() => æ({ a: { b: "x" }, c: new Date(0) })).toThrow(refused);
	expect(state!.node_table.size).toBe(0);
	// @ts-expect-error
	expect(() => æ(new Date(0))).toThrow(TypeError);
});

test("the first child in sorted key order throws, with or without previous", () => {
	const first = new Error("first");
	const second = new Error("second");
	const [æ] = createHaesh({
		leaf: (value: Date | Function) => {
			throw value instanceof Date ? first : second;
		},
	});
	const a = new Date(0);
	const b = () => 1;
	const previousBoth = æ({ a: "x", b: "x" });
	const previousB = æ({ b: "x" });
	for (const previous of [undefined, previousBoth, previousB]) {
		expect(() => æ({ a, b }, previous)).toThrow(first);
		expect(() => æ({ b, a }, previous)).toThrow(first);
	}
});

test("previous: a symbol throws before the next child is walked", () => {
	const [æ] = createHaesh();
	const symbol = Symbol("s") as any;
	for (const previous of [undefined, æ({ a: "x", b: "x" })]) {
		expect(() => æ({ a: symbol, b: new Date(0) } as any, previous)).toThrow("haesh cannot hash symbol");
		expect(() => æ({ b: new Date(0), a: symbol } as any, previous)).toThrow("haesh cannot hash symbol");
	}
	expect(() => æ([symbol, new Date(0)] as any, æ(["x", "x"]))).toThrow("haesh cannot hash symbol");
});

test("æ throws when a leaf hook or a getter calls it during a walk", () => {
	let state: State | undefined;
	const [æ] = createHaesh({
		leaf: (value: Date | Function) => {
			æ({ inner: 1 });
			return value;
		},
		ref: (s) => (state = s),
	});
	expect(() => æ({ a: "x", d: new Date(1) })).toThrow(TypeError);
	const input = {
		get a() {
			return æ({ inner: 1 });
		},
	};
	expect(() => æ(input)).toThrow(TypeError);
	expect(state!.node_table.size).toBe(0);
	expect(state!.leaf_key_Map.size).toBe(0);
	expect(æ({ inner: 1 })).toEqual({ inner: 1 });
});

test("destroy throws when a leaf hook or a getter calls it during a walk", () => {
	let state: State | undefined;
	const [æ, destroy] = createHaesh({
		leaf: (value: Date | Function) => {
			destroy();
			return value;
		},
		ref: (s) => (state = s),
	});
	const held = æ({ x: 1 });
	expect(() => æ({ a: { x: 1 }, d: new Date(1), c: { y: 1 } })).toThrow(TypeError);
	const input = {
		a: { x: 1 },
		get b() {
			destroy();
			return 2;
		},
		c: { y: 1 },
	};
	expect(() => æ(input)).toThrow(TypeError);
	expect(state!.node_table.size).toBe(1);
	expect(state!.leaf_key_Map.size).toBe(0);
	expect(æ({ x: 1 })).toBe(held);
});

test("a stack overflow during a walk leaves no state behind", () => {
	let state: State | undefined;
	const [æ] = createHaesh({
		leaf: (value: Date | Function) => (value instanceof Date ? value.getTime() : value),
		ref: (s) => (state = s),
	});
	let input: ObjectValue<Date> = {};
	for (let level = 0; level < 200_000; level++) input = { a: { at: new Date(level), level }, b: input };
	function walkAt(depth: number): unknown {
		return depth === 0 ? æ(input) : walkAt(depth - 1);
	}
	for (let depth = 0; depth < 16; depth++) {
		expect(() => walkAt(depth)).toThrow(RangeError);
		expect(state!.node_table.size).toBe(0);
		expect(state!.leaf_key_Map.size).toBe(0);
	}
});

test("an engine error between two state writes leaves no state behind", () => {
	let state: State | undefined;
	const [æ] = createHaesh({
		leaf: (value: Date | Function) => (value instanceof Date ? value.getTime() : value),
		ref: (s) => (state = s),
	});
	const set = WeakMap.prototype.set;
	WeakMap.prototype.set = function (this: WeakMap<WeakKey, unknown>, key: WeakKey, value: unknown) {
		if (typeof value === "object" && value !== null && "hash" in value) throw new RangeError("injected");
		return set.call(this, key, value);
	};
	try {
		expect(() => æ({ a: { at: new Date(1) }, b: [1] })).toThrow(RangeError);
	} finally {
		WeakMap.prototype.set = set;
	}
	expect(state!.node_table.size).toBe(0);
	expect(state!.leaf_key_Map.size).toBe(0);
});

function longestChain(state: State): number {
	let longest = 0;
	for (const head of state.node_table.values()) {
		let length = 0;
		for (let entry: TableEntry | undefined = head; entry !== undefined; entry = entry.next) length++;
		longest = Math.max(longest, length);
	}
	return longest;
}

function modularInverse(odd: number): number {
	let x = odd;
	for (let i = 0; i < 5; i++) x = Math.imul(x, 2 - Math.imul(odd, x));
	return x;
}

function unscramble(target: number): number {
	return Math.imul((target >>> 15) | (target << 17), modularInverse(0xcc9e2d51));
}

function pinnedHaesh(random: number) {
	const original = Math.random;
	Math.random = () => random;
	let state: State | undefined;
	try {
		const [æ] = createHaesh({ ref: (s) => (state = s) });
		return { æ, state: state! };
	} finally {
		Math.random = original;
	}
}

function expectCollidesOnlyUnderPinnedSeed(inputs: object[]) {
	const pinned = pinnedHaesh(0.25);
	const kept = inputs.map((input) => pinned.æ(input as ObjectValue));
	expect(new Set(kept).size).toBe(inputs.length);
	expect(longestChain(pinned.state)).toBeGreaterThanOrEqual(inputs.length / 2);
	const other = pinnedHaesh(0.1);
	const otherKept = inputs.map((input) => other.æ(input as ObjectValue));
	expect(new Set(otherKept).size).toBe(inputs.length);
	expect(longestChain(other.state)).toBeLessThanOrEqual(8);
}

function family<T>(bits: number, first: T, second: T): T[][] {
	return Array.from({ length: 1 << bits }, (_, mask) =>
		Array.from({ length: bits }, (_, bit) => ((mask >> bit) & 1 ? second : first))
	);
}

function floatWithFold(k: number): number {
	const words = new Uint32Array(2);
	words[1] = 0x3ff00000 + k;
	words[0] = words[1] ^ 0x12345678;
	return new Float64Array(words.buffer)[0];
}

test("crafted strings and numbers do not collide across seeds", () => {
	const lanes = "abcdefghijklmnop";
	const families: object[][] = [
		family(10, "abcd", "a\u8062c\u8065").map((parts) => ({ text: parts.join("") })),
		family(7, "abcd", "a\u8062c\u8065").map((parts) => ({ text: parts.join("") })),
		family(10, lanes, "a\u8062cdefghi\u806bklmnop").map((parts) => ({ text: parts.join("") })),
		Array.from({ length: 1024 }, (_, k) => ({ n: floatWithFold(k) })),
	];
	for (let round = 0; round < 8; round++) {
		for (const inputs of families) {
			let state: State | undefined;
			const [æ] = createHaesh({ ref: (s) => (state = s) });
			const kept = inputs.map((input) => æ(input as ObjectValue));
			expect(new Set(kept).size).toBe(inputs.length);
			expect(longestChain(state!)).toBeLessThanOrEqual(8);
		}
	}
});

test("arrays crafted against a pinned seed collide under it and not under another seed", () => {
	const numberFor = (word: number) => Math.imul(unscramble(word), modularInverse(0x9e3779b1)) ^ 0x40000000;
	expectCollidesOnlyUnderPinnedSeed(
		family(10, [numberFor(7), numberFor(11)], [numberFor(7 ^ 0x80008000), numberFor(11 ^ 0x80000000)]).map((parts) =>
			parts.flat()
		)
	);
});

test("numbers crafted against two node ids collide in arrays under the pinned seed and not under another seed", () => {
	const { æ, state } = pinnedHaesh(0.25);
	const nodes = [æ({ id: 1 }), æ({ id: 2 })];
	const words = nodes.map((node) => {
		const scrambled = Math.imul(state.node_entry_Map.get(node)!.id, 0xcc9e2d51);
		return (scrambled << 15) | (scrambled >>> 17);
	});
	const numberFor = (word: number) => Math.imul(unscramble(word), modularInverse(0x9e3779b1)) ^ 0x40000000;
	const numbers = [numberFor(words[0] ^ 0x80008000), numberFor(words[1] ^ 0x80000000)];
	const inputs = family(10, nodes as unknown[], numbers).map((parts) => parts.flat() as object);
	const kept = inputs.map((input) => æ(input as ObjectValue));
	expect(new Set(kept).size).toBe(inputs.length);
	expect(longestChain(state)).toBeGreaterThanOrEqual(inputs.length / 2);
	const other = pinnedHaesh(0.1);
	const otherKept = inputs.map((input) => other.æ(input as ObjectValue));
	expect(new Set(otherKept).size).toBe(inputs.length);
	expect(longestChain(other.state)).toBeLessThanOrEqual(8);
});

test("long strings with the same prefix, middle and suffix keep distinct hashes", () => {
	let state: State | undefined;
	const [æ] = createHaesh({ ref: (s) => (state = s) });
	const inputs = Array.from({ length: 256 }, (_, i) => "x".repeat(256) + String(i).padEnd(4096, "y"));
	const nodes = inputs.map((text) => æ({ text }));
	expect(new Set(nodes).size).toBe(inputs.length);
	expect(longestChain(state!)).toBeLessThanOrEqual(8);
	for (const [i, text] of inputs.entries()) expect(æ({ text })).toBe(nodes[i]);
});

test("an equal long string built twice returns the node of the first, also after another string took its cache slot", () => {
	const [æ] = createHaesh();
	const build = (change?: number) =>
		Array.from({ length: 4096 }, (_, i) => (i === change ? "b" : "a")).join("");
	const first = æ({ text: build() });
	expect(æ({ text: build() })).toBe(first);
	const sameSamples = æ({ text: build(100) });
	expect(sameSamples).not.toBe(first);
	expect(æ({ text: build() })).toBe(first);
});

test("a large set of distinct timestamps keeps the hash chains short", () => {
	let state: State | undefined;
	const [æ] = createHaesh({ ref: (s) => (state = s) });
	const base = Date.UTC(2026, 0, 1);
	const inputs = Array.from({ length: 40000 }, (_, i) => ({ createdAt: new Date(base + i * 1000).toISOString() }));
	const kept = inputs.map((input) => æ(input));
	expect(new Set(kept).size).toBe(40000);
	expect(longestChain(state!)).toBeLessThanOrEqual(8);
});

test("a __proto__ key stays an own property", () => {
	const [æ] = createHaesh({ freeze: true });
	const text = '{"__proto__":{"a":1}}';
	const node = æ(JSON.parse(text)) as any;
	expect(Object.keys(node)).toEqual(["__proto__"]);
	expect(Object.getOwnPropertyDescriptor(node, "__proto__")?.value).toBe(æ({ a: 1 }));
	expect(Object.getPrototypeOf(node)).toBe(Object.prototype);
	expect(Object.isFrozen(node)).toBe(true);
	expect(æ(node)).toBe(node);
	expect(æ(JSON.parse(text))).toBe(node);
});

function sizes(state: State) {
	return { nodes: state.node_table.size, keys: state.leaf_key_Map.size };
}

test("previous: an equal fresh tree returns previous and writes no state", () => {
	let state: State | undefined;
	const [æ] = createHaesh({ ref: (s) => (state = s) });
	const tree = () => ({ a: { b: [1, "x", { c: null }] }, d: "y", e: undefined, n: NaN, z: -0 });
	const previous = æ(tree());
	const before = sizes(state!);
	expect(æ(tree(), previous)).toBe(previous);
	expect(sizes(state!)).toEqual(before);
	expect(æ([1, [2, "s"]], æ([1, [2, "s"]]))).toBe(æ([1, [2, "s"]]));
});

test("previous: a changed leaf reuses the unchanged subtrees", () => {
	const [æ] = createHaesh();
	const previous = æ({ keep: { deep: [1, 2] }, change: { v: 1 } });
	const next = æ({ keep: { deep: [1, 2] }, change: { v: 2 } }, previous);
	expect(next).not.toBe(previous);
	expect(next.keep).toBe(previous.keep);
	expect(next).toBe(æ({ keep: { deep: [1, 2] }, change: { v: 2 } }));
	expect(æ([{ a: 1 }, { b: 2 }, 3], æ([{ a: 1 }, { b: 1 }]))).toBe(æ([{ a: 1 }, { b: 2 }, 3]));
});

test("previous: shape mismatches match the unhinted result", () => {
	const [æ] = createHaesh();
	const cases: Array<[any, any]> = [
		[{ a: undefined }, {}],
		[{}, { a: undefined }],
		[{ a: 1, b: 2 }, { a: 1 }],
		[{ a: 1 }, { b: 1 }],
		[{ a: 1 }, [1]],
		[[1], { 0: 1 }],
		[[1, 2], [1]],
		[{ x: 0 }, { x: -0 }],
		[{ x: NaN }, { x: NaN }],
		[{ x: 1 }, { x: 1n }],
		[{ x: null }, { x: undefined }],
		[{ toString: Object.prototype.toString }, { a: 1 }],
		[{ a: { b: 1 } }, { a: [1] }],
	];
	for (const [value, other] of cases) {
		const previous = æ(other);
		expect(æ(structuredCloneLike(value), previous)).toBe(æ(structuredCloneLike(value)));
	}
});

function structuredCloneLike<T>(value: T): T {
	if (Array.isArray(value)) return value.map(structuredCloneLike) as T;
	if (value !== null && typeof value === "object") {
		const copy: Record<string, unknown> = {};
		for (const key of Object.keys(value)) copy[key] = structuredCloneLike((value as Record<string, unknown>)[key]);
		return copy as T;
	}
	return value;
}

test("previous: values that are not canonical in this instance are ignored", () => {
	let state: State | undefined;
	const [æ, destroy] = createHaesh({ ref: (s) => (state = s) });
	const [other] = createHaesh();
	expect(æ({ a: 1 }, { a: 1 })).toBe(æ({ a: 1 }));
	expect(æ({ a: 2 }, other({ a: 2 }))).toBe(æ({ a: 2 }));
	expect(æ({ a: 3 }, 0)).toBe(æ({ a: 3 }));
	expect([{ a: 4 }, { a: 4 }].map(æ as (value: object, index: number) => unknown)[1]).toBe(æ({ a: 4 }));
	const stale = æ({ a: 5 });
	destroy();
	const fresh = æ({ a: 5 }, stale);
	expect(fresh).not.toBe(stale);
	expect(state!.node_table.size).toBe(1);
});

test("previous: by-value leaves go through the leaf hook", () => {
	const [æ] = createHaesh({ leaf: (value: Date | Function) => (value instanceof Date ? value.valueOf() : value) });
	const fn = () => 1;
	const previous = æ({ at: new Date(0), fn });
	expect(æ({ at: new Date(0), fn }, previous)).toBe(previous);
	const moved = previous.at as Date;
	expect(æ({ at: new Date(1), fn }, previous)).toBe(æ({ at: new Date(1), fn }));
	expect(æ({ at: new Date(0), fn: () => 1 }, previous)).not.toBe(previous);
	expect(moved.valueOf()).toBe(0);
});

test("previous: freeze and unordered keep their guarantees", () => {
	const [frozen] = createHaesh({ freeze: true });
	const previous = frozen({ a: [1, { b: 2 }] });
	const next = frozen({ a: [1, { b: 3 }] }, previous);
	expect(Object.isFrozen(next)).toBe(true);
	expect(Object.isFrozen(next.a)).toBe(true);
	expect(frozen({ a: [1, { b: 2 }] }, previous)).toBe(previous);

	const [sorted, , unordered] = createHaesh();
	const set = sorted(unordered([1, 2, 3]));
	expect(sorted(unordered([3, 2, 1]), set)).toBe(set);
	expect(sorted(unordered([1, 2, 3]), set)).toBe(set);
	expect(sorted(unordered([3, 2, 4]), set)).toBe(sorted(unordered([4, 3, 2])));
	expect(sorted([1, 2, 3], set)).toBe(sorted([1, 2, 3]));
	expect(sorted([1, 2, 3], set)).not.toBe(set);
});

test("previous: a throw leaves no state behind and a getter cannot re-enter", () => {
	let state: State | undefined;
	const refused = new Error("refused");
	const [æ] = createHaesh({
		leaf: (value: Date | Function) => {
			if (value instanceof Date) throw refused;
			return value;
		},
		ref: (s) => (state = s),
	});
	const previous = æ({ a: { b: "x" } });
	const before = sizes(state!);
	expect(() => æ({ a: { b: "y", c: [new Date(0)] } }, previous)).toThrow(refused);
	expect(() => æ({ a: { b: Symbol("s") } } as any, previous)).toThrow(TypeError);
	const input = {
		get a() {
			return æ({ inner: 1 });
		},
	};
	expect(() => æ(input, previous)).toThrow(TypeError);
	expect(sizes(state!)).toEqual(before);
	expect(æ({ a: { b: "x" } }, previous)).toBe(previous);
});

test("previous: a __proto__ key stays an own property", () => {
	const [æ] = createHaesh({ freeze: true });
	const text = (a: number) => `{"__proto__":{"a":${a}},"b":1}`;
	const previous = æ(JSON.parse(text(1)));
	const next = æ(JSON.parse(text(2)), previous) as any;
	expect(Object.keys(next)).toEqual(["__proto__", "b"]);
	expect(Object.getPrototypeOf(next)).toBe(Object.prototype);
	expect(next).toBe(æ(JSON.parse(text(2))));
	expect(æ(JSON.parse(text(1)), previous)).toBe(previous);
});

test("previous: a getter that mutates previous does not change the result", () => {
	const [æ] = createHaesh();
	const record = æ({ a: 1, b: 1 }) as Record<string, number>;
	const next = æ(
		{
			a: 1,
			get b() {
				record.a = 2;
				return 2;
			},
		},
		record
	);
	expect(next).toEqual({ a: 1, b: 2 });
	expect(next).toBe(æ({ a: 1, b: 2 }));

	const wide = æ({ a: 1, b: 1, c: 1 }) as Record<string, number>;
	const narrow = æ(
		{
			a: 1,
			get b() {
				wide.a = 2;
				return 1;
			},
		},
		wide
	);
	expect(narrow).toEqual({ a: 1, b: 1 });

	const tuple = æ([1, 1]) as number[];
	const input = [1];
	Object.defineProperty(input, 1, {
		enumerable: true,
		get() {
			tuple[0] = 2;
			return 2;
		},
	});
	const item = æ(input, tuple);
	expect(item).toEqual([1, 2]);
	expect(item).toBe(æ([1, 2]));
});

test("previous: unordered results do not depend on the hint", () => {
	const [æ, , u] = createHaesh({ freeze: true });
	const zeros = æ(u([0, -0]));
	expect(æ(u([-0, 0]), zeros)).toBe(zeros);
	expect(æ(u([-0, 0]))).toBe(zeros);
	const three = æ(u([-0, 0, 1]));
	expect(æ(u([0, -0, 1]), three)).toBe(three);
	const set = æ(u([1, 2, 3]));
	expect(æ(u([3, 1, 2]), set)).toBe(set);
	expect(æ(u([4, 2, 1]), set)).toBe(æ(u([1, 2, 4])));
	expect(æ(u([1, 2, 3, 4]), set)).toBe(æ(u([4, 3, 2, 1])));
	const nested = æ({ x: u([u([1, 2]), u([3, NaN])]) });
	expect(æ({ x: u([u([NaN, 3]), u([2, 1])]) }, nested)).toBe(nested);
	const records = æ(u([{ a: u([2, 1]) }, { b: 1 }]));
	expect(æ(u([{ b: 1 }, { a: u([1, 2]) }]), records)).toBe(records);
	expect(æ(u([1, 1, 2]), æ(u([1, 2, 2])))).toBe(æ(u([2, 1, 1])));
	expect(æ(u([1, 1, 2]))).not.toBe(æ(u([1, 2, 2])));
	expect(æ(u([1, 2]), æ({ 0: 1, 1: 2 }))).toBe(æ(u([2, 1])));
	expect(æ({ 0: 1, 1: 2 }, æ(u([1, 2]))) as unknown).not.toBe(æ(u([1, 2])));

	const pool: unknown[] = [0, -0, NaN, 1, "1", 1n, null, undefined, true, [1, 0], { k: [-0, 0] }];
	let random = 7;
	const shuffled = (items: unknown[]) =>
		items
			.map((item) => {
				random = (Math.imul(random, 1103515245) + 12345) | 0;
				return [random, item] as const;
			})
			.sort((a, b) => a[0] - b[0])
			.map(([, item]) => item);
	for (let round = 0; round < 300; round++) {
		const items = shuffled(pool).slice(0, 1 + (round % pool.length));
		const hint = æ(u(shuffled(items) as ObjectValue[]));
		expect(æ(u(shuffled(items) as ObjectValue[]), hint)).toBe(æ(u(items.slice() as ObjectValue[])));
	}
});
