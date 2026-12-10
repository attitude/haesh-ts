import { describe, expect, test } from "bun:test";
import {
	isComponentName,
	isDepsHookCall,
	isFileOptedOut,
	isFunctionOptedOut,
	isPrimitiveLiteral,
	type LiteralKind,
} from "../src/index.ts";

describe("isComponentName", () => {
	test("uppercase first letter only", () => {
		expect(isComponentName("App")).toBe(true);
		expect(isComponentName("app")).toBe(false);
		expect(isComponentName("_App")).toBe(false);
	});
});

describe("isFunctionOptedOut", () => {
	test("checks the first directive only", () => {
		expect(isFunctionOptedOut(["use no haesh"])).toBe(true);
		expect(isFunctionOptedOut(["use strict", "use no haesh"])).toBe(false);
		expect(isFunctionOptedOut([])).toBe(false);
	});
});

describe("isFileOptedOut", () => {
	test("checks any directive", () => {
		expect(isFileOptedOut(["use strict", "use no haesh"])).toBe(true);
		expect(isFileOptedOut([])).toBe(false);
	});
});

describe("isPrimitiveLiteral", () => {
	test.each<[LiteralKind | null, boolean]>([
		["string", true],
		["number", true],
		["boolean", true],
		["null", true],
		["bigint", true],
		["regexp", false],
		[null, false],
	])("%s -> %s", (kind, expected) => {
		expect(isPrimitiveLiteral(kind)).toBe(expected);
	});
});

describe("isDepsHookCall", () => {
	test("identifier callee", () => {
		expect(isDepsHookCall({ type: "identifier", name: "useEffect" })).toBe(true);
		expect(isDepsHookCall({ type: "identifier", name: "useState" })).toBe(false);
	});

	test("member callee", () => {
		const member = { type: "member", computed: false, objectName: "React", propertyName: "useMemo" } as const;
		expect(isDepsHookCall(member)).toBe(true);
		expect(isDepsHookCall({ ...member, computed: true })).toBe(false);
		expect(isDepsHookCall({ ...member, objectName: "Other" })).toBe(false);
		expect(isDepsHookCall({ ...member, propertyName: null })).toBe(false);
	});

	test("other callee", () => {
		expect(isDepsHookCall({ type: "other" })).toBe(false);
	});
});
