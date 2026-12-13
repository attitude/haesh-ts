# haesh

> [!TIP]
> Use keys `[Option/Alt]` + `[']` to enter `æ` character on a Mac. It looks similar to `#` but can be used as a regular function name.

A tiny library for stable object and array references — Records and Tuples without custom classes. Call `æ` twice with structurally equal data and you get the same reference back (`===`), so memoized components and effects can skip work.

- **Records** (objects) are unordered: `æ({ a: 1, b: 2 }) === æ({ b: 2, a: 1 })`
- **Tuples** (arrays) are ordered: `æ([1, 2, 3]) !== æ([3, 2, 1])`
- Nested values are canonicalized automatically and shared: `æ({ a: { b: 1 } }).a === æ({ b: 1 })`
- Functions are allowed as values and matched by instance: two function instances are never equal, even with the same source
- Memory is reclaimed automatically: canonical values are held via `WeakRef` and dropped once nothing references them — no timers, no manual cleanup needed
- Structural lookup uses a hash table. `æ` calculates a number hash for each value and does not make a string key. When the same input instance comes again (an unchanged props object), `æ` finds it with one `WeakMap` lookup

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

### `æ(value, previous?)`

haesh copies records and tuples by structure and compares leaves with `===`. Leaves are strings, numbers, bigints, booleans, `null`, `undefined` and functions, so two function instances are never equal even with the same source. Other objects are leaves when the `leaf` option keys them, and then compare by the key it returns. An inline callback is a new instance on every render, so a props object holding one gets a new canonical record each render; use stable callbacks (for example `useCallback`) to memoize.

Returns the canonical reference for `value`, typed `ReadonlyDeep<T>`. `createHaesh` returns `æ` with the type `Haesh<Leaf>`, which `haesh` exports. `Leaf` is the type of the nested objects that `æ` accepts in addition to records, tuples and primitives. TypeScript infers it from the parameter type of the `leaf` option. Calling `æ` while it hashes a value, from a `leaf` hook or a getter on the input, throws a `TypeError`. Accepts objects and arrays (nested values may also be strings, numbers, bigints, booleans, `null`, `undefined`, and functions). `null` and `undefined` pass through. Anything else throws a `TypeError`.

#### `previous`

`previous` is an optional hint: a canonical value that the same instance returned before. Use it when you make a new value from the last result, for example the state of the last render.

- `æ` compares `value` with `previous`. It returns each equal object or array from `previous` without a new hash. When a part changed, `æ` hashes that part and its direct values again.
- `æ` ignores a `previous` that is not a canonical result of the same instance. This includes a plain object, a value from a different instance, and a value from before `destroy()`.
- `previous` does not change the result: `æ(value, previous) === æ(value)`.

```ts
const next = æ(nextState, previousState);
```

### `destroy()`

Clears all internal state. Usable directly as a React `useEffect` cleanup. Usually unnecessary — unreferenced values are garbage collected automatically.

## Performance

Run `bun run benchmark.honest.ts` to measure time. Each row shows the median of three runs on Bun 1.3.13 (macOS, arm64). Each run used five warmup passes and 30 timed passes over 4,000 records. Throughput and slowdown use the median time. Slowdown compares each operation with object spread.

