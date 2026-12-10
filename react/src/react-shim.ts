// Approach C′ ("runtime-deps"): a react shim for Vite resolve.alias that
// canonicalizes hook dependency arrays at runtime — no Babel involved.
// Explicit named exports below take precedence over `export *`.
import * as React from "react";
import { __haeshCanon } from "./runtime.ts";

// @ts-ignore TS2498 — @types/react uses `export =`; runtime ESM handles `export *` fine
export * from "react";
export default React;

/** Copy-on-write canonicalization of a deps array. React only Object.is-compares
 * elements, so we avoid allocating unless an element actually changed. */
function canonDeps<D extends React.DependencyList | undefined>(deps: D): D {
	if (deps === undefined) return deps;
	let clone: unknown[] | null = null;
	for (let i = 0; i < deps.length; i++) {
		const canon = __haeshCanon(deps[i]);
		if (canon !== deps[i]) {
			if (clone === null) clone = deps.slice();
			clone[i] = canon;
		}
	}
	return (clone as unknown as D) ?? deps;
}

// Wrappers are unconditional plain calls so the Rules of Hooks hold.

export const useCallback: typeof React.useCallback = (callback, deps) =>
	React.useCallback(callback, canonDeps(deps));

export const useMemo: typeof React.useMemo = (factory, deps) =>
	React.useMemo(factory, canonDeps(deps));

export const useEffect: typeof React.useEffect = (effect, deps) =>
	React.useEffect(effect, canonDeps(deps));

export const useLayoutEffect: typeof React.useLayoutEffect = (effect, deps) =>
	React.useLayoutEffect(effect, canonDeps(deps));

export const useInsertionEffect: typeof React.useInsertionEffect = (effect, deps) =>
	React.useInsertionEffect(effect, canonDeps(deps));

export const useImperativeHandle: typeof React.useImperativeHandle = (ref, init, deps) =>
	React.useImperativeHandle(ref, init, canonDeps(deps));
