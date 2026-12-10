import type { ReadonlyDeep } from "type-fest";

// haesh — stable references for structurally-equal Records and Tuples.
//
// The structural cache is a trie of nested Maps — no per-node string key is
// ever built or hashed. Node identity is a walk: object nodes alternate
// key-level steps (raw property-name strings) and value-level steps; array
// nodes take one value-level step per element. Value-level edge keys:
//   numbers, bigints, booleans, null, undefined  -> raw values (type-distinct
//                                                   under SameValueZero)
//   strings   -> interned "s<id>"   (namespaced so they cannot collide with)
//   leaf objects -> "i<id>" per instance, or "k<id>" per by-value leaf hook key
//   objects   -> canonical token "#<id>" (a string, NOT the object itself —
//                object edge keys would strongly pin children and break GC)
//
// The canonical node hangs off the terminal map under a private LEAF symbol,
// held via WeakRef. When a node is collected, a FinalizationRegistry removes
// the leaf and unwinds the recorded path, deleting trie maps that became
// empty — dead structures leave no skeleton behind.
//
// Design: fast by default, safety opt-in.
//   - freeze:     default OFF. Immutability is enforced statically via ReadonlyDeep.
//   - sortArrays: default OFF. Arrays are ordered Tuples ([1,2] !== [2,1]).

const LEAF = Symbol("leaf");

const TO_STRING = Object.prototype.toString;
const IS_ARRAY = Array.isArray;

export interface CreateOptions<Leaf extends object = Function> {
	freeze?: boolean;
	sortArrays?: boolean;
	/**
	 * Keys a nested object that is not a plain record or an array, functions
	 * included. Return the value itself to match it by instance; return a
	 * string, number, bigint or boolean to match it by that key, so equal keys
	 * share the first instance seen for them. Any other return throws a
	 * TypeError. The key must not change while the value is in use. Default:
	 * functions by instance, every other object throws a TypeError. The
	 * parameter type sets the `Leaf` types that `æ` accepts.
	 */
	leaf?: (value: Leaf) => LeafKey | NoInfer<Leaf>;
	ref?: (state: State) => void;
}

interface LeafEntry {
	token: string;
	ref: WeakRef<object>;
}

type Trie = Map<unknown, unknown>; // edges -> Trie, plus [LEAF] -> LeafEntry

/** A by-value key that the `leaf` option returns: equal keys match, and a key never matches a primitive leaf. */
export type LeafKey = string | number | bigint | boolean;

/** A by-value hook key: its trie token, how many stored nodes hold it, and the first instance seen for it. */
export interface KeyEntry {
	key: LeafKey;
	token: string;
	count: number;
	ref: WeakRef<object>;
}

interface StoredLeaf {
	leaf: Trie;
	entry: LeafEntry;
	previous: LeafEntry | undefined;
	node: object;
	strings: string[];
	keys: KeyEntry[];
}

/** String tokens of one destroy() epoch: `ids` is the exposed string_id_Map, `counts` how many stored nodes hold each string. */
interface StringTokens {
	ids: Map<string, string>;
	counts: Map<string, number>;
}

export interface State {
	string_id_Map: Map<string, string>;
	leaf_key_Map: Map<LeafKey, KeyEntry>;
	object_trie: Trie;
	array_trie: Trie;
	/** token -> leaf, for observability + GC accounting (mirrors leaves) */
	sum_node_Map: Map<string, LeafEntry>;
	node_token_Map: WeakMap<object, string>;
	input_node_Map: WeakMap<object, object>;
}

function defaultLeaf(value: object): unknown {
	if (typeof value === "function") return value;
	throw new TypeError(`haesh cannot hash ${TO_STRING.call(value)}`);
}

