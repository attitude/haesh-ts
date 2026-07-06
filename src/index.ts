import type { ReadonlyDeep } from "type-fest";

// haesh — stable references for structurally-equal Records and Tuples.
//
// Every value maps to a short, collision-free structural token:
//   undefined "u" | null "0" | true "T" | false "F"
//   number "n<value>" | bigint "B<value>"
//   string "s<id>" | function "f<id>" | object/array node "#<id>"
//
// Object keys are interned to ids too, so no raw user text ever lands in a
// structural key. Two structurally different values can never share a key, and
// the key's size is independent of the content it stands for.
//
// Design: fast by default, safety opt-in.
//   - freeze:     default OFF. Immutability is enforced statically via ReadonlyDeep;
//                 pay Object.freeze at runtime only when you ask for it.
//   - sortArrays: default OFF. Arrays are ordered Tuples ([1,2] !== [2,1]).
//                 Turn on to treat arrays as unordered multisets.
// Canonical nodes are held via WeakRef and reclaimed automatically once no
// external references remain — no timers, no maxAge, no manual GC needed.

const TOKEN_UNDEFINED = "u";
const TOKEN_NULL = "0";
const TOKEN_TRUE = "T";
const TOKEN_FALSE = "F";

const TO_STRING = Object.prototype.toString;
const OBJECT_TAG = "[object Object]";
const ARRAY_TAG = "[object Array]";

export interface CreateOptions {
	/** Freeze canonical values at runtime. Default: false (use ReadonlyDeep statically). */
	freeze?: boolean;
	/** Treat arrays as unordered multisets. Default: false (ordered Tuples). */
	sortArrays?: boolean;
	/** Introspection hook for tests and benchmarks. */
	ref?: (state: State) => void;
}

interface NodeEntry {
	token: string;
	ref: WeakRef<object>;
}

export interface State {
	string_id_Map: Map<string, number>;
	function_id_Map: Map<string, number>;
	sum_node_Map: Map<string, NodeEntry>;
	node_token_Map: WeakMap<object, string>;
}

export function createHaesh(options: CreateOptions = {}) {
	const freeze = options.freeze ?? false;
	const sortArrays = options.sortArrays ?? false;

	const state: State = {
		string_id_Map: new Map(),
		function_id_Map: new Map(),
		sum_node_Map: new Map(),
		node_token_Map: new WeakMap(),
	};
	options.ref?.(state);

	let nextNodeId = 0;
	// Output register: tokenOf() returns the token string and writes the canonical
	// value here. Recursion is synchronous and depth-first, so the caller reads
	// `out` immediately after the call, before the next tokenOf() overwrites it.
	// This avoids allocating a [token, value] pair for every value in the tree.
	let out: unknown;

	const registry = new FinalizationRegistry<string>((structKey) => {
		const entry = state.sum_node_Map.get(structKey);
		if (entry && entry.ref.deref() === undefined) {
			state.sum_node_Map.delete(structKey);
		}
	});

	function stringToken(value: string): string {
		let id = state.string_id_Map.get(value);
		if (id === undefined) {
			id = state.string_id_Map.size;
			state.string_id_Map.set(value, id);
		}
		return "s" + id;
	}

	function functionToken(value: Function): string {
		const source = value.toString();
		let id = state.function_id_Map.get(source);
		if (id === undefined) {
			id = state.function_id_Map.size;
			state.function_id_Map.set(source, id);
		}
		return "f" + id;
	}

	function storeNode(structKey: string, copy: object): string {
		const node = freeze ? Object.freeze(copy) : copy;
		const token = "#" + nextNodeId++;
		state.sum_node_Map.set(structKey, { token, ref: new WeakRef(node) });
		state.node_token_Map.set(node, token);
		registry.register(node, structKey);
		out = node;
		return token;
	}

	// Sort only when needed: Object.keys order is insertion order, which is
	// already sorted for most real-world literals. The O(n) check is cheaper
	// than an unconditional sort.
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

	function tokenOfObject(value: Record<string, unknown>): string {
		const keys = sortedKeys(value); // Records are unordered — normalize key order
		const length = keys.length;

		const copy: Record<string, unknown> = {};
		const tokens = new Array(length);
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			const valueToken = tokenOf(value[key]);
			copy[key] = out; // propagate canonical child into the stored node
			tokens[i] = stringToken(key) + ":" + valueToken;
		}

		const structKey = "{" + tokens.join(",") + "}";
		const entry = state.sum_node_Map.get(structKey);
		if (entry) {
			const node = entry.ref.deref();
			if (node) {
				out = node;
				return entry.token;
			}
		}
		return storeNode(structKey, copy);
	}

	function tokenOfArray(value: unknown[]): string {
		const length = value.length;
		const copy = new Array(length);
		const tokens = new Array(length);
		for (let i = 0; i < length; i++) {
			tokens[i] = tokenOf(value[i]);
			copy[i] = out;
		}
		if (sortArrays && length > 1) tokens.sort();

		const structKey = "[" + tokens.join(",") + "]";
		const entry = state.sum_node_Map.get(structKey);
		if (entry) {
			const node = entry.ref.deref();
			if (node) {
				out = node;
				return entry.token;
			}
		}
		return storeNode(structKey, copy);
	}

	// Returns the structural token and writes the canonical value into `out`.
	function tokenOf(value: unknown): string {
		if (value === undefined) {
			out = value;
			return TOKEN_UNDEFINED;
		}
		if (value === null) {
			out = value;
			return TOKEN_NULL;
		}
		if (value === true) {
			out = value;
			return TOKEN_TRUE;
		}
		if (value === false) {
			out = value;
			return TOKEN_FALSE;
		}

		switch (typeof value) {
			case "string":
				out = value;
				return stringToken(value);
			case "number":
				out = value;
				return "n" + value;
			case "bigint":
				out = value;
				return "B" + value;
			case "function":
				out = value;
				return functionToken(value as Function);
			case "object": {
				// Identity fast path: already a canonical node from this instance.
				const known = state.node_token_Map.get(value as object);
				if (known !== undefined) {
					out = value;
					return known;
				}
				const tag = TO_STRING.call(value);
				if (tag === ARRAY_TAG) return tokenOfArray(value as unknown[]);
				if (tag === OBJECT_TAG)
					return tokenOfObject(value as Record<string, unknown>);
				throw new TypeError(`haesh cannot hash ${tag}`);
			}
			default:
				throw new TypeError(`haesh cannot hash ${typeof value}`);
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
		tokenOf(value);
		return out as ReadonlyDeep<T>;
	}

	function destroy(): void {
		state.string_id_Map.clear();
		state.function_id_Map.clear();
		state.sum_node_Map.clear();
		state.node_token_Map = new WeakMap();
		nextNodeId = 0;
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
