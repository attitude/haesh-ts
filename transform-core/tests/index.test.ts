import { describe, expect, test } from "bun:test";
import {
	isCanonHelperCall,
	isComponentName,
	isDepsHookCall,
	isOptedOut,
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

describe("isOptedOut", () => {
	test("checks every directive", () => {
		expect(isOptedOut(["use no haesh"])).toBe(true);
		expect(isOptedOut(["use strict", "use no haesh"])).toBe(true);
		expect(isOptedOut(["use strict"])).toBe(false);
		expect(isOptedOut([])).toBe(false);
	});
});

describe("isCanonHelperCall", () => {
	test("identifier __haeshCanon only", () => {
		expect(isCanonHelperCall({ type: "identifier", name: "__haeshCanon" })).toBe(true);
		expect(isCanonHelperCall({ type: "identifier", name: "__haeshMemo" })).toBe(false);
		expect(isCanonHelperCall({ type: "member", computed: false, objectName: "x", propertyName: "__haeshCanon" })).toBe(false);
		expect(isCanonHelperCall({ type: "other" })).toBe(false);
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