function isRecord(value: object): boolean {
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * `Leaf` types the nested objects that `æ` accepts besides records, tuples
 * and primitives. It is inferred from the parameter type of the `leaf`
 * option, for example `leaf: (value: Date | Function) => ...`.
 */
export function createHaesh<Leaf extends object = Function>(options: CreateOptions<Leaf> = {}) {
	const freeze = options.freeze ?? false;
	const sortArrays = options.sortArrays ?? false;
	const leafKeyOf = (options.leaf ?? defaultLeaf) as (value: object) => unknown;

	const state: State = {
		string_id_Map: new Map(),
		leaf_key_Map: new Map(),
		object_trie: new Map(),
		array_trie: new Map(),
		sum_node_Map: new Map(),
		node_token_Map: new WeakMap(),
		input_node_Map: new WeakMap(),
	};
	options.ref?.(state);

	let nextNodeId = 0;
	let out: unknown;
	// ordinals give a total order over edge keys for sortArrays
	let nextOrdinal = 0;
	const ordinal_Map = new Map<unknown, number>();

	// On finalization: drop the leaf, then unwind the recorded path deleting
	// trie maps that became empty, so dead structures leave no skeleton behind.
	const registry = new FinalizationRegistry<{
		token: string;
		maps: Trie[]; // maps[0] is the trie root, maps[maps.length-1] holds LEAF
		edges: unknown[]; // edges[i] connects maps[i] -> maps[i+1]
		sums: Map<string, LeafEntry>;
		strings: StringTokens;
		held: string[];
		keys: Map<LeafKey, KeyEntry>;
		heldKeys: KeyEntry[];
	}>(({ token, maps, edges, sums, strings, held, keys, heldKeys }) => {
		for (const value of held) releaseString(strings, value);
		for (const entry of heldKeys) releaseKey(keys, entry);
		const leaf = maps[maps.length - 1];
		const entry = leaf.get(LEAF) as LeafEntry | undefined;
		if (entry && entry.ref.deref() === undefined) {
			leaf.delete(LEAF);
			for (let i = maps.length - 1; i > 0; i--) {
				if (maps[i].size !== 0) break;
				maps[i - 1].delete(edges[i - 1]);
			}
		}
		sums.delete(token);
	});

	let nextStringId = 0;
	let strings: StringTokens = { ids: state.string_id_Map, counts: new Map() };

	function stringToken(value: string): string {
		let token = state.string_id_Map.get(value);
		if (token === undefined) {
			token = "s" + nextStringId++;
			state.string_id_Map.set(value, token);
			createdStrings.push(value);
		}
		return token;
	}

	function holdStrings(copy: object): string[] {
		const held: string[] = [];
		for (const value of Object.values(copy)) {
			if (typeof value !== "string") continue;
			held.push(value);
			strings.counts.set(value, (strings.counts.get(value) ?? 0) + 1);
		}
		return held;
	}

	function holdKeys(copy: object): KeyEntry[] {
		const held: KeyEntry[] = [];
		for (const value of Object.values(copy)) {
			if ((typeof value !== "object" && typeof value !== "function") || value === null) continue;
			const entry = walkKeys.get(value);
			if (entry === undefined) continue;
			held.push(entry);
			entry.count++;
		}
		return held;
	}

	function releaseKey(owner: Map<LeafKey, KeyEntry>, entry: KeyEntry): void {
		entry.count--;
		if (entry.count === 0 && owner.get(entry.key) === entry) owner.delete(entry.key);
	}

	function releaseString(owner: StringTokens, value: string): void {
		const count = (owner.counts.get(value) ?? 0) - 1;
		if (count > 0) {
			owner.counts.set(value, count);
			return;
		}
		owner.counts.delete(value);
		owner.ids.delete(value);
	}

	let nextIdentityId = 0;
	let nextKeyId = 0;
	let identity_token_Map = new WeakMap<object, string>();
	const walkKeys = new Map<object, KeyEntry>();

	function keyEntry(key: LeafKey, value: object): KeyEntry {
		let entry = state.leaf_key_Map.get(key);
		if (entry === undefined) {
			entry = { key, token: "k" + nextKeyId++, count: 0, ref: new WeakRef(value) };
			state.leaf_key_Map.set(key, entry);
			createdKeys.push(entry);
		} else if (entry.ref.deref() === undefined) {
			replacedRefs.push([entry, entry.ref]);
			entry.ref = new WeakRef(value);
		}
		return entry;
	}

	function edgeOfLeaf(value: object): string {
		const identity = identity_token_Map.get(value);
		if (identity !== undefined) {
			out = value;
			return identity;
		}
		let entry = walkKeys.get(value);
		if (entry === undefined) {
			const key = leafKeyOf(value);
			if (key === value) {
				const token = "i" + nextIdentityId++;
				identity_token_Map.set(value, token);
				out = value;
				return token;
			}
			switch (typeof key) {
				case "string":
				case "number":
				case "bigint":
				case "boolean":
					entry = keyEntry(key, value);
					break;
				default:
					throw new TypeError(
						`haesh leaf must return the value or a string, number, bigint or boolean for ${TO_STRING.call(value)}`
					);
			}
			walkKeys.set(value, entry);
		}
		const first = entry.ref.deref() as object;
		walkKeys.set(first, entry);
		out = first;
		return entry.token;
	}

	const createdEdges: Array<[Trie, unknown]> = [];
	const createdStrings: string[] = [];
	const createdOrdinals: unknown[] = [];
	const createdKeys: KeyEntry[] = [];
	const replacedRefs: Array<[KeyEntry, WeakRef<object>]> = [];
	const storedLeaves: StoredLeaf[] = [];
	let walking = false;

	function resetWalk(): void {
		out = undefined;
		createdEdges.length = 0;
		createdStrings.length = 0;
		createdOrdinals.length = 0;
		createdKeys.length = 0;
		replacedRefs.length = 0;
		storedLeaves.length = 0;
		walkKeys.clear();
	}

	function rollBackWalk(): void {
		for (let i = storedLeaves.length - 1; i >= 0; i--) {
			const stored = storedLeaves[i];
			if (stored.previous) stored.leaf.set(LEAF, stored.previous);
			else stored.leaf.delete(LEAF);
			state.sum_node_Map.delete(stored.entry.token);
			state.node_token_Map.delete(stored.node);
			registry.unregister(stored.entry);
			for (const value of stored.strings) releaseString(strings, value);
			for (const entry of stored.keys) releaseKey(state.leaf_key_Map, entry);
		}
		for (const [entry, ref] of replacedRefs) entry.ref = ref;
		for (const entry of createdKeys) {
			if (entry.count === 0 && state.leaf_key_Map.get(entry.key) === entry) state.leaf_key_Map.delete(entry.key);
		}
		for (let i = createdEdges.length - 1; i >= 0; i--) {
			const [map, edge] = createdEdges[i];
			if ((map.get(edge) as Trie).size === 0) map.delete(edge);
		}
		for (const value of createdStrings) {
			if (!strings.counts.has(value)) state.string_id_Map.delete(value);
		}
		for (const edge of createdOrdinals) ordinal_Map.delete(edge);
	}

	function step(map: Trie, edge: unknown): Trie {
		let next = map.get(edge) as Trie | undefined;
		if (next === undefined) {
			next = new Map();
			map.set(edge, next);
			createdEdges.push([map, edge]);
		}
		return next;
	}

	function storeLeaf(leaf: Trie, copy: object, maps: Trie[], edges: unknown[]): string {
		const node = freeze ? Object.freeze(copy) : copy;
		const token = "#" + nextNodeId++;
		const entry: LeafEntry = { token, ref: new WeakRef(node) };
		const previous = leaf.get(LEAF) as LeafEntry | undefined;
		leaf.set(LEAF, entry);
		state.sum_node_Map.set(token, entry);
		state.node_token_Map.set(node, token);
		const held = holdStrings(copy);
		const heldKeys = holdKeys(copy);
		registry.register(
			node,
			{ token, maps, edges, sums: state.sum_node_Map, strings, held, keys: state.leaf_key_Map, heldKeys },
			entry
		);
		storedLeaves.push({ leaf, entry, previous, node, strings: held, keys: heldKeys });
		out = node;
		return token;
	}

	// Store-path only: re-walk from the root recording the map chain for GC
	// pruning. Children in `copy` are already canonical, so recomputing their
	// edges hits the fast paths.
	function capturePath(root: Trie, walkEdges: unknown[]): { maps: Trie[]; edges: unknown[] } {
		const maps: Trie[] = [root];
		let map = root;
		for (let i = 0; i < walkEdges.length; i++) {
			map = map.get(walkEdges[i]) as Trie;
			maps.push(map);
		}
		return { maps, edges: walkEdges };
	}

	function sortedKeys(value: object): string[] {
		const keys = Object.keys(value);
		for (let i = 1; i < keys.length; i++) {
			if (keys[i - 1] > keys[i]) {
				keys.sort();
				break;
			}
		}
		return keys;
	}

	function ordinalOf(edge: unknown): number {
		let ord = ordinal_Map.get(edge);
		if (ord === undefined) {
			ord = nextOrdinal++;
			ordinal_Map.set(edge, ord);
			createdOrdinals.push(edge);
		}
		return ord;
	}

	function edgeOfObject(value: Record<string, unknown>): string {
		const keys = sortedKeys(value);
		const length = keys.length;

		const copy: Record<string, unknown> = {};
		let map = state.object_trie;
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			map = step(map, key); // key level: raw property name
			const edge = edgeOf(value[key]);
			if (key === "__proto__") {
				Object.defineProperty(copy, key, { value: out, enumerable: true, writable: true, configurable: true });
			} else {
				copy[key] = out;
			}
			map = step(map, edge); // value level
		}

		const entry = map.get(LEAF) as LeafEntry | undefined;
		if (entry) {
			const node = entry.ref.deref();
			if (node) {
				out = node;
				return entry.token;
			}
		}
		// miss: recompute edges from the canonical copy for the pruning path
		const walkEdges = new Array(length * 2);
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			walkEdges[i * 2] = key;
			walkEdges[i * 2 + 1] = edgeOf(copy[key]);
		}
		const { maps, edges } = capturePath(state.object_trie, walkEdges);
		return storeLeaf(map, copy, maps, edges);
	}

	function edgeOfArray(value: unknown[]): string {
		const length = value.length;
		const copy = new Array(length);

		let map = state.array_trie;
		let sortedEdges: unknown[] | null = null;
		if (sortArrays && length > 1) {
			const edges = new Array(length);
			for (let i = 0; i < length; i++) {
				edges[i] = edgeOf(value[i]);
				copy[i] = out;
			}
			edges.sort((a, b) => ordinalOf(a) - ordinalOf(b));
			for (let i = 0; i < length; i++) map = step(map, edges[i]);
			sortedEdges = edges;
		} else {
			for (let i = 0; i < length; i++) {
				map = step(map, edgeOf(value[i]));
				copy[i] = out;
			}
		}

		const entry = map.get(LEAF) as LeafEntry | undefined;
		if (entry) {
			const node = entry.ref.deref();
			if (node) {
				out = node;
				return entry.token;
			}
		}
		// miss: recompute edges from the canonical copy for the pruning path
		let walkEdges: unknown[];
		if (sortedEdges) {
			walkEdges = sortedEdges;
		} else {
			walkEdges = new Array(length);
			for (let i = 0; i < length; i++) walkEdges[i] = edgeOf(copy[i]);
		}
		const { maps, edges } = capturePath(state.array_trie, walkEdges);
		return storeLeaf(map, copy, maps, edges);
	}

	// Returns the edge key for this value and writes its canonical form to `out`.
	function edgeOf(value: unknown): unknown {
		switch (typeof value) {
			case "string":
				out = value;
				return stringToken(value);
			case "function":
				return edgeOfLeaf(value as Function);
			case "object": {
				if (value === null) {
					out = value;
					return value;
				}
				const known = state.node_token_Map.get(value as object);
				if (known !== undefined) {
					out = value;
					return known;
				}
				if (IS_ARRAY(value)) return edgeOfArray(value as unknown[]);
				if (isRecord(value as object)) return edgeOfObject(value as Record<string, unknown>);
				return edgeOfLeaf(value as object);
			}
			case "symbol":
				throw new TypeError("haesh cannot hash symbol");
			default:
				// number, bigint, boolean, undefined: raw, type-distinct Map keys
				out = value;
				return value;
		}
	}

	function haesh<
		T extends
			| null
			| undefined
			| ObjectValue<Leaf>
			| ArrayValue<Leaf>
			| ReadonlyDeep<ObjectValue<Leaf>>
			| ReadonlyDeep<ArrayValue<Leaf>>
	>(value: T): ReadonlyDeep<T> {
		if (walking) {
			throw new TypeError("haesh cannot be called while it hashes a value, from a leaf hook or a getter");
		}
		if (value === null || value === undefined) return value as ReadonlyDeep<T>;
		if (typeof value !== "object") {
			throw new TypeError(
				`haesh expects an object or array, got ${typeof value}`
			);
		}
		const memo = state.input_node_Map.get(value);
		if (memo !== undefined) return memo as ReadonlyDeep<T>;
		if (!IS_ARRAY(value) && !isRecord(value)) {
			throw new TypeError(`haesh cannot hash ${TO_STRING.call(value)}`);
		}
		let node: object;
		walking = true;
		try {
			edgeOf(value);
			node = out as object;
		} catch (error) {
			walking = false;
			rollBackWalk();
			resetWalk();
			throw error;
		}
		walking = false;
		out = undefined;
		if (
			createdEdges.length !== 0 ||
			storedLeaves.length !== 0 ||
			createdStrings.length !== 0 ||
			createdOrdinals.length !== 0 ||
			walkKeys.size !== 0
		) {
			resetWalk();
		}
		if (node !== value) state.input_node_Map.set(value, node);
		return node as ReadonlyDeep<T>;
	}

	function destroy(): void {
		state.string_id_Map = new Map();
		strings = { ids: state.string_id_Map, counts: new Map() };
		state.leaf_key_Map = new Map();
		identity_token_Map = new WeakMap();
		state.object_trie = new Map();
		state.array_trie = new Map();
		state.sum_node_Map = new Map();
		state.node_token_Map = new WeakMap();
		state.input_node_Map = new WeakMap();
		ordinal_Map.clear();
		nextNodeId = 0;
		nextIdentityId = 0;
	}

	return [haesh, destroy] as const;
}

export type Primitive =
	| Function
	| string
	| number
	| bigint
	| boolean
	| null
	| undefined;
export type ObjectValue<Leaf extends object = Function> = { [Key in PropertyKey]: Value<Leaf> };
export type ArrayValue<Leaf extends object = Function> = Array<Value<Leaf>>;
export type Value<Leaf extends object = Function> = Primitive | Leaf | ObjectValue<Leaf> | ArrayValue<Leaf>;
