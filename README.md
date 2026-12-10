# haesh

> [!TIP]
> Use keys `[Option/Alt]` + `[']` to enter `æ` character on a Mac. It looks similar to `#` but can be used as a regular function name.

A tiny library for stable object and array references — Records and Tuples without custom classes. Call `æ` twice with structurally equal data and you get the same reference back (`===`), so memoized components and effects can skip work.

- **Records** (objects) are unordered: `æ({ a: 1, b: 2 }) === æ({ b: 2, a: 1 })`
- **Tuples** (arrays) are ordered: `æ([1, 2, 3]) !== æ([3, 2, 1])`
- Nested values are canonicalized automatically and shared: `æ({ a: { b: 1 } }).a === æ({ b: 1 })`
- Functions are allowed as values and matched by instance: two function instances are never equal, even with the same source
- Memory is reclaimed automatically: canonical values are held via `WeakRef` and dropped once nothing references them — no timers, no manual cleanup needed
- Structural lookup is a trie of Maps — no string key is built or hashed per value, and re-hashing the same input instance (an unchanged props object) is a single `WeakMap` lookup

## Usage

```ts
import { createHaesh } from "haesh";

export const [æ, destroy] = createHaesh();

export function App(props) {
	return (
		<Theme.Provider value={æ({ color: "red" })}>/* your app */</Theme.Provider>
	);
}
```

## API

### `createHaesh(options?)`

```ts
const [æ, destroy] = createHaesh({
	// Freeze canonical values at runtime. Default: false — immutability is
	// enforced statically: æ returns ReadonlyDeep<T>, so TypeScript stops
	// mutation at compile time without the runtime cost of Object.freeze.
	freeze: false,
	// Treat arrays as unordered multisets instead of ordered Tuples.
	sortArrays: false, // default: false
	// Key nested objects that are not plain records or arrays (see below).
	leaf: (value) => value,
	// Optional reference to the internal state (tests, debugging)
	ref: (state) => {},
});
```

#### `leaf`

`leaf(value)` is called for each nested object that is not a plain record (prototype `Object.prototype` or `null`) or an array, functions included. Primitives never reach it, and a top-level value that is not a record or an array still throws a `TypeError`. Its return value decides how the leaf is matched:

- **the value itself**: matched by instance, so two different instances never match.
- **a string, number, bigint or boolean**: matched by that key. Equal keys match, and the canonical value holds the first instance seen for the key while any result holds it. A key never matches a primitive leaf: a `Date` keyed `0` is not the number `0` or the string `"0"`.
- **anything else**: `æ` throws a `TypeError`. If `leaf` throws, `æ` throws that error. In both cases nothing the call started is kept.

The default returns functions themselves and throws a `TypeError` for every other object. A custom `leaf` replaces it, so return functions yourself if your data holds them. The type of its parameter sets which objects `æ` accepts:

```ts
const [æ] = createHaesh({
	leaf: (value: Date | Function) => (value instanceof Date ? value.valueOf() : value),
});

const a = æ({ at: new Date(0) });
æ({ at: new Date(0) }) === a; // true
æ({ at: new Date(0) }).at === a.at; // true: the first Date seen
```

Leaves are kept as they are: never copied or frozen. A key must not change while the value is in use: calling `setTime` on a `Date` that haesh holds breaks matching.

### `æ(value)`

haesh copies records and tuples by structure and compares leaves with `===`. Leaves are strings, numbers, bigints, booleans, `null`, `undefined` and functions, so two function instances are never equal even with the same source. Other objects are leaves when the `leaf` option keys them, and then compare by the key it returns. An inline callback is a new instance on every render, so a props object holding one gets a new canonical record each render; use stable callbacks (for example `useCallback`) to memoize.

Returns the canonical reference for `value`, typed `ReadonlyDeep<T>`. Calling `æ` while it hashes a value, from a `leaf` hook or a getter on the input, throws a `TypeError`. Accepts objects and arrays (nested values may also be strings, numbers, bigints, booleans, `null`, `undefined`, and functions). `null` and `undefined` pass through. Anything else throws a `TypeError`.

### `destroy()`

Clears all internal state. Usable directly as a React `useEffect` cleanup. Usually unnecessary — unreferenced values are garbage collected automatically.

## Performance

Numbers from `bun run benchmark.honest.ts` (Bun 1.3.13, Apple M5, mixed ~70k-node dataset; each value is the median across 5 runs with more than 85% CPU idle). Slowdown is relative to creating a bare shallow object — the cheapest thing you could do instead. Rows marked `æ` are haesh; the rest are baselines, sorted by cost.

