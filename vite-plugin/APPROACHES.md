# Auto-memoization approaches — catalog and judgment

Every approach below is implemented and independently toggleable; presets bundle the useful combinations. Nothing is deleted when a winner is picked — the options are the archive.

## The catalog

| # | approach | mechanism | option / entry point |
| --- | --- | --- | --- |
| A | memo-inject | Babel: wrap top-level function components in `React.memo(C, __haeshPropsEqual)` | `memo: true` |
| B | canon-literals | Babel: wrap object/array literals in JSX props with `__haeshCanon` | `canonicalizeJsxProps: true` |
| C | canon-hook-deps | Babel: wrap non-primitive elements of hook dependency arrays with `__haeshCanon` | `canonicalizeHookDeps: true` |
| D | jsx-canon | custom JSX runtime: canonicalize every props value at element creation | `jsxImportSource: "vite-plugin-haesh"` |
| E | jsx-auto-memo | D + wrap every function-component type in cached `__haeshMemo` at `jsx()` time | `jsxImportSource: "vite-plugin-haesh/memo"` |
| C′ | runtime-deps | `resolve.alias` shim for `react` that wraps the six deps-taking hooks, canonicalizing dep elements — C without Babel | alias `react` → `"vite-plugin-haesh/react"` |
| F | directives | `"use no haesh"` file- and component-level escape hatch for the Babel transforms | always on |
| H | state-canon | `useHaeshState`: canonical state values, structurally-equal `set` bails out | `import { useHaeshState } from "vite-plugin-haesh/hooks"` |

