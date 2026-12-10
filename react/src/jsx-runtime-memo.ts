// Approach E: automatic JSX runtime that canonicalizes props AND auto-memoizes
// plain function components. Wire via `jsxImportSource: "vite-plugin-haesh/memo"`.
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from "react/jsx-runtime";
import { memo } from "react";
import { __haeshPropsEqual } from "./runtime.ts";
import { canonicalizeProps } from "./jsx-shared.ts";

export { Fragment };

// Per-component cache: a fresh memo wrapper per jsx() call would change the
// element type identity every render and remount the subtree.
const memoCache = new WeakMap<Function, unknown>();

export function autoMemo(type: unknown): unknown {
	if (typeof type !== "function") return type; // host tags, Fragment, memo/forwardRef exotic objects
	if ((type as { $$typeof?: symbol }).$$typeof !== undefined) return type;
	const proto = (type as { prototype?: { isReactComponent?: unknown } }).prototype;
	if (proto && proto.isReactComponent) return type; // class component — leave unchanged
	let m = memoCache.get(type as Function);
	if (m === undefined) {
		m = memo(type as React.FC, __haeshPropsEqual);
		memoCache.set(type as Function, m);
	}
	return m;
}

export function jsx(type: any, props: any, key?: any): any {
	return reactJsx(autoMemo(type) as any, canonicalizeProps(props), key);
}

export function jsxs(type: any, props: any, key?: any): any {
	return reactJsxs(autoMemo(type) as any, canonicalizeProps(props), key);
}
