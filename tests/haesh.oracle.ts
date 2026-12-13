/*
This oracle owns the promise that one `createHaesh` instance gives one stable
canonical reference per structural value, checked on each reference `æ`
returns across hashes, drops, garbage collection and `destroy()`. It owns
`src/index.ts#createHaesh`.

```ts
const [æ, destroy, unordered] = createHaesh({ freeze, ref })
æ({ a: 1, b: 2 }) === æ({ b: 2, a: 1 }) // → true while the first result is held, also when both come after destroy()
æ([1, 2]) !== æ([2, 1]) // → true
æ(unordered([1, 2])) === æ(unordered([2, 1])) // → true, in the order first seen; æ(unordered([1])) !== æ([1])
Object.isFrozen(æ({ a: [1] }).a) // → true when freeze is true, false otherwise
æ(null) === null; æ(new Date()) // → null passes through; TypeError
æ({ a: [1] }) // → a value equal to { a: [1] }, and æ(æ(d)) === æ(d)
æ({ a: { b: 1 } }).a === æ({ b: 1 }) // → true
æ({ a: [1n, null, undefined, NaN, 'x'] }) // → returns, never throws
const old = æ({ a: 1 }); destroy()
æ({ a: 1 }) !== old; æ(old) !== old // → true: no reference from before destroy() comes back
æ([v]) for 64 held different numbers v chosen without the seed // → no node_table chain longer than 2
æ({ a: 1 }) !== æ({ a: 0 }) // → true also when every record and tuple has one hash
æ(c) // → no FinalizationRegistry register call when the call adds no node
æ({ a: s }) twice for a string s of 4,096 characters // → the second call makes at most 24 charCodeAt calls on s
æ({ a: s }), æ({ a: t }) in turn for 1,000 pairs that differ in one sampled character // → at most 5% of pairs make more than 24 calls after two steps
æ(v, p) === æ(v) // → true for every p: a held result, a part of one, a plain object, a result of another instance or from before destroy()
æ({ a: { b: s }, c: 2 }, æ({ a: { b: s }, c: 1 })).a // → the a of previous, with no charCodeAt call on s
```

Why can a held value lose its identity after a cleanup?

```ts
let old = æ({ a: 1 }); old = null
destroy()
const held = æ({ a: 1 })
// the garbage collector frees the first { a: 1 }
æ({ a: 1 }) === held // owed true
```

Three parts make this hard. The table is the hash table of canonical values
that a structural walk looks up. The registry is the FinalizationRegistry
that removes the entry of a value once the value is collected. destroy() is
the cleanup that empties the table. A value from before the cleanup can be
collected after it, and its removal must not touch entries that the
instance built since. Decisions by Martin Adamko (GitHub attitude),
2026-12-09: destroy() is a cleanup function that frees the memory; it does
not destroy the instance, and the instance stays in use after it. A value B
created after destroy() and held keeps its entry when the garbage collector
frees a value A created before it. After destroy(), æ never returns a
reference it returned before destroy().

The laws, approved by Martin Adamko (GitHub attitude), 2026-12-09:
same data, same reference: for every history on one instance and every
datum d whose result c the caller still holds, with no destroy() since c was
returned, æ(d′) === c for every fresh structurally equal d′ ("Call æ twice
with structurally equal data and you get the same reference back").
Different data, different reference: two structurally different data, both
held, never share a reference (README "Tuples are ordered"). The canonical
value equals its data, and æ(æ(d)) === æ(d). Nested values are shared:
æ(d)[k] === æ(d[k]). No throw on records, tuples, strings, numbers, bigints,
booleans, null and undefined, and no cleanup callback throws asynchronously;
æ throws a TypeError when it is called during a walk, from a leaf hook or a
getter (README.md:72). No reference from before destroy(): for every
reference c returned before the last destroy(), no later æ call returns c,
not even æ(c). Structural equality is: records by own key set
in any order, tuples by position, and arrays marked by unordered as
multisets (decision by Martin Adamko (GitHub attitude), 2026-12-13). So the
canonical unordered array keeps the order it was first seen in: the equality
law compares it as a multiset, and the sharing law for an unordered parent
asks only that æ(d[k]) is one of the canonical elements. A broken identity law shows
as a memoized component that renders again, or as two values that look
different being treated as one.

Laws approved by Martin Adamko (GitHub attitude), 2026-12-09, each checked on
its own histories where noted. Freeze: with freeze: true every value æ
returns is frozen, nested values included; with freeze omitted or false none
is (README.md:35-38). Functions: functions are matched by instance, so data that differ
only in which function instance they hold get different references
(README.md:11); its histories hash closures of one factory, so they
share one source text. Input validation: a top-level null or undefined comes
back as is, and any other top-level input that is not a record or a tuple
throws a TypeError (README.md:72), also when a leaf hook keys every object
(README.md:48); a null-prototype object is a record. ref state: once the caller has dropped every result and input and they are
collected, the state that `ref` exposes holds no entries (README.md:12,
41-42, 76); the driver drains each history and counts them. ref state also
holds for the leaf hook histories below,
whose by-value hook keys must leave leaf_key_Map.

The law L12, leaf hook, approved by Martin Adamko (GitHub attitude),
2026-12-09: for every leaf hook and every two inputs that are equal after each
nested non-record object is replaced by its hook key, æ returns one reference,
and each such position in the result holds the first instance seen for that
key. When the hook returns the object, two different instances never match.
When the hook throws or returns an object that is not the input, æ throws and
the state that ref exposes is unchanged. Decision by Martin Adamko (GitHub
attitude), 2026-12-09: a hook key is tagged by its kind, so a Date keyed 0
never matches the number 0, and a key is released when no live result holds
it; destroy() starts over, and the next instance becomes the first seen. Its
histories use one hook that keys a Date by valueOf(), a Tag by its string,
bigint or boolean key, returns a Box (identity), throws for a Refused, and
returns a new object for an Other. Instances are pooled per history or fresh
per hash, and the driver names each one, so it observes which instance sits
at each position. First seen is owed exactly while a held result of the
epoch holds the key, or when the key was not seen in the epoch; once every
holder was dropped, the position may hold any instance that held the key in
the epoch, or its own, because when a cleanup runs follows the clock. The
driver fingerprints the node table and the exposed maps before and after a
call that throws, so a walk that stored a nested record or a new key before
the throw must undo it.

Laws approved by Martin Adamko (GitHub attitude), 2026-12-13. Hash spread:
for every 64 held values chosen without knowledge of the instance seed that
differ in one leaf of one kind (a string of at least 4,096 characters, a
number, a shorter string, one character of a string of 32 to 160 characters,
a bigint, a record key name, a function, or an object the leaf hook keys by
value) or in the 8 booleans of a tuple, the longest chain in the node_table
that `ref` exposes is at most 2 (README.md:13, 41). Hash values are not a
contract (decision by Martin Adamko, 2026-12-13): the law judges chain
lengths, never a hash. The bound holds only for such values by the
maintainer's decision of 2026-12-10 that the seed is the guard: the random
per-instance seed, not the hash, defends against hash flooding, so doubles
crafted from a known seed can make longer chains. A hash that ignores the
leaf puts all 64 values in one chain; one shared 32-bit hash is allowed,
because an integer n and the double whose low word is n share a hash for some
seeds. Its histories pin the instance seed through Math.random, and vary one
string character at each of the first and the last 8 indexes, because a long
string is hashed in four interleaved lanes.
Collisions: the same-reference and different-reference laws also hold when
every record and tuple of the instance has one hash. Their histories fold the
node_table that `ref` exposes, so its get, set and delete file every hash
under one key and each lookup walks one chain of every node, live or dead.
Keys include "0" and "length", so a record { "0": v } or
{ "0": v, length: 1 } sits in the chain of the tuple [v].
Registry calls: an æ call that adds no node makes no FinalizationRegistry
register call. The driver counts the calls made inside its æ calls, and the
model owes none for æ(c) right after c is returned, for æ(d[k]) right after
æ(d), and for fresh data equal to a held result. A long string is matched
by its whole value: the same-reference law has a history that hashes a
4,096-character string, holds a record of a second one that differs from it
in one character, collects garbage, and hashes that record again.
Long-string reuse, approved by Martin Adamko, 2026-12-13: a string s of at
least 4,096 characters hashed again, with no gc, collect or destroy() step and
no other long string between, makes at most 24 charCodeAt calls on s, so it
does not hash s again (README.md:167). The destroy() exclusion was decided by
the architect on 2026-12-13 under Martin Adamko's written standing authority
of that date to improve and update the oracles, on the basis of his decision
that destroy() frees memory; the cache is cleared at src/index.ts:741. The
driver counts String.prototype.charCodeAt calls on strings equal to s, also
when s is built again as a separate string. Slot sharing, decided by the
architect on 2026-12-13 under the same authority at Martin Adamko's request of
that date to acknowledge it and guard against a regression: for every 1,000
generated pairs of strings of at least 4,096 characters, each pair of one
length and differing in exactly one sampled character, hashed in turn under
the same conditions, at most 5 percent of the pairs make more than 24
charCodeAt calls in a hash step after the first two (README.md:167: the first
8, the last 8 and the 8 middle characters are sampled, and about 1 pair in 64
shares a slot). Two strings in one slot push each other out, so every step
hashes the whole string; a cache that ignores a block of sampled characters
puts every pair that differs there in one slot, about 1 pair in 3. Its
histories are seeds: the driver derives the pairs, fills every unsampled
character with z, and counts calls as for reuse.
ref state shape, decided by Martin Adamko (GitHub attitude) on 2026-12-13:
the ref state is part of the contract, and `ref` receives one object with
node_table, node_entry_Map, leaf_key_Map and input_node_Map (README.md:41).
Every node_table key is a number, decided by Martin Adamko (GitHub attitude)
on 2026-12-13; the driver also reads the keys after the last step.
The law reads this as at least one call during createHaesh, judges the
object from the latest call, and takes the kind of each field from the
exported State type: node_table and leaf_key_Map are Maps, node_entry_Map and
input_node_Map are WeakMaps. The driver reads the
field kinds after createHaesh, after every destroy() and at the end of each
history, and records an error that its own reads of the state throw, so a
check rejects it.
Previous hint, approved as a law by Martin Adamko (GitHub attitude) on
2026-12-13: for every hash of data v with a previous p, æ(v, p) === æ(v), and
a p that is not a canonical result of the instance (a plain object, a result
of another instance, a result from before destroy()) is ignored
(README.md:79-80). When p is one, æ "returns each equal object or array from
`previous` without a new hash" and hashes a changed part and its direct
values again (README.md:78): the result is p when v equals p, each record or
tuple of v equal to the one of p at its key is that one, and æ makes no
charCodeAt call on a string that sits only in parts equal to p at the same
position. Hash steps pass p as a held result, a part of one, a held result
from before destroy(), a result of a second instance for equal data, or a
plain copy of the data; the driver counts charCodeAt calls per string inside
that call only, and calls æ(v′) without p right after.

The model keys each datum by a tagged structural string, so undefined and a
missing key differ, and 1, "1", 1n and true differ; a datum marked unordered
keys its sorted parts under its own tag. It walks the plan, tracks which hash results the caller holds and the
destroy() epoch each was returned in, and predicts for every hash which held
results it must equal and which it must not. Histories hash data from a small
pool so equal data and shared subtrees are common; they drop results,
collect garbage, call destroy(), pass a held result from before destroy() or
a held input instance back to æ, and build some inputs around canonical
children. A cycle hashes and drops a value, then collects it, with or without
destroy(), and hashes equal data before and after its cleanup runs: a collect
step calls gc() and goes on at once, so the table still holds the dead entry.
Every hash rebuilds a fresh input with rotated key order (rotated unordered
arrays, marked again, and NaN with another bit pattern on odd orders), because
æ answers a seen input instance from a memo before the table lookup runs. The driver observes for each hash which held results it is
=== to, a copy of the canonical value, whether æ(c) === c, and whether each
c[k] is æ(d[k]). A WeakMap from each returned reference to its first epoch
tells whether a return is from before the last destroy(). Production's
cleanup runs outside any æ call, so the driver takes the process's uncaught
exceptions while it runs and the no-throw law rejects them. It never keeps a
dropped result, and its own FinalizationRegistry records which results were
collected, so a pass shows that collection happened.

Limits: functions as values are generated only in the function
histories, and class instances only in the leaf hook histories, which never
mutate a key. Keys named like
Object.prototype members and symbol keys are not generated; keys are plain
letters. -0 is not generated. Inputs mutated after hashing are not covered.
The result of æ(c) for a c from before destroy() is checked only for being a
new reference: no identity law is owed between it and later results. A
repeated input instance is checked for equal data, no throw and no old
reference, not for identity with held results: the identity law is stated
for fresh data. Garbage collection is forced with gc() and short timeouts,
so a value that the engine keeps alive is not collected in that history;
production keeps its last result alive until the next æ call. The reach
counts show how often collection happened. The reach of the held long string
re-hashed after gc records that a gc step ran, not that the WeakRef string
hash cache was cleared. Slot sharing is bounded only as a share: which pairs
share a slot is not predicted, because that would restate the slot function,
so a defect that adds sharing for fewer than about 3 pairs in 100 passes.
The work that previous saves is judged on strings, and only when neither v
nor p holds an unordered array: æ pairs items with previous by position, so a
reordered unordered array equal to previous is hashed again.

Unordered arrays, approved as laws by Martin Adamko (GitHub attitude) on
2026-12-13. createHaesh returns unordered as the third item, and each
instance owns its marks. U1: for every array a and every reordering p of a,
æ(unordered(a)) === æ(unordered(p)). U2: for every two arrays a, b that do
not hold the same members the same number of times, æ(unordered(a)) !==
æ(unordered(b)). U3: for every array a, æ(unordered(a)) !== æ([...a]), the
empty array included. U4: for every array that is not a result of this instance,
unordered(a) returns a itself and does not change it. U5: for every unmarked array the tuple laws hold, also
inside a marked array; the mark is shallow. U6: for every marked input, the
result keeps the order of the first equal input this instance saw. U7: the
previous laws hold with marked arrays: æ(v, p) === æ(v), and the hint pairs
items by position. U8: for every array marked only by instance A, instance B
hashes it as a plain tuple. U9: for every array that is a result of this
instance, unordered throws a TypeError and the instance state and later results
do not change; the caller copies first. Their histories mark fresh arrays,
a hashed input, results of a second instance, and results of this instance at
the top or nested, then hash, nest and pass those results as previous; they
nest tuples and unordered arrays in each other, and mix every primitive kind
with records. Limits: a spread copy loses the mark;
destroy() drops the marks made before it; an array marked after it was hashed
is in the domain of U3, but its parent input, hashed before, keeps its memoized
result. Six or more laws now share the createHaesh boundary,
the design-grammar trigger.
*/
import fc from "fast-check";
import { oracleProperty, oracleRuns, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import { createHaesh } from "../src/index.ts";
import type { ArrayValue, CreateOptions, LeafKey, ObjectValue, State, TableEntry, Value } from "../src/index.ts";

const ORACLE_RUNS = oracleRuns(15);

// ---------------------------------------------------------------- histories

type Leaf = string | number | bigint | boolean | null | undefined;
const KEYS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q"] as const;
type Key = (typeof KEYS)[number] | "0" | "length";

interface RecordShape {
	kind: "record";
	entries: Array<[Key, Shape]>;
}

/** `unordered` passes the array through the instance's `unordered`, so it is a multiset. */
interface TupleShape {
	kind: "tuple";
	items: Array<Shape>;
	unordered?: true;
}

type Shape = Leaf | RecordShape | TupleShape;
type TopShape = RecordShape | TupleShape;

/**
 * The `previous` argument of a hash (README.md:76-80): none, a held result of
 * this epoch, a part of one, a held result from before the last destroy(), a
 * result of another instance, or a plain copy of the data.
 */
type HintKind = "none" | "held" | "subtree" | "destroyed" | "other" | "plain";

interface HashCommand {
	kind: "hash";
	item: number;
	order: number;
	/** Build the input around canonical children, the typical re-render (README.md:89). */
	shallow: boolean;
	hint: HintKind;
	/** Picks the held result that `hint` passes. */
	source: number;
}

interface DropCommand {
	kind: "drop";
	slot: number;
}

interface GcCommand {
	kind: "gc";
}

/** gc() in a new job, with no wait after it: values are collected, cleanup callbacks have not run yet. */
interface CollectCommand {
	kind: "collect";
}

interface DestroyCommand {
	kind: "destroy";
}

interface RehashCommand {
	kind: "rehash";
	slot: number;
}

/** Passes the same input instance of a held result to æ again (README.md:13). */
interface RepeatCommand {
	kind: "repeat";
	slot: number;
}

/**
 * Hash an item and drop the result, optionally destroy() and collect, hash
 * equal data, gc, and hash equal data again: the lineup where a cleanup for
 * a dropped value runs beside a newer equal value.
 */
interface CycleCommand {
	kind: "cycle";
	item: number;
	destroy: boolean;
	collect: boolean;
}

/**
 * Hash an item with a Date added after its other entries, at the top level or
 * inside its last nested record or tuple, so æ throws part way through the walk.
 */
interface InvalidCommand {
	kind: "invalid";
	item: number;
	nested: boolean;
}

type Command =
	| InvalidCommand
	| HashCommand
	| DropCommand
	| GcCommand
	| CollectCommand
	| DestroyCommand
	| RehashCommand
	| RepeatCommand
	| CycleCommand;

interface History {
	/** undefined omits the option, so the default applies (README.md:35-38). */
	freeze: boolean | undefined;
	pool: Array<TopShape>;
	commands: Array<Command>;
}

// A small leaf pool makes equal data and shared subtrees common.
// -0 is left out (a limit); NaN, Infinity, 1n, true and "" sit beside 0 and 1
// so a type-confusing key would collide.
const LONG = "z".repeat(4096);
const LONG_PEER = `${"z".repeat(100)}w${"z".repeat(3995)}`;

const leaf = fc.constantFrom<Leaf>(
	"x",
	"y",
	"",
	LONG,
	LONG_PEER,
	0,
	1,
	0.5,
	Number.NaN,
	Number.POSITIVE_INFINITY,
	1n,
	true,
	false,
	null,
	undefined,
);
const key = fc.constantFrom<Key>("a", "b", "c");

function recordOf(key: fc.Arbitrary<Key>, value: fc.Arbitrary<Shape>): fc.Arbitrary<RecordShape> {
	return fc.record({
		kind: fc.constant("record" as const),
		entries: fc.array(fc.tuple(key, value), { maxLength: 3 }),
	});
}

function tupleOf(value: fc.Arbitrary<Shape>): fc.Arbitrary<TupleShape> {
	return fc.record(
		{
			kind: fc.constant("tuple" as const),
			items: fc.array(value, { maxLength: 3 }),
			unordered: fc.constant(true as const),
		},
		{ requiredKeys: ["kind", "items"] },
	);
}

const wideRecord: fc.Arbitrary<RecordShape> = fc.record({
	kind: fc.constant("record" as const),
	entries: fc.uniqueArray(fc.tuple(fc.constantFrom(...KEYS), leaf), {
		minLength: 16,
		maxLength: KEYS.length,
		selector: ([name]) => name,
	}),
});

function topOf(key: fc.Arbitrary<Key>): fc.Arbitrary<TopShape> {
	const inner: fc.Arbitrary<Shape> = fc.oneof(
		{ arbitrary: leaf, weight: 3 },
		{ arbitrary: recordOf(key, leaf), weight: 1 },
		{ arbitrary: tupleOf(leaf), weight: 1 },
	);
	return fc.oneof(
		{ arbitrary: recordOf(key, inner), weight: 4 },
		{ arbitrary: tupleOf(inner), weight: 4 },
		{ arbitrary: wideRecord, weight: 1 },
	);
}

const slot = fc.nat(3);

const command: fc.Arbitrary<Command> = fc.oneof(
	{
		arbitrary: fc.record({
			kind: fc.constant("hash" as const),
			item: fc.nat(3),
			order: fc.nat(2),
			shallow: fc.boolean(),
			hint: fc.constantFrom<HintKind>("none", "held", "subtree", "destroyed", "other", "plain"),
			source: slot,
		}),
		weight: 5,
	},
	{ arbitrary: fc.record({ kind: fc.constant("drop" as const), slot }), weight: 2 },
	{
		arbitrary: fc.record({ kind: fc.constant("invalid" as const), item: fc.nat(3), nested: fc.boolean() }),
		weight: 1,
	},
	{ arbitrary: fc.record({ kind: fc.constant("gc" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("collect" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("destroy" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("rehash" as const), slot }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("repeat" as const), slot }), weight: 1 },
	{
		arbitrary: fc.record({
			kind: fc.constant("cycle" as const),
			item: fc.nat(3),
			destroy: fc.boolean(),
			collect: fc.boolean(),
		}),
		weight: 2,
	},
);

function historiesOver(key: fc.Arbitrary<Key>): fc.Arbitrary<History> {
	return fc.record({
		freeze: fc.constantFrom(false, true, undefined),
		pool: fc.array(topOf(key), { minLength: 1, maxLength: 4 }),
		commands: fc.array(command, { maxLength: 8 }),
	});
}

const arbitrary = historiesOver(key);
const collidingArbitrary = historiesOver(fc.constantFrom<Key>("a", "b", "c", "0", "length"));

// ---------------------------------------------------------------- plan

type Data = Leaf | DataRecord | DataTuple;
interface DataRecord {
	[key: string]: Data;
}
type DataTuple = Array<Data>;

/** No previous, a result of another instance, or a plain copy of the data. */
interface OwnHint {
	kind: "none" | "other" | "plain";
}

/** The held result of hash step `target`: of this epoch for held, from before the last destroy() for destroyed. */
interface HeldHint {
	kind: "held" | "destroyed";
	target: number;
}

/** The value at `key` of the held result of hash step `target`. */
interface SubtreeHint {
	kind: "subtree";
	target: number;
	key: string;
}

type Hint = OwnHint | HeldHint | SubtreeHint;

interface HashStep {
	kind: "hash";
	data: DataRecord | DataTuple;
	order: number;
	shallow: boolean;
	hint: Hint;
}

interface DropStep {
	kind: "drop";
	target: number;
}

// Passes the held result of hash step `target`, returned before the last
// destroy(), to æ as its input.
interface RehashStep {
	kind: "rehash";
	target: number;
}

// Passes the input instance of held hash step `target` to æ again.
interface RepeatStep {
	kind: "repeat";
	target: number;
}

interface InvalidStep {
	kind: "invalid";
	data: DataRecord | DataTuple;
	nested: boolean;
}

type Step = InvalidStep | HashStep | DropStep | GcCommand | CollectCommand | DestroyCommand | RehashStep | RepeatStep;

interface Plan {
	freeze: boolean | undefined;
	steps: Array<Step>;
}

function isObject(value: unknown): value is DataRecord | DataTuple {
	return typeof value === "object" && value !== null;
}

// The model's own mark: the data arrays that stand for an unordered array.
// Production's mark is never read; the driver passes these through the
// instance's unordered.
const UNORDERED_DATA = new WeakSet<DataTuple>();

function isUnorderedData(value: unknown): boolean {
	return Array.isArray(value) && UNORDERED_DATA.has(value);
}

function holdsUnorderedData(value: unknown): boolean {
	return isUnorderedData(value) || (isObject(value) && Object.values(value).some(holdsUnorderedData));
}

function dataOf(shape: Shape): Data {
	if (typeof shape !== "object" || shape === null) return shape;
	if (shape.kind === "tuple") {
		const items = shape.items.map(dataOf);
		if (shape.unordered === true) UNORDERED_DATA.add(items);
		return items;
	}
	const record: DataRecord = {};
	for (const [name, value] of shape.entries) {
		if (!Object.hasOwn(record, name)) record[name] = dataOf(value);
	}
	return record;
}

// Legality lives here: an item index picks from the pool, a drop picks one of
// the results still held (and is skipped when none is), a rehash picks one of
// the held results from before the last destroy() (and is skipped when none
// is), a repeat picks any held result, and a repeated key keeps its first
// value. A hint passes a held result of this epoch, a part of one at its first
// nested key, or a held result from before the last destroy(), picked by
// source, and is skipped when there is none. A cycle hashes its item and drops the result, then hashes and drops
// the empty tuple, so production's last output is no longer that result, and
// only then destroys, collects and hashes equal data. The plan ends by hashing
// fresh copies of every result held since the last destroy(), so each held
// value is asked again after the last gc.
function resolve(history: History): Plan {
	const steps: Array<Step> = [];
	const held: Array<{ step: number; data: DataRecord | DataTuple; order: number; epoch: number }> = [];
	let epoch = 0;
	const itemOf = (item: number) => dataOf(history.pool[item % history.pool.length]) as DataRecord | DataTuple;
	const hintOf = (kind: HintKind, source: number): Hint => {
		const current = held.filter((result) => result.epoch === epoch);
		switch (kind) {
			case "none":
			case "other":
			case "plain":
				return { kind };
			case "held":
			case "destroyed": {
				const picked = kind === "held" ? current : held.filter((result) => result.epoch < epoch);
				if (picked.length === 0) return { kind: "none" };
				return { kind, target: picked[source % picked.length].step };
			}
			case "subtree": {
				const parents = current.flatMap(({ step, data }) => {
					const key = Object.keys(data).find((name) => isObject((data as Record<string, Data>)[name]));
					return key === undefined ? [] : [{ target: step, key }];
				});
				if (parents.length === 0) return { kind: "none" };
				return { kind, ...parents[source % parents.length] };
			}
		}
	};
	const hash = (data: DataRecord | DataTuple, order: number, shallow: boolean, hint: Hint) => {
		held.push({ step: steps.length, data, order, epoch });
		steps.push({ kind: "hash", data, order, shallow, hint });
	};
	const hashAndDrop = (data: DataRecord | DataTuple) => {
		steps.push({ kind: "hash", data, order: 0, shallow: false, hint: { kind: "none" } });
		steps.push({ kind: "drop", target: steps.length - 1 });
	};
	for (const entry of history.commands) {
		switch (entry.kind) {
			case "hash":
				hash(itemOf(entry.item), entry.order, entry.shallow, hintOf(entry.hint, entry.source));
				break;
			case "invalid":
				steps.push({ kind: "invalid", data: itemOf(entry.item), nested: entry.nested });
				break;
			case "drop": {
				if (held.length === 0) break;
				const [dropped] = held.splice(entry.slot % held.length, 1);
				steps.push({ kind: "drop", target: dropped.step });
				break;
			}
			case "gc":
			case "collect":
				steps.push(entry);
				break;
			case "destroy":
				epoch += 1;
				steps.push(entry);
				break;
			case "rehash": {
				const earlier = held.filter((result) => result.epoch < epoch);
				if (earlier.length === 0) break;
				steps.push({ kind: "rehash", target: earlier[entry.slot % earlier.length].step });
				break;
			}
			case "repeat":
				if (held.length === 0) break;
				steps.push({ kind: "repeat", target: held[entry.slot % held.length].step });
				break;
			case "cycle": {
				const data = itemOf(entry.item);
				hashAndDrop(data);
				hashAndDrop([]);
				if (entry.destroy) {
					epoch += 1;
					steps.push({ kind: "destroy" });
				}
				if (entry.collect) steps.push({ kind: "collect" });
				hash(data, 1, false, { kind: "none" });
				steps.push({ kind: "gc" });
				hash(data, 2, false, { kind: "none" });
				break;
			}
		}
	}
	for (const { data, order } of held.filter((result) => result.epoch === epoch)) {
		steps.push({ kind: "hash", data, order: order + 1, shallow: false, hint: { kind: "none" } });
	}
	return { freeze: history.freeze, steps };
}

// ---------------------------------------------------------------- model

// Structural identity, independent of the table: a tagged string per datum.
// Records sort their keys; tuples keep their order; an unordered array sorts
// its parts, which makes it a multiset, and its tag differs from a tuple's.
function structuralKey(value: unknown): string {
	if (Array.isArray(value)) {
		const parts = value.map(structuralKey);
		return isUnorderedData(value) ? `unordered[${parts.sort().join(",")}]` : `tuple[${parts.join(",")}]`;
	}
	if (value === null) return "null";
	if (typeof value === "object") {
		const record = value as Record<string, unknown>;
		const parts = Object.keys(record)
			.sort()
			.map((name) => `${JSON.stringify(name)}:${structuralKey(record[name])}`);
		return `record{${parts.join(",")}}`;
	}
	if (typeof value === "string") return `string:${JSON.stringify(value)}`;
	return `${typeof value}:${String(value)}`;
}

// A canonical value carries no mark the driver can copy, so it is compared
// with its data: an unordered array of the data matches the items in any
// order, everything else by position and key.
function matchesData(actual: unknown, data: Data): boolean {
	if (Array.isArray(data)) {
		if (!Array.isArray(actual) || actual.length !== data.length) return false;
		if (isUnorderedData(data)) return matchesInAnyOrder(actual, data);
		return data.every((item, index) => matchesData(actual[index], item));
	}
	if (!isObject(data)) return structuralKey(actual) === structuralKey(data);
	if (!isObject(actual) || Array.isArray(actual)) return false;
	const names = Object.keys(data).sort();
	const record = actual as Record<string, unknown>;
	return (
		Object.keys(record).sort().join("\0") === names.join("\0") && names.every((name) => matchesData(record[name], data[name]))
	);
}

function matchesInAnyOrder(actual: ReadonlyArray<unknown>, data: ReadonlyArray<Data>): boolean {
	if (actual.length === 0) return data.length === 0;
	const [first, ...rest] = actual;
	return data.some(
		(item, index) => matchesData(first, item) && matchesInAnyOrder(rest, [...data.slice(0, index), ...data.slice(index + 1)]),
	);
}

interface Peer {
	step: number;
	equal: boolean;
}

interface NestedExpectation {
	key: string;
	/** The parent is an unordered array, whose canonical order is the one first seen. */
	inAnyOrder: boolean;
}

interface HashExpectation {
	step: number;
	data: DataRecord | DataTuple;
	peers: Array<Peer>;
	nested: Array<NestedExpectation>;
}

interface RepeatExpectation {
	step: number;
	data: DataRecord | DataTuple;
}

interface HintExpectation {
	step: number;
	kind: HintKind;
	/** The hash step whose held result, or a part of it, is previous; undefined when previous is not a canonical result of this instance. */
	target: number | undefined;
	/** previous equals the data, so æ returns previous. */
	whole: boolean;
	/** Keys whose nested record or tuple equals the one of previous at that key, so the result holds that one. */
	parts: Array<string>;
	/** Strings that sit only inside parts equal to previous at the same position: the hinted call makes no charCodeAt call on them. */
	untouched: Array<string>;
	/** The data or previous holds an unordered array. */
	unordered: boolean;
}

interface Expected {
	hashes: Array<HashExpectation>;
	/** Hash steps that pass previous. */
	hints: Array<HintExpectation>;
	/** Steps that pass a result from before the last destroy() to æ. */
	rehashes: Array<number>;
	/** Steps that pass an input instance to æ again; the result equals its data. */
	repeats: Array<RepeatExpectation>;
}

function stringsOf(value: Data): Array<string> {
	if (typeof value === "string") return [value];
	if (!isObject(value)) return [];
	const keys = Array.isArray(value) ? [] : Object.keys(value);
	return [...keys, ...Object.values(value).flatMap(stringsOf)];
}

function sameKind(value: Data, previous: Data | undefined): previous is DataRecord | DataTuple {
	return isObject(value) && isObject(previous) && Array.isArray(value) === Array.isArray(previous);
}

function rehashable(value: Data, previous: Data | undefined): Array<string> {
	if (!isObject(value)) return [];
	if (!sameKind(value, previous)) return stringsOf(value);
	if (structuralKey(value) === structuralKey(previous)) return [];
	const keys = Array.isArray(value) ? [] : Object.keys(value);
	const before = previous as Record<string, Data>;
	return [
		...keys,
		...Object.entries(value).flatMap(([name, child]) =>
			typeof child === "string" ? [child] : rehashable(child, Object.hasOwn(before, name) ? before[name] : undefined),
		),
	];
}

function previousData(plan: Plan, hint: Hint): Data | undefined {
	switch (hint.kind) {
		case "held":
			return (plan.steps[hint.target] as HashStep).data;
		case "subtree": {
			const parent = (plan.steps[hint.target] as HashStep).data;
			return isUnorderedData(parent) ? undefined : (parent as Record<string, Data>)[hint.key];
		}
		case "none":
		case "destroyed":
		case "other":
		case "plain":
			return undefined;
	}
}

// A canonical unordered array keeps the order first seen, which may not be
// the order of the plan data at the hinted step: positions are judged only
// where neither side is an unordered array, and work only where neither
// side holds one.
function hintExpectation(plan: Plan, index: number, step: HashStep): HintExpectation {
	const previous = previousData(plan, step.hint);
	const target = previous === undefined ? undefined : (step.hint as HeldHint | SubtreeHint).target;
	const equal = (value: Data, other: Data) => structuralKey(value) === structuralKey(other);
	const pairs = sameKind(step.data, previous) && !isUnorderedData(step.data) && !isUnorderedData(previous);
	const before = previous as Record<string, Data>;
	const parts = pairs
		? Object.entries(step.data)
				.filter(([name, child]) => isObject(child) && Object.hasOwn(before, name) && equal(child, before[name]))
				.map(([name]) => name)
		: [];
	const rehashed =
		previous === undefined || holdsUnorderedData(step.data) || holdsUnorderedData(previous)
			? undefined
			: rehashable(step.data, previous);
	return {
		step: index,
		kind: step.hint.kind,
		target,
		whole: previous !== undefined && equal(step.data, previous),
		parts,
		untouched: rehashed === undefined ? [] : [...new Set(stringsOf(step.data))].filter((text) => !rehashed.includes(text)),
		unordered: holdsUnorderedData(step.data) || holdsUnorderedData(previous),
	};
}

// Peers are the results the caller holds at this hash that were returned
// since the last destroy(): L1 and L2 compare only those. A drop removes a
// result from the held set; destroy() starts a new epoch, and earlier results
// stay held (they can still be dropped and collected) but are not compared.
function model(plan: Plan): Expected {
	const held = new Map<number, { key: string; epoch: number; data: DataRecord | DataTuple }>();
	const hashes: Array<HashExpectation> = [];
	const hints: Array<HintExpectation> = [];
	const rehashes: Array<number> = [];
	const repeats: Array<RepeatExpectation> = [];
	let epoch = 0;
	plan.steps.forEach((step, index) => {
		switch (step.kind) {
			case "hash": {
				const structural = structuralKey(step.data);
				const peers: Array<Peer> = [];
				for (const [peer, entry] of held) {
					if (entry.epoch === epoch) peers.push({ step: peer, equal: entry.key === structural });
				}
				const inAnyOrder = isUnorderedData(step.data);
				const nested = Object.keys(step.data)
					.filter((name) => {
						const child = (step.data as Record<string, Data>)[name];
						return typeof child === "object" && child !== null;
					})
					.map((name) => ({ key: name, inAnyOrder }));
				hashes.push({ step: index, data: step.data, peers, nested });
				if (step.hint.kind !== "none") hints.push(hintExpectation(plan, index, step));
				held.set(index, { key: structural, epoch, data: step.data });
				break;
			}
			case "drop":
				held.delete(step.target);
				break;
			case "invalid":
			case "gc":
			case "collect":
				break;
			case "destroy":
				epoch += 1;
				break;
			case "rehash":
				rehashes.push(index);
				break;
			case "repeat": {
				const target = held.get(step.target);
				if (target !== undefined) repeats.push({ step: index, data: target.data });
				break;
			}
		}
	});
	return { hashes, hints, rehashes, repeats };
}

// ---------------------------------------------------------------- driver

type Haesh = ReturnType<typeof createHaesh>[0];

interface NestedObservation {
	key: string;
	sameAsChild?: boolean;
	inParent?: boolean;
	registered?: number;
	error?: string;
}

/** FinalizationRegistry.prototype.register calls made inside the æ call of the result and inside æ(c). */
interface RegisteredObservation {
	result: number;
	again: number;
}

interface HashObservation {
	step: number;
	error?: string;
	sameAs?: Array<number>;
	value?: unknown;
	again?: boolean | string;
	nested?: Array<NestedObservation>;
	/** Which of this step's æ returns came from before the last destroy(). */
	stale?: Array<string>;
	frozen?: Frozenness;
	registered?: RegisteredObservation;
	hint?: HintObservation;
}

interface HintObservation {
	/** Whether æ(v′) without previous, for a fresh v′ equal to v called right after, returns the same reference, or the error it threw. */
	unhinted: boolean | string;
	/** Whether the result is previous itself. */
	whole: boolean;
	/** Keys whose record or tuple in the result is the one of previous at that key. */
	parts: Array<string>;
	/** String.prototype.charCodeAt calls made inside the æ call that passed previous, per string. */
	reads: Array<[string, number]>;
}

interface RehashObservation {
	step: number;
	error?: string;
	stale?: boolean;
	frozen?: Frozenness;
}

interface RepeatObservation {
	step: number;
	error?: string;
	value?: unknown;
	stale?: boolean;
	frozen?: Frozenness;
}

/** Whether every record and tuple reachable from a returned value is frozen, none is, or some are. */
type Frozenness = "all" | "none" | "some";

function frozennessOf(value: unknown): Frozenness {
	let frozen = 0;
	let open = 0;
	const visit = (node: unknown) => {
		if (typeof node !== "object" || node === null) return;
		if (Object.isFrozen(node)) frozen += 1;
		else open += 1;
		for (const child of Object.values(node)) visit(child);
	};
	visit(value);
	if (open === 0) return "all";
	return frozen === 0 ? "none" : "some";
}

/** Entry counts of the internal state that `ref` exposes, read after every result was dropped and collected, or the error the read threw. */
interface StateObservation {
	node_table?: number;
	leaf_key_Map?: number;
	error?: string;
}

function sizesOf(state: State): StateObservation {
	try {
		return { node_table: state.node_table.size, leaf_key_Map: state.leaf_key_Map.size };
	} catch (error) {
		return { error: messageOf(error) };
	}
}

/** Where in the history it was read, how many times `ref` was called, and the brand of each field of State on the object it last received. */
interface RefObservation {
	at: string;
	calls: number;
	fields: Record<string, string> | null;
	/** The distinct typeof results of the node_table keys, sorted. */
	tableKeys: Array<string> | null;
}

const REF_FIELDS: Record<keyof State, string> = {
	input_node_Map: "[object WeakMap]",
	leaf_key_Map: "[object Map]",
	node_entry_Map: "[object WeakMap]",
	node_table: "[object Map]",
};

function tableKeysOf(state: State): Array<string> | null {
	if (!(state.node_table instanceof Map)) return null;
	return [...new Set([...state.node_table.keys()].map((key) => typeof key))].sort();
}

function fieldsOf(state: State): Record<string, string> {
	return Object.fromEntries(
		Object.keys(REF_FIELDS).map((name) => [name, Object.prototype.toString.call(state[name as keyof State])]),
	);
}

/** createHaesh itself, and errors production raised outside an æ call (its cleanup callbacks). */
interface ErrorsObservation {
	errors: Array<string>;
}

// Every reference æ returns, mapped weakly to the destroy() epoch it was first
// returned in, so the driver can tell an old reference without keeping it.
interface Returns {
	epoch: number;
	firstReturnedIn: WeakMap<object, number>;
}

function staleReturn(returns: Returns, value: unknown): boolean {
	if (typeof value !== "object" || value === null) return false;
	const first = returns.firstReturnedIn.get(value);
	if (first === undefined) {
		returns.firstReturnedIn.set(value, returns.epoch);
		return false;
	}
	return first < returns.epoch;
}

interface GcObservation {
	step: number;
	collected: Array<number>;
	/**
	 * At a collect step: dropped hash steps whose results are gone before any
	 * cleanup ran. `collected` stays empty there, because whether a cleanup
	 * from an earlier collection ran before this gc() follows the clock.
	 */
	cleared?: Array<number>;
	errors: Array<string>;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

// A copy that observation data accepts: a hole in a returned array is kept as
// HOLE, which no generated leaf equals.
const HOLE = "[hole]";

function snapshot(value: unknown): unknown {
	if (Array.isArray(value)) {
		return Array.from({ length: value.length }, (_, index) => (index in value ? snapshot(value[index]) : HOLE));
	}
	if (typeof value !== "object" || value === null) return value;
	const record: Record<string, unknown> = {};
	for (const name of Object.keys(value)) record[name] = snapshot((value as Record<string, unknown>)[name]);
	return record;
}

function rotate<T>(items: Array<T>, order: number): Array<T> {
	if (items.length < 2) return items;
	const shift = order % items.length;
	return [...items.slice(shift), ...items.slice(0, shift)];
}

const OTHER_NAN = new Float64Array(new Uint32Array([1, 0x7ff80000]).buffer)[0];

type Unordered = ReturnType<typeof createHaesh>[2];

// A fresh input, never a plan object: records get their keys in a rotated
// order, an unordered array gets its items rotated too and goes through the
// instance's unordered, and an odd order gives NaN another bit pattern.
function rebuild(value: Data, order: number, unordered: Unordered): Data {
	if (Array.isArray(value)) {
		const items = value.map((item) => rebuild(item, order, unordered));
		return isUnorderedData(value) ? unordered(rotate(items, order)) : items;
	}
	if (Number.isNaN(value) && order % 2 === 1) return OTHER_NAN;
	if (typeof value !== "object" || value === null) return value;
	const record: DataRecord = {};
	for (const name of rotate(Object.keys(value), order)) {
		record[name] = rebuild(value[name], order, unordered);
	}
	return record;
}

function freshInput(data: Data, order: number, unordered: Unordered): ObjectValue | ArrayValue {
	return rebuild(data, order, unordered) as ObjectValue | ArrayValue;
}

// A fresh top level whose nested records and tuples are already canonical:
// each child is hashed first and its result put in its place.
function shallowInput(
	æ: Haesh,
	data: Data,
	order: number,
	unordered: Unordered,
	returns: Returns,
	stale: Array<string>,
): ObjectValue | ArrayValue {
	const input = freshInput(data, order, unordered) as Record<string, unknown>;
	for (const name of Object.keys(input)) {
		const child = input[name];
		if (typeof child !== "object" || child === null) continue;
		const canonical: unknown = æ(child as ObjectValue);
		if (staleReturn(returns, canonical)) stale.push(`child ${name}`);
		input[name] = canonical;
	}
	return input as ObjectValue | ArrayValue;
}

function nestedOf(run: Run, meter: Meter, canonical: object, step: HashStep, stale: Array<string>): Array<NestedObservation> {
	const { æ, unordered, returns } = run;
	const parent = canonical as Record<string, unknown>;
	const nested: Array<NestedObservation> = [];
	for (const name of Object.keys(step.data)) {
		const child = (step.data as Record<string, Data>)[name];
		if (typeof child !== "object" || child === null) continue;
		try {
			const input = freshInput(child, step.order + 1, unordered);
			const before = meter.registered;
			const shared: unknown = æ(input);
			const registered = meter.registered - before;
			if (staleReturn(returns, shared)) stale.push(`nested ${name}`);
			nested.push({
				key: name,
				sameAsChild: parent[name] === shared,
				inParent: Object.values(parent).includes(shared),
				registered,
			});
		} catch (error) {
			nested.push({ key: name, error: messageOf(error) });
		}
	}
	return nested;
}

// The driver's view of the instance under test. Held results, their input
// instances and weak references to every result live here; a drop deletes the
// result and its input.
interface Meter {
	open: boolean;
	registered: number;
}

interface Run {
	æ: Haesh;
	unordered: Unordered;
	held: Map<number, object>;
	inputs: Map<number, object>;
	weak: Map<number, WeakRef<object>>;
	registry: FinalizationRegistry<number>;
	returns: Returns;
	observe: (checkpoint: string, value: unknown) => void;
}

/** A second instance with the same options, whose results a hint passes. */
interface Other {
	æ: Haesh;
	unordered: Unordered;
}

// Synchronous on purpose: the canonical value lives only in this frame and in
// `held`, so dropping it from `held` leaves nothing in the async driver frame
// that would keep it alive across a gc step.
function previousOf(run: Run, other: Other, step: HashStep): unknown {
	switch (step.hint.kind) {
		case "none":
			return undefined;
		case "held":
		case "destroyed":
			return run.held.get(step.hint.target);
		case "subtree":
			return (run.held.get(step.hint.target) as Record<string, unknown> | undefined)?.[step.hint.key];
		case "other":
			return other.æ(freshInput(step.data, step.order + 1, other.unordered));
		case "plain":
			return freshInput(step.data, step.order + 1, run.unordered);
	}
}

function readCounted(æ: Haesh, input: ObjectValue | ArrayValue, previous: unknown, reads: Map<string, number>): object {
	const charCodeAt = String.prototype.charCodeAt;
	String.prototype.charCodeAt = function (this: string, index: number): number {
		reads.set(this, (reads.get(this) ?? 0) + 1);
		return charCodeAt.call(this, index);
	};
	try {
		return æ(input, previous) as object;
	} finally {
		String.prototype.charCodeAt = charCodeAt;
	}
}

function hintObservation(run: Run, step: HashStep, canonical: object, previous: unknown, reads: Map<string, number>): HintObservation {
	let unhinted: boolean | string;
	try {
		unhinted = run.æ(freshInput(step.data, step.order + 1, run.unordered)) === canonical;
	} catch (error) {
		unhinted = messageOf(error);
	}
	const before = (isObject(previous) ? previous : {}) as Record<string, unknown>;
	const parts = Object.entries(isObject(canonical) ? canonical : {})
		.filter(([name, child]) => isObject(child) && Object.hasOwn(before, name) && before[name] === child)
		.map(([name]) => name);
	return { unhinted, whole: canonical === previous, parts, reads: [...reads] };
}

function hashStep(run: Run, meter: Meter, other: Other, index: number, step: HashStep): void {
	const { æ, unordered, held, returns, observe } = run;
	const stale: Array<string> = [];
	const reads = new Map<string, number>();
	let input: ObjectValue | ArrayValue;
	let canonical: object;
	let previous: unknown;
	let result: number;
	try {
		input = step.shallow
			? shallowInput(æ, step.data, step.order, unordered, returns, stale)
			: freshInput(step.data, step.order, unordered);
		previous = previousOf(run, other, step);
		const before = meter.registered;
		canonical = readCounted(æ, input, previous, reads);
		result = meter.registered - before;
	} catch (error) {
		observe("hash", { step: index, error: messageOf(error) } satisfies HashObservation);
		return;
	}
	if (staleReturn(returns, canonical)) stale.push("result");
	const sameAs = [...held].filter(([, value]) => value === canonical).map(([peer]) => peer);
	let again: boolean | string;
	const beforeAgain = meter.registered;
	try {
		const repeated: unknown = æ(canonical as ObjectValue);
		if (staleReturn(returns, repeated)) stale.push("again");
		again = repeated === canonical;
	} catch (error) {
		again = messageOf(error);
	}
	const registered = { result, again: meter.registered - beforeAgain };
	const nested = nestedOf(run, meter, canonical, step, stale);
	const hint = step.hint.kind === "none" ? undefined : hintObservation(run, step, canonical, previous, reads);
	observe("hash", {
		step: index,
		sameAs,
		value: snapshot(canonical),
		again,
		nested,
		stale,
		frozen: frozennessOf(canonical),
		registered,
		hint,
	} satisfies HashObservation);
	held.set(index, canonical);
	run.inputs.set(index, input);
	if (typeof canonical === "object" && canonical !== null) {
		run.weak.set(index, new WeakRef(canonical));
		run.registry.register(canonical, index);
	}
}

interface InvalidObservation {
	step: number;
	outcome: string;
}

// The Date goes after every other entry: "d" sorts after the generated keys,
// and a tuple gets it last, so the walk has written for the other entries
// before it throws.
function withDate(container: Record<string, unknown>, nested: boolean): void {
	if (nested) {
		const children = Object.values(container).filter((child) => typeof child === "object" && child !== null);
		const last = children.at(-1);
		if (last !== undefined) {
			withDate(last as Record<string, unknown>, false);
			return;
		}
	}
	if (Array.isArray(container)) container.push(new Date(0));
	else container.d = new Date(0);
}

function invalidStep(run: Run, index: number, step: InvalidStep): void {
	const input = freshInput(step.data, 0, run.unordered) as Record<string, unknown>;
	withDate(input, step.nested);
	let outcome = "returned";
	try {
		run.æ(input as ObjectValue);
	} catch (error) {
		outcome = error instanceof TypeError ? "TypeError" : messageOf(error);
	}
	run.observe("invalid", { step: index, outcome } satisfies InvalidObservation);
}

function rehashStep(run: Run, index: number, step: RehashStep): void {
	const input = run.held.get(step.target);
	if (input === undefined) return;
	try {
		const result: unknown = run.æ(input as ObjectValue);
		run.observe("rehash", {
			step: index,
			stale: staleReturn(run.returns, result),
			frozen: frozennessOf(result),
		} satisfies RehashObservation);
	} catch (error) {
		run.observe("rehash", { step: index, error: messageOf(error) } satisfies RehashObservation);
	}
}

function repeatStep(run: Run, index: number, step: RepeatStep): void {
	const input = run.inputs.get(step.target);
	if (input === undefined) return;
	try {
		const result: unknown = run.æ(input as ObjectValue);
		run.observe("repeat", {
			step: index,
			value: snapshot(result),
			stale: staleReturn(run.returns, result),
			frozen: frozennessOf(result),
		} satisfies RepeatObservation);
	} catch (error) {
		run.observe("repeat", { step: index, error: messageOf(error) } satisfies RepeatObservation);
	}
}

const MIN_COLLECT_ROUNDS = 4;
const COLLECT_ROUNDS = 25;

function nextTask(ms: number): Promise<void> {
	return new Promise((settle) => setTimeout(settle, ms));
}

// Waits on the driver's own registry, not on the clock: it collects until
// every dropped result that is gone has had its cleanup run, and once more so
// that production's cleanups from the same collection have run as well; a
// value can need several collections, so it collects at least four times. The
// round limit only bounds a run in which collection never settles. Each gc()
// starts a new job, because a value created or dereferenced in the current
// job survives it.
async function collectGarbage(collect: () => void, run: Run, collected: Array<number>): Promise<void> {
	for (let round = 0; round < COLLECT_ROUNDS; round++) {
		await nextTask(0);
		collect();
		await nextTask(0);
		const pending = [...run.weak].some(
			([hashed, ref]) => !run.held.has(hashed) && !collected.includes(hashed) && ref.deref() === undefined,
		);
		if (round >= MIN_COLLECT_ROUNDS - 1 && !pending) break;
	}
	await nextTask(0);
}

// Production's cleanup callbacks run outside any æ call, so an error there is
// an uncaught exception. While the driver runs, it takes the process's
// listeners for that event and records each error, so the check rejects it
// instead of the test run failing on it.
function meterRegistry(meter: Meter): () => void {
	const register = FinalizationRegistry.prototype.register;
	FinalizationRegistry.prototype.register = function (
		this: FinalizationRegistry<unknown>,
		...args: Parameters<FinalizationRegistry<unknown>["register"]>
	) {
		if (meter.open) meter.registered += 1;
		return register.apply(this, args);
	};
	return () => {
		FinalizationRegistry.prototype.register = register;
	};
}

function metered(æ: Haesh, meter: Meter): Haesh {
	return ((value: ObjectValue | ArrayValue, previous?: unknown) => {
		meter.open = true;
		try {
			return æ(value, previous);
		} finally {
			meter.open = false;
		}
	}) as Haesh;
}

function captureUncaught(errors: Array<string>): () => void {
	const previous = process.listeners("uncaughtException");
	process.removeAllListeners("uncaughtException");
	const listener = (error: unknown) => {
		errors.push(messageOf(error));
	};
	process.on("uncaughtException", listener);
	return () => {
		process.removeListener("uncaughtException", listener);
		for (const restored of previous) process.on("uncaughtException", restored);
	};
}

interface FoldObservation {
	longest: number;
}

function foldTable(state: State, folded: FoldObservation): void {
	const table = state.node_table;
	const { get, set, delete: remove } = Map.prototype;
	table.get = () => get.call(table, 0);
	table.set = (_hash, entry) => {
		set.call(table, 0, entry);
		folded.longest = Math.max(folded.longest, longestChain(state));
		return table;
	};
	table.delete = () => remove.call(table, 0);
}

// Runs the plan on one fresh instance. The driver's FinalizationRegistry
// records which hash steps' results were collected, observed at each gc step,
// so the reach counts show that the gc steps freed something. A plan with a gc
// or collect step ends by dropping every result and collecting once more, so a
// cleanup error is recorded in this history and not in a later one; a plan
// without one sets no timer, so the work bound judges it. With `drain`, every
// plan ends that way, and the driver then observes the entry counts of the
// state that `ref` exposes.
async function driver(
	plan: Plan,
	observe: (checkpoint: string, value: unknown) => void,
	drain = false,
	fold = false,
): Promise<void> {
	const collect = (globalThis as { gc?: (options?: { type: "major"; flavor: "last-resort" }) => void }).gc;
	if (typeof collect !== "function") {
		throw new Error(
			'haesh oracle setup: globalThis.gc is missing. Run Vitest with pool "forks" and execArgv ["--expose-gc"].',
		);
	}
	const errors: Array<string> = [];
	const release = captureUncaught(errors);
	const meter: Meter = { open: false, registered: 0 };
	const unmeter = meterRegistry(meter);
	try {
		let instance: ReturnType<typeof createHaesh>;
		let state: State | undefined;
		let calls = 0;
		const observeRef = (at: string) =>
			observe("ref", {
				at,
				calls,
				fields: state === undefined ? null : fieldsOf(state),
				tableKeys: state === undefined ? null : tableKeysOf(state),
			} satisfies RefObservation);
		try {
			const options: CreateOptions = {
				ref: (exposed) => {
					state = exposed;
					calls += 1;
				},
			};
			if (plan.freeze !== undefined) options.freeze = plan.freeze;
			instance = createHaesh(options);
			const [æ, destroy, unordered] = instance;
			if (typeof æ !== "function" || typeof destroy !== "function" || typeof unordered !== "function") {
				throw new TypeError("createHaesh returned no [æ, destroy, unordered] triple");
			}
		} catch (error) {
			observe("create", { errors: [messageOf(error)] } satisfies ErrorsObservation);
			return;
		}
		observeRef("createHaesh");
		const folded: FoldObservation = { longest: 0 };
		if (fold && state !== undefined) foldTable(state, folded);
		const [æ, destroy, unordered] = instance;
		const collected: Array<number> = [];
		const [otherHaesh, , otherUnordered] = createHaesh({ freeze: plan.freeze });
		const other: Other = { æ: otherHaesh, unordered: otherUnordered };
		const run: Run = {
			æ: metered(æ, meter),
			unordered,
			held: new Map(),
			inputs: new Map(),
			weak: new Map(),
			registry: new FinalizationRegistry<number>((step) => {
				collected.push(step);
			}),
			returns: { epoch: 0, firstReturnedIn: new WeakMap() },
			observe,
		};
		for (let index = 0; index < plan.steps.length; index++) {
			const step = plan.steps[index];
			switch (step.kind) {
				case "hash":
					hashStep(run, meter, other, index, step);
					break;
				case "invalid":
					invalidStep(run, index, step);
					break;
				case "drop":
					run.held.delete(step.target);
					run.inputs.delete(step.target);
					break;
				case "gc":
					await collectGarbage(collect, run, collected);
					observe("gc", {
						step: index,
						collected: [...collected].sort((a, b) => a - b),
						errors: [...errors],
					} satisfies GcObservation);
					break;
				case "collect": {
					await nextTask(0);
					collect({ type: "major", flavor: "last-resort" });
					const cleared = [...run.weak]
						.filter(([hashed, ref]) => !run.held.has(hashed) && ref.deref() === undefined)
						.map(([hashed]) => hashed);
					observe("gc", { step: index, collected: [], cleared, errors: [...errors] } satisfies GcObservation);
					break;
				}
				case "destroy":
					destroy();
					run.returns.epoch += 1;
					if (fold && state !== undefined) foldTable(state, folded);
					observeRef(`destroy() at step ${index}`);
					break;
				case "rehash":
					rehashStep(run, index, step);
					break;
				case "repeat":
					repeatStep(run, index, step);
					break;
			}
		}
		observeRef("the last step");
		if (drain || plan.steps.some((step) => step.kind === "gc" || step.kind === "collect")) {
			run.held.clear();
			run.inputs.clear();
			await collectGarbage(collect, run, collected);
		}
		observeRef("the end of the history");
		if (drain && state !== undefined) observe("state", sizesOf(state));
		if (fold) observe("fold", { longest: folded.longest } satisfies FoldObservation);
		observe("uncaught", { errors } satisfies ErrorsObservation);
	} finally {
		unmeter();
		release();
	}
}

// ---------------------------------------------------------------- reach

const HELD_REHASHED = "held value re-hashed";
const DIFFERENT_HELD = "different data held together";
const NESTED = "nested record or tuple";
const DROPPED_COLLECTED = "dropped value collected";
const COLLECTED_AFTER_DESTROY = "value from before destroy() collected after it";
const OLD_REFERENCE_HASHED = "reference from before destroy() passed to æ";
const CLEARED_BEFORE_CLEANUP = "dropped value gone before its cleanup ran";
const INPUT_REPEATED = "same input instance passed again";
const CANONICAL_CHILDREN = "fresh input with canonical children";
const THREW_PART_WAY = "input that throws part way";
const LONG_PAIR_ACROSS_GC = "held long string re-hashed after gc, another long string of its length hashed before it";
const HINT_EQUAL = "previous equal to the data";
const HINT_PART_CHANGED = "previous with an equal part and a changed part";
const HINT_SUBTREE = "previous is a part of a held result";
const HINT_PLAIN = "previous is a plain object";
const HINT_OTHER = "previous is a result of another instance";
const HINT_DESTROYED = "previous is a result from before destroy()";
const HINT_UNORDERED = "previous or the data holds an unordered array";

const HINT_STATES = [HINT_EQUAL, HINT_PART_CHANGED, HINT_SUBTREE, HINT_PLAIN, HINT_OTHER, HINT_DESTROYED, HINT_UNORDERED];

const STATES = [
	HELD_REHASHED,
	DIFFERENT_HELD,
	NESTED,
	DROPPED_COLLECTED,
	COLLECTED_AFTER_DESTROY,
	OLD_REFERENCE_HASHED,
	CLEARED_BEFORE_CLEANUP,
	INPUT_REPEATED,
	CANONICAL_CHILDREN,
	THREW_PART_WAY,
];

function longStringsOf(data: Data): Array<string> {
	if (typeof data === "string") return data.length >= 4096 ? [data] : [];
	if (typeof data !== "object" || data === null) return [];
	return Object.values(data).flatMap(longStringsOf);
}

function longPairAcrossGc(plan: Plan, hash: HashExpectation, peer: Peer): boolean {
	const own = longStringsOf(hash.data);
	return (
		own.length > 0 &&
		plan.steps.slice(peer.step + 1, hash.step).some((step) => step.kind === "gc" || step.kind === "collect") &&
		plan.steps
			.slice(0, peer.step)
			.some(
				(step) =>
					step.kind === "hash" &&
					longStringsOf(step.data).some((other) => !own.includes(other) && own.some((value) => value.length === other.length)),
			)
	);
}

function reached(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Array<string> {
	const states = new Set<string>();
	for (const hash of expected.hashes) {
		if (hash.peers.some((peer) => peer.equal)) states.add(HELD_REHASHED);
		if (hash.peers.some((peer) => !peer.equal)) states.add(DIFFERENT_HELD);
		if (hash.nested.length > 0) states.add(NESTED);
		if (hash.peers.some((peer) => peer.equal && longPairAcrossGc(plan, hash, peer))) states.add(LONG_PAIR_ACROSS_GC);
	}
	for (const hint of expected.hints) {
		if (hint.whole) states.add(HINT_EQUAL);
		if (!hint.whole && hint.parts.length > 0) states.add(HINT_PART_CHANGED);
		if (hint.kind === "subtree") states.add(HINT_SUBTREE);
		if (hint.kind === "plain") states.add(HINT_PLAIN);
		if (hint.kind === "other") states.add(HINT_OTHER);
		if (hint.kind === "destroyed") states.add(HINT_DESTROYED);
		if (hint.unordered && hint.target !== undefined) states.add(HINT_UNORDERED);
	}
	if (expected.rehashes.length > 0) states.add(OLD_REFERENCE_HASHED);
	if (expected.repeats.length > 0) states.add(INPUT_REPEATED);
	if (plan.steps.some((step) => step.kind === "invalid")) states.add(THREW_PART_WAY);
	if (plan.steps.some((step) => step.kind === "hash" && step.shallow && Object.values(step.data).some((child) => typeof child === "object" && child !== null))) {
		states.add(CANONICAL_CHILDREN);
	}
	for (const observation of trace) {
		if (observation.checkpoint !== "gc") continue;
		const gc = observation.value as GcObservation;
		if (gc.collected.length > 0) states.add(DROPPED_COLLECTED);
		if ((gc.cleared?.length ?? 0) > 0) states.add(CLEARED_BEFORE_CLEANUP);
		const destroyedAfter = (hashed: number) =>
			plan.steps.some((step, index) => step.kind === "destroy" && index > hashed && index < gc.step);
		if (gc.collected.some(destroyedAfter)) states.add(COLLECTED_AFTER_DESTROY);
	}
	return [...states];
}

function hashOf(item: number, order = 0, shallow = false, hint: HintKind = "none", source = 0): HashCommand {
	return { kind: "hash", item, order, shallow, hint, source };
}

// Each construction keeps the generated options and replaces the pool and the
// commands with a fixed boundary shape the arbitrary can generate.
const constructed = [
	{
		name: "record dropped before destroy(), equal record held after it",
		enters: [HELD_REHASHED, DROPPED_COLLECTED, COLLECTED_AFTER_DESTROY],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [{ kind: "record", entries: [["a", 1]] }],
			commands: [
				hashOf(0),
				{ kind: "drop", slot: 0 },
				{ kind: "destroy" },
				hashOf(0),
				{ kind: "gc" },
				hashOf(0, 1),
			],
		}),
	},
	{
		name: 'tuple ["x"] dropped before destroy(), ["y"] held after it',
		enters: [HELD_REHASHED, DROPPED_COLLECTED, COLLECTED_AFTER_DESTROY],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: ["x"] },
				{ kind: "tuple", items: ["y"] },
			],
			commands: [hashOf(0), { kind: "drop", slot: 0 }, { kind: "destroy" }, hashOf(1), { kind: "gc" }, hashOf(1, 1)],
		}),
	},
	{
		name: "nested records held, a tuple dropped and collected, no destroy()",
		enters: [HELD_REHASHED, DIFFERENT_HELD, NESTED, DROPPED_COLLECTED],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "record", entries: [["a", { kind: "record", entries: [["b", 1]] }]] },
				{ kind: "record", entries: [["a", { kind: "record", entries: [["b", 0]] }]] },
				{ kind: "tuple", items: ["x"] },
			],
			commands: [hashOf(0), hashOf(2), { kind: "drop", slot: 1 }, hashOf(1), { kind: "gc" }, hashOf(0, 1)],
		}),
	},
	{
		name: "record held across destroy(), passed to æ, then hashed fresh",
		enters: [HELD_REHASHED, OLD_REFERENCE_HASHED],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [{ kind: "record", entries: [["a", 1]] }],
			commands: [hashOf(0), { kind: "destroy" }, { kind: "rehash", slot: 0 }, hashOf(0, 1)],
		}),
	},
	{
		name: 'tuple ["x"] dropped and collected inside held ["x", undefined] and ["x", "y"]',
		enters: [HELD_REHASHED, DIFFERENT_HELD, DROPPED_COLLECTED],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: ["x", undefined] },
				{ kind: "tuple", items: ["x"] },
				{ kind: "tuple", items: ["x", "y"] },
			],
			commands: [hashOf(0), hashOf(1), hashOf(2), { kind: "drop", slot: 1 }, { kind: "gc" }],
		}),
	},
	{
		name: 'tuple ["x", "y"] dropped and collected beside held ["x", undefined]',
		enters: [HELD_REHASHED, DIFFERENT_HELD, DROPPED_COLLECTED],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: ["x", "y"] },
				{ kind: "tuple", items: ["x", undefined] },
			],
			commands: [hashOf(0), hashOf(1), { kind: "drop", slot: 0 }, { kind: "gc" }],
		}),
	},
	{
		name: "a record collected before its cleanup ran, equal record hashed in between",
		enters: [HELD_REHASHED, DROPPED_COLLECTED, CLEARED_BEFORE_CLEANUP],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [{ kind: "record", entries: [["a", 1]] }],
			commands: [{ kind: "cycle", item: 0, destroy: false, collect: true }],
		}),
	},
	{
		name: "strings, null and undefined in one tuple position, all held",
		enters: [HELD_REHASHED, DIFFERENT_HELD],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: ["x"] },
				{ kind: "tuple", items: ["y"] },
				{ kind: "tuple", items: [null] },
				{ kind: "tuple", items: [undefined] },
			],
			commands: [hashOf(0), hashOf(1), hashOf(2), hashOf(3)],
		}),
	},
	{
		name: "records with nested tuples, fresh and with canonical children, inputs repeated, no gc",
		enters: [HELD_REHASHED, DIFFERENT_HELD, NESTED, INPUT_REPEATED, CANONICAL_CHILDREN, OLD_REFERENCE_HASHED],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "record", entries: [["a", { kind: "tuple", items: ["x"] }]] },
				{ kind: "record", entries: [["a", { kind: "tuple", items: ["y"] }]] },
			],
			commands: [
				hashOf(0),
				hashOf(1),
				hashOf(0, 1, true),
				{ kind: "repeat", slot: 0 },
				{ kind: "repeat", slot: 1 },
				{ kind: "destroy" },
				{ kind: "repeat", slot: 0 },
				{ kind: "rehash", slot: 1 },
			],
		}),
	},
	{
		name: 'tuples ["x", "y"] and ["y", "x"] held under the default options',
		enters: [HELD_REHASHED, DIFFERENT_HELD],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: ["x", "y"] },
				{ kind: "tuple", items: ["y", "x"] },
			],
			commands: [hashOf(0), hashOf(1)],
		}),
	},
	// The tuple twin of the record cycle above: a dead tuple is still in the
	// table when equal data is hashed again.
	{
		name: 'tuple ["x"] collected before its cleanup ran, equal tuple hashed in between',
		enters: [HELD_REHASHED, DROPPED_COLLECTED, CLEARED_BEFORE_CLEANUP],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [{ kind: "tuple", items: ["x"] }],
			commands: [{ kind: "cycle", item: 0, destroy: false, collect: true }],
		}),
	},	{
		name: "records and tuples that throw part way, at the top level and nested",
		enters: [NESTED, THREW_PART_WAY],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "record", entries: [["a", "x"], ["b", { kind: "tuple", items: ["y", "x"] }]] },
				{ kind: "tuple", items: ["x", { kind: "record", entries: [["a", "y"]] }] },
			],
			commands: [
				{ kind: "invalid", item: 0, nested: false },
				{ kind: "invalid", item: 0, nested: true },
				{ kind: "invalid", item: 1, nested: false },
				{ kind: "invalid", item: 1, nested: true },
				hashOf(1),
			],
		}),
	},
	{
		name: "records of 17 and 16 keys in reverse order with NaN values, hashed again with another NaN bit pattern",
		enters: [HELD_REHASHED, DIFFERENT_HELD],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "record", entries: [...KEYS].reverse().map((name): [Key, Shape] => [name, Number.NaN]) },
				{ kind: "record", entries: KEYS.slice(0, 16).reverse().map((name): [Key, Shape] => [name, Number.NaN]) },
			],
			commands: [hashOf(0), hashOf(1)],
		}),
	},
	{
		name: 'unordered [] and ["x"] held beside the tuple []',
		enters: [DIFFERENT_HELD],
		build: (generated: History): History => ({
			freeze: generated.freeze,
			pool: [
				{ kind: "tuple", items: [], unordered: true },
				{ kind: "tuple", items: ["x"], unordered: true },
				{ kind: "tuple", items: [] },
			],
			commands: [hashOf(0), hashOf(1), hashOf(2)],
		}),
	},
];