Presets: `inject` = A+B+C (all build-time), `runtime` = E (config-only), `hybrid` = E+C (the synthesis), `runtime-hybrid` = E+C′ (the synthesis with zero Babel — the plugin's `config()` wires both the jsxImportSource and the alias).

Considered, documented, not built:

- **Brute-force closure memoization** (hash callbacks like React Compiler memoizes them, minus the analysis) — unsound, proven empirically: haesh sees a function's source (identical every render) or identity (fresh every render); neither reveals whether captured values changed. Source-matching resurrected a stale closure in a real render test. C is the sound replacement: canonicalize `useCallback` deps and let React recreate the closure exactly when it must.
- **SWC/oxc port of the Babel transforms** — same semantics, faster builds; a variant, not a new approach.
- **Data-boundary canonicalization** — canonicalize at fetch/store/selector edges (e.g. a TanStack Query `select`, a Redux selector). Architecturally the cleanest place (stability at the source), but it is app integration, not a plugin transform. H is its React-local special case.
- **Pairing with React Compiler** — the compiler already solves callbacks and value memoization with real analysis; haesh would only add cross-instance structural sharing. If the compiler is available, use it and haesh becomes a data-layer tool, not a render-layer one.

### React Native (Metro/Hermes)

The approaches transfer to React Native cleanly — Metro's transformer *is* Babel, so the extraction below was the only prerequisite. Package layout: the bundler-agnostic runtime lives in **`haesh-react`** (comparator, jsx runtimes, hooks, react shim), the transforms in **`babel-plugin-haesh`**, and `vite-plugin-haesh` is thin Vite glue over both (its old subpaths re-export from `haesh-react`, so nothing breaks). On RN, the hybrid winner is two lines of `babel.config.js`: the preset's `jsxImportSource: "haesh-react/memo"` (E) plus `babel-plugin-haesh` with `canonicalizeHookDeps: true` (C). C′ is pointless on Metro — Babel is mandatory there, so the scoped transform wins outright.

Hermes specifics, both verified at the core level:

- **Identity mode is mandatory on Hermes.** Hermes strips function source — `fn.toString()` returns `{ [bytecode] }` — so source-mode hashing would collide most functions in the app. Core now throws on sourceless functions in source mode (this also catches `.bind()` results and native functions on every engine, a latent collision fixed by the same guard). The React runtime always uses identity mode and is unaffected.
- **Core requires `WeakRef` + `FinalizationRegistry`** — recent Hermes/RN only; re-run the core GC-reclamation test under Hermes before trusting on-device memory behavior. The economics favor RN otherwise: Fabric commits make skipped re-renders worth more, and the RN style idiom (`style={[styles.a, { opacity }]}`) is exactly the fresh-but-equal data haesh collapses. Hermes has no JIT, so re-derive the overhead table there before setting defaults.

### Build-pipeline note (what Vite actually gives you)

Vite's own transform is esbuild (rolldown/oxc in the rolldown-vite line), and esbuild exposes **no AST plugin API** — only options. So there are exactly two integration surfaces: esbuild *options* (`jsxImportSource` — how D/E hook in with zero parsing) and the Vite plugin `transform` hook, where the plugin must bring its own parser (we bring Babel for A/B/C/F). Two consequences:

- **A parser of our own is avoidable.** The `runtime-hybrid` preset (E+C′) reaches full hybrid coverage through config alone — esbuild compiles the JSX, the alias redirects `react`. No Babel, no SWC, no second parse.
- **When Babel is already there, use it.** Most real Vite React apps run `@vitejs/plugin-react` (Babel — it provides Fast Refresh), so a separate Babel pass is a second parse of every file. The A/B/C transforms now ship as a standalone **`babel-plugin-haesh`** (this plugin's `transform` is a thin wrapper over it): pass it into plugin-react's `babel.plugins` — or React Native's `babel.config.js` — for one parse with the same semantics. An SWC (`plugin-react-swc`) or oxc port remains the open follow-up.

## What the experiments established

- A works: memoized children skip re-renders on structurally-equal fresh props, still re-render on real changes (real-DOM render counters).
- B works standing alone: canonicalized literals make even vanilla `React.memo` (default shallow compare) hit.
- The full chain works (hybrid): canonical deps → `useCallback` returns a stable function → identity-mode props hashing hits → auto-memoized child skips. Callbacks become memoization-transparent without hashing closure internals.
- C′ reproduces the chain without Babel: the shim's `useCallback` stayed reference-stable across renders with a fresh-but-equal object dep (React's own `useCallback` in the same component did not — the control), the shim's `useEffect` stopped re-firing on structurally-equal deps, and the full E+C′ chain skipped the auto-memoized child.
- Safety invariant validated: a nested closure capturing a new value must trigger a re-render. It does — in identity mode. In source mode it did not (stale render), which is why identity mode is non-negotiable.
- E requires the memo cache: a fresh `memo()` wrapper per `jsx()` call would change element type identity and remount subtrees; the WeakMap keeps `<Child/>` type-stable and state survives re-renders.

## Measured overhead

(medians, Bun, Apple Silicon — `bun bench.jsx.ts`; typical props: two fresh data objects, a closure, a string child)

| operation | ns/op | vs plain `jsx()` |
| --- | --- | --- |
| react/jsx-runtime `jsx` | ~173 | 1x |
| D `jsx` (canon props) | ~395 | ~2.3x |
| E `jsx` (canon + cached memo type) | ~408 | ~2.4x |
| `__haeshPropsEqual`, equal props | ~149 | ~0.9x |

The comparator costs less than creating the element it compares — deciding "skip" is never the bottleneck. The per-element canon (~230 ns extra) is the real price of D/E, paid for every element created in a render.

The cost model: D/E pay at element creation (every element, every render of its parent); A pays the comparator only when a memoized component's parent re-renders; B/C pay per wrapped literal/dep. What the payment buys is subtree pruning — one skipped mid-size child amortizes hundreds of element-creation canon calls.

## Judgment

Angles, weighted toward what decides adoption:

**1. DX — how much the written code changes.** E/runtime wins outright: zero source change, one config line (`jsxImportSource`). A/B/C change nothing the author writes either, but they rewrite what ships, and the rewrite is visible in stack traces and DevTools (`Memo(App)`). H loses: it is a different API you must choose per call site. F is neutral infrastructure.

**2. Rules of React / Rules of Hooks compliance and lintability.** All approaches assume components are pure and props/state are not mutated — exactly what React Compiler's lint rules (`eslint-plugin-react-hooks` / oxlint react-compiler rules) verify. None of the approaches rewires hook order or conditions, so rule-checking still applies to the source unchanged: lint runs before any of this, and a codebase that passes React Compiler linting is safe under every approach here. One nuance favors C over hand analysis: canonical deps never *add* firings, they only remove structurally-redundant ones — the same contract React Compiler's memoization provides. E's runtime wrapping is invisible to linters (nothing to flag) but also invisible to `exhaustive-deps` reasoning — no interaction.

**3. Coverage — which wasted re-renders actually disappear.**
- A alone: components with data props, only when props are canonical-or-equal; misses non-top-level and HOC components.
- A+B (inject default): adds inline literals; still misses props passed through variables and all callbacks.
- E: all function components, all data props regardless of origin. Misses callbacks.
- E+C (hybrid): adds callbacks via `useCallback`-deps stability — the widest sound coverage.
- H: orthogonal; stabilizes state-derived data at its source and gives free `setState` bail-outs.

**4. Correctness risk.**
- A/B/C: transform-level risks — hoisting→`const` TDZ shift (A), literal-only blind spots (B). Small, visible, testable.
- D/E: runtime semantics risks — `element.type === MyComponent` comparisons break (type is the memo wrapper), React DevTools shows `Memo()` everywhere, and code paths that violate purity get *different* timing (they were already broken, but now visibly). Class components are passed through untouched.
- All: shared canonical references mean accidental mutation of a prop object mutates a shared value. `freeze: true` exists for hunting these; TypeScript's `ReadonlyDeep` covers the rest statically.

**5. Ecosystem/tooling risk.** Inject (A/B/C) coexists cleanly with `@vitejs/plugin-react` and Fast Refresh (memo-wrapped consts are ordinary refresh boundaries). E replaces the JSX runtime: Fast Refresh still works (the refresh runtime tracks the underlying function), but any tool that assumes `react/jsx-runtime` — test runners without the config, Storybook, non-Vite builds — silently loses the behavior: tests can pass while production memoizes (or vice versa). That environment split is E's biggest liability, and it is operational, not theoretical. C′ raises the stakes further: the alias sits on the hottest import in the graph and applies to `node_modules` too — maximum coverage, maximum blast radius, and a typing wrinkle (`@types/react` uses `export =`, so the shim needs a suppression; end-user editors are unaffected since they still resolve `react`'s own types).

