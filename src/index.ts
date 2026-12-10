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
//   functions -> interned "f<id>"   (child tokens below)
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

export interface CreateOptions {
	freeze?: boolean;
	sortArrays?: boolean;
	/**
	 * How functions are matched.
	 * - "source" (default): by their source text — two closures with the same
	 *   source are equal even if they captured different values.
	 * - "identity": by reference — each function instance is distinct. Use this
	 *   when hashed data may contain closures (e.g. React props).
	 */
	functions?: "source" | "identity";
	ref?: (state: State) => void;
}

interface LeafEntry {
	token: string;
	ref: WeakRef<object>;
}

type Trie = Map<unknown, unknown>; // edges -> Trie, plus [LEAF] -> LeafEntry

/** String tokens of one destroy() epoch: `ids` is the exposed string_id_Map, `counts` how many stored nodes hold each string. */
interface StringTokens {
	ids: Map<string, string>;
	counts: Map<string, number>;
}

export interface State {
	string_id_Map: Map<string, string>;
	function_id_Map: Map<string, string>;
	object_trie: Trie;
	array_trie: Trie;
	/** token -> leaf, for observability + GC accounting (mirrors leaves) */
	sum_node_Map: Map<string, LeafEntry>;
	node_token_Map: WeakMap<object, string>;
	input_node_Map: WeakMap<object, object>;
}

export function createHaesh(options: CreateOptions = {}) {
	const freeze = options.freeze ?? false;
	const sortArrays = options.sortArrays ?? false;
	const functionsMode = options.functions ?? "source";

	const state: State = {
		string_id_Map: new Map(),
		function_id_Map: new Map(),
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
	}>(({ token, maps, edges, sums, strings, held }) => {
		for (const value of held) releaseString(strings, value);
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

	function releaseString(owner: StringTokens, value: string): void {
		const count = (owner.counts.get(value) ?? 0) - 1;
		if (count > 0) {
			owner.counts.set(value, count);
			return;
		}
		owner.counts.delete(value);
		owner.ids.delete(value);
	}

	// identity mode: one token per function instance, WeakMap so functions
	// are never pinned; trie edges under dead tokens are pruned by the registry
	let nextFunctionId = 0;
	let function_instance_Map = new WeakMap<Function, string>();

	function functionToken(value: Function): string {
		if (functionsMode === "identity") {
			let token = function_instance_Map.get(value);
			if (token === undefined) {
				token = "f" + nextFunctionId++;
				function_instance_Map.set(value, token);
			}
			return token;
		}
		const source = value.toString();
		let token = state.function_id_Map.get(source);
		if (token === undefined) {
			token = "f" + state.function_id_Map.size;
			state.function_id_Map.set(source, token);
		}
		return token;
	}

	const createdEdges: Array<[Trie, unknown]> = [];
	const createdStrings: string[] = [];
	const createdOrdinals: unknown[] = [];

	function rollBackWalk(): void {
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
		leaf.set(LEAF, entry);
		state.sum_node_Map.set(token, entry);
		state.node_token_Map.set(node, token);
		registry.register(node, {
			token,
			maps,
			edges,
			sums: state.sum_node_Map,
			strings,
			held: holdStrings(copy),
		});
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
			copy[key] = out;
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
				out = value;
				return functionToken(value as Function);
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
				const proto = Object.getPrototypeOf(value);
				if (proto === Object.prototype || proto === null)
					return edgeOfObject(value as Record<string, unknown>);
				throw new TypeError(`haesh cannot hash ${TO_STRING.call(value)}`);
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
			| ObjectValue
			| ArrayValue
			| ReadonlyDeep<ObjectValue>
			| ReadonlyDeep<ArrayValue>
	>(value: T): ReadonlyDeep<T> {
		if (value === null || value === undefined) return value as ReadonlyDeep<T>;
		if (typeof value !== "object") {
			throw new TypeError(
				`haesh expects an object or array, got ${typeof value}`
			);
		}
		const memo = state.input_node_Map.get(value);
		if (memo !== undefined) return memo as ReadonlyDeep<T>;
		let node: object;
		try {
			edgeOf(value);
			node = out as object;
		} catch (error) {
			rollBackWalk();
			throw error;
		} finally {
			out = undefined;
			createdEdges.length = 0;
			createdStrings.length = 0;
			createdOrdinals.length = 0;
		}
		if (node !== value) state.input_node_Map.set(value, node);
		return node as ReadonlyDeep<T>;
	}

	function destroy(): void {
		state.string_id_Map = new Map();
		strings = { ids: state.string_id_Map, counts: new Map() };
		state.function_id_Map.clear();
		state.object_trie = new Map();
		state.array_trie = new Map();
		state.sum_node_Map = new Map();
		state.node_token_Map = new WeakMap();
		state.input_node_Map = new WeakMap();
		function_instance_Map = new WeakMap();
		ordinal_Map.clear();
		nextNodeId = 0;
		nextFunctionId = 0;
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
export type ObjectValue = { [Key in PropertyKey]: Value };
export type ArrayValue = Array<Value>;
export type Value = Primitive | ObjectValue | ArrayValue;