const CLEAN = constructed[2].name;
const UNORDERED_HELD = constructed[constructed.length - 1].name;
const ACROSS_DESTROY = constructed[3].name;

const CYCLE = constructed[6].name;

const histories = {
	arbitrary,
	states: STATES,
	measured: [LONG_PAIR_ACROSS_GC, ...HINT_STATES],
	runs: ORACLE_RUNS,
	fixedSeeds: [20261209],
	constructed,
	bases: 1,
};

const sameReferenceHistories = {
	...histories,
	states: [...STATES, LONG_PAIR_ACROSS_GC],
	measured: HINT_STATES,
	constructed: [
		...constructed,
		{
			name: "record with a long string held across gc, a long string of its length that differs in one character hashed first",
			enters: [HELD_REHASHED, DIFFERENT_HELD, LONG_PAIR_ACROSS_GC],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{ kind: "record", entries: [["a", LONG]] },
					{ kind: "record", entries: [["a", LONG_PEER]] },
				],
				commands: [hashOf(0), hashOf(1), { kind: "gc" }, hashOf(1, 1)],
			}),
		},
	],
};

// ---------------------------------------------------------------- checks

const L1 = "same data, same reference";
const L2 = "different data, different reference";
const L3 = "canonical value equals its data";
const L4 = "nested values are shared";
const L5 = "no throw on valid input";
const L6 = "no reference from before destroy()";

