import { createHaesh } from "haesh";
import { memo } from "react";

const [æ] = createHaesh({ functions: "identity" });

/** Canonicalize plain data; pass anything unhashable through unchanged. */
export function __haeshCanon<T>(value: T): T {
	if (value === null || typeof value !== "object") return value;
	try {
		return æ(value as any) as T;
	} catch {
		return value;
	}
}

export function __haeshPropsEqual(
	prev: Record<string, unknown>,
	next: Record<string, unknown>
): boolean {
	if (prev === next) return true;
	const keys = Object.keys(prev);
	if (keys.length !== Object.keys(next).length) return false;
	for (const key of keys) {
		const a = prev[key];
		const b = next[key];
		if (b === undefined && !(key in next)) return false; // key sets differ
		if (Object.is(a, b)) continue;
		if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
		try {
			if (æ(a as any) !== æ(b as any)) return false;
		} catch {
			return false; // unhashable (React elements, class instances) — re-render
		}
	}
	return true;
}

const REACT_MEMO = Symbol.for("react.memo");

export function __haeshMemo<T>(Component: T): T {
	if (
		typeof Component !== "function" ||
		(Component as { $$typeof?: symbol }).$$typeof === REACT_MEMO
	) {
		return Component;
	}
	return memo(Component as React.FC, __haeshPropsEqual) as unknown as T;
}