| scenario | time | operations/sec | slowdown |
| --- | --- | --- | --- |
| bare object creation `{ ...obj }` | ~20 ns | ~51,000,000 | 1x |
| bare array creation `[...arr]` | ~17 ns | ~58,000,000 | ~0.9x |
| `æ` warm hit, same input instance re-hashed (unchanged props object) | ~41 ns | ~24,000,000 | ~2.1x |
| frozen object `Object.freeze({ ...obj })` | ~38 ns | ~26,000,000 | ~1.9x |
| `æ` warm hit, canonical value (identity) | ~61 ns | ~16,000,000 | ~3.1x |
| `æ` warm hit, shallow-fresh object with canonical children — the typical re-render | ~710 ns | ~1,400,000 | ~36x |
| building a fresh deep tree (per record) | ~770 ns | ~1,300,000 | ~39x |
| deep-equal check (what `useMemo` comparison costs) | ~820 ns | ~1,200,000 | ~42x |
| `æ` warm hit, fully fresh deep tree (every node rebuilt) | ~4,800 ns | ~210,000 | ~244x |
| `æ` cold miss (first time a structure is seen) | ~20,900 ns | ~48,000 | ~1,060x |

Reading the table: re-hashing an unchanged input costs about the same as `Object.freeze` on a bare object (~2x bare creation), and hashing a shallow-fresh object with canonical children (~710 ns) is cheaper than the deep-equal check it replaces (~820 ns) — and even slightly cheaper than building the fresh deep tree you'd be comparing (~770 ns). Hashing a deep tree of entirely fresh objects every time is the slow path — it costs about 6.3x the tree's own construction — so structure updates to reuse canonical children (build bottom-up, or spread an already-canonical object).

One memory note: a canonical value stays alive at least as long as any input instance it was derived from — dropping all references to both frees it automatically.

## Packages

This repository is a Bun workspace. The root package is the core library. The other packages use it to auto-memoize React components.

| Folder | Package | What it does | Depends on |
| --- | --- | --- | --- |
| [`src/`](./src/index.ts) | `haesh` | Core library: `createHaesh` and `æ` | none |
| [`react/`](./react/README.md) | `haesh-react` | React runtime: memo comparator, JSX runtimes, hooks, `react` shim | `haesh` |
| [`transform-core/`](./transform-core/README.md) | `haesh-transform-core` | Parser-neutral decision rules for the compiler plugins | none |
| [`babel-plugin/`](./babel-plugin/README.md) | `babel-plugin-haesh` | Babel plugin, for Babel and Metro builds | `haesh-transform-core`; peers `@babel/core`, `haesh-react` |
| [`vite-plugin/`](./vite-plugin/README.md) | `vite-plugin-haesh` | Vite adapter: runs `babel-plugin-haesh` and sets the presets | `babel-plugin-haesh`, `@babel/core`; peers `haesh-react`, `react` |
| `web/` | `haesh-docs` | Demo site, built into `docs/` | `react` |

The plugins add `haesh-react/runtime` imports to your source files. Install `haesh-react` in your app when you use a plugin.

## Development

| Script | What it does |
| --- | --- |
| `bun run test` | Runs the Bun tests of the core and of every package. Run `bun run dist` first: `haesh-react` imports `haesh` from `dist/` |
| `bun run test:packages` | Builds `dist/`, then type-checks and tests each package |
| `bun run test:oracle` | Runs the oracle laws in `tests/*.oracle.ts` with Vitest |
| `bun run test:gaps` | Runs mutation testing on the core, `transform-core` and `babel-plugin`, and reports changes that no oracle law catches. A full run judges about 700 mutants and takes more than 3 hours on an Apple M5 |
| `bun run typecheck` | Type-checks `src/` and `tests/` |
| `bun run lint` | Runs ESLint |
| `bun run dist` | Builds the core into `dist/` |
| `bun run dev` | Starts the demo site |

The oracles use [`@tanstack/oracles`](https://www.npmjs.com/package/@tanstack/oracles). Each oracle file states the laws for one part of the code:

- [`tests/haesh.oracle.ts`](./tests/haesh.oracle.ts): the core library.
- [`tests/haesh-react.oracle.ts`](./tests/haesh-react.oracle.ts): `__haeshCanon`, `__haeshPropsEqual`, `__haeshMemo` and `useHaeshState` in `haesh-react`.
- [`tests/haesh-transform.oracle.ts`](./tests/haesh-transform.oracle.ts): `babel-plugin-haesh`, the Vite `transform` and the rules in `haesh-transform-core`.

Known bugs are pinned as limits. Calibrations prove that each law fails on a broken implementation. Vitest runs the oracles with `--expose-gc`, so the core laws can force garbage collection.

## A React Hook

```ts
import { createHaesh } from "haesh";
import { useEffect, useMemo } from "react";

export function useHaesh() {
	const [haesh, destroy] = useMemo(() => createHaesh(), []);

	// Free the memory after component unmount:
	useEffect(() => destroy, [destroy]);

	return haesh;
}
```