const TIMEOUT_MS = 40_000;

function rehashObservations(trace: ReadonlyArray<Observation>): Map<number, RehashObservation> {
	const byStep = new Map<number, RehashObservation>();
	for (const observation of trace) {
		if (observation.checkpoint !== "rehash") continue;
		const rehash = observation.value as RehashObservation;
		byStep.set(rehash.step, rehash);
	}
	return byStep;
}

function repeatObservations(trace: ReadonlyArray<Observation>): Map<number, RepeatObservation> {
	const byStep = new Map<number, RepeatObservation>();
	for (const observation of trace) {
		if (observation.checkpoint !== "repeat") continue;
		const repeat = observation.value as RepeatObservation;
		byStep.set(repeat.step, repeat);
	}
	return byStep;
}

// Errors outside an æ call's return: createHaesh failing, and errors that
// production's cleanup raised, seen at gc steps and when the driver ends.
function errorsOutsideCalls(trace: ReadonlyArray<Observation>): Array<string> {
	const errors = new Set<string>();
	for (const observation of trace) {
		if (!["create", "gc", "uncaught"].includes(observation.checkpoint)) continue;
		for (const error of (observation.value as ErrorsObservation).errors) errors.add(error);
	}
	return [...errors];
}

function hashObservations(trace: ReadonlyArray<Observation>): Map<number, HashObservation> {
	const byStep = new Map<number, HashObservation>();
	for (const observation of trace) {
		if (observation.checkpoint !== "hash") continue;
		const hash = observation.value as HashObservation;
		byStep.set(hash.step, hash);
	}
	return byStep;
}

// A step whose hash threw has no reference; L5 reports it, and the identity
// laws compare only steps that returned.
function checkSameReference(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		if (actual?.sameAs === undefined) continue;
		for (const peer of hash.peers) {
			if (!peer.equal || observed.get(peer.step)?.sameAs === undefined) continue;
			if (!actual.sameAs.includes(peer.step)) {
				return violation(
					"hash",
					`step ${hash.step} hashed data structurally equal to the held result of step ${peer.step}, but æ returned a different reference`,
					L1,
					{ actual: actual.sameAs, expected: hash.peers.filter((p) => p.equal).map((p) => p.step) },
				);
			}
		}
	}
	return pass;
}

function checkDifferentReference(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		if (actual?.sameAs === undefined) continue;
		for (const peer of hash.peers) {
			if (peer.equal || !actual.sameAs.includes(peer.step)) continue;
			return violation(
				"hash",
				`step ${hash.step} hashed data structurally different from the held result of step ${peer.step}, but æ returned that same reference`,
				L2,
				{ actual: actual.sameAs, expected: hash.peers.filter((p) => p.equal).map((p) => p.step) },
			);
		}
	}
	return pass;
}

function checkEqualsData(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		if (actual === undefined || actual.error !== undefined) continue;
		if (!matchesData(actual.value, hash.data)) {
			return violation("hash", `the canonical value of step ${hash.step} is not structurally equal to its data`, L3, {
				actual: actual.value,
				expected: hash.data,
			});
		}
		if (actual.again !== true) {
			return violation("hash", `æ(æ(d)) is not æ(d) at step ${hash.step}`, L3, {
				actual: actual.again,
				expected: true,
			});
		}
	}
	const repeated = repeatObservations(trace);
	for (const repeat of expected.repeats) {
		const actual = repeated.get(repeat.step);
		if (actual === undefined || actual.error !== undefined) continue;
		if (!matchesData(actual.value, repeat.data)) {
			return violation("repeat", `æ on a repeated input instance at step ${repeat.step} is not structurally equal to its data`, L3, {
				actual: actual.value,
				expected: repeat.data,
			});
		}
	}
	return pass;
}

// A canonical unordered array keeps the order first seen, so for an unordered
// parent the shared child only has to be one of its elements.
function checkNestedShared(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		if (actual?.nested === undefined) continue;
		for (const owed of hash.nested) {
			const nested = actual.nested.find((entry) => entry.key === owed.key);
			if (nested === undefined || nested.error !== undefined) continue;
			const shared = owed.inAnyOrder ? nested.inParent : nested.sameAsChild;
			if (shared !== true) {
				return violation(
					"hash",
					`æ(d)[${JSON.stringify(owed.key)}] is not æ(d[${JSON.stringify(owed.key)}]) at step ${hash.step}`,
					L4,
					{ actual: nested, expected: { key: owed.key, shared: true } },
				);
			}
		}
	}
	return pass;
}

function checkNoThrow(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		const errors = [
			actual === undefined ? "no observation" : actual.error,
			typeof actual?.again === "string" ? actual.again : undefined,
			...(actual?.nested ?? []).map((entry) => entry.error),
		].filter((error) => error !== undefined);
		if (errors.length > 0) {
			return violation("hash", `æ threw on valid data at step ${hash.step}`, L5, {
				actual: errors,
				expected: [],
			});
		}
	}
	const rehashed = rehashObservations(trace);
	for (const step of expected.rehashes) {
		const error = rehashed.get(step)?.error;
		if (error !== undefined) {
			return violation("rehash", `æ threw on a value from before destroy() at step ${step}`, L5, {
				actual: [error],
				expected: [],
			});
		}
	}
	const repeated = repeatObservations(trace);
	for (const repeat of expected.repeats) {
		const error = repeated.get(repeat.step)?.error;
		if (error !== undefined) {
			return violation("repeat", `æ threw on a repeated input instance at step ${repeat.step}`, L5, {
				actual: [error],
				expected: [],
			});
		}
	}
	const outside = errorsOutsideCalls(trace);
	if (outside.length > 0) {
		return violation("uncaught", "createHaesh or a cleanup of the instance threw", L5, {
			actual: outside,
			expected: [],
		});
	}
	return pass;
}

function checkNoOldReference(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const stale = observed.get(hash.step)?.stale ?? [];
		if (stale.length > 0) {
			return violation("hash", `æ returned a reference from before destroy() at step ${hash.step}`, L6, {
				actual: stale,
				expected: [],
			});
		}
	}
	const rehashed = rehashObservations(trace);
	for (const step of expected.rehashes) {
		if (rehashed.get(step)?.stale === true) {
			return violation("rehash", `æ(c) returned c, a reference from before destroy(), at step ${step}`, L6, {
				actual: true,
				expected: false,
			});
		}
	}
	const repeated = repeatObservations(trace);
	for (const repeat of expected.repeats) {
		if (repeated.get(repeat.step)?.stale === true) {
			return violation("repeat", `æ on a repeated input instance returned a reference from before destroy() at step ${repeat.step}`, L6, {
				actual: true,
				expected: false,
			});
		}
	}
	return pass;
}

// ---------------------------------------------------------------- calibrations

function corruptFirstHash(
	trace: ReadonlyArray<Observation>,
	matches: (hash: HashObservation) => boolean,
	change: (hash: HashObservation) => HashObservation,
): ReadonlyArray<Observation> | undefined {
	const index = trace.findIndex(
		(observation) => observation.checkpoint === "hash" && matches(observation.value as HashObservation),
	);
	if (index === -1) return undefined;
	return trace.map((observation, at) =>
		at === index ? { checkpoint: "hash", value: change(observation.value as HashObservation) } : observation,
	);
}

const shared = { resolve, model, reached, driver, timeout: TIMEOUT_MS };

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-same-data-same-reference",
	work: { ratio: 1.02 },
	law: {
		statement:
			"For every history on one instance and every datum d whose result c the caller still holds, with no destroy() since c was returned, æ(d′) === c for every fresh structurally equal d′ (records in any key order, tuples in order, unordered arrays in any order).",
		authority:
			'README.md:6 ("Call æ twice with structurally equal data and you get the same reference back") and README.md:8-9. Approved by Martin Adamko (GitHub attitude), 2026-12-09. Decision by Martin Adamko (GitHub attitude), 2026-12-09: destroy() is a cleanup function that frees the memory; it does not destroy the instance, and the instance stays in use after it; a value B created after destroy() and held keeps its entry when the garbage collector frees a value A created before it. Decision by Martin Adamko (GitHub attitude), 2026-12-13: every array is a tuple unless it went through the unordered that createHaesh returns, which makes it a multiset, a different value from the tuple of the same items.',
		limits:
			"Results from before the last destroy() are not compared. No functions, -0, prototype-named or symbol keys, or inputs mutated after hashing. gc is forced with gc() and short timeouts; a value the engine keeps alive is not collected.",
	},
	histories: sameReferenceHistories,
	check: checkSameReference,
	calibrations: [
		{
			name: "a re-hash of held data returns a new reference",
			law: L1,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => (hash.sameAs?.length ?? 0) > 0,
					(hash) => ({ ...hash, sameAs: [] }),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-different-data-different-reference",
	law: {
		statement:
			"For every two structurally different data hashed on one instance and both held, with no destroy() between them, æ returns different references.",
		authority: "README.md:8-9 (records unordered, tuples ordered). Approved by Martin Adamko (GitHub attitude), 2026-12-09. Decision by Martin Adamko (GitHub attitude), 2026-12-13: every array is a tuple unless it went through the unordered that createHaesh returns, which makes it a multiset, a different value from the tuple of the same items.",
		limits:
			"Only results returned since the last destroy() are compared. No functions, -0, prototype-named or symbol keys, or inputs mutated after hashing.",
	},
	histories,
	check: checkDifferentReference,
	calibrations: [
		{
			name: "different data shares the first held reference",
			law: L2,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.step === 3,
					(hash) => ({ ...hash, sameAs: [0] }),
				),
		},
	],
});

const COLLIDED = "three or more nodes in one node_table chain";

