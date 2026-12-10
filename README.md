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
	// Optional reference to the internal state (tests, debugging)
	ref: (state) => {},
});
```

### `æ(value)`

haesh copies records and tuples by structure and compares leaves with `===`. Leaves are strings, numbers, bigints, booleans, `null`, `undefined` and functions, so two function instances are never equal even with the same source. An inline callback is a new instance on every render, so a props object holding one gets a new canonical record each render; use stable callbacks (for example `useCallback`) to memoize.

Returns the canonical reference for `value`, typed `ReadonlyDeep<T>`. Accepts objects and arrays (nested values may also be strings, numbers, bigints, booleans, `null`, `undefined`, and functions). `null` and `undefined` pass through. Anything else throws a `TypeError`.

### `destroy()`

Clears all internal state. Usable directly as a React `useEffect` cleanup. Usually unnecessary — unreferenced values are garbage collected automatically.

## Performance

Numbers from `bun run benchmark.honest.ts` (Bun, Apple Silicon, mixed ~70k-node dataset; each value is the median across 5 runs). Slowdown is relative to creating a bare shallow object — the cheapest thing you could do instead. Rows marked `æ` are haesh; the rest are baselines, sorted by cost.

| scenario | time | operations/sec | slowdown |
| --- | --- | --- | --- |
| bare object creation `{ ...obj }` | ~18 ns | ~57,000,000 | 1x |
| bare array creation `[...arr]` | ~19 ns | ~53,000,000 | ~1x |
| `æ` warm hit, same input instance re-hashed (unchanged props object) | ~37 ns | ~27,000,000 | ~2.1x |
| frozen object `Object.freeze({ ...obj })` | ~38 ns | ~26,000,000 | ~2.2x |
| `æ` warm hit, canonical value (identity) | ~49 ns | ~20,000,000 | ~2.8x |
| `æ` warm hit, shallow-fresh object with canonical children — the typical re-render | ~630 ns | ~1,600,000 | ~36x |
| building a fresh deep tree (per record) | ~760 ns | ~1,300,000 | ~43x |
| deep-equal check (what `useMemo` comparison costs) | ~780 ns | ~1,300,000 | ~44x |
| `æ` warm hit, fully fresh deep tree (every node rebuilt) | ~4,200 ns | ~240,000 | ~237x |
| `æ` cold miss (first time a structure is seen) | ~11,300 ns | ~88,000 | ~640x |

Reading the table: re-hashing an unchanged input costs about the same as `Object.freeze` on a bare object (~2x bare creation), and hashing a shallow-fresh object with canonical children (~630 ns) is cheaper than the deep-equal check it replaces (~780 ns) — and even slightly cheaper than building the fresh deep tree you'd be comparing (~760 ns). Hashing a deep tree of entirely fresh objects every time is the slow path — it costs about 5.5x the tree's own construction — so structure updates to reuse canonical children (build bottom-up, or spread an already-canonical object).

One memory note: a canonical value stays alive at least as long as any input instance it was derived from — dropping all references to both frees it automatically.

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
