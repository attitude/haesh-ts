# haesh-react

Bundler-agnostic React runtime for [haesh](../README.md) structural sharing. No build-tool code here — every entry point is plain TypeScript/ESM that any bundler (Vite, Metro, webpack) can wire up. haesh matches functions by instance.

## Entry points

| Import | What it is |
| --- | --- |
| `haesh-react` / `haesh-react/runtime` | `__haeshCanon`, `__haeshPropsEqual`, `__haeshMemo` |
| `haesh-react/jsx-runtime` (+ `/jsx-dev-runtime`) | automatic JSX runtime that canonicalizes props |
| `haesh-react/memo/jsx-runtime` (+ dev) | same, plus auto-memoizes plain function components |
| `haesh-react/hooks` | `useHaeshState` — canonicalizing `useState` |
| `haesh-react/react` | `react` shim that canonicalizes hook dependency arrays (for bundler aliasing) |

## React Native / Metro

Hybrid setup — the memo JSX runtime handles components and props, the Babel plugin canonicalizes hook dependency arrays:

```js
// babel.config.js
module.exports = {
	presets: [
		["module:@react-native/babel-preset", {
			jsxRuntime: "automatic",
			jsxImportSource: "haesh-react/memo",
		}],
	],
	plugins: [
		["babel-plugin-haesh", {
			memo: false,
			canonicalizeJsxProps: false,
			canonicalizeHookDeps: true,
		}],
	],
};
```

### Hermes notes

1. haesh matches functions by instance, so it never reads function source, which Hermes strips (bytecode-compiled functions stringify as `{ [bytecode] }`).
2. haesh core requires `WeakRef` and `FinalizationRegistry` — present in recent Hermes/React Native. Re-run the core GC test under Hermes before trusting on-device memory behavior.
3. Inline RN styles are the sweet spot for canonicalization: `style={[styles.a, { opacity }]}` builds a fresh array + object every render; canonicalized, they collapse to stable references and memoized children stop re-rendering.