function collidingReached(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Array<string> {
	const fold = trace.find((observation) => observation.checkpoint === "fold")?.value as FoldObservation | undefined;
	const states = reached(plan, trace, expected);
	return (fold?.longest ?? 0) >= 3 ? [...states, COLLIDED] : states;
}

const COLLIDING_REQUIRED = [HELD_REHASHED, DIFFERENT_HELD, DROPPED_COLLECTED, COLLIDED];
const COLLIDING_RECORDS = 'records { a: 1 }, { a: 0 }, { a: undefined } and { b: undefined } held in one chain';
const COLLIDING_RECORD_TUPLE = 'tuple ["x"], records { "0": "x" } and { "0": "x", length: 1 }, and tuple ["y"] held in one chain';
const COLLIDING_MARKS = 'tuples ["x", "y"] and [] beside unordered ["y", "x"] and [], all in one chain';
const COLLIDING_UNLINK = 'records { a: 0 }, { a: 1 } and { a: "x" } in one chain, the oldest dropped and collected, the middle one hashed again';

const collidingHistories = {
	arbitrary: collidingArbitrary,
	states: COLLIDING_REQUIRED,
	measured: [...STATES, LONG_PAIR_ACROSS_GC, ...HINT_STATES].filter((state) => !COLLIDING_REQUIRED.includes(state)),
	runs: ORACLE_RUNS,
	fixedSeeds: [20261209],
	bases: 1,
	constructed: [
		{
			name: COLLIDING_RECORDS,
			enters: [COLLIDED, HELD_REHASHED, DIFFERENT_HELD],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{ kind: "record", entries: [["a", 1]] },
					{ kind: "record", entries: [["a", 0]] },
					{ kind: "record", entries: [["a", undefined]] },
					{ kind: "record", entries: [["b", undefined]] },
				],
				commands: [hashOf(0), hashOf(1), hashOf(2), hashOf(3)],
			}),
		},
		{
			name: COLLIDING_RECORD_TUPLE,
			enters: [COLLIDED, HELD_REHASHED, DIFFERENT_HELD],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{ kind: "tuple", items: ["x"] },
					{ kind: "record", entries: [["0", "x"]] },
					{ kind: "record", entries: [["0", "x"], ["length", 1]] },
					{ kind: "tuple", items: ["y"] },
				],
				commands: [hashOf(0), hashOf(1), hashOf(2), hashOf(3)],
			}),
		},
		{
			name: 'unordered arrays ["x", "y"], ["y", 1] and ["x"] held in one chain',
			enters: [COLLIDED, HELD_REHASHED, DIFFERENT_HELD],
			build: (generated: History): History => ({
				freeze: generated.freeze,
				pool: [
					{ kind: "tuple", items: ["x", "y"], unordered: true },
					{ kind: "tuple", items: ["y", 1], unordered: true },
					{ kind: "tuple", items: ["x"], unordered: true },
				],
				commands: [hashOf(0), hashOf(1), hashOf(2)],
			}),
		},
		{
			name: COLLIDING_MARKS,
			enters: [COLLIDED, HELD_REHASHED, DIFFERENT_HELD],
			build: (generated: History): History => ({
				freeze: generated.freeze,
				pool: [
					{ kind: "tuple", items: ["x", "y"] },
					{ kind: "tuple", items: ["y", "x"], unordered: true },
					{ kind: "tuple", items: [] },
					{ kind: "tuple", items: [], unordered: true },
				],
				commands: [hashOf(0), hashOf(1), hashOf(2), hashOf(3), hashOf(1, 1), hashOf(3, 1), hashOf(0, 1)],
			}),
		},
		{
			name: COLLIDING_UNLINK,
			enters: COLLIDING_REQUIRED,
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{ kind: "record", entries: [["a", 0]] },
					{ kind: "record", entries: [["a", 1]] },
					{ kind: "record", entries: [["a", "x"]] },
				],
				commands: [hashOf(0), hashOf(1), hashOf(2), { kind: "drop", slot: 0 }, { kind: "gc" }, hashOf(1, 1)],
			}),
		},
	],
};

const COLLIDING_LIMITS =
	'Every hash collides because the driver folds the node_table that ref exposes: its get, set and delete file every hash under one key, so each chain is the one a shared hash gives. A lookup that does not go through node_table is not folded; the state "three or more nodes in one node_table chain" shows that the fold took effect. Keys are a, b, c, "0" and "length". No functions, -0, prototype-named or symbol keys, or inputs mutated after hashing.';
const COLLIDING_AUTHORITY =
	"Decision by Martin Adamko (GitHub attitude), 2026-12-13: hash values are not a contract, so exactness may not rest on them.";
const collidingShared = {
	...shared,
	reached: collidingReached,
	driver: (plan: Plan, observe: (checkpoint: string, value: unknown) => void) => driver(plan, observe, false, true),
	histories: collidingHistories,
};

oracleProperty({
	...collidingShared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-same-data-same-reference-under-collisions",
	law: {
		statement:
			"For every history on one instance in which every record and tuple has one hash, and every datum d whose result c the caller still holds, with no destroy() since c was returned, æ(d′) === c for every fresh structurally equal d′.",
		authority: `README.md:6 and README.md:8-9, as for haesh-same-data-same-reference. ${COLLIDING_AUTHORITY}`,
		limits: `Results from before the last destroy() are not compared. ${COLLIDING_LIMITS}`,
	},
	check: checkSameReference,
	calibrations: [
		{
			name: "the middle record hashed again after the oldest was cleaned up returns a new reference",
			law: L1,
			history: { constructed: COLLIDING_UNLINK },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => (hash.sameAs?.length ?? 0) > 0,
					(hash) => ({ ...hash, sameAs: [] }),
				),
		},
	],
});

oracleProperty({
	...collidingShared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-different-data-different-reference-under-collisions",
	law: {
		statement:
			"For every two structurally different data hashed on one instance in which every record and tuple has one hash, both held, with no destroy() between them, æ returns different references.",
		authority: `README.md:8-9, as for haesh-different-data-different-reference. ${COLLIDING_AUTHORITY}`,
		limits: `Only results returned since the last destroy() are compared. ${COLLIDING_LIMITS}`,
	},
	check: checkDifferentReference,
	calibrations: [
		{
			name: "the record { \"0\": \"x\" } shares the reference of the tuple [\"x\"] in its chain",
			law: L2,
			history: { constructed: COLLIDING_RECORD_TUPLE },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.step === 1,
					(hash) => ({ ...hash, sameAs: [0] }),
				),
		},
		{
			name: 'the unordered ["y", "x"] shares the reference of the tuple ["x", "y"] in its chain',
			law: L2,
			history: { constructed: COLLIDING_MARKS },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.step === 1,
					(hash) => ({ ...hash, sameAs: [0] }),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-canonical-equals-data",
	law: {
		statement:
			"For every datum d, æ(d) has the same own keys and values as d, deeply (unordered arrays compared as multisets), and æ(æ(d)) === æ(d).",
		authority:
			'README.md:6 ("Records and Tuples without custom classes"). Approved by Martin Adamko (GitHub attitude), 2026-12-09. Decision by Martin Adamko (GitHub attitude), 2026-12-13: every array is a tuple unless it went through the unordered that createHaesh returns, which makes it a multiset, a different value from the tuple of the same items.',
		limits:
			"The order of a canonical unordered array is not checked here; haesh-unordered-first-seen-order checks it. Frozenness is checked by haesh-freeze. No functions, -0, prototype-named or symbol keys.",
	},
	histories,
	check: checkEqualsData,
	calibrations: [
		{
			name: "the canonical value loses its keys",
			law: L3,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					() => true,
					(hash) => ({ ...hash, value: {} }),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-nested-values-shared",
	law: {
		statement:
			"For every datum d with a nested record or tuple at key k, æ(d)[k] === æ(d[k]); for an unordered array d, æ(d[k]) is one of æ(d)'s elements.",
		authority:
			'README.md:10 ("Nested values are canonicalized automatically and shared"). Approved by Martin Adamko (GitHub attitude), 2026-12-09.',
		limits:
			"Checked right after each hash, against a fresh copy of d[k]. An unordered parent is checked by membership, not position. No functions, -0, prototype-named or symbol keys.",
	},
	histories,
	check: checkNestedShared,
	calibrations: [
		{
			name: "a nested value is copied instead of shared",
			law: L4,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => (hash.nested?.length ?? 0) > 0,
					(hash) => ({
						...hash,
						nested: (hash.nested ?? []).map((entry) => ({ ...entry, sameAsChild: false, inParent: false })),
					}),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-no-throw-on-valid-input",
	law: {
		statement:
			"For every record or tuple made of records, tuples, strings, numbers, bigints, booleans, null and undefined, æ returns without throwing, also for æ(æ(d)) and nested parts, and no cleanup callback of the instance throws asynchronously. æ throws a TypeError when it is called during a walk, from a leaf hook or a getter.",
		authority: "README.md:72 (accepted value types; a call during a walk throws). Approved by Martin Adamko (GitHub attitude), 2026-12-09.",
		limits:
			"Functions are not generated. No -0, prototype-named or symbol keys. Calls during a walk are generated only in the leaf hook histories, from the hook; getters are not generated.",
	},
	histories,
	check: checkNoThrow,
	calibrations: [
		{
			name: "æ throws on a valid record",
			law: L5,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					() => true,
					(hash) => ({ step: hash.step, error: "TypeError: haesh cannot hash [object Object]" }),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-no-reference-from-before-destroy",
	law: {
		statement:
			"For every history and every reference c returned before the last destroy(), no later æ call returns c, also not æ(c) itself.",
		authority:
			'Decision by Martin Adamko (GitHub attitude), 2026-12-09: "After the destroy, the B must get a new reference ... previous ones are never returned again to be used after destroy is called."',
		limits:
			"Covers references æ returns directly (results, æ(æ(d)), æ(d[k]) and æ(c)); an old value reachable only as a child inside a new canonical value is not checked. Only held results from before destroy() are passed back to æ. No functions, -0, prototype-named or symbol keys.",
	},
	histories,
	check: checkNoOldReference,
	calibrations: [
		{
			name: "æ(c) hands back c after destroy()",
			law: L6,
			history: { constructed: ACROSS_DESTROY },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "rehash"
						? { checkpoint: "rehash", value: { ...(observation.value as RehashObservation), stale: true } }
						: observation,
				),
		},
	],
});

// ---------------------------------------------------------------- freeze

const L7 = "freeze";

// The model owes "all" under freeze: true and "none" under freeze false or
// omitted (README.md:35-38), for every value a hash, repeat or rehash step
// returns, its nested records and tuples included.
function checkFrozen(plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const owed: Frozenness = plan.freeze === true ? "all" : "none";
	for (const observation of trace) {
		if (!["hash", "repeat", "rehash"].includes(observation.checkpoint)) continue;
		const returned = observation.value as { step: number; frozen?: Frozenness };
		if (returned.frozen === undefined || returned.frozen === owed) continue;
		return violation(
			observation.checkpoint,
			`the value æ returned at step ${returned.step} has frozenness "${returned.frozen}" under freeze ${String(plan.freeze)}`,
			L7,
			{ actual: returned.frozen, expected: owed },
		);
	}
	return pass;
}

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-freeze",
	law: {
		statement:
			"For every history with freeze: true, every value æ returns is frozen, its nested records and tuples included; with freeze omitted or false, none of them is.",
		authority: "README.md:35-38 (freeze option and its default). Approved by Martin Adamko (GitHub attitude), 2026-12-09.",
		limits:
			"Inputs are never frozen by the caller, so a frozen input passed under freeze false is not covered. No functions, -0, prototype-named or symbol keys.",
	},
	histories,
	check: checkFrozen,
	calibrations: [
		{
			name: "one nested value is left unfrozen, or one is frozen",
			law: L7,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.frozen !== undefined,
					(hash) => ({ ...hash, frozen: "some" }),
				),
		},
	],
});

// ---------------------------------------------------------------- ref state

const L10 = "ref state empties";

// The driver drains every history: it drops every result and input, collects
// until its own registry has seen the dropped results go, and then reads the
// state that `ref` exposes. The caller holds nothing at that point, so every
// counted entry is owed to be gone (README.md:12, 41-42, 76).
function checkStateEmpty(plan: Plan | HookPlan, trace: ReadonlyArray<Observation>): Verdict {
	const observation = trace.find((entry) => entry.checkpoint === "state");
	if (observation === undefined) {
		return violation("state", "ref never exposed the state, or the history ended before the drain", L10, {
			actual: null,
			expected: "state",
		});
	}
	const sizes = observation.value as StateObservation;
	if (sizes.error !== undefined) {
		return violation("state", `reading the state that ref exposes threw: ${sizes.error}`, L10, {
			actual: sizes,
			expected: { node_table: 0, leaf_key_Map: 0 },
		});
	}
	const left = Object.entries(sizes).filter(([, size]) => size !== 0);
	if (left.length > 0) {
		return violation(
			"state",
			`after every result was dropped and collected, the state still holds entries in ${left.map(([name]) => name).join(", ")}`,
			L10,
			{ actual: sizes, expected: { node_table: 0, leaf_key_Map: 0 } },
		);
	}
	return pass;
}

oracleProperty({
	...shared,
	driver: (plan: Plan, observe: (checkpoint: string, value: unknown) => void) => driver(plan, observe, true),
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-ref-state-empties",
	law: {
		statement:
			"For every history in which the caller drops every result and input and they are garbage collected, the state that `ref` exposes holds no entries: node_table and leaf_key_Map are empty.",
		authority:
			'README.md:12 ("Memory is reclaimed automatically ... dropped once nothing references them"), README.md:41-42 (ref) and README.md:76 (destroy() usually unnecessary). Approved by Martin Adamko (GitHub attitude), 2026-12-09.',
		limits:
			"The WeakMaps node_entry_Map and input_node_Map cannot be counted. The WeakMap of leaf identity ids, outside `ref`, is seen only through what it keeps in the counted maps. gc is forced with gc() and short timeouts.",
	},
	histories,
	check: checkStateEmpty,
	calibrations: [
		{
			name: "a collected node stays in node_table",
			law: L10,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "state"
						? { checkpoint: "state", value: { ...(observation.value as StateObservation), node_table: 1 } }
						: observation,
				),
		},
	],
});

// ---------------------------------------------------------------- ref state shape

const L18 = "ref state shape";

function checkRefShape(plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const expected = { calls: "at least 1", fields: REF_FIELDS, tableKeys: "none or number" };
	const refs = trace.filter((observation) => observation.checkpoint === "ref");
	if (refs.length === 0) {
		return violation("ref", "the driver never read the state that ref exposes", L18, { actual: null, expected });
	}
	for (const observation of refs) {
		const ref = observation.value as RefObservation;
		const actual = { calls: ref.calls, fields: ref.fields, tableKeys: ref.tableKeys };
		const numberKeys = ref.tableKeys !== null && ref.tableKeys.every((kind) => kind === "number");
		if (ref.calls >= 1 && numberKeys && JSON.stringify(ref.fields) === JSON.stringify(REF_FIELDS)) continue;
		return violation("ref", `after ${ref.at}, ref was called ${ref.calls} times, and the object it received has other fields, kinds or node_table keys`, L18, {
			actual,
			expected,
		});
	}
	return pass;
}

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-ref-state-shape",
	law: {
		statement:
			"For every history, `ref` is called at least once, during createHaesh; after createHaesh, after every destroy() and at the end of the history, the object from the latest call has the fields input_node_Map and node_entry_Map, each a WeakMap, and leaf_key_Map and node_table, each a Map, and every node_table key is a number.",
		authority:
			'README.md:41 ("Optional reference to the internal state (tests, debugging)") and the exported State type. Decision by Martin Adamko (GitHub attitude), 2026-12-13: the ref state is part of the contract; `ref` receives one object with node_table, node_entry_Map, leaf_key_Map and input_node_Map. The kind of each field is the one the exported State type declares (src/index.ts, State). Decision by Martin Adamko (GitHub attitude), 2026-12-13: every node_table key is a number.',
		limits:
			"Only the kind of each State field and the typeof of each node_table key are judged, read with Object.prototype.toString and typeof, not what the maps hold: the ref state laws judge their entries. Keys are also read after the last step, before the driver drops its results. Other fields on the object are not judged, nor how many times ref is called beyond the first.",
	},
	histories,
	check: checkRefShape,
	calibrations: [
		{
			name: "an unordered [] is filed under an undefined node_table key",
			law: L18,
			history: { constructed: UNORDERED_HELD },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "ref"
						? { checkpoint: "ref", value: { ...(observation.value as RefObservation), tableKeys: ["number", "undefined"] } }
						: observation,
				),
		},
		{
			name: "the ref state has no node_entry_Map",
			law: L18,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				trace.map((observation) => {
					if (observation.checkpoint !== "ref") return observation;
					const { node_entry_Map: _dropped, ...fields } = (observation.value as RefObservation).fields ?? {};
					return { checkpoint: "ref", value: { ...(observation.value as RefObservation), fields } };
				}),
		},
	],
});

// ---------------------------------------------------------------- registry calls

const L13 = "no register call without a new node";

function checkNoRegisterCall(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const observed = hashObservations(trace);
	for (const hash of expected.hashes) {
		const actual = observed.get(hash.step);
		if (actual?.registered === undefined) continue;
		const calls: Array<[string, number]> = [["æ(c)", actual.registered.again]];
		if (hash.peers.some((peer) => peer.equal)) calls.push(["æ(d)", actual.registered.result]);
		for (const owed of hash.nested) {
			const nested = actual.nested?.find((entry) => entry.key === owed.key);
			if (nested?.registered !== undefined) calls.push([`æ(d[${JSON.stringify(owed.key)}])`, nested.registered]);
		}
		const registering = calls.find(([, count]) => count !== 0);
		if (registering !== undefined) {
			return violation(
				"hash",
				`${registering[0]} at step ${hash.step} adds no node but made ${registering[1]} FinalizationRegistry register calls`,
				L13,
				{ actual: registering[1], expected: 0 },
			);
		}
	}
	return pass;
}

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-no-register-call-without-new-node",
	law: {
		statement: "For every æ call that adds no node to the table, æ makes no FinalizationRegistry.prototype.register call.",
		authority:
			"README.md:12 (canonical values are held via WeakRef and dropped once nothing references them). Decision by Martin Adamko (GitHub attitude), 2026-12-13: a call that adds no node registers nothing.",
		limits:
			"Judged on the calls the model knows add no node: æ(c) right after c is returned, æ(d[k]) right after æ(d), and fresh data equal to a held result returned since the last destroy(). Calls that add nodes are not judged, nor how many register calls they make. Calls are counted by patching FinalizationRegistry.prototype.register inside the driver's æ calls only.",
	},
	histories,
	check: checkNoRegisterCall,
	calibrations: [
		{
			name: "æ(c) registers c again",
			law: L13,
			history: { constructed: CLEAN },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.registered !== undefined,
					(hash) => ({ ...hash, registered: { result: 0, again: 1 } }),
				),
		},
	],
});

// ---------------------------------------------------------------- previous hint

const L17 = "previous hint";
const U7 = "previous hint with unordered arrays";

function hintCheck(law: string, judged: (owed: HintExpectation) => boolean) {
	return (plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict => {
	const observed = hashObservations(trace);
	for (const owed of expected.hints.filter(judged)) {
		const error = observed.get(owed.step)?.error;
		if (error !== undefined) {
			return violation("hash", `æ(v, previous) at step ${owed.step} threw (previous ${owed.kind})`, law, {
				actual: error,
				expected: "a result",
			});
		}
		const actual = observed.get(owed.step)?.hint;
		if (actual === undefined) continue;
		if (actual.unhinted !== true) {
			return violation("hash", `æ(v, previous) at step ${owed.step} is not æ(v) (previous ${owed.kind})`, law, {
				actual: actual.unhinted,
				expected: true,
			});
		}
		if (owed.target === undefined || observed.get(owed.target)?.sameAs === undefined) continue;
		if (owed.whole && !actual.whole) {
			return violation("hash", `step ${owed.step} hashed data equal to previous, but æ did not return previous`, law, {
				actual: false,
				expected: true,
			});
		}
		const missing = owed.parts.filter((name) => !actual.parts.includes(name));
		if (missing.length > 0) {
			return violation("hash", `at step ${owed.step} the parts equal to previous are not the parts of previous`, law, {
				actual: actual.parts,
				expected: owed.parts,
			});
		}
		const reread = actual.reads.filter(([text]) => owed.untouched.includes(text));
		if (reread.length > 0) {
			return violation("hash", `step ${owed.step} hashed strings again that sit only in parts equal to previous`, law, {
				actual: reread.map(([text, calls]) => [text.length > 8 ? `${text.slice(0, 8)}… (${text.length})` : text, calls]),
				expected: [],
			});
		}
	}
	return pass;
	};
}

const checkHint = hintCheck(L17, () => true);
const checkUnorderedHint = hintCheck(U7, (owed) => owed.unordered);

const HINT_PARTS = "records with long strings hashed with previous: equal, one part changed, a key added, removed and swapped, with canonical children, and a part of it";
const HINT_SHAPES = "records and tuples with long strings hashed with previous of the other kind, a tuple with one nested tuple changed, and a record with one value changed";
const HINT_MARKS =
	"unordered arrays hashed with previous: reordered, a tuple of the same items in both directions, and a record whose unordered part was reordered";
const HINT_IGNORED = "previous that is not a canonical result: a plain copy, a result of another instance, a result from before destroy()";

const hintHistories = {
	...histories,
	states: HINT_STATES,
	measured: [...STATES, LONG_PAIR_ACROSS_GC],
	constructed: [
		{
			name: HINT_PARTS,
			enters: [HINT_EQUAL, HINT_PART_CHANGED, HINT_SUBTREE],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{
						kind: "record",
						entries: [
							["a", { kind: "record", entries: [["b", LONG]] }],
							["b", Number.NaN],
							["c", { kind: "tuple", items: ["x", LONG_PEER] }],
						],
					},
					{ kind: "record", entries: [["a", { kind: "record", entries: [["b", LONG]] }], ["c", null]] },
					{ kind: "record", entries: [["b", LONG]] },
					{ kind: "record", entries: [["a", { kind: "record", entries: [["b", LONG]] }], ["b", "y"]] },
				],
				commands: [
					hashOf(0),
					hashOf(0, 1, false, "held", 0),
					hashOf(1, 0, false, "held", 0),
					hashOf(0, 0, false, "held", 2),
					hashOf(1, 1, true, "held", 0),
					hashOf(2, 0, false, "subtree", 0),
					hashOf(3, 0, false, "held", 2),
				],
			}),
		},
		{
			name: HINT_SHAPES,
			enters: [HINT_EQUAL, HINT_PART_CHANGED],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [
					{ kind: "record", entries: [["a", { kind: "record", entries: [["b", LONG]] }], ["c", "x"]] },
					{ kind: "tuple", items: [{ kind: "record", entries: [["b", LONG]] }, { kind: "tuple", items: ["x", LONG_PEER] }, "y"] },
					{ kind: "tuple", items: [{ kind: "record", entries: [["b", LONG]] }, { kind: "tuple", items: ["y", LONG_PEER] }, "y"] },
					{ kind: "record", entries: [["a", { kind: "record", entries: [["b", LONG]] }], ["c", "y"]] },
				],
				commands: [
					hashOf(0),
					hashOf(1, 0, false, "held", 0),
					hashOf(0, 1, false, "held", 1),
					hashOf(2, 0, false, "held", 1),
					hashOf(1, 1, false, "held", 1),
					hashOf(3, 0, false, "held", 0),
				],
			}),
		},
		{
			name: HINT_MARKS,
			enters: [HINT_EQUAL, HINT_PART_CHANGED, HINT_UNORDERED],
			build: (generated: History): History => ({
				freeze: generated.freeze,
				pool: [
					{ kind: "tuple", items: ["x", LONG], unordered: true },
					{ kind: "tuple", items: ["x", LONG] },
					{ kind: "record", entries: [["a", { kind: "tuple", items: ["x", "y"], unordered: true }], ["c", "x"]] },
					{ kind: "record", entries: [["a", { kind: "tuple", items: ["y", "x"], unordered: true }], ["c", "y"]] },
				],
				commands: [
					hashOf(2),
					hashOf(3, 0, false, "held", 0),
					hashOf(1),
					hashOf(0, 0, false, "held", 2),
					hashOf(0, 1, false, "held", 3),
					hashOf(1, 0, false, "held", 3),
				],
			}),
		},
		{
			name: HINT_IGNORED,
			enters: [HINT_EQUAL, HINT_PLAIN, HINT_OTHER, HINT_DESTROYED],
			build: (generated: History): History => ({
					freeze: generated.freeze,
				pool: [{ kind: "record", entries: [["a", { kind: "record", entries: [["b", LONG]] }], ["c", "x"]] }],
				commands: [
					hashOf(0),
					hashOf(0, 1, false, "plain"),
					hashOf(0, 1, false, "other"),
					{ kind: "destroy" },
					hashOf(0, 0, false, "destroyed", 0),
					hashOf(0, 1, false, "held", 0),
				],
			}),
		},
	],
};

function corruptFirstHint(
	trace: ReadonlyArray<Observation>,
	matches: (hint: HintObservation) => boolean,
	change: (hint: HintObservation) => HintObservation,
): ReadonlyArray<Observation> | undefined {
	return corruptFirstHash(
		trace,
		(hash) => hash.hint !== undefined && matches(hash.hint),
		(hash) => ({ ...hash, hint: change(hash.hint as HintObservation) }),
	);
}

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-previous-hint",
	work: { ratio: 1 },
	law: {
		statement:
			"For every hash of data v with a previous p: æ(v, p) === æ(v), whether or not p is a canonical result of this instance; a p that is not one (a plain object, a result of another instance, a result from before destroy()) is ignored; and when p is one, æ returns p when v equals p, each record or tuple of v equal to the one of p at its key holds that one in the result, and æ makes no charCodeAt call on a string that sits only inside parts equal to p at the same position. This holds with unordered arrays in v or p.",
		authority:
			"README.md:76-80 (\"`previous` is an optional hint: a canonical value that the same instance returned before.\" \"`æ` compares `value` with `previous`. It returns each equal object or array from `previous` without a new hash. When a part changed, `æ` hashes that part and its direct values again.\" \"`æ` ignores a `previous` that is not a canonical result of the same instance. This includes a plain object, a value from a different instance, and a value from before `destroy()`.\" \"`previous` does not change the result: `æ(value, previous) === æ(value)`.\"), approved as a law by Martin Adamko (GitHub attitude) on 2026-12-13 when he chose to build the \"previous hint law\" group.",
		limits:
			"\"Without a new hash\" is observed as charCodeAt calls, so it is judged only on strings: a part that holds only numbers, booleans, null or undefined is judged by the work bound alone. When v or p holds an unordered array the work is not judged: æ pairs the items of an array with previous by position, so a reordered unordered array that equals previous is hashed again, and its canonical order is the order first seen. A part is judged for identity only when neither v nor p is an unordered array, and a previous taken at an index of a held unordered array is judged only for æ(v, p) === æ(v), because the canonical array keeps the order first seen. Parts are judged one level down; deeper equal parts only through the strings they hold. Ignoring is judged through æ(v, p) === æ(v), not through the work an ignored p saves or costs. previous is a held result, a part of one at its first nested key, a held result from before destroy(), a result of another instance with the same options for equal data, or a plain copy of the data; a dropped result is not passed, because a caller that passes a result holds it. The limits of the same-reference law apply.",
	},
	histories: hintHistories,
	check: checkHint,
	calibrations: [
		{
			name: "æ(v, p) differs from æ(v)",
			law: L17,
			history: { constructed: HINT_IGNORED },
			corrupt: (trace) =>
				corruptFirstHint(
					trace,
					(hint) => hint.unhinted === true,
					(hint) => ({ ...hint, unhinted: false }),
				),
		},
		{
			name: "data equal to previous gets a new reference",
			law: L17,
			history: { constructed: HINT_PARTS },
			corrupt: (trace) =>
				corruptFirstHint(
					trace,
					(hint) => hint.whole,
					(hint) => ({ ...hint, whole: false }),
				),
		},
		{
			name: "a part equal to previous is not the part of previous",
			law: L17,
			history: { constructed: HINT_PARTS },
			corrupt: (trace) =>
				corruptFirstHint(
					trace,
					(hint) => !hint.whole && hint.parts.length > 0,
					(hint) => ({ ...hint, parts: [] }),
				),
		},
		{
			name: "a long string inside an equal part is hashed again",
			law: L17,
			history: { constructed: HINT_PARTS },
			corrupt: (trace) =>
				corruptFirstHint(
					trace,
					(hint) => hint.whole,
					(hint) => ({ ...hint, reads: [[LONG, 24]] }),
				),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-unordered-previous-hint",
	work: { ratio: 1 },
	law: {
		statement:
			"For every hash of data v with a previous p where v or p holds an array that went through unordered, the previous laws hold: æ(v, p) === æ(v), æ returns p when v equals p, and each record or tuple of v equal to the one of p at its key holds that one; the hint pairs items by position.",
		authority:
			"README.md:76-80, as for haesh-previous-hint. Decision by Martin Adamko (GitHub attitude), 2026-12-13: the previous laws hold with unordered arrays, and the hint pairs items by position.",
		limits:
			"The work is not judged when v or p holds an unordered array: its canonical order is the order first seen, so which items sit at one position follows the history. A part is judged for identity only when neither v nor p is an unordered array. The limits of haesh-previous-hint apply.",
	},
	histories: hintHistories,
	check: checkUnorderedHint,
	calibrations: [
		{
			name: "a tuple hashed with an unordered previous of the same items returns previous",
			law: U7,
			history: { constructed: HINT_MARKS },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.step === 5,
					(hash) => ({ ...hash, hint: { ...(hash.hint as HintObservation), unhinted: false } }),
				),
		},
		{
			name: "a reordered unordered array equal to previous gets a new reference",
			law: U7,
			history: { constructed: HINT_MARKS },
			corrupt: (trace) =>
				corruptFirstHash(
					trace,
					(hash) => hash.step === 4,
					(hash) => ({ ...hash, hint: { ...(hash.hint as HintObservation), whole: false } }),
				),
		},
	],
});