**6. Escape hatches / incremental adoption.** Inject: per-file include/exclude + `"use no haesh"` directives (F) at file and component level. Runtime: all-or-nothing per build — no per-component opt-out without reintroducing a transform. Hybrid inherits both halves.

### The pick

**Winner: the `hybrid` synthesis (E + deps canonicalization) — with `inject` as the recommended on-ramp.**

Hybrid is the simplest configuration that covers the most cases: one config line makes every component memoized and every data prop structurally stable (E), and one small, mechanically-safe piece makes callbacks stable through `useCallback`. It has no component-detection heuristics to miss shapes, no literal-only blind spots, and its correctness contract is exactly "follow the Rules of React", which is lintable today with React Compiler's rules.

The deps half comes in two packagings of identical semantics — pick by pipeline:

- **`hybrid` (E + C, Babel deps transform)** when `@vitejs/plugin-react` is present: Babel is already parsing every file, the transform is scoped by include/exclude and `"use no haesh"` directives, and it is inert wherever the build doesn't run.
- **`runtime-hybrid` (E + C′, react alias shim)** when it isn't (esbuild-only, SWC, rolldown): zero parsing by the plugin, full coverage including `node_modules` — at the price of a global, load-bearing alias and no per-component escape hatch.

Runner-up rationale rather than footnote: if your test/tooling matrix cannot guarantee the custom `jsxImportSource` everywhere the code runs, take `inject` (A+B+C). It is fully visible in the build output, degrades to plain React when the plugin is absent, and keeps per-component escape hatches. It trades coverage (HOC/nested components, variable props) for operational predictability.

H (`useHaeshState`) is recommended alongside either preset where state objects feed many props — it moves stability to the source and gets `setState` bail-outs for free. It stays opt-in because it is an API choice, not a transform.
