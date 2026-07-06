# haesh

> [!TIP]
> Use keys `[Option/Alt]` + `[']` to enter `æ` character on a Mac. It looks similar to `#` but can be used as a regular function name.

A tiny library for stable object and array references — Records and Tuples without custom classes. Call `æ` twice with structurally equal data and you get the same reference back (`===`), so memoized components and effects can skip work.

- **Records** (objects) are unordered: `æ({ a: 1, b: 2 }) === æ({ b: 2, a: 1 })`
- **Tuples** (arrays) are ordered: `æ([1, 2, 3]) !== æ([3, 2, 1])`
- Nested values are canonicalized automatically and shared: `æ({ a: { b: 1 } }).a === æ({ b: 1 })`
- Functions are allowed as values, matched by their source text
- Memory is reclaimed automatically: canonical values are held via `WeakRef` and dropped once nothing references them — no timers, no manual cleanup needed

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

Returns the canonical reference for `value`, typed `ReadonlyDeep<T>`. Accepts objects and arrays (nested values may also be strings, numbers, bigints, booleans, `null`, `undefined`, and functions). `null` and `undefined` pass through. Anything else throws a `TypeError`.

### `destroy()`

Clears all internal state. Usable directly as a React `useEffect` cleanup. Usually unnecessary — unreferenced values are garbage collected automatically.

## Performance

Numbers from `bun run benchmark.honest.ts` (Bun, Apple Silicon, median ns per operation over a mixed ~70k-node dataset):

| scenario | cost |
| --- | --- |
| warm hit, same input object (identity) | ~40 ns |
| warm hit, shallow-fresh object with canonical children — the typical re-render | ~1,100 ns |
| warm hit, fully fresh deep tree (every node rebuilt) | ~9,300 ns |
| cold miss (first time a structure is seen) | ~11,000 ns |
| deep-equal check (`useMemo` comparison) on the same workload | ~800 ns |

Build values bottom-up (hash children first, or spread an already-canonical object) and re-render checks stay near the ~1µs path. Hashing a deep tree of entirely fresh objects every time is the slow path — at that point a plain deep-equal is cheaper, so structure your updates to reuse canonical children.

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