// ---------------------------------------------------------------- functions

// Each history hashes data that holds one function instance in the same
// place. Every instance comes from one factory, so all share one source text
// and differ only by identity: the case where matching by source would merge
// closures that captured different values. Every result is held.
type Wrap = "record" | "tuple" | "nested";

interface FunctionHash {
	fn: number;
	wrap: Wrap;
	leaf: "x" | 1;
}

interface FunctionHistory {
	hashes: Array<FunctionHash>;
}

const functionHash: fc.Arbitrary<FunctionHash> = fc.record({
	fn: fc.nat(3),
	wrap: fc.constantFrom<Wrap>("record", "tuple", "nested"),
	leaf: fc.constantFrom<"x" | 1>("x", 1),
});

const DIFFERENT_INSTANCES = "different instances, otherwise equal data";

function functionKey(hash: FunctionHash): string {
	return `${hash.wrap}:${hash.fn}:${String(hash.leaf)}`;
}

function sameButFunction(a: FunctionHash, b: FunctionHash): boolean {
	return a.wrap === b.wrap && a.leaf === b.leaf && a.fn !== b.fn;
}

interface FunctionExpected {
	/** For each hash, the earlier hashes whose data differs only in the function instance. */
	distinct: Array<Array<number>>;
}

function functionModel(history: FunctionHistory): FunctionExpected {
	return {
		distinct: history.hashes.map((hash, index) =>
			history.hashes.slice(0, index).flatMap((earlier, at) => (functionKey(earlier) !== functionKey(hash) ? [at] : [])),
		),
	};
}

interface FunctionObservation {
	step: number;
	error?: string;
	sameAs?: Array<number>;
}

function makeCallback(): () => undefined {
	return () => undefined;
}

function functionData(hash: FunctionHash, fn: Function): ObjectValue | ArrayValue {
	switch (hash.wrap) {
		case "record":
			return { a: fn, b: hash.leaf } as ObjectValue;
		case "tuple":
			return [fn, hash.leaf] as ArrayValue;
		case "nested":
			return { a: [hash.leaf, fn] } as ObjectValue;
	}
}

function functionDriver(history: FunctionHistory, observe: (checkpoint: string, value: unknown) => void): void {
	const [æ] = createHaesh();
	const instances = [makeCallback(), makeCallback(), makeCallback(), makeCallback()];
	const held: Array<unknown> = [];
	history.hashes.forEach((hash, step) => {
		try {
			const result: unknown = æ(functionData(hash, instances[hash.fn]));
			observe("hash", {
				step,
				sameAs: held.flatMap((earlier, at) => (earlier === result ? [at] : [])),
			} satisfies FunctionObservation);
			held.push(result);
		} catch (error) {
			observe("hash", { step, error: messageOf(error) } satisfies FunctionObservation);
			held.push(undefined);
		}
	});
}

const L8 = "functions are matched by instance";

function checkFunctionIdentity(
	history: FunctionHistory,
	trace: ReadonlyArray<Observation>,
	expected: FunctionExpected,
): Verdict {
	for (const observation of trace) {
		if (observation.checkpoint !== "hash") continue;
		const hash = observation.value as FunctionObservation;
		if (hash.error !== undefined) {
			return violation("hash", `æ threw on a function value at step ${hash.step}`, L8, {
				actual: hash.error,
				expected: "a reference",
			});
		}
		const shared = (hash.sameAs ?? []).filter((at) => expected.distinct[hash.step].includes(at));
		if (shared.length > 0) {
			return violation(
				"hash",
				`step ${hash.step} shares a reference with step ${shared[0]}, whose data holds a different function instance`,
				L8,
				{ actual: hash.sameAs, expected: [] },
			);
		}
	}
	return pass;
}

const TWO_CLOSURES = "two closures of one source in equal records";

oracleProperty({
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-function-identity",
	law: {
		statement:
			'For every two data that differ only in which function instance they hold, æ returns different references.',
		authority:
			'README.md:11 and README.md:70 (functions are matched by instance; same-source closures can capture different values and must not compare equal). Approved by Martin Adamko (GitHub attitude), 2026-12-09.',
		limits:
			'Instances all come from one factory, so all share one source text. Every result is held; no gc or destroy().',
	},
	histories: {
		arbitrary: fc.record({ hashes: fc.array(functionHash, { minLength: 1, maxLength: 6 }) }),
		states: [DIFFERENT_INSTANCES],
		runs: ORACLE_RUNS,
		fixedSeeds: [20261209],
		bases: 1,
		constructed: [
			{
				name: TWO_CLOSURES,
				enters: [DIFFERENT_INSTANCES],
				build: (): FunctionHistory => ({
					hashes: [
						{ fn: 0, wrap: "record", leaf: "x" },
						{ fn: 1, wrap: "record", leaf: "x" },
						{ fn: 0, wrap: "nested", leaf: 1 },
						{ fn: 2, wrap: "nested", leaf: 1 },
					],
				}),
			},
		],
	},
	model: functionModel,
	reached: (history: FunctionHistory) =>
		history.hashes.some((hash, index) => history.hashes.slice(0, index).some((earlier) => sameButFunction(earlier, hash)))
			? [DIFFERENT_INSTANCES]
			: [],
	driver: functionDriver,
	check: checkFunctionIdentity,
	calibrations: [
		{
			name: "two closures of one source share a reference",
			law: L8,
			history: { constructed: TWO_CLOSURES },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "hash" && (observation.value as FunctionObservation).step === 1
						? { checkpoint: "hash", value: { step: 1, sameAs: [0] } }
						: observation,
				),
		},
	],
});

// ---------------------------------------------------------------- input validation

// Every kind of top-level input, built by the driver from its tag because
// most are not observation data. A record is a plain object or one with a
// null prototype; a tuple is an Array.
const INPUT_KINDS = [
	"null",
	"undefined",
	"number",
	"NaN",
	"string",
	"bigint",
	"boolean",
	"symbol",
	"function",
	"Date",
	"Map",
	"Set",
	"RegExp",
	"Error",
	"Promise",
	"Uint8Array",
	"boxed number",
	"class instance",
	"null-prototype record",
	"record with a string constructor key",
	"record with a function constructor key",
	"record with an object constructor key",
] as const;

type InputKind = (typeof INPUT_KINDS)[number];

interface InputHistory {
	kind: InputKind;
	/** Whether the instance has a leaf hook that keys every object, so only the top-level check can refuse it (README.md:48). */
	hook: boolean;
}

class Point {
	x = 1;
}

function inputOf(kind: InputKind): unknown {
	switch (kind) {
		case "null":
			return null;
		case "undefined":
			return undefined;
		case "number":
			return 1;
		case "NaN":
			return Number.NaN;
		case "string":
			return "x";
		case "bigint":
			return 1n;
		case "boolean":
			return true;
		case "symbol":
			return Symbol("x");
		case "function":
			return makeCallback();
		case "Date":
			return new Date(0);
		case "Map":
			return new Map();
		case "Set":
			return new Set();
		case "RegExp":
			return /x/;
		case "Error":
			return new Error("x");
		case "Promise":
			return Promise.resolve(1);
		case "Uint8Array":
			return new Uint8Array(1);
		case "boxed number":
			return Object(1);
		case "class instance":
			return new Point();
		case "null-prototype record": {
			const record = Object.create(null) as Record<string, unknown>;
			record.a = 1;
			return record;
		}
		case "record with a string constructor key":
			return { constructor: "x" };
		case "record with a function constructor key":
			return { constructor: makeCallback() };
		case "record with an object constructor key":
			return { constructor: { a: 1 } };
	}
}

type InputOutcome = "returned it" | "returned" | "TypeError";

interface InputObservation {
	outcome: InputOutcome | string;
}

// A null-prototype object is a record, and so is a plain object with an own
// `constructor` key: README.md:72 says "Accepts objects".
function inputModel(history: InputHistory): InputOutcome {
	if (history.kind === "null" || history.kind === "undefined") return "returned it";
	if (history.kind === "null-prototype record" || history.kind.startsWith("record with")) return "returned";
	return "TypeError";
}

function inputDriver(history: InputHistory, observe: (checkpoint: string, value: unknown) => void): void {
	const [æ] = createHaesh(history.hook ? { leaf: () => "key" } : {});
	const input = inputOf(history.kind);
	try {
		const result: unknown = æ(input as ObjectValue);
		observe("call", { outcome: result === input ? "returned it" : "returned" } satisfies InputObservation);
	} catch (error) {
		observe("call", {
			outcome: error instanceof TypeError ? "TypeError" : messageOf(error),
		} satisfies InputObservation);
	}
}

const L9 = "input validation";

function checkInput(history: InputHistory, trace: ReadonlyArray<Observation>, expected: InputOutcome): Verdict {
	const outcome = (trace.find((entry) => entry.checkpoint === "call")?.value as InputObservation | undefined)?.outcome;
	if (outcome === expected) return pass;
	return violation("call", `æ on a top-level ${history.kind} did not give ${expected}`, L9, {
		actual: outcome ?? null,
		expected,
	});
}

oracleProperty({
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-input-validation",
	law: {
		statement:
			"For every top-level null or undefined, æ returns it; for every other top-level input that is not a record or a tuple, æ throws a TypeError. A null-prototype object counts as a record, and so does a plain object with an own `constructor` key.",
		authority:
			'README.md:72 ("null and undefined pass through. Anything else throws a TypeError"). Approved by Martin Adamko (GitHub attitude), 2026-12-09.',
		limits:
			"Top-level inputs only, one call per fresh instance, Array subclasses and proxies are not covered.",
	},
	histories: INPUT_KINDS.flatMap((kind): Array<InputHistory> => [
		{ kind, hook: false },
		{ kind, hook: true },
	]),
	label: (history) => (history.hook ? `${history.kind} with a leaf hook that keys every object` : history.kind),
	model: inputModel,
	driver: inputDriver,
	check: checkInput,
	calibrations: [
		{
			name: "a Date is accepted as a record",
			law: L9,
			history: { enumerated: "Date" },
			corrupt: () => [{ checkpoint: "call", value: { outcome: "returned" } }],
		},
		{
			name: "null throws instead of passing through",
			law: L9,
			history: { enumerated: "null" },
			corrupt: () => [{ checkpoint: "call", value: { outcome: "TypeError" } }],
		},
	],
});

// ---------------------------------------------------------------- unordered arrays

// Each history hashes arrays of a few leaves of every primitive kind, some
// with nested arrays, on one instance, and holds every result. An array goes
// through the instance's unordered when its `unordered` is set. A step builds
// a fresh input, or passes the input or the result of the step before through
// unordered and hashes it again.
interface MarkArray {
	items: Array<Leaf | MarkArray>;
	unordered?: true;
}

type MarkSource = "fresh" | "input" | "result" | "elsewhere";

interface MarkEntry {
	array: MarkArray;
	source: MarkSource;
	/** For a result source: picks a nested array of the result to mark instead of its top. */
	part?: number;
}

interface MarkHistory {
	entries: Array<MarkEntry>;
}

interface MarkStep {
	data: DataTuple;
	source: MarkSource;
	/** For a result step: the index of the nested array of the result before it that the step marks; none marks the top. */
	part?: number;
}

interface MarkPlan {
	steps: Array<MarkStep>;
}

const markLeaf = fc.constantFrom<Leaf>("x", "y", 0, 1, 0.5, Number.NaN, 1n, true, false, null, undefined);

function markArrayOf(item: fc.Arbitrary<Leaf | MarkArray>): fc.Arbitrary<MarkArray> {
	return fc.record(
		{ items: fc.array(item, { maxLength: 3 }), unordered: fc.constant(true as const) },
		{ requiredKeys: ["items"] },
	);
}

const markArray = markArrayOf(
	fc.oneof({ arbitrary: markLeaf, weight: 3 }, { arbitrary: markArrayOf(markLeaf), weight: 1 }),
);

const markArbitrary: fc.Arbitrary<MarkHistory> = fc.record({
	entries: fc.array(
		fc.record(
			{
				array: markArray,
				source: fc.constantFrom<MarkSource>("fresh", "input", "result", "elsewhere"),
				part: fc.nat(2),
			},
			{ requiredKeys: ["array", "source"] },
		),
		{ minLength: 1, maxLength: 6 },
	),
});

function markDataOf(array: MarkArray): DataTuple {
	return dataOf({
		kind: "tuple",
		items: array.items.map(function shapeOf(item): Shape {
			if (typeof item !== "object" || item === null) return item;
			return { kind: "tuple", items: item.items.map(shapeOf), ...(item.unordered === true ? { unordered: true as const } : {}) };
		}),
		...(array.unordered === true ? { unordered: true as const } : {}),
	}) as DataTuple;
}

function tupleData(value: DataTuple): DataTuple {
	return value.map((item) => (Array.isArray(item) ? tupleData(item) : item));
}

// Legality lives here: the first step, which has no step before it, builds a
// fresh input. A step that passes the input of the step before through
// unordered hashes the same items with an unordered top; one that passes the
// result of a second instance hashes them with an unordered top over tuples,
// because that result holds no mark of this instance. A result step marks the
// result of the step before, or a nested array of it, and hashes what it
// marked: unordered refuses it, so its data is that value unchanged.
function resolveMarks(history: MarkHistory): MarkPlan {
	const steps: Array<MarkStep> = [];
	for (const entry of history.entries) {
		const before = steps.at(-1);
		if (entry.source === "fresh" || before === undefined) {
			steps.push({ data: markDataOf(entry.array), source: "fresh" });
			continue;
		}
		if (entry.source === "result") {
			const parts = before.data.flatMap((item, at) => (Array.isArray(item) ? [at] : []));
			const part = entry.part === undefined || parts.length === 0 ? undefined : parts[entry.part % parts.length];
			const data = part === undefined ? before.data : (before.data[part] as DataTuple);
			steps.push(part === undefined ? { data, source: "result" } : { data, source: "result", part });
			continue;
		}
		const data = entry.source === "elsewhere" ? tupleData(before.data) : [...before.data];
		UNORDERED_DATA.add(data);
		steps.push({ data, source: entry.source });
	}
	return { steps };
}

interface MarkExpected {
	/** For each step, the structural key of its data. */
	keys: Array<string>;
	/** For each step, whether its top is an unordered array. */
	unorderedTop: Array<boolean>;
	/** For each step, whether a tuple sits inside it, below its top. */
	nestedTuple: Array<boolean>;
	/** The canonical value owed for each step: each unordered array in the order its multiset was first seen. */
	values: Array<unknown>;
}

// First seen is a walk in input order: children before their parent, left to
// right, as each array is canonicalized. A multiset seen before, nested or at
// the top, keeps the order it was first seen in. A tuple keeps its own order.
function markModel(plan: MarkPlan): MarkExpected {
	const firstSeen = new Map<string, unknown>();
	const canonical = (value: Data): unknown => {
		if (!Array.isArray(value)) return value;
		const items = value.map(canonical);
		if (!isUnorderedData(value)) return items;
		const key = structuralKey(value);
		if (!firstSeen.has(key)) firstSeen.set(key, items);
		return firstSeen.get(key);
	};
	return {
		keys: plan.steps.map((step) => structuralKey(step.data)),
		unorderedTop: plan.steps.map((step) => isUnorderedData(step.data)),
		nestedTuple: plan.steps.map((step) =>
			step.data.some(function holdsTuple(item: Data): boolean {
				return Array.isArray(item) && (!isUnorderedData(item) || item.some(holdsTuple));
			}),
		),
		values: plan.steps.map((step) => canonical(step.data)),
	};
}

interface MarkObservation {
	step: number;
	error?: string;
	sameAs?: Array<number>;
	value?: unknown;
	/** Whether every unordered call of the step returned its argument. */
	returnsInput?: boolean;
	/** Whether every array passed to unordered kept its items. */
	keepsItems?: boolean;
	/** Whether a second instance returns for the input what it returns for a copy of it whose arrays went through no unordered. */
	tupleElsewhere?: boolean;
	/** For a result step: what unordered did with the result, "TypeError", "returned" or the other error it threw. */
	refused?: string;
	/** For a result step: whether the fingerprint of the state that `ref` exposes is the one from before the unordered call. */
	stateKept?: boolean;
	/** For a result step: whether æ returns the marked result itself. */
	selfKept?: boolean;
	/** For a result step: whether æ([r]) is æ of a fresh equal input. */
	nestKept?: boolean;
	/** For a result step: whether æ(v, p), with p the result that holds r and v equal to p plus one more item, is æ(v). */
	hintKept?: boolean;
}

function plainCopy(value: unknown): unknown {
	return Array.isArray(value) ? value.map(plainCopy) : value;
}

function markDriver(plan: MarkPlan, observe: (checkpoint: string, value: unknown) => void): void {
	let state: State | undefined;
	const [æ, , unordered] = createHaesh({
		ref: (exposed) => {
			state = exposed;
		},
	});
	const [elsewhere] = createHaesh();
	const fingerprint = () => fingerprintOf(state as State);
	const rebuild = (value: Data): unknown => {
		if (!Array.isArray(value)) return value;
		const items = value.map(rebuild);
		return isUnorderedData(value) ? unordered(items) : items;
	};
	const refuse = (index: number, step: MarkStep): { observation: MarkObservation; result: unknown } => {
		const parent = results[index - 1] as Array<unknown>;
		const target = (step.part === undefined ? parent : parent[step.part]) as Array<unknown>;
		const before = fingerprint();
		let refused = "returned";
		try {
			unordered(target);
		} catch (error) {
			refused = error instanceof TypeError ? "TypeError" : messageOf(error);
		}
		const stateKept = fingerprint() === before;
		const result: unknown = æ(target as ArrayValue);
		const grown = () => [...(rebuild(plan.steps[index - 1].data) as Array<unknown>), "x"] as ArrayValue;
		const observation: MarkObservation = {
			step: index,
			sameAs: results.slice(0, index).flatMap((earlier, at) => (earlier === result ? [at] : [])),
			value: snapshot(result),
			returnsInput: true,
			keepsItems: true,
			tupleElsewhere: elsewhere(plainCopy(target) as ArrayValue) === elsewhere(target as ArrayValue),
			refused,
			stateKept,
			selfKept: result === target,
			nestKept: æ([target] as ArrayValue) === æ([rebuild(step.data)] as ArrayValue),
			hintKept: æ(grown(), parent as ArrayValue) === æ(grown()),
		};
		return { observation, result };
	};
	const markedInput = (index: number, step: MarkStep): Array<unknown> => {
		if (step.source === "elsewhere") return elsewhere(tupleData(step.data) as ArrayValue) as Array<unknown>;
		return (inputs[index - 1] as Array<unknown> | undefined) ?? (rebuild(step.data) as Array<unknown>);
	};
	const inputs: Array<unknown> = [];
	const results: Array<unknown> = [];
	plan.steps.forEach((step, index) => {
		let returnsInput = true;
		let keepsItems = true;
		const mark = (array: Array<unknown>): Array<unknown> => {
			const before = structuralKey([...array]);
			returnsInput &&= unordered(array) === array;
			keepsItems &&= structuralKey([...array]) === before;
			return array;
		};
		const build = (value: Data): unknown => {
			if (!Array.isArray(value)) return value;
			const items = value.map(build);
			return isUnorderedData(value) ? mark(items) : items;
		};
		try {
			if (step.source === "result") {
				inputs.push(undefined);
				const { observation, result } = refuse(index, step);
				results.push(result);
				observe("hash", observation);
				return;
			}
			const input = step.source === "fresh" ? build(step.data) : mark(markedInput(index, step));
			inputs.push(input);
			const result: unknown = æ(input as ArrayValue);
			results.push(result);
			const tupleElsewhere = elsewhere(plainCopy(input) as ArrayValue) === elsewhere(input as ArrayValue);
			observe("hash", {
				step: index,
				sameAs: results.slice(0, index).flatMap((earlier, at) => (earlier === result ? [at] : [])),
				value: snapshot(result),
				returnsInput,
				keepsItems,
				tupleElsewhere,
			} satisfies MarkObservation);
		} catch (error) {
			observe("hash", { step: index, error: messageOf(error) } satisfies MarkObservation);
			results.push(undefined);
		}
	});
}

const U1 = "unordered arrays in any order";
const U2 = "unordered arrays of other members differ";
const U3 = "an unordered array is not its tuple";
const U4 = "unordered returns its array unchanged";
const U5 = "tuples stay ordered inside unordered arrays";
const U6 = "unordered arrays keep the order first seen";
const U8 = "the mark belongs to its instance";
const U9 = "unordered refuses a result";

function markObservations(trace: ReadonlyArray<Observation>): Array<MarkObservation> {
	return trace.filter((observation) => observation.checkpoint === "hash").map((observation) => observation.value as MarkObservation);
}

// Every U law owes a result for each step, so each check rejects a throw.
function checkMarks(
	law: string,
	judge: (hash: MarkObservation, sameAs: Array<number>, expected: MarkExpected) => Verdict,
): (plan: MarkPlan, trace: ReadonlyArray<Observation>, expected: MarkExpected) => Verdict {
	return (plan, trace, expected) => {
		for (const hash of markObservations(trace)) {
			if (hash.sameAs === undefined) {
				return violation("hash", `step ${hash.step} threw instead of returning a canonical value`, law, {
					actual: hash.error ?? null,
					expected: "a canonical value",
				});
			}
			const verdict = judge(hash, hash.sameAs, expected);
			if (verdict !== pass) return verdict;
		}
		return pass;
	};
}

function earlierSteps(step: number, keep: (earlier: number) => boolean): Array<number> {
	return Array.from({ length: step }, (_, at) => at).filter(keep);
}

const checkAnyOrder = checkMarks(U1, (hash, sameAs, expected) => {
	if (!expected.unorderedTop[hash.step]) return pass;
	const owed = earlierSteps(hash.step, (at) => expected.unorderedTop[at] && expected.keys[at] === expected.keys[hash.step]);
	const missing = owed.filter((at) => !sameAs.includes(at));
	return missing.length === 0
		? pass
		: violation("hash", `step ${hash.step} holds the members of step ${missing[0]}, but æ returned another reference`, U1, {
				actual: sameAs,
				expected: owed,
			});
});

const checkOtherMembers = checkMarks(U2, (hash, sameAs, expected) => {
	if (!expected.unorderedTop[hash.step]) return pass;
	const wrong = sameAs.filter((at) => expected.unorderedTop[at] && expected.keys[at] !== expected.keys[hash.step]);
	return wrong.length === 0
		? pass
		: violation("hash", `step ${hash.step} shares the reference of step ${wrong[0]}, whose members differ`, U2, {
				actual: sameAs,
				expected: [],
			});
});

const checkNotTuple = checkMarks(U3, (hash, sameAs, expected) => {
	const wrong = sameAs.filter((at) => expected.unorderedTop[at] !== expected.unorderedTop[hash.step]);
	return wrong.length === 0
		? pass
		: violation("hash", `step ${hash.step} shares the reference of step ${wrong[0]}, one a tuple and the other unordered`, U3, {
				actual: sameAs,
				expected: [],
			});
});

const checkReturnsInput = checkMarks(U4, (hash) =>
	hash.returnsInput === true && hash.keepsItems === true
		? pass
		: violation("hash", `at step ${hash.step} unordered did not return its array unchanged`, U4, {
				actual: { returnsInput: hash.returnsInput, keepsItems: hash.keepsItems },
				expected: { returnsInput: true, keepsItems: true },
			}),
);

const checkNestedTuples = checkMarks(U5, (hash, sameAs, expected) => {
	if (expected.unorderedTop[hash.step] && !expected.nestedTuple[hash.step]) return pass;
	const owed = earlierSteps(hash.step, (at) => expected.keys[at] === expected.keys[hash.step]);
	const sameKind = (at: number) => expected.unorderedTop[at] === expected.unorderedTop[hash.step];
	const wrong = sameAs.filter((at) => sameKind(at) && !owed.includes(at));
	const missing = owed.filter((at) => !sameAs.includes(at));
	return wrong.length === 0 && missing.length === 0
		? pass
		: violation("hash", `step ${hash.step} holds a tuple, but æ did not compare it in order`, U5, {
				actual: sameAs,
				expected: owed,
			});
});

const checkFirstSeen = checkMarks(U6, (hash, sameAs, expected) =>
	structuralKey(hash.value) === structuralKey(expected.values[hash.step])
		? pass
		: violation("hash", `step ${hash.step} does not keep the order first seen`, U6, {
				actual: hash.value,
				expected: expected.values[hash.step],
			}),
);

const checkRefusesResults = checkMarks(U9, (hash) => {
	if (hash.refused === undefined) return pass;
	const actual = {
		refused: hash.refused,
		stateKept: hash.stateKept,
		selfKept: hash.selfKept,
		nestKept: hash.nestKept,
		hintKept: hash.hintKept,
	};
	const expected = { refused: "TypeError", stateKept: true, selfKept: true, nestKept: true, hintKept: true };
	return JSON.stringify(actual) === JSON.stringify(expected)
		? pass
		: violation("hash", `at step ${hash.step} unordered did not refuse a result, or the refusal changed the instance`, U9, {
				actual,
				expected,
			});
});

