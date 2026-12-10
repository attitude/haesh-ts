import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { __haeshCanon, __haeshMemo, __haeshPropsEqual } from "../src/runtime.ts";

describe("__haeshPropsEqual", () => {
	test("1. fresh but structurally equal => true", () => {
		expect(__haeshPropsEqual({ a: 1, list: [1, 2] }, { a: 1, list: [1, 2] })).toBe(true);
	});

	test("2. different values / extra keys => false", () => {
		expect(__haeshPropsEqual({ a: 1 }, { a: 2 })).toBe(false);
		expect(__haeshPropsEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
		expect(__haeshPropsEqual({ list: [1, 2] }, { list: [1, 3] })).toBe(false);
		// same key count, different key sets, undefined values
		expect(__haeshPropsEqual({ a: undefined }, { b: undefined })).toBe(false);
		expect(__haeshPropsEqual({ a: undefined }, { a: undefined })).toBe(true);
	});

	test("3. functions: same ref => true; same-source different closures => false", () => {
		const fn = () => 1;
		expect(__haeshPropsEqual({ onClick: fn }, { onClick: fn })).toBe(true);

		const makeHandler = (n: number) => () => n;
		expect(
			__haeshPropsEqual({ onClick: makeHandler(1) }, { onClick: makeHandler(2) })
		).toBe(false);
	});

	test("4. React elements: fresh each side => false; same ref => true", () => {
		expect(
			__haeshPropsEqual({ child: createElement("div") }, { child: createElement("div") })
		).toBe(false);
		const el = createElement("div");
		expect(__haeshPropsEqual({ child: el }, { child: el })).toBe(true);
	});
});

describe("__haeshCanon", () => {
	test("5. canon dedupes plain data; passes unhashable/primitives through", () => {
		expect(__haeshCanon({ a: 1 })).toBe(__haeshCanon({ a: 1 }));

		const el = createElement("div");
		expect(__haeshCanon(el)).toBe(el); // unhashable — returned unchanged, no throw

		expect(__haeshCanon(42)).toBe(42);
		expect(__haeshCanon("x")).toBe("x");
		expect(__haeshCanon(null)).toBe(null);
	});
});

describe("__haeshMemo", () => {
	test("6. double-wrap returns the memo object unchanged", () => {
		const Comp = () => createElement("div");
		const once = __haeshMemo(Comp);
		const twice = __haeshMemo(once);
		expect(twice).toBe(once);
	});
});
