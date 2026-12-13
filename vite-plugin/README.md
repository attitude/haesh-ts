# vite-plugin-haesh

A Vite plugin that auto-memoizes React components using [haesh](../README.md) structural sharing — `React.memo` for every component, without writing `React.memo` or worrying about referentially-unstable props.

## Usage

Install `haesh-react` in your app too. It is a peer dependency: the plugin adds `haesh-react/*` imports to your source files.

```ts
// vite.config.ts
import react from "@vitejs/plugin-react";
import haesh from "vite-plugin-haesh";

export default {
	plugins: [haesh(), react()],
};
```

```ts
haesh({
	// Bundle of flags; explicit flags below override it. One of:
	// "inject" (all build-time), "runtime" (config-only),
	// "hybrid" (winner — see APPROACHES.md), "runtime-hybrid" (hybrid, no Babel)
	preset: undefined,
	// Approach A: wrap every function component in React.memo(C, __haeshPropsEqual)
	memo: true, // default
	// Approach B: wrap inline object/array literals in JSX props with a safe
	// canonicalizer, so fresh literals become reference-stable across renders
	canonicalizeJsxProps: true, // default
	// Approach C: canonicalize hook dependency-array elements, making
	// useCallback/useMemo results (and effect firings) structurally stable
	canonicalizeHookDeps: false, // default
	include: /\.[jt]sx$/, // default
	exclude: /node_modules/, // default
});
```

The full catalog — including the JSX-runtime approaches (`jsxImportSource: "haesh-react"` or `"haesh-react/memo"`), the Babel-free `react` alias shim (`haesh-react/react`), `useHaeshState` (`haesh-react/hooks`), `"use no haesh"` directives, measured overhead, and the judged winner — is in [APPROACHES.md](./APPROACHES.md).

## The two original ideas

### 1. "Inject": `React.memo` with a haesh props comparator

Every function component gets wrapped:

```tsx
export function App(props) { return <div/>; }
export const Button = (props) => <button/>;
// becomes
export function App(props) { return <div/>; }
App = __haeshMemo(App);
export const Button = __haeshMemo((props) => <button/>);
Button.displayName ??= "Button";
```

`__haeshMemo` is `React.memo(Component, __haeshPropsEqual)`. The comparator walks props shallowly: `Object.is` first, and where that fails on plain objects/arrays it compares canonical references — `æ(prev.x) === æ(next.x)`. Structurally-equal-but-fresh props (`style={{...}}`, `items={data.map(...)}`) no longer defeat memoization.

Safety decisions:

- **Functions match by reference, never by source.** haesh matches functions by instance only, because two closures with the same source can capture different values — treating them as equal would skip renders that must happen (stale-closure bugs). The runtime uses `createHaesh()`, so an inline `onClick={() => ...}` re-renders exactly like vanilla `React.memo` would.
- **Unhashable values mean "not equal".** haesh throws on React elements (`children`), class instances, and objects or arrays that contain a symbol. The comparator catches the error and re-renders. A symbol prop is a primitive, so the comparator compares it with `Object.is` and does not call haesh. Same-reference values still short-circuit via `Object.is`, so canonical or hoisted children keep memoizing.

### 2. "Brute force": React Compiler behavior without the analysis

The full idea — memoize every value, callback, and JSX expression like React Compiler does, but replace its dependency analysis with haesh — does **not** survive contact with closures:

- **Callbacks cannot be memoized without dependency analysis.** A fresh closure per render is only replaceable by a cached one if its captured values are unchanged — that is exactly what React Compiler's analysis proves. haesh can only see the function's source (identical every render) or its identity (fresh every render); neither tells you whether the captured values changed. Source-matching resurrects stale closures; identity-matching memoizes nothing. There is no analysis-free middle.
- **JSX elements can't be hashed.** Elements carry a symbol `$$typeof` and function types; canonicalizing element trees would also fight React's own reconciliation.

What *does* survive is the data kernel: **inline object/array literals in JSX props are pure data at the point of use**, and canonicalizing them is safe regardless of where their leaves came from:

```tsx
<Box style={{ padding: 8 }} coords={[x, y]} />
// becomes
<Box style={__haeshCanon({ padding: 8 })} coords={__haeshCanon([x, y])} />
```

`__haeshCanon` returns the canonical reference when the value is hashable and the input unchanged otherwise (never throws). Fresh literals with equal contents become `===` across renders — which is what makes approach 1's comparator (and any downstream `useMemo`/`useEffect` deps and hand-written `React.memo`) actually hit.

The two approaches compose: canonicalized literals make the memo comparator's job cheap (reference hits instead of structural walks).

## What the transform touches

- Top-level function components: `function App`, `export function App`, `export default function`, `const App = () => ...`, `export const App = ...` — capitalized name, body contains JSX, not async/generator.
- Already-wrapped components (`memo(...)`, `forwardRef(...)`, any HOC call) are left alone.
- Object/array literals in JSX attributes, except `key` and `ref`.

## Limitations

- A function declaration stays hoisted and is memoized by `App = __haeshMemo(App)` right after it, so module code that runs before the declaration gets the component without memo.
- Components created by HOCs or non-standard shapes are not wrapped; neither is `export default () => <div/>` (anonymous arrow default export — give it a name).
- `React.memo` with a custom comparator means React consults `__haeshPropsEqual` on every parent re-render; for components whose props genuinely change every render this is overhead without benefit (measure — the comparator costs roughly a deep-equal on changed keys, ~µs scale).
- One shared haesh instance for the whole app: canonical values live as long as anything references them (WeakRef-backed, GC-reclaimed).