const checkMarkOwner = checkMarks(U8, (hash) =>
	hash.tupleElsewhere === true
		? pass
		: violation("hash", `at step ${hash.step} a second instance did not hash the input as a tuple`, U8, {
				actual: hash.tupleElsewhere ?? null,
				expected: true,
			}),
);

const REORDERED = "unordered arrays of the same members in another order";
const OTHER_COUNTS = "unordered arrays of the same items in other counts";
const TUPLE_BESIDE = "a tuple and an unordered array of the same items";
const MARKED_AFTER = "an input marked after it was hashed";
const CANONICAL_MARKED = "a result marked";
const NESTED_RESULT_MARKED = "a nested array of a result marked";
const ELSEWHERE_MARKED = "a result of a second instance marked";
const TUPLE_INSIDE = "a tuple inside an unordered array";

const MARK_STATES = [
	REORDERED,
	OTHER_COUNTS,
	TUPLE_BESIDE,
	MARKED_AFTER,
	CANONICAL_MARKED,
	NESTED_RESULT_MARKED,
	ELSEWHERE_MARKED,
	TUPLE_INSIDE,
];

function membersOf(data: DataTuple): string {
	return data.map(structuralKey).sort().join(",");
}

function distinctMembersOf(data: DataTuple): string {
	return [...new Set(data.map(structuralKey))].sort().join(",");
}

function markReached(plan: MarkPlan, trace: ReadonlyArray<Observation>, expected: MarkExpected): Array<string> {
	const states = new Set<string>();
	plan.steps.forEach((step, index) => {
		if (step.source === "input" && !expected.unorderedTop[index - 1]) states.add(MARKED_AFTER);
		if (step.source === "result") states.add(step.part === undefined ? CANONICAL_MARKED : NESTED_RESULT_MARKED);
		if (step.source === "elsewhere") states.add(ELSEWHERE_MARKED);
		if (expected.unorderedTop[index] && expected.nestedTuple[index]) states.add(TUPLE_INSIDE);
		for (let at = 0; at < index; at++) {
			const earlier = plan.steps[at].data;
			const both = expected.unorderedTop[at] && expected.unorderedTop[index];
			const sameKey = expected.keys[at] === expected.keys[index];
			if (both && sameKey && structuralKey([...earlier]) !== structuralKey([...step.data])) states.add(REORDERED);
			if (both && !sameKey && distinctMembersOf(earlier) === distinctMembersOf(step.data)) states.add(OTHER_COUNTS);
			if (expected.unorderedTop[at] !== expected.unorderedTop[index] && membersOf(earlier) === membersOf(step.data)) {
				states.add(TUPLE_BESIDE);
			}
		}
	});
	return [...states];
}

const MARK_REORDERED = 'unordered ["x", "y"], [unordered ["y", "x"], 0] and [0, unordered ["x", "y"]]';
const MARK_COUNTS = 'unordered ["x", "x", "y"] and ["x", "y", "y"], [null, null] and [null]';
const MARK_BESIDE = 'tuples ["x", "y"] and [], then unordered ["y", "x"] and []';
const MARK_AFTER = 'tuple ["x", "y"] hashed, its input marked; tuple ["y", "x"] hashed, its result marked';
const MARK_INSIDE = 'unordered [["x", "y"]], [["y", "x"]] and [["x", "y"], unordered ["y", "x"]], [unordered ["x", "y"], ["x", "y"]]';
const MARK_PRIMITIVES = "unordered pairs of numbers, NaN and booleans, each in both orders, beside their tuples";
const MARK_OBJECTS = 'unordered: two nulls, nested arrays in both orders, then ["x", null] and ["x", ["y"]]';
const MARK_RESULTS = 'results marked: the unordered part of [unordered ["x", "y"], 0], the tuple part of [["x", "y"], 0], then ["x", "y"] itself';
const MARK_ELSEWHERE = 'results of a second instance marked: ["x", "y"], then [unordered ["x"], 1] whose part stays a tuple';

const fresh = (items: Array<Leaf | MarkArray>): MarkEntry => ({ array: { items, unordered: true }, source: "fresh" });
const freshTuple = (items: Array<Leaf | MarkArray>): MarkEntry => ({ array: { items }, source: "fresh" });
const inner = (items: Array<Leaf>): MarkArray => ({ items, unordered: true });

const markHistories = {
	arbitrary: markArbitrary,
	states: MARK_STATES,
	runs: ORACLE_RUNS,
	fixedSeeds: [20261209],
	bases: 1,
	constructed: [
		{
			name: MARK_REORDERED,
			enters: [REORDERED],
			build: (): MarkHistory => ({
				entries: [fresh(["x", "y"]), fresh([inner(["y", "x"]), 0]), fresh([0, inner(["x", "y"])])],
			}),
		},
		{
			name: MARK_COUNTS,
			enters: [OTHER_COUNTS],
			build: (): MarkHistory => ({
				entries: [fresh(["x", "x", "y"]), fresh(["x", "y", "y"]), fresh([null, null]), fresh([null])],
			}),
		},
		{
			name: MARK_BESIDE,
			enters: [TUPLE_BESIDE],
			build: (): MarkHistory => ({
				entries: [freshTuple(["x", "y"]), freshTuple([]), fresh(["y", "x"]), fresh([])],
			}),
		},
		{
			name: MARK_AFTER,
			enters: [MARKED_AFTER, CANONICAL_MARKED, TUPLE_BESIDE],
			build: (): MarkHistory => ({
				entries: [
					freshTuple(["x", "y"]),
					{ array: { items: [] }, source: "input" },
					freshTuple(["y", "x"]),
					{ array: { items: [] }, source: "result" },
					freshTuple(["y", "x"]),
				],
			}),
		},
		{
			name: MARK_INSIDE,
			enters: [TUPLE_INSIDE],
			build: (): MarkHistory => ({
				entries: [
					fresh([{ items: ["x", "y"] }]),
					fresh([{ items: ["y", "x"] }]),
					fresh([{ items: ["x", "y"] }, inner(["y", "x"])]),
					fresh([inner(["x", "y"]), { items: ["x", "y"] }]),
				],
			}),
		},
		{
			name: MARK_PRIMITIVES,
			enters: [REORDERED, TUPLE_BESIDE],
			build: (): MarkHistory => ({
				entries: [
					fresh([0, 1]),
					fresh([1, 0]),
					fresh([Number.NaN, 0]),
					fresh([0, Number.NaN]),
					fresh([true, false]),
					freshTuple([false, true]),
				],
			}),
		},
		{
			name: MARK_RESULTS,
			enters: [CANONICAL_MARKED, NESTED_RESULT_MARKED],
			build: (): MarkHistory => ({
				entries: [
					freshTuple([inner(["x", "y"]), 0]),
					{ array: { items: [] }, source: "result", part: 0 },
					freshTuple([{ items: ["x", "y"] }, 0]),
					{ array: { items: [] }, source: "result", part: 0 },
					{ array: { items: [] }, source: "result" },
					fresh(["y", "x"]),
				],
			}),
		},
		{
			name: MARK_ELSEWHERE,
			enters: [ELSEWHERE_MARKED, TUPLE_BESIDE],
			build: (): MarkHistory => ({
				entries: [
					freshTuple(["x", "y"]),
					{ array: { items: [] }, source: "elsewhere" },
					fresh(["y", "x"]),
					freshTuple([inner(["x"]), 1]),
					{ array: { items: [] }, source: "elsewhere" },
					fresh([1, { items: ["x"] }]),
				],
			}),
		},
		{
			name: MARK_OBJECTS,
			enters: [REORDERED],
			build: (): MarkHistory => ({
				entries: [
					fresh([null, null]),
					fresh([inner(["x"]), inner(["y"])]),
					fresh([inner(["y"]), inner(["x"])]),
					fresh(["x", null]),
					fresh(["x", inner(["y"])]),
				],
			}),
		},
	],
};

const MARK_AUTHORITY =
	"Decision by Martin Adamko (GitHub attitude), 2026-12-13: createHaesh returns unordered as the third item of its tuple; an array passed through it is a multiset for that instance, equal when it holds the same members the same number of times; the mark is part of the value, shallow, and the result keeps the first-seen order. Every other array stays a tuple (README.md:9).";
const MARK_LIMITS =
	"One instance per history, every result held, so first seen is never forgotten; no gc or destroy(). Arrays of strings, numbers with NaN, a bigint, booleans, null and undefined, nested one level. Records, functions, -0 and hook leaves are not generated here; unordered arrays with records and the other kinds are in the shared histories, and with hook leaves in the leaf hook histories. A step marks the result of the step before, a nested array of it, or a result of a second instance; it marks no older result.";

function corruptMark(
	trace: ReadonlyArray<Observation>,
	step: number,
	change: (hash: MarkObservation) => MarkObservation,
): ReadonlyArray<Observation> {
	return trace.map((observation) =>
		observation.checkpoint === "hash" && (observation.value as MarkObservation).step === step
			? { checkpoint: "hash", value: change(observation.value as MarkObservation) }
			: observation,
	);
}

const markShared = {
	owns: ["src/index.ts#createHaesh"],
	work: { ratio: 1.02 },
	histories: markHistories,
	resolve: resolveMarks,
	model: markModel,
	reached: markReached,
	driver: markDriver,
};