| Scenario | Time | Operations per second | Slowdown |
| --- | ---: | ---: | ---: |
| Object spread `{ ...obj }` | 17.2 ns | 58,140,000 | 1.0× |
| Array spread `[...arr]` | 17.6 ns | 56,818,000 | 1.0× |
| `æ` canonical result | 32.9 ns | 30,395,000 | 1.9× |
| `æ` same input instance | 35.2 ns | 28,409,000 | 2.0× |
| `Object.freeze` on a prepared copy | 38.2 ns | 26,178,000 | 2.2× |
| `æ` cold miss, flat record `{ id }` | 171.5 ns | 5,831,000 | 10.0× |
| `æ` shallow copy with canonical children | 293.2 ns | 3,411,000 | 17.0× |
| `dequal` deep equality check | 729.9 ns | 1,370,000 | 42.4× |
| Build a fresh tree | 732.0 ns | 1,366,000 | 42.6× |
| Custom deep equality check | 809.1 ns | 1,236,000 | 47.0× |
| `æ` fresh equal tree with `previous` | 1,681.5 ns | 595,000 | 97.8× |
| `æ` fresh tree with a changed `id` and `previous` | 2,054.9 ns | 487,000 | 119.5× |
| `JSON.stringify` | 2,253.6 ns | 444,000 | 131.0× |
| `æ` fresh equal tree | 2,640.0 ns | 379,000 | 153.5× |
| `æ` cold miss, nested record | 3,276.6 ns | 305,000 | 190.5× |
| `structuredClone` | 5,347.4 ns | 187,000 | 310.9× |

For a fresh but equal tree, passing the last result as `previous` cut the median time from 2,640 ns to 1,682 ns. Reusing the canonical children brought the time down to 293 ns. These timings exclude input creation.

### Arrays and records

Run `bun benchmark.wide.ts` or `node benchmark.wide.ts` to measure fresh shallow copies. Each pass hashes 1,024 inputs and checks that every result matches the original reference. The table shows medians of three runs on Bun and nine runs on Node. Each run used 12 warmup passes and 19 timed passes.

| Input | Bun 1.3.13 before | Bun now | Node 24.18 before | Node now |
| --- | ---: | ---: | ---: | ---: |
| 4 numbers | 100 ns | 92 ns | 153 ns | 145 ns |
| 32 numbers | 317 ns | 309 ns | 335 ns | 298 ns |
| 32 strings | 389 ns | 372 ns | 524 ns | 465 ns |
| 32 alternating numbers and strings | 303 ns | 272 ns | 364 ns | 394 ns |
| Record with 32 fields | 560 ns | 531 ns | 1,111 ns | 1,079 ns |
| 256 numbers | 1,676 ns | 1,437 ns | 1,703 ns | 1,573 ns |
| 256 strings | 2,247 ns | 2,198 ns | 2,873 ns | 2,897 ns |
| 256 alternating numbers and strings | 1,996 ns | 1,841 ns | 2,296 ns | 2,230 ns |
| Record with 256 fields | 13,857 ns | 13,457 ns | 10,945 ns | 10,797 ns |
| 256 objects | 10,135 ns | 9,346 ns | 18,302 ns | 17,431 ns |

The baseline is commit `534deb1`. The array of 256 objects reuses its child objects across passes.

### Long strings

Run `bun run benchmark.strings.ts` to compare records with different IDs and 16,384-character strings. The table shows median times per record across three runs on Bun 1.3.13. Each run used 512 records per pass, four warmup passes and 11 timed passes.

| String values | Before (commit `d4ebb92`) | Now |
| --- | ---: | ---: |
| One shared string | 4,675 ns | 233 ns |
| 32 strings in rotation | 4,762 ns | 2,287 ns |
| Equal strings built separately | 5,120 ns | 4,681 ns |
| Distinct strings | 5,110 ns | 5,141 ns |

For string values of at least 4,096 UTF-16 code units, each instance can reuse up to 64 hashes. It checks the full string before reuse. Garbage collection can clear the cache between calls.

### Memory

Run `bun run benchmark.memory.ts` to measure live heap use. With 100,000 flat records (`{ id }`), the heap grew by **356 bytes per record**. This includes the cache and the results array. The benchmark keeps both inputs and results alive.

After `destroy()` and garbage collection, the heap increase fell to **73 bytes per record**, down from 188 bytes on commit `d4ebb92`. Callers can keep the results while the runtime releases the old cleanup records.

An earlier benchmark with 4,000 nested records measured 6.1 KB per record with the hash table and 41.1 KB before the switch to the hash table. The flat record benchmark uses a different workload.

A canonical value stays alive while any input mapped to it is reachable. Once you release the inputs and the result, the runtime can collect the value.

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