oracleProperty({
	...markShared,
	id: "haesh-unordered-any-order",
	law: {
		statement: "For every array a and every reordering p of a, æ(unordered(a)) === æ(unordered(p)).",
		authority: MARK_AUTHORITY,
		limits: MARK_LIMITS,
	},
	check: checkAnyOrder,
	calibrations: [
		{
			name: "a reordered unordered array gets a new reference",
			law: U1,
			history: { constructed: MARK_REORDERED },
			corrupt: (trace) => corruptMark(trace, 2, (hash) => ({ ...hash, sameAs: [] })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-other-members",
	law: {
		statement:
			"For every two arrays a, b that do not hold the same members the same number of times, æ(unordered(a)) !== æ(unordered(b)).",
		authority: MARK_AUTHORITY,
		limits: MARK_LIMITS,
	},
	check: checkOtherMembers,
	calibrations: [
		{
			name: 'unordered ["x", "y", "y"] shares the reference of ["x", "x", "y"]',
			law: U2,
			history: { constructed: MARK_COUNTS },
			corrupt: (trace) => corruptMark(trace, 1, (hash) => ({ ...hash, sameAs: [0] })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-not-its-tuple",
	law: {
		statement: "For every array a, æ(unordered(a)) !== æ([...a]), the empty array included.",
		authority: MARK_AUTHORITY,
		limits: `${MARK_LIMITS} An input passed to æ before it went through unordered, and a canonical tuple passed through unordered, are both in the domain.`,
	},
	check: checkNotTuple,
	calibrations: [
		{
			name: "the unordered empty array shares the reference of the empty tuple",
			law: U3,
			history: { constructed: MARK_BESIDE },
			corrupt: (trace) => corruptMark(trace, 3, (hash) => ({ ...hash, sameAs: [1] })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-returns-its-array",
	law: {
		statement: "For every array a that is not a result of this instance, unordered(a) returns a itself and does not change it.",
		authority: MARK_AUTHORITY,
		limits: `${MARK_LIMITS} "Does not change it" is observed as the same items in the same order; extra own properties and frozenness are not compared.`,
	},
	check: checkReturnsInput,
	calibrations: [
		{
			name: "unordered returns a copy",
			law: U4,
			history: { constructed: MARK_AFTER },
			corrupt: (trace) => corruptMark(trace, 1, (hash) => ({ ...hash, returnsInput: false })),
		},
		{
			name: "unordered sorts its array",
			law: U4,
			history: { constructed: MARK_BESIDE },
			corrupt: (trace) => corruptMark(trace, 2, (hash) => ({ ...hash, keepsItems: false })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-refuses-results",
	law: {
		statement:
			"For every array that is a result of this instance, at the top of a result or nested in one, unordered throws a TypeError, and the instance state and later results do not change.",
		authority:
			"Decision by Martin Adamko (GitHub attitude), 2026-12-13: unordered throws a TypeError for a result of this instance and changes no state; the caller copies first, unordered([...result]).",
		limits: `${MARK_LIMITS} The state is the fingerprint of the node table and leaf_key_Map that ref exposes. Later results are judged on the marked result itself: æ(r), æ([r]), and æ(v, p) where p holds r and v adds one item, each against the same call on a fresh equal input; the later steps are judged by the other unordered laws.`,
	},
	check: checkRefusesResults,
	calibrations: [
		{
			name: "unordered returns a nested result",
			law: U9,
			history: { constructed: MARK_RESULTS },
			corrupt: (trace) => corruptMark(trace, 3, (hash) => ({ ...hash, refused: "returned" })),
		},
		{
			name: "a marked result changes æ(v, p) for a parent p",
			law: U9,
			history: { constructed: MARK_RESULTS },
			corrupt: (trace) => corruptMark(trace, 3, (hash) => ({ ...hash, hintKept: false })),
		},
		{
			name: "the refusal leaves a node behind",
			law: U9,
			history: { constructed: MARK_RESULTS },
			corrupt: (trace) => corruptMark(trace, 4, (hash) => ({ ...hash, stateKept: false })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-is-shallow",
	law: {
		statement:
			"For every array that did not go through unordered, the tuple laws hold, also inside an unordered array: it equals another only with the same items in the same order.",
		authority: MARK_AUTHORITY,
		limits: `${MARK_LIMITS} Judged on each step whose top is a tuple or holds a tuple, against earlier steps whose top is of the same kind.`,
	},
	check: checkNestedTuples,
	calibrations: [
		{
			name: 'unordered [["y", "x"]] shares the reference of [["x", "y"]]',
			law: U5,
			history: { constructed: MARK_INSIDE },
			corrupt: (trace) => corruptMark(trace, 1, (hash) => ({ ...hash, sameAs: [0] })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-first-seen-order",
	law: {
		statement:
			"For every array passed through unordered, the result keeps the order of the first equal input this instance saw, nested occurrences included.",
		authority: MARK_AUTHORITY,
		limits: MARK_LIMITS,
	},
	check: checkFirstSeen,
	calibrations: [
		{
			name: "the canonical unordered array takes the latest order",
			law: U6,
			history: { constructed: MARK_REORDERED },
			corrupt: (trace) => corruptMark(trace, 2, (hash) => ({ ...hash, value: [0, ["x", "y"]] })),
		},
		{
			name: "an unordered array throws",
			law: U6,
			history: { constructed: MARK_OBJECTS },
			corrupt: (trace) => corruptMark(trace, 0, () => ({ step: 0, error: "TypeError" })),
		},
	],
});

oracleProperty({
	...markShared,
	id: "haesh-unordered-mark-per-instance",
	law: {
		statement: "For every array marked only by instance A, instance B hashes it as a plain tuple.",
		authority:
			"Decision by Martin Adamko (GitHub attitude), 2026-12-13: an array marked only by the unordered of instance A is a plain tuple for instance B.",
		limits: `${MARK_LIMITS} B is a second instance with default options, created beside A; it hashes each input after A did, and a copy of it whose arrays went through no unordered.`,
	},
	check: checkMarkOwner,
	calibrations: [
		{
			name: "a second instance hashes an array marked by the first as unordered",
			law: U8,
			history: { constructed: MARK_REORDERED },
			corrupt: (trace) => corruptMark(trace, 1, (hash) => ({ ...hash, tupleElsewhere: false })),
		},
	],
});

type HookInstance = 0 | 1 | "fresh";
type TagKey = "0" | "x" | 0n | true;

interface DateAtom {
	kind: "date";
	time: 0 | 1;
	instance: HookInstance;
}

interface TagAtom {
	kind: "tag";
	key: TagKey;
	instance: HookInstance;
}

interface BoxAtom {
	kind: "box";
	instance: HookInstance;
}

interface RefusedAtom {
	kind: "refused";
}

interface OtherAtom {
	kind: "other";
}

interface ReentryAtom {
	kind: "reentry";
}

interface CaughtReentryAtom {
	kind: "reentry-caught";
	instance: HookInstance;
}

type KeptAtom = DateAtom | TagAtom | BoxAtom | CaughtReentryAtom;
type HookAtom = KeptAtom | RefusedAtom | OtherAtom | ReentryAtom;

interface HookRecord {
	kind: "record";
	entries: Array<[Key, HookData]>;
}

interface HookTuple {
	kind: "tuple";
	items: Array<HookData>;
}

type HookData = Leaf | HookAtom | HookRecord | HookTuple;
type HookTop = HookRecord | HookTuple;

interface HookHashCommand {
	kind: "hash";
	item: number;
	order: number;
}

type HookCommand = HookHashCommand | DropCommand | GcCommand | CollectCommand | DestroyCommand;

interface HookHistory {
	/** undefined omits the option, so the default applies (README.md:35-38). */
	freeze: boolean | undefined;
	/** Every tuple goes through the instance's unordered; resolveHook then puts its items in one order, so the model keeps tuples ordered. */
	unordered: boolean;
	pool: Array<HookTop>;
	commands: Array<HookCommand>;
}

const hookInstance = fc.constantFrom<HookInstance>(0, 1, "fresh");

const hookAtom: fc.Arbitrary<HookAtom> = fc.oneof(
	{
		arbitrary: fc.record({ kind: fc.constant("date" as const), time: fc.constantFrom<0 | 1>(0, 1), instance: hookInstance }),
		weight: 4,
	},
	{
		arbitrary: fc.record({
			kind: fc.constant("tag" as const),
			key: fc.constantFrom<TagKey>("0", "x", 0n, true),
			instance: hookInstance,
		}),
		weight: 3,
	},
	{ arbitrary: fc.record({ kind: fc.constant("box" as const), instance: hookInstance }), weight: 3 },
	{ arbitrary: fc.record({ kind: fc.constant("refused" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("other" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("reentry" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("reentry-caught" as const), instance: hookInstance }), weight: 1 },
);

const hookLeaf: fc.Arbitrary<HookData> = fc.oneof(
	{ arbitrary: fc.constantFrom<Leaf>("0", "x", 0, 1, 0n, true, null, undefined), weight: 2 },
	{ arbitrary: hookAtom, weight: 3 },
);

function hookRecordOf(value: fc.Arbitrary<HookData>): fc.Arbitrary<HookRecord> {
	return fc.record({
		kind: fc.constant("record" as const),
		entries: fc.array(fc.tuple(key, value), { maxLength: 3 }),
	});
}

function hookTupleOf(value: fc.Arbitrary<HookData>): fc.Arbitrary<HookTuple> {
	return fc.record({
		kind: fc.constant("tuple" as const),
		items: fc.array(value, { maxLength: 3 }),
	});
}

const hookInner: fc.Arbitrary<HookData> = fc.oneof(
	{ arbitrary: hookLeaf, weight: 3 },
	{ arbitrary: hookRecordOf(hookLeaf), weight: 1 },
	{ arbitrary: hookTupleOf(hookLeaf), weight: 1 },
);

const hookCommand: fc.Arbitrary<HookCommand> = fc.oneof(
	{ arbitrary: fc.record({ kind: fc.constant("hash" as const), item: fc.nat(3), order: fc.nat(2) }), weight: 5 },
	{ arbitrary: fc.record({ kind: fc.constant("drop" as const), slot }), weight: 2 },
	{ arbitrary: fc.record({ kind: fc.constant("gc" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("collect" as const) }), weight: 1 },
	{ arbitrary: fc.record({ kind: fc.constant("destroy" as const) }), weight: 1 },
);

const hookArbitrary: fc.Arbitrary<HookHistory> = fc.record({
	freeze: fc.constantFrom(false, true, undefined),
	pool: fc.array(fc.oneof(hookRecordOf(hookInner), hookTupleOf(hookInner)), { minLength: 1, maxLength: 4 }),
	commands: fc.array(hookCommand, { maxLength: 8 }),
	unordered: fc.boolean(),
});

interface HookHashStep {
	kind: "hash";
	data: HookTop;
	order: number;
}

type HookStep = HookHashStep | DropStep | GcCommand | CollectCommand | DestroyCommand;

interface HookPlan {
	freeze: boolean | undefined;
	unordered: boolean;
	steps: Array<HookStep>;
}

function orderKeyOf(value: HookData): string {
	if (isAtom(value)) return isKept(value) ? hookKeyOf(value, `${variantOf(value)}#${value.instance}`) : value.kind;
	if (typeof value !== "object" || value === null) return structuralKey(value);
	const parts = childrenOf(value).map(([name, child]) => `${JSON.stringify(name)}:${orderKeyOf(child)}`);
	return value.kind === "tuple" ? `tuple[${parts.join(",")}]` : `record{${parts.join(",")}}`;
}

function inOneOrder<Data extends HookData>(data: Data): Data;
function inOneOrder(data: HookData): HookData {
	if (isAtom(data) || typeof data !== "object" || data === null) return data;
	if (data.kind === "record") return { kind: "record", entries: data.entries.map(([name, child]) => [name, inOneOrder(child)]) };
	const items = data.items.map((item): [string, HookData] => {
		const ordered = inOneOrder(item);
		return [orderKeyOf(ordered), ordered];
	});
	return { kind: "tuple", items: items.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item) };
}

function resolveHook(history: HookHistory): HookPlan {
	const steps: Array<HookStep> = [];
	const held: Array<{ step: number; data: HookTop; order: number; epoch: number }> = [];
	let epoch = 0;
	for (const entry of history.commands) {
		switch (entry.kind) {
			case "hash": {
				const pooled = history.pool[entry.item % history.pool.length];
				const data = history.unordered ? inOneOrder(pooled) : pooled;
				held.push({ step: steps.length, data, order: entry.order, epoch });
				steps.push({ kind: "hash", data, order: entry.order });
				break;
			}
			case "drop": {
				if (held.length === 0) break;
				const [dropped] = held.splice(entry.slot % held.length, 1);
				steps.push({ kind: "drop", target: dropped.step });
				break;
			}
			case "destroy":
				epoch += 1;
				steps.push(entry);
				break;
			case "gc":
			case "collect":
				steps.push(entry);
				break;
		}
	}
	for (const { data, order } of held.filter((result) => result.epoch === epoch)) {
		steps.push({ kind: "hash", data, order: order + 1 });
	}
	return { freeze: history.freeze, unordered: history.unordered, steps };
}

function isAtom(value: HookData): value is HookAtom {
	return typeof value === "object" && value !== null && value.kind !== "record" && value.kind !== "tuple";
}

function isKept(atom: HookAtom): atom is KeptAtom {
	return atom.kind !== "refused" && atom.kind !== "other" && atom.kind !== "reentry";
}

function childPath(path: string, name: string): string {
	return path === "" ? name : `${path}/${name}`;
}

function childrenOf(value: HookTop): Array<[string, HookData]> {
	if (value.kind === "tuple") return value.items.map((item, index) => [String(index), item]);
	const record = new Map<string, HookData>();
	for (const [name, child] of value.entries) {
		if (!record.has(name)) record.set(name, child);
	}
	return [...record].sort(([a], [b]) => (a < b ? -1 : 1));
}

interface AtomVisit {
	path: string;
	atom: HookAtom;
}

function atomsOf(value: HookData, path = ""): Array<AtomVisit> {
	if (isAtom(value)) return [{ path, atom: value }];
	if (typeof value !== "object" || value === null) return [];
	return childrenOf(value).flatMap(([name, child]) => atomsOf(child, childPath(path, name)));
}

function variantOf(atom: KeptAtom): string {
	switch (atom.kind) {
		case "date":
			return `date:${atom.time}`;
		case "tag":
			return `tag:${typeof atom.key}:${String(atom.key)}`;
		case "box":
		case "reentry-caught":
			return atom.kind;
	}
}

function instanceIdOf(atom: KeptAtom, step: number, path: string): string {
	return atom.instance === "fresh" ? `${variantOf(atom)}@${step}/${path}` : `${variantOf(atom)}#${atom.instance}`;
}

function hookKeyOf(atom: KeptAtom, id: string): string {
	switch (atom.kind) {
		case "date":
			return `key:number:${atom.time}`;
		case "tag":
			return `key:${typeof atom.key}:${typeof atom.key === "string" ? JSON.stringify(atom.key) : String(atom.key)}`;
		case "box":
		case "reentry-caught":
			return `box:${id}`;
	}
}

function hookStructuralKey(value: HookData, step: number, path = ""): string {
	if (isAtom(value)) return isKept(value) ? hookKeyOf(value, instanceIdOf(value, step, path)) : value.kind;
	if (typeof value !== "object" || value === null) return structuralKey(value);
	const parts = childrenOf(value).map(
		([name, child]) => `${JSON.stringify(name)}:${hookStructuralKey(child, step, childPath(path, name))}`,
	);
	return value.kind === "tuple" ? `tuple[${parts.join(",")}]` : `record{${parts.join(",")}}`;
}

interface HookPositionExpectation {
	path: string;
	/** The position whose instance this one must hold: in a held result of the epoch, or earlier in this input. */
	sameAs?: { step: number; path: string };
	/** Otherwise, the instances it may hold. */
	oneOf?: Array<string>;
}

interface HookHashExpectation {
	step: number;
	/** "hook" when a Refused comes first in walk order, "TypeError" when an Other does; undefined when æ returns. */
	error?: "hook" | "TypeError";
	peers: Array<Peer>;
	positions: Array<HookPositionExpectation>;
}

/** The hook keys that a hash walks before it returns or throws, and that no held result of the epoch holds then. */
interface HookWalk {
	step: number;
	keys: Array<string>;
	threw: boolean;
}

interface HookExpected {
	hashes: Array<HookHashExpectation>;
	walks: Array<HookWalk>;
	reach: Array<string>;
}

const KEY_SHARED = "hook key held by an earlier result";
const KEY_RESEEN = "hook key seen again after its holders were dropped";
const KEY_AFTER_DESTROY = "hook key seen again after destroy()";
const KEY_BESIDE_PRIMITIVE = "hook key and the equal primitive held together";
const IDENTITY_APART = "different identity instances held together";
const HOOK_THREW = "hook threw";
const OTHER_RETURNED = "hook returned another object";
const REENTERED = "hook called æ during the walk";
const KEY_GONE_THREW = "walk that throws meets a hook key whose holder is gone before its cleanup ran";
const KEY_GONE_RETURNED = "hook key hashed again while its holder is gone before its cleanup ran";
const SORTED_KEY_OUTLIVED = "sorted tuple holds a hook key after the result it shared the key with was dropped";

const HOOK_STATES = [
	KEY_SHARED,
	KEY_RESEEN,
	KEY_AFTER_DESTROY,
	KEY_BESIDE_PRIMITIVE,
	IDENTITY_APART,
	HOOK_THREW,
	OTHER_RETURNED,
	REENTERED,
	KEY_GONE_THREW,
	KEY_GONE_RETURNED,
	SORTED_KEY_OUTLIVED,
];

function hookModel(plan: HookPlan): HookExpected {
	const held = new Map<
		number,
		{ data: HookTop; structural: string; epoch: number; keyPaths: Map<string, string>; sharedFrom: Map<string, number> }
	>();
	const hashes: Array<HookHashExpectation> = [];
	const walks: Array<HookWalk> = [];
	const reach = new Set<string>();
	const seenBefore = new Set<string>();
	let seen = new Map<string, Set<string>>();
	let epoch = 0;
	plan.steps.forEach((step, index) => {
		switch (step.kind) {
			case "hash": {
				const visits = atomsOf(step.data);
				if (visits.some(({ atom }) => atom.kind === "reentry" || atom.kind === "reentry-caught")) reach.add(REENTERED);
				const current = [...held].filter(([, entry]) => entry.epoch === epoch);
				const refusedAt = visits.findIndex(({ atom }) => !isKept(atom));
				const walked = refusedAt === -1 ? visits : visits.slice(0, refusedAt);
				walks.push({
					step: index,
					keys: walked.flatMap(({ path, atom }) => {
						const kept = atom as KeptAtom;
						if (kept.kind === "box" || kept.kind === "reentry-caught") return [];
						const hookKey = hookKeyOf(kept, instanceIdOf(kept, index, path));
						return current.some(([, entry]) => entry.keyPaths.has(hookKey)) ? [] : [hookKey];
					}),
					threw: refusedAt !== -1,
				});
				const refused = visits[refusedAt];
				if (refused !== undefined) {
					const error = refused.atom.kind === "refused" ? "hook" : "TypeError";
					if (refused.atom.kind === "refused") reach.add(HOOK_THREW);
					if (refused.atom.kind === "other") reach.add(OTHER_RETURNED);
					hashes.push({ step: index, error, peers: [], positions: [] });
					break;
				}
				const structural = hookStructuralKey(step.data, index);
				const peers = current.map(([peer, entry]) => ({ step: peer, equal: entry.structural === structural }));
				for (const [peer, entry] of current) {
					if (entry.structural === structural) continue;
					if (entry.structural.replaceAll("key:", "") === structural.replaceAll("key:", "")) reach.add(KEY_BESIDE_PRIMITIVE);
					if (entry.structural.includes("box:") && structural.includes("box:") && peer !== index) reach.add(IDENTITY_APART);
				}
				const keyPaths = new Map<string, string>();
				const sharedFrom = new Map<string, number>();
				const positions = visits.map(({ path, atom }): HookPositionExpectation => {
					const kept = atom as KeptAtom;
					const id = instanceIdOf(kept, index, path);
					if (kept.kind === "box" || kept.kind === "reentry-caught") return { path, oneOf: [id] };
					const hookKey = hookKeyOf(kept, id);
					const earlier = keyPaths.get(hookKey);
					if (earlier !== undefined) return { path, sameAs: { step: index, path: earlier } };
					keyPaths.set(hookKey, path);
					const holder = current.find(([, entry]) => entry.keyPaths.has(hookKey));
					if (holder !== undefined) {
						reach.add(KEY_SHARED);
						sharedFrom.set(hookKey, holder[0]);
						const first = holder[1].sharedFrom.get(hookKey);
						const sorted = plan.unordered && holder[1].data.kind === "tuple" && holder[1].data.items.length > 1;
						if (sorted && first !== undefined && !held.has(first)) reach.add(SORTED_KEY_OUTLIVED);
						return { path, sameAs: { step: holder[0], path: holder[1].keyPaths.get(hookKey) as string } };
					}
					const candidates = seen.get(hookKey) ?? new Set<string>();
					if (candidates.size > 0) reach.add(KEY_RESEEN);
					else if (seenBefore.has(hookKey)) reach.add(KEY_AFTER_DESTROY);
					candidates.add(id);
					seen.set(hookKey, candidates);
					return { path, oneOf: [...candidates].sort() };
				});
				hashes.push({ step: index, peers, positions });
				held.set(index, { data: step.data, structural, epoch, keyPaths, sharedFrom });
				break;
			}
			case "drop":
				held.delete(step.target);
				break;
			case "destroy":
				for (const hookKey of seen.keys()) seenBefore.add(hookKey);
				seen = new Map();
				epoch += 1;
				break;
			case "gc":
			case "collect":
				break;
		}
	});
	return { hashes, walks, reach: [...reach] };
}

const HOOK_ERROR = "leaf hook refused the value";

class Tag {
	key: TagKey;
	constructor(key: TagKey) {
		this.key = key;
	}
}

class Box {}

class Refused {}

class Other {}

class Reentry {}

class CaughtReentry {}

function hookKey(value: object, reenter: () => void, inner: Array<string>): LeafKey | object {
	if (value instanceof Date) return value.valueOf();
	if (value instanceof Tag) return value.key;
	if (value instanceof Refused) throw new Error(HOOK_ERROR);
	if (value instanceof Other) return {};
	if (value instanceof Reentry || value instanceof CaughtReentry) {
		try {
			reenter();
			inner.push("returned");
		} catch (error) {
			inner.push(error instanceof TypeError ? "TypeError" : messageOf(error));
			if (value instanceof Reentry) throw error;
		}
	}
	return value;
}

function instanceOf(atom: HookAtom): object {
	switch (atom.kind) {
		case "date":
			return new Date(atom.time);
		case "tag":
			return new Tag(atom.key);
		case "box":
			return new Box();
		case "refused":
			return new Refused();
		case "other":
			return new Other();
		case "reentry":
			return new Reentry();
		case "reentry-caught":
			return new CaughtReentry();
	}
}

interface HookObservation {
	step: number;
	error?: string;
	/** After a throw: whether the fingerprint of the state that `ref` exposes is the one from before the call. */
	unchanged?: boolean;
	sameAs?: Array<number>;
	/** The outcome of each æ call the hook made during this hash: "TypeError", "returned", or another error. */
	inner?: Array<string>;
	/** The driver's name of the instance found at each hook position of the result. */
	instances?: Record<string, string>;
	/** An error that the driver's own reads threw, such as a read of the state that `ref` exposes. */
	readError?: string;
}

interface HookRun {
	run: Run;
	/** Every tuple goes through the instance's unordered. */
	marked: boolean;
	state: State;
	pooled: Map<string, object>;
	names: WeakMap<object, string>;
	inner: Array<string>;
}

function hookInput(hook: HookRun, data: HookData, step: number, order: number, path = ""): unknown {
	if (isAtom(data)) {
		if (!isKept(data)) return instanceOf(data);
		const id = instanceIdOf(data, step, path);
		const pooled = hook.pooled.get(id);
		if (pooled !== undefined) return pooled;
		const instance = instanceOf(data);
		hook.names.set(instance, id);
		if (data.instance !== "fresh") hook.pooled.set(id, instance);
		return instance;
	}
	if (typeof data !== "object" || data === null) return data;
	const children = childrenOf(data).map(
		([name, child]): [string, unknown] => [name, hookInput(hook, child, step, order, childPath(path, name))],
	);
	if (data.kind === "tuple") {
		const items = children.map(([, value]) => value);
		return hook.marked ? hook.run.unordered(items) : items;
	}
	const record: Record<string, unknown> = {};
	for (const [name, value] of rotate(children, order)) record[name] = value;
	return record;
}

function keyName(key: LeafKey): string {
	return `${typeof key}:${String(key)}`;
}

function tableOf(table: State["node_table"]): unknown {
	const ids: number[] = [];
	for (const head of table.values()) {
		for (let entry: TableEntry | undefined = head; entry !== undefined; entry = entry.next) ids.push(entry.id);
	}
	return ids.sort((a, b) => a - b);
}

function fingerprintOf(state: State): string {
	return JSON.stringify({
		keys: [...state.leaf_key_Map].map(([hookKey, entry]) => [keyName(hookKey), entry.token, entry.count]),
		table: tableOf(state.node_table),
	});
}

function valueAt(value: unknown, path: string): unknown {
	let at = value;
	for (const name of path.split("/")) at = (at as Record<string, unknown>)[name];
	return at;
}

function hookHashStep(hook: HookRun, index: number, step: HookHashStep): void {
	const { run, state } = hook;
	const input = hookInput(hook, step.data, index, step.order) as ObjectValue | ArrayValue;
	const before = fingerprintOf(state);
	hook.inner.length = 0;
	let result: object;
	try {
		result = run.æ(input) as object;
	} catch (error) {
		run.observe("hash", {
			step: index,
			error: messageOf(error),
			unchanged: fingerprintOf(state) === before,
			inner: [...hook.inner],
		} satisfies HookObservation);
		return;
	}
	const instances: Record<string, string> = {};
	for (const { path } of atomsOf(step.data)) {
		const found = valueAt(result, path);
		instances[path] =
			typeof found === "object" && found !== null ? (hook.names.get(found) ?? "not an input instance") : String(found);
	}
	run.observe("hash", {
		step: index,
		sameAs: [...run.held].filter(([, value]) => value === result).map(([peer]) => peer),
		inner: [...hook.inner],
		instances,
	} satisfies HookObservation);
	run.held.set(index, result);
	run.inputs.set(index, input);
	run.weak.set(index, new WeakRef(result));
	run.registry.register(result, index);
}

async function hookDriver(
	plan: HookPlan,
	observe: (checkpoint: string, value: unknown) => void,
	drain = false,
): Promise<void> {
	const collect = (globalThis as { gc?: (options?: { type: "major"; flavor: "last-resort" }) => void }).gc;
	if (typeof collect !== "function") {
		throw new Error(
			'haesh oracle setup: globalThis.gc is missing. Run Vitest with pool "forks" and execArgv ["--expose-gc"].',
		);
	}
	const errors: Array<string> = [];
	const release = captureUncaught(errors);
	try {
		let exposed: State | undefined;
		const inner: Array<string> = [];
		let reenter = (): void => undefined;
		const options: CreateOptions<object> = {
			leaf: (value) => hookKey(value, reenter, inner),
			ref: (state) => {
				exposed = state;
			},
		};
		if (plan.freeze !== undefined) options.freeze = plan.freeze;
		const [æ, destroy, unordered] = createHaesh(options);
		reenter = () => {
			æ({ inner: 1 });
		};
		if (exposed === undefined) throw new Error("haesh oracle setup: ref never exposed the state");
		const collected: Array<number> = [];
		const run: Run = {
			æ,
			unordered,
			held: new Map(),
			inputs: new Map(),
			weak: new Map(),
			registry: new FinalizationRegistry<number>((step) => {
				collected.push(step);
			}),
			returns: { epoch: 0, firstReturnedIn: new WeakMap() },
			observe,
		};
		const hook: HookRun = { run, marked: plan.unordered, state: exposed, pooled: new Map(), names: new WeakMap(), inner };
		for (let index = 0; index < plan.steps.length; index++) {
			const step = plan.steps[index];
			switch (step.kind) {
				case "hash":
					try {
						hookHashStep(hook, index, step);
					} catch (error) {
						observe("hash", { step: index, readError: messageOf(error) } satisfies HookObservation);
					}
					break;
				case "drop":
					run.held.delete(step.target);
					run.inputs.delete(step.target);
					break;
				case "gc":
					await collectGarbage(collect, run, collected);
					break;
				case "collect": {
					await nextTask(0);
					collect({ type: "major", flavor: "last-resort" });
					const cleared = [...run.weak]
						.filter(([hashed, ref]) => !run.held.has(hashed) && ref.deref() === undefined)
						.map(([hashed]) => hashed);
					observe("gc", { step: index, collected: [], cleared, errors: [...errors] } satisfies GcObservation);
					break;
				}
				case "destroy":
					destroy();
					break;
			}
		}
		if (drain || plan.steps.some((step) => step.kind === "gc" || step.kind === "collect")) {
			run.held.clear();
			run.inputs.clear();
			await collectGarbage(collect, run, collected);
		}
		if (drain) observe("state", sizesOf(exposed));
		observe("uncaught", { errors } satisfies ErrorsObservation);
	} finally {
		release();
	}
}

const L12 = "leaf hook";

function checkLeafHook(plan: HookPlan, trace: ReadonlyArray<Observation>, expected: HookExpected): Verdict {
	const observed = new Map<number, HookObservation>();
	for (const observation of trace) {
		if (observation.checkpoint !== "hash") continue;
		const hash = observation.value as HookObservation;
		observed.set(hash.step, hash);
	}
	for (const hash of expected.hashes) {
		const seen = observed.get(hash.step);
		if (seen === undefined) {
			return violation("hash", `step ${hash.step} was not observed`, L12, { actual: null, expected: "an observation" });
		}
		if (seen.readError !== undefined) {
			return violation("hash", `the driver's read at step ${hash.step} threw: ${seen.readError}`, L12, {
				actual: seen.readError,
				expected: "no error",
			});
		}
		if (hash.error !== undefined) {
			const owed = hash.error === "hook" ? `Error: ${HOOK_ERROR}` : "TypeError";
			const thrown = hash.error === "hook" ? seen.error : seen.error?.split(":")[0];
			if (thrown !== owed) {
				return violation("hash", `step ${hash.step} did not throw ${owed}`, L12, {
					actual: seen.error ?? "a reference",
					expected: owed,
				});
			}
			if (seen.unchanged !== true) {
				return violation("hash", `the state that ref exposes changed when æ threw at step ${hash.step}`, L12, {
					actual: "changed",
					expected: "unchanged",
				});
			}
			continue;
		}
		if (seen.error !== undefined) {
			return violation("hash", `æ threw at step ${hash.step} on data the hook keeps`, L12, {
				actual: seen.error,
				expected: "a reference",
			});
		}
		const sameAs = seen.sameAs ?? [];
		for (const peer of hash.peers) {
			if (peer.equal === sameAs.includes(peer.step)) continue;
			return violation(
				"hash",
				peer.equal
					? `step ${hash.step} and held step ${peer.step} are equal after hook keys replace their leaves, but got different references`
					: `step ${hash.step} shares a reference with held step ${peer.step}, whose data differs after hook keys replace their leaves`,
				L12,
				{ actual: sameAs, expected: hash.peers.filter((entry) => entry.equal).map((entry) => entry.step) },
			);
		}
		for (const position of hash.positions) {
			const actual = seen.instances?.[position.path];
			const owed =
				position.sameAs === undefined
					? position.oneOf
					: [observed.get(position.sameAs.step)?.instances?.[position.sameAs.path]];
			if (actual !== undefined && owed?.includes(actual)) continue;
			return violation(
				"hash",
				`position ${position.path} of step ${hash.step} does not hold the first instance seen for its hook key`,
				L12,
				{ actual: actual ?? null, expected: owed ?? null },
			);
		}
	}
	return pass;
}

function hookHashOf(item: number, order = 0): HookHashCommand {
	return { kind: "hash", item, order };
}

const hookConstructed = [
	{
		name: 'Date(0), 0, "0" and Tag("0") in one record position, all held',
		enters: [KEY_BESIDE_PRIMITIVE],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 0 }]] },
				{ kind: "record", entries: [["a", 0]] },
				{ kind: "record", entries: [["a", "0"]] },
				{ kind: "record", entries: [["a", { kind: "tag", key: "0", instance: 0 }]] },
			],
			commands: [hookHashOf(0), hookHashOf(1), hookHashOf(2), hookHashOf(3)],
		}),
	},
	{
		name: "Dates of one time in two instances, nested and held, then dropped, collected and seen again; two Boxes",
		enters: [KEY_SHARED, KEY_RESEEN, IDENTITY_APART],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 0 }]] },
				{
					kind: "record",
					entries: [
						["a", { kind: "date", time: 0, instance: 1 }],
						["b", { kind: "record", entries: [["c", { kind: "date", time: 0, instance: "fresh" }]] }],
					],
				},
				{
					kind: "tuple",
					items: [
						{ kind: "date", time: 1, instance: 0 },
						{ kind: "box", instance: 0 },
					],
				},
				{
					kind: "tuple",
					items: [
						{ kind: "date", time: 1, instance: 1 },
						{ kind: "box", instance: 1 },
					],
				},
			],
			commands: [
				hookHashOf(0),
				hookHashOf(1),
				hookHashOf(2),
				hookHashOf(3),
				{ kind: "drop", slot: 0 },
				{ kind: "drop", slot: 0 },
				{ kind: "gc" },
				hookHashOf(1),
			],
		}),
	},
	{
		name: "hook throws, or returns another object, after the walk stored a nested record, a new string and new keys",
		enters: [HOOK_THREW, OTHER_RETURNED, KEY_SHARED],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{
					kind: "record",
					entries: [
						[
							"a",
							{
								kind: "record",
								entries: [
									["b", "x"],
									["c", { kind: "date", time: 1, instance: "fresh" }],
								],
							},
						],
						["b", { kind: "tag", key: "x", instance: "fresh" }],
						["c", { kind: "refused" }],
					],
				},
				{
					kind: "tuple",
					items: [
						{ kind: "date", time: 0, instance: "fresh" },
						{ kind: "tuple", items: [{ kind: "tag", key: 0n, instance: "fresh" }, "x"] },
						{ kind: "other" },
					],
				},
				{ kind: "record", entries: [["a", { kind: "date", time: 1, instance: 0 }]] },
			],
			commands: [hookHashOf(0), hookHashOf(1), hookHashOf(2), hookHashOf(0, 1), hookHashOf(1, 1)],
		}),
	},
	{
		name: "a Date held across destroy(), then a second instance of its time",
		enters: [KEY_AFTER_DESTROY, KEY_SHARED],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 0 }]] },
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 1 }]] },
			],
			commands: [hookHashOf(0), { kind: "destroy" }, hookHashOf(1), hookHashOf(0, 1)],
		}),
	},
	{
		name: "hook calls æ during the walk, catches the TypeError or lets it through",
		enters: [REENTERED],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{
					kind: "record",
					entries: [
						["a", { kind: "date", time: 0, instance: 0 }],
						["b", { kind: "reentry-caught", instance: 0 }],
					],
				},
				{
					kind: "tuple",
					items: [{ kind: "date", time: 1, instance: "fresh" }, "x", { kind: "reentry" }],
				},
			],
			commands: [hookHashOf(0), hookHashOf(1), hookHashOf(0, 1), hookHashOf(1, 1)],
		}),
	},
	{
		name: "a record of a fresh Date dropped and gone before its cleanup ran, then its key hashed in a walk that throws and in one that returns",
		enters: [KEY_GONE_THREW, KEY_GONE_RETURNED, KEY_RESEEN],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: false,
			pool: [
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: "fresh" }]] },
				{
					kind: "record",
					entries: [
						["a", { kind: "record", entries: [["a", { kind: "date", time: 0, instance: 0 }]] }],
						["c", { kind: "refused" }],
					],
				},
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 1 }]] },
			],
			commands: [hookHashOf(0), { kind: "drop", slot: 0 }, { kind: "collect" }, hookHashOf(1), hookHashOf(2)],
		}),
	},
	{
		name: "an unordered tuple shares a Date key with a record, the record is dropped and collected, the tuple is hashed again",
		enters: [SORTED_KEY_OUTLIVED, KEY_SHARED],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: true,
			pool: [
				{ kind: "record", entries: [["a", { kind: "date", time: 0, instance: 0 }]] },
				{ kind: "tuple", items: [{ kind: "date", time: 0, instance: 1 }, 0] },
			],
			commands: [hookHashOf(0), hookHashOf(1), { kind: "drop", slot: 0 }, { kind: "gc" }, hookHashOf(1)],
		}),
	},
	{
		name: "an unordered tuple holds a Box and Dates of two times, hashed twice",
		enters: [KEY_SHARED],
		build: (generated: HookHistory): HookHistory => ({
			freeze: generated.freeze,
			unordered: true,
			pool: [
				{
					kind: "tuple",
					items: [
						{ kind: "box", instance: 0 },
						{ kind: "date", time: 1, instance: 0 },
						{ kind: "date", time: 0, instance: 0 },
					],
				},
			],
			commands: [hookHashOf(0), hookHashOf(0, 1)],
		}),
	},
];

const BESIDE_PRIMITIVE = hookConstructed[0].name;
const REENTRY = hookConstructed[4].name;
const GONE_BEFORE_CLEANUP = hookConstructed[5].name;
const SORTED_OUTLIVED = hookConstructed[6].name;
const SEEN_AGAIN = hookConstructed[1].name;
const THROWN = hookConstructed[2].name;

const hookHistories = {
	arbitrary: hookArbitrary,
	states: HOOK_STATES,
	runs: ORACLE_RUNS,
	fixedSeeds: [20261209],
	constructed: hookConstructed,
	bases: 1,
};

function corruptHook(
	trace: ReadonlyArray<Observation>,
	step: number,
	change: (hash: HookObservation) => HookObservation,
): ReadonlyArray<Observation> {
	return trace.map((observation) =>
		observation.checkpoint === "hash" && (observation.value as HookObservation).step === step
			? { checkpoint: "hash", value: change(observation.value as HookObservation) }
			: observation,
	);
}

function hookReached(plan: HookPlan, trace: ReadonlyArray<Observation>, expected: HookExpected): Array<string> {
	const states = new Set(expected.reach);
	for (const observation of trace) {
		if (observation.checkpoint !== "gc") continue;
		const { step, cleared = [] } = observation.value as GcObservation;
		const gone = new Set(expected.walks.filter((walk) => cleared.includes(walk.step)).flatMap((walk) => walk.keys));
		const end = plan.steps.findIndex((entry, index) => index > step && entry.kind !== "hash" && entry.kind !== "drop");
		const later = expected.walks.filter(
			(walk) => walk.step > step && (end === -1 || walk.step < end) && walk.keys.some((hookKey) => gone.has(hookKey)),
		);
		if (later.some((walk) => walk.threw)) states.add(KEY_GONE_THREW);
		if (later.some((walk) => !walk.threw)) states.add(KEY_GONE_RETURNED);
	}
	return [...states];
}

const hookShared = {
	resolve: resolveHook,
	model: hookModel,
	reached: hookReached,
	timeout: TIMEOUT_MS,
};

oracleProperty({
	...hookShared,
	driver: (plan: HookPlan, observe: (checkpoint: string, value: unknown) => void) => hookDriver(plan, observe),
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-leaf-hook",
	law: {
		statement:
			"For every leaf hook and every two inputs that are equal after each nested non-record object is replaced by its hook key, æ returns one reference, and each such position in the result holds the first instance seen for that key. When the hook returns the object, two different instances never match. When the hook throws or returns an object that is not the input, æ throws and the state that ref exposes is unchanged.",
		authority:
			"README.md:46-66 (leaf option). Approved by Martin Adamko (GitHub attitude), 2026-12-09. Decision by Martin Adamko (GitHub attitude), 2026-12-09: a hook key is tagged by its kind, so Date(0) never matches the number 0 or the string \"0\"; a key is released when no live result holds it, and destroy() starts over.",
		limits:
			"One hook per history family: Date by valueOf(), Tag by a string, bigint or boolean key, Box by identity, Refused throws, Other returns a new object. Once every holder of a key was dropped, a position may hold any instance that held the key in the epoch, or its own. When a history marks its tuples, every tuple goes through the instance's unordered and is hashed with its items in one order. No functions, no key mutated while in use. gc is forced with gc() and short timeouts.",
	},
	histories: hookHistories,
	check: checkLeafHook,
	calibrations: [
		{
			name: "equal held data with Dates of one time get different references",
			law: L12,
			history: { constructed: SEEN_AGAIN },
			corrupt: (trace) => corruptHook(trace, 8, (hash) => ({ ...hash, sameAs: [] })),
		},
		{
			name: "a position keeps its own Date instead of the first instance seen",
			law: L12,
			history: { constructed: SEEN_AGAIN },
			corrupt: (trace) =>
				corruptHook(trace, 1, (hash) => ({ ...hash, instances: { ...hash.instances, a: "date:0#1" } })),
		},
		{
			name: "two Box instances share a reference",
			law: L12,
			history: { constructed: SEEN_AGAIN },
			corrupt: (trace) => corruptHook(trace, 3, (hash) => ({ ...hash, sameAs: [2] })),
		},
		{
			name: "Date(0) shares a reference with the number 0",
			law: L12,
			history: { constructed: BESIDE_PRIMITIVE },
			corrupt: (trace) => corruptHook(trace, 1, (hash) => ({ ...hash, sameAs: [0] })),
		},
		{
			name: "the hook's own error is replaced by a TypeError",
			law: L12,
			history: { constructed: THROWN },
			corrupt: (trace) => corruptHook(trace, 0, (hash) => ({ ...hash, error: "TypeError: haesh cannot hash" })),
		},
		{
			name: "æ returns when the hook returns another object",
			law: L12,
			history: { constructed: THROWN },
			corrupt: (trace) => corruptHook(trace, 1, () => ({ step: 1, sameAs: [], instances: {} })),
		},
		{
			name: "a throwing walk leaves its nested record and new keys behind",
			law: L12,
			history: { constructed: THROWN },
			corrupt: (trace) => corruptHook(trace, 0, (hash) => ({ ...hash, unchanged: false })),
		},
		{
			name: "a key whose first instance is gone keeps the instance of a walk that threw",
			law: L12,
			history: { constructed: GONE_BEFORE_CLEANUP },
			corrupt: (trace) =>
				corruptHook(trace, 4, (hash) => ({ ...hash, instances: { ...hash.instances, a: "date:0#0" } })),
		},
		{
			name: "a throwing walk drops a dead leaf it replaced",
			law: L12,
			history: { constructed: GONE_BEFORE_CLEANUP },
			corrupt: (trace) => corruptHook(trace, 3, (hash) => ({ ...hash, unchanged: false })),
		},
		{
			name: "a sorted tuple loses its hook key when the record it shared the key with is collected",
			law: L12,
			history: { constructed: SORTED_OUTLIVED },
			corrupt: (trace) => corruptHook(trace, 4, (hash) => ({ ...hash, sameAs: [] })),
		},
	],
});

function checkNoReentry(plan: HookPlan, trace: ReadonlyArray<Observation>): Verdict {
	for (const observation of trace) {
		if (observation.checkpoint !== "hash") continue;
		const hash = observation.value as HookObservation;
		const returned = (hash.inner ?? []).find((outcome) => outcome !== "TypeError");
		if (returned === undefined) continue;
		return violation("hash", `an æ call from the hook during step ${hash.step} did not throw a TypeError`, L5, {
			actual: returned,
			expected: "TypeError",
		});
	}
	return pass;
}

oracleProperty({
	...hookShared,
	driver: (plan: HookPlan, observe: (checkpoint: string, value: unknown) => void) => hookDriver(plan, observe),
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-no-throw-leaf-hook",
	law: {
		statement:
			"For every record or tuple made of records, tuples, strings, numbers, bigints, booleans, null and undefined, æ returns without throwing, also for æ(æ(d)) and nested parts, and no cleanup callback of the instance throws asynchronously. æ throws a TypeError when it is called during a walk, from a leaf hook or a getter.",
		authority:
			"README.md:72 (a call during a walk throws). Approved by Martin Adamko (GitHub attitude), 2026-12-09. Decision by Martin Adamko (GitHub attitude), 2026-12-09: a nested æ call throws and leaves the walk state alone; the outer call fails the normal way if the hook lets the error through, or goes on if the hook catches it.",
		limits:
			"Leaf hook histories: this property judges the sentence about calls during a walk; the hashes that the hook keeps are judged by L12. Only the hook calls æ during a walk; getters are covered by tests/index.test.ts.",
	},
	histories: hookHistories,
	check: checkNoReentry,
	calibrations: [
		{
			name: "an æ call from the hook during a walk returns",
			law: L5,
			history: { constructed: REENTRY },
			corrupt: (trace) => corruptHook(trace, 0, (hash) => ({ ...hash, inner: ["returned"] })),
		},
	],
});

oracleProperty({
	...hookShared,
	driver: (plan: HookPlan, observe: (checkpoint: string, value: unknown) => void) => hookDriver(plan, observe, true),
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-ref-state-empties-leaf-hook",
	law: {
		statement:
			"For every history in which the caller drops every result and input and they are garbage collected, the state that `ref` exposes holds no entries: node_table and leaf_key_Map are empty.",
		authority:
			'README.md:12 ("Memory is reclaimed automatically ... dropped once nothing references them"), README.md:39-42 and 48-68 (leaf and ref options) and README.md:76 (destroy() usually unnecessary). Approved by Martin Adamko (GitHub attitude), 2026-12-09.',
		limits:
			"Leaf hook histories: by-value keys and identity instances, walks that throw part way, hooks that call æ during the walk. The identity WeakMap cannot be counted. The driver keeps its pooled instances to the end. gc is forced with gc() and short timeouts.",
	},
	histories: hookHistories,
	check: checkStateEmpty,
	calibrations: [
		{
			name: "a released hook key stays in leaf_key_Map",
			law: L10,
			history: { constructed: SEEN_AGAIN },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "state"
						? { checkpoint: "state", value: { ...(observation.value as StateObservation), leaf_key_Map: 1 } }
						: observation,
				),
		},
	],
});

// ---------------------------------------------------------------- hash spread

type SpreadKind =
	| "long strings"
	| "numbers"
	| "short strings"
	| "one character"
	| "bigints"
	| "booleans"
	| "key names"
	| "functions"
	| "leaf keys";

type SpreadValue = string | number | bigint;

interface SpreadHistory {
	kind: SpreadKind;
	wrap: "record" | "tuple";
	/** The instance seed: Math.random returns it, over 2³², while createHaesh runs. */
	seed: number;
	values: Array<SpreadValue>;
}

const SPREAD = 64;
const BOOLEANS = 8;
const LONGEST_CHAIN = 2;

const longString = fc.tuple(fc.string({ maxLength: 8 }), fc.nat(64)).map(
	([head, extra]) => head + "z".repeat(4096 + extra - head.length),
	(value) => {
		if (typeof value !== "string" || value.length < 4096 || value.length > 4096 + 64) throw new Error("not a generated long string");
		const head = value.slice(0, 8);
		if (value.slice(8) !== "z".repeat(value.length - 8)) throw new Error("not a generated long string");
		return [head, value.length - 4096];
	},
);

const oneCharacter = fc
	.tuple(
		fc.integer({ min: 32, max: 160 }),
		fc.nat(159),
		fc.uniqueArray(fc.integer({ min: 0, max: 0xffff }), { minLength: SPREAD, maxLength: SPREAD }),
	)
	.map(
		([length, at, codes]) => codes.map((code) => oneCharacterString(length, at % length, code)),
		(value) => {
			if (!Array.isArray(value) || value.length !== SPREAD || typeof value[0] !== "string") throw new Error("not generated strings");
			const strings = value as string[];
			const length = strings[0].length;
			const at = strings[0].split("").findIndex((_, index) => strings.some((string) => string[index] !== "z"));
			const codes = strings.map((string) => string.charCodeAt(at));
			if (length < 32 || length > 160 || at < 0 || strings.some((string, index) => string !== oneCharacterString(length, at, codes[index]))) {
				throw new Error("not generated strings");
			}
			return [length, at, codes];
		},
	);

function oneCharacterString(length: number, at: number, code: number): string {
	return "z".repeat(at) + String.fromCharCode(code) + "z".repeat(length - at - 1);
}

function spreadOf(kind: SpreadKind, values: fc.Arbitrary<SpreadValue>): fc.Arbitrary<SpreadHistory> {
	return spreadWith(kind, fc.uniqueArray(values, { minLength: SPREAD, maxLength: SPREAD, comparator: "SameValueZero" }));
}

function spreadWith(kind: SpreadKind, values: fc.Arbitrary<Array<SpreadValue>>): fc.Arbitrary<SpreadHistory> {
	return fc.record({
		kind: fc.constant(kind),
		wrap: fc.constantFrom("record" as const, "tuple" as const),
		seed: fc.integer(),
		values,
	});
}

const spreadArbitrary: fc.Arbitrary<SpreadHistory> = fc.oneof(
	spreadOf("long strings", longString),
	spreadOf("numbers", fc.oneof(fc.integer(), fc.double())),
	spreadOf("short strings", fc.string({ maxLength: 16 })),
	spreadWith("one character", oneCharacter),
	spreadOf("bigints", fc.bigInt()),
	spreadOf("booleans", fc.nat(2 ** BOOLEANS - 1)),
	spreadOf("key names", fc.string({ maxLength: 8 })),
	spreadOf("functions", fc.integer()),
	spreadOf("leaf keys", fc.oneof(fc.string({ maxLength: 8 }), fc.integer())),
);

class SpreadKey {
	readonly key: string | number;

	constructor(key: string | number) {
		this.key = key;
	}
}

function spreadLeaf(kind: SpreadKind, value: SpreadValue): unknown {
	switch (kind) {
		case "booleans":
			return Array.from({ length: BOOLEANS }, (_, bit) => ((Number(value) >> bit) & 1) === 1);
		case "key names":
			return { [String(value)]: 0 };
		case "functions":
			return () => value;
		case "leaf keys":
			return new SpreadKey(value as string | number);
		default:
			return value;
	}
}

interface SpreadObservation {
	longestChain?: number;
	error?: string;
}

function longestChain(state: State): number {
	let longest = 0;
	for (const head of state.node_table.values()) {
		let length = 0;
		for (let entry: TableEntry | undefined = head; entry !== undefined; entry = entry.next) length += 1;
		longest = Math.max(longest, length);
	}
	return longest;
}

function spreadDriver(history: SpreadHistory, observe: (checkpoint: string, value: unknown) => void): void {
	const random = Math.random;
	let state: State | undefined;
	try {
		Math.random = () => (history.seed >>> 0) / 0x100000000;
		const [æ] = createHaesh<SpreadKey | Function>({
			leaf: (value) => (value instanceof SpreadKey ? value.key : value),
			ref: (exposed) => {
				state = exposed;
			},
		});
		Math.random = random;
		const held = history.values.map((value) => {
			const leaf = spreadLeaf(history.kind, value) as Value<SpreadKey>;
			return æ(history.wrap === "tuple" ? [leaf] : { a: leaf });
		});
		observe("table", { longestChain: held.length === SPREAD && state !== undefined ? longestChain(state) : -1 } satisfies SpreadObservation);
	} catch (error) {
		observe("table", { error: messageOf(error) } satisfies SpreadObservation);
	} finally {
		Math.random = random;
	}
}

const L14 = "hash spread";

function checkSpread(history: SpreadHistory, trace: ReadonlyArray<Observation>, expected: number): Verdict {
	const table = trace.find((observation) => observation.checkpoint === "table")?.value as SpreadObservation | undefined;
	if (table?.longestChain === undefined || table.longestChain < 0 || table.longestChain > expected) {
		return violation("table", `${SPREAD} held ${history.kind} that differ in one leaf share a node_table chain longer than ${expected}`, L14, {
			actual: table,
			expected: { longestChain: expected },
		});
	}
	return pass;
}

const SPREAD_LONG = "64 long strings that differ in their first characters";
const SPREAD_BOOLEANS = "64 tuples of 8 booleans, the first 6 counting up";

function spreadConstructed(name: string, kind: SpreadKind, value: (index: number) => SpreadValue) {
	return {
		name,
		enters: [kind],
		build: (generated: SpreadHistory): SpreadHistory => ({ ...generated, kind, values: Array.from({ length: SPREAD }, (_, index) => value(index)) }),
	};
}

oracleProperty({
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-hash-spread",
	law: {
		statement: `For every ${SPREAD} held values on one instance, chosen without knowledge of the instance seed, that differ in one leaf of one kind (a string of at least 4,096 characters, a number, a shorter string, one character of a string of 32 to 160 characters, a bigint, a record key name, a function, or an object that the leaf hook keys by value) or in the ${BOOLEANS} booleans of a tuple, the longest node_table chain that ref exposes is at most ${LONGEST_CHAIN}.`,
		authority:
			"README.md:13 (structural lookup uses a hash table of number hashes) and README.md:41-42 (ref exposes the internal state). Decision by Martin Adamko (GitHub attitude), 2026-12-13: values that differ in one leaf spread over the table, for every leaf kind; hash values are not a contract, so the law judges chain lengths, never a hash value. Decision by Martin Adamko (GitHub attitude), 2026-12-10: the seed is the guard; the random per-instance seed, not the hash, defends against hash flooding.",
		limits: `The leaf sits in a record { a } or a tuple [v]; a key name sits in a nested record { [name]: 0 }, the booleans in a nested tuple, and mixed leaves are not generated. A boolean tuple differs in up to ${BOOLEANS} leaves, because two values of one boolean leaf already fit the bound. The seed is pinned per history through Math.random. The bound ${LONGEST_CHAIN} admits one shared 32-bit hash: an integer n and the double whose low word is n share a hash for some seeds. Values crafted from a known seed can make longer chains: three doubles built from hashNumber give a chain of 3.`,
	},
	histories: {
		arbitrary: spreadArbitrary,
		states: ["long strings", "numbers", "short strings", "one character", "bigints", "booleans", "key names", "functions", "leaf keys"],
		runs: ORACLE_RUNS,
		fixedSeeds: [20261209],
		bases: 1,
		constructed: [
			{
				name: SPREAD_LONG,
				enters: ["long strings"],
				build: (generated: SpreadHistory): SpreadHistory => ({
					...generated,
					kind: "long strings",
					values: Array.from({ length: SPREAD }, (_, index) => String(index) + "z".repeat(4096 - String(index).length)),
				}),
			},
			{
				name: "64 numbers a half apart",
				enters: ["numbers"],
				build: (generated: SpreadHistory): SpreadHistory => ({
					...generated,
					kind: "numbers",
					values: Array.from({ length: SPREAD }, (_, index) => index + 0.5),
				}),
			},
			{
				name: "64 short strings of digits",
				enters: ["short strings"],
				build: (generated: SpreadHistory): SpreadHistory => ({
					...generated,
					kind: "short strings",
					values: Array.from({ length: SPREAD }, (_, index) => String(index)),
				}),
			},
			...[0, 1, 2, 3, 4, 5, 6, 7, 56, 57, 58, 59, 60, 61, 62, 63].map((at) =>
				spreadConstructed(`64 strings of 64 characters that differ at index ${at}`, "one character", (index) =>
					oneCharacterString(64, at, 0x30 + index),
				),
			),
			spreadConstructed("64 integers from 0", "numbers", (index) => index),
			spreadConstructed("64 doubles from 1 that differ in their last bits", "numbers", (index) => 1 + index * Number.EPSILON),
			spreadConstructed("64 bigints from 0n", "bigints", (index) => BigInt(index)),
			spreadConstructed(SPREAD_BOOLEANS, "booleans", (index) => index),
			spreadConstructed("64 records with one key k0 to k63", "key names", (index) => `k${index}`),
			spreadConstructed("64 functions", "functions", (index) => index),
			spreadConstructed("64 leaves keyed 0 to 63", "leaf keys", (index) => index),
		],
	},
	model: () => LONGEST_CHAIN,
	reached: (history: SpreadHistory) => [history.kind],
	driver: spreadDriver,
	check: checkSpread,
	calibrations: [
		{
			name: "every value lands in one chain",
			law: L14,
			history: { constructed: SPREAD_LONG },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "table" ? { checkpoint: "table", value: { longestChain: SPREAD } } : observation,
				),
		},
		{
			name: "three tuples of booleans share one chain",
			law: L14,
			history: { constructed: SPREAD_BOOLEANS },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "table" ? { checkpoint: "table", value: { longestChain: LONGEST_CHAIN + 1 } } : observation,
				),
		},
	],
});

// ---------------------------------------------------------------- long-string reuse

interface ReuseHashStep {
	kind: "hash";
	/** An index into the history's strings, taken modulo their count. */
	string: number;
	wrap: "record" | "tuple";
	/** Whether the step passes an equal string built separately instead of the string itself. */
	copy: boolean;
}

interface ReuseShortStep {
	kind: "short";
	text: string;
}

interface ReuseDestroyStep {
	kind: "destroy";
}

type ReuseStep = ReuseHashStep | ReuseShortStep | ReuseDestroyStep;

interface ReuseHistory {
	strings: string[];
	steps: ReuseStep[];
}

interface ReuseObservation {
	step: number;
	reads: number;
}

const REUSE_READS = 24;
const REUSE_REPEAT = "long string hashed again";
const REUSE_AFTER_DESTROY = "long string hashed again after destroy()";
const REUSE_OTHER_BETWEEN = "another long string hashed between";
const REUSE_COPY = "equal long string built separately hashed again";

const reuseArbitrary: fc.Arbitrary<ReuseHistory> = fc.record({
	strings: fc.uniqueArray(fc.oneof(longString, fc.constant(LONG), fc.constant(LONG_PEER)), { minLength: 1, maxLength: 3 }),
	steps: fc.array(
		fc.oneof(
			{
				arbitrary: fc.record({
					kind: fc.constant("hash" as const),
					string: fc.nat(2),
					wrap: fc.constantFrom("record" as const, "tuple" as const),
					copy: fc.boolean(),
				}),
				weight: 4,
			},
			{ arbitrary: fc.record({ kind: fc.constant("short" as const), text: fc.string({ maxLength: 16 }) }), weight: 1 },
			{ arbitrary: fc.record({ kind: fc.constant("destroy" as const) }), weight: 1 },
		),
		{ minLength: 2, maxLength: 8 },
	),
});

function reuseStringOf(history: ReuseHistory, step: ReuseHashStep): string {
	return history.strings[step.string % history.strings.length];
}

function boundedSteps(history: ReuseHistory): number[] {
	const bounded: number[] = [];
	let previous: string | undefined;
	history.steps.forEach((step, index) => {
		if (step.kind === "destroy") previous = undefined;
		if (step.kind !== "hash") return;
		const value = reuseStringOf(history, step);
		if (value === previous) bounded.push(index);
		previous = value;
	});
	return bounded;
}

function reuseReached(history: ReuseHistory): string[] {
	const reached = new Set<string>();
	let previous: string | undefined;
	let destroyed = false;
	for (const step of history.steps) {
		if (step.kind === "destroy") destroyed = true;
		if (step.kind !== "hash") continue;
		const value = reuseStringOf(history, step);
		if (value === previous) reached.add(destroyed ? REUSE_AFTER_DESTROY : step.copy ? REUSE_COPY : REUSE_REPEAT);
		else if (previous !== undefined) reached.add(REUSE_OTHER_BETWEEN);
		previous = value;
		destroyed = false;
	}
	return [...reached];
}

function reuseDriver(history: ReuseHistory, observe: (checkpoint: string, value: unknown) => void): void {
	const charCodeAt = String.prototype.charCodeAt;
	let counted: string | undefined;
	let reads = 0;
	try {
		String.prototype.charCodeAt = function (this: string, index: number): number {
			if (this === counted) reads += 1;
			return charCodeAt.call(this, index);
		};
		const [æ, destroy] = createHaesh();
		history.steps.forEach((step, index) => {
			if (step.kind === "destroy") return destroy();
			if (step.kind === "short") return void æ({ a: step.text });
			counted = reuseStringOf(history, step);
			const value = step.copy ? counted.slice(0, 1) + counted.slice(1) : counted;
			reads = 0;
			æ(step.wrap === "tuple" ? [value] : { a: value });
			observe("reads", { step: index, reads } satisfies ReuseObservation);
		});
	} catch (error) {
		observe("error", messageOf(error));
	} finally {
		String.prototype.charCodeAt = charCodeAt;
	}
}

const L15 = "repeated long string reuses its hash";

function checkReuse(history: ReuseHistory, trace: ReadonlyArray<Observation>, expected: number[]): Verdict {
	for (const step of expected) {
		const observed = trace.find(
			(observation) => observation.checkpoint === "reads" && (observation.value as ReuseObservation).step === step,
		)?.value as ReuseObservation | undefined;
		if (observed === undefined || observed.reads > REUSE_READS) {
			return violation("reads", `step ${step} hashes a string of ${reuseStringOf(history, history.steps[step] as ReuseHashStep).length} characters again and reads more than ${REUSE_READS} of them`, L15, {
				actual: observed ?? trace.find((observation) => observation.checkpoint === "error")?.value,
				expected: { step, reads: REUSE_READS },
			});
		}
	}
	return pass;
}

const REUSE_EXACT = "a string of exactly 4,096 characters hashed twice";

oracleProperty({
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-long-string-reuse",
	law: {
		statement: `For every string s of at least 4,096 characters hashed in two hash steps, with no gc, collect or destroy() step and no other long string between them, the second hash step makes at most ${REUSE_READS} charCodeAt calls on s (it does not hash s again).`,
		authority:
			"README.md:167 (each instance can reuse up to 64 hashes of strings of at least 4,096 UTF-16 code units; the cache samples 24 characters and the length). Approved by Martin Adamko (GitHub attitude), 2026-12-13: a repeated long string reads at most 24 characters. The destroy() exclusion was decided by the architect on 2026-12-13 under Martin Adamko's written standing authority of that date to improve and update the oracles, on the basis of his decision that destroy() frees memory; the cache is cleared at src/index.ts:741.",
		limits: `A call on s is a String.prototype.charCodeAt call on a string equal to s, counted while the driver patches it; a step may pass s itself or an equal string built separately. Each hash step holds s once, in a record { a } or a tuple [v], and drops its result. gc and collect steps are not generated: the histories run in one synchronous turn, where a WeakRef cannot clear.`,
	},
	histories: {
		arbitrary: reuseArbitrary,
		states: [REUSE_REPEAT, REUSE_AFTER_DESTROY, REUSE_OTHER_BETWEEN, REUSE_COPY],
		runs: ORACLE_RUNS,
		fixedSeeds: [20261209],
		bases: 1,
		constructed: [
			{
				name: REUSE_EXACT,
				enters: [REUSE_REPEAT],
				build: (): ReuseHistory => ({
					strings: [LONG],
					steps: [
						{ kind: "hash", string: 0, wrap: "record", copy: false },
						{ kind: "hash", string: 0, wrap: "tuple", copy: false },
					],
				}),
			},
			{
				name: "a long string and an equal string built separately",
				enters: [REUSE_COPY],
				build: (): ReuseHistory => ({
					strings: [LONG],
					steps: [
						{ kind: "hash", string: 0, wrap: "record", copy: false },
						{ kind: "hash", string: 0, wrap: "tuple", copy: true },
					],
				}),
			},
			{
				name: "a long string hashed again after destroy()",
				enters: [REUSE_AFTER_DESTROY],
				build: (): ReuseHistory => ({
					strings: [LONG],
					steps: [{ kind: "hash", string: 0, wrap: "record", copy: false }, { kind: "destroy" }, { kind: "hash", string: 0, wrap: "record", copy: false }],
				}),
			},
			{
				name: "two long strings of one tag hashed in turn",
				enters: [REUSE_OTHER_BETWEEN, REUSE_REPEAT],
				build: (): ReuseHistory => ({
					strings: [LONG, LONG_PEER],
					steps: [
						{ kind: "hash", string: 0, wrap: "record", copy: false },
						{ kind: "hash", string: 1, wrap: "record", copy: false },
						{ kind: "hash", string: 1, wrap: "tuple", copy: false },
					],
				}),
			},
		],
	},
	model: boundedSteps,
	reached: reuseReached,
	driver: reuseDriver,
	check: checkReuse,
	calibrations: [
		{
			name: "the second step reads the whole string",
			law: L15,
			history: { constructed: REUSE_EXACT },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "reads" ? { checkpoint: "reads", value: { ...(observation.value as ReuseObservation), reads: 4096 } } : observation,
				),
		},
	],
});

// ---------------------------------------------------------------- long-string slot sharing

interface SlotShareHistory {
	/** Seeds the generator that slotSharePairs derives the pairs from, so a failing history replays and shrinks as one number. */
	seed: number;
}

interface SlotSharePair {
	length: number;
	/** The sampled characters as UTF-16 code units: the first 8, the 8 middle ones, then the last 8 (README.md:167). */
	sampled: number[];
	/** The index into sampled of the one character that the second string of the pair changes. */
	position: number;
	replacement: number;
}

const SLOT_SHARE_PAIRS = 1000;
const SLOT_SHARE_PERCENT = 5;
const SLOT_SHARE_FIRST = "pair differs in one of the first 8 characters";
const SLOT_SHARE_MIDDLE = "pair differs in one of the 8 middle characters";
const SLOT_SHARE_LAST = "pair differs in one of the last 8 characters";
const SLOT_SHARE_BLOCKS = [SLOT_SHARE_FIRST, SLOT_SHARE_MIDDLE, SLOT_SHARE_LAST];

const slotShareArbitrary: fc.Arbitrary<SlotShareHistory> = fc.record({ seed: fc.nat() });

function slotSharePairs(seed: number): SlotSharePair[] {
	let state = seed >>> 0;
	const next = (bound: number): number => {
		state = (state + 0x6d2b79f5) >>> 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return ((mixed ^ (mixed >>> 14)) >>> 0) % bound;
	};
	return Array.from({ length: SLOT_SHARE_PAIRS }, () => {
		const length = 4096 + next(64);
		const sampled = Array.from({ length: 24 }, () => next(0x10000));
		const position = next(24);
		return { length, sampled, position, replacement: (sampled[position] + 1 + next(0xffff)) & 0xffff };
	});
}

function slotShareString(length: number, sampled: number[]): string {
	const middle = Math.floor(length / 2) - 4;
	const block = (from: number): string => String.fromCharCode(...sampled.slice(from, from + 8));
	return block(0) + "z".repeat(middle - 8) + block(8) + "z".repeat(length - 16 - middle) + block(16);
}

function slotShareReached(history: SlotShareHistory): string[] {
	return [...new Set(slotSharePairs(history.seed).map((pair) => SLOT_SHARE_BLOCKS[Math.floor(pair.position / 8)]))];
}

function slotShareDriver(history: SlotShareHistory, observe: (checkpoint: string, value: unknown) => void): void {
	const charCodeAt = String.prototype.charCodeAt;
	let counted: string | undefined;
	let reads = 0;
	try {
		String.prototype.charCodeAt = function (this: string, index: number): number {
			if (this === counted) reads += 1;
			return charCodeAt.call(this, index);
		};
		const [æ] = createHaesh();
		const over: number[] = [];
		slotSharePairs(history.seed).forEach((pair, index) => {
			const changed = pair.sampled.map((code, at) => (at === pair.position ? pair.replacement : code));
			const strings = [slotShareString(pair.length, pair.sampled), slotShareString(pair.length, changed)];
			let most = 0;
			for (let step = 0; step < 4; step++) {
				counted = strings[step % 2];
				reads = 0;
				æ({ a: counted });
				if (step >= 2) most = Math.max(most, reads);
			}
			if (most > REUSE_READS) over.push(index);
		});
		observe("pairs", over);
	} catch (error) {
		observe("error", messageOf(error));
	} finally {
		String.prototype.charCodeAt = charCodeAt;
	}
}

const L16 = "long strings rarely share a cache slot";

function checkSlotShare(history: SlotShareHistory, trace: ReadonlyArray<Observation>, allowed: number): Verdict {
	const over = trace.find((observation) => observation.checkpoint === "pairs")?.value as number[] | undefined;
	if (over === undefined || over.length > allowed) {
		return violation("pairs", `${over?.length ?? "no count of"} of ${SLOT_SHARE_PAIRS} pairs from seed ${history.seed} hash a whole string again after the first two steps, more than ${allowed}`, L16, {
			actual: over ?? trace.find((observation) => observation.checkpoint === "error")?.value,
			expected: { atMost: allowed },
		});
	}
	return pass;
}

const SLOT_SHARE_SEEDED = "1,000 pairs from one seed";

oracleProperty({
	owns: ["src/index.ts#createHaesh"],
	id: "haesh-long-string-slot-share",
	law: {
		statement: `For every ${SLOT_SHARE_PAIRS} generated pairs of strings of at least 4,096 characters, each pair of one length and differing in exactly one sampled character, hashed in turn with no gc, collect or destroy() step and no other long string between them, at most ${SLOT_SHARE_PERCENT} percent of the pairs make more than ${REUSE_READS} charCodeAt calls in a hash step after the first two.`,
		authority:
			"README.md:167 (the cache samples the first 8, the last 8 and the 8 middle characters, from index floor(length / 2) - 4, and the length; about 1 pair in 64 of strings that differ in one sampled character share a cache slot). Requested by Martin Adamko (GitHub attitude), 2026-12-13: acknowledge that such pairs share a slot and guard against a regression. The law and its bound were decided by the architect on 2026-12-13 under Martin Adamko's written standing authority of that date to improve and update the oracles.",
		limits: `A pair whose strings share a slot is not predicted: that would restate the slot function. The bound passes the accepted sharing (1.6% of pairs measured on 50,000 pairs), and a defect that adds sharing for fewer than about 3 pairs in 100. Each history derives its pairs from one seed: lengths 4,096 to 4,159, sampled characters uniform over UTF-16 code units, lone surrogates included, and every other character z. Each step holds the string in a record { a } and drops its result; a call on s is counted as for long-string reuse.`,
	},
	histories: {
		arbitrary: slotShareArbitrary,
		states: SLOT_SHARE_BLOCKS,
		runs: oracleRuns(4),
		fixedSeeds: [20261209],
		bases: 1,
		constructed: [
			{
				name: SLOT_SHARE_SEEDED,
				enters: SLOT_SHARE_BLOCKS,
				build: (): SlotShareHistory => ({ seed: 20261213 }),
			},
		],
	},
	model: () => Math.floor((SLOT_SHARE_PAIRS * SLOT_SHARE_PERCENT) / 100),
	reached: slotShareReached,
	driver: slotShareDriver,
	check: checkSlotShare,
	calibrations: [
		{
			name: "every pair hashes a whole string again",
			law: L16,
			history: { constructed: SLOT_SHARE_SEEDED },
			corrupt: (trace) =>
				trace.map((observation) =>
					observation.checkpoint === "pairs" ? { checkpoint: "pairs", value: Array.from({ length: SLOT_SHARE_PAIRS }, (_, index) => index) } : observation,
				),
		},
	],
});
