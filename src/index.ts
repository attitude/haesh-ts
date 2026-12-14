const TO_STRING = Object.prototype.toString;
const HAS_OWN = Object.prototype.hasOwnProperty;
const IS_ARRAY = Array.isArray;

const SEED_OBJECT = 0x2545f491;
const SEED_ARRAY = 0x6c8e9cf5;
const SEED_UNORDERED = 0x1b873593;
const HASH_TRUE = 0x6a09e667;
const HASH_FALSE = 0x3c6ef372;
const HASH_UNDEFINED = 0x510e527f;
const HASH_NULL = 0x1f83d9ab;
const HASH_NAN = 0x7fc00000;
const BIGINT_TAG = 0x7fc00000;
const INSERTION_SORT_LIMIT = 16;

const FLOAT = new Float64Array(1);
const FLOAT_WORDS = new Int32Array(FLOAT.buffer);

export interface CreateOptions<Leaf extends object = Function> {
	freeze?: boolean;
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

/** A by-value key that the `leaf` option returns: equal keys match, and a key never matches a primitive leaf. */
export type LeafKey = string | number | bigint | boolean;

/** A by-value hook key: its id, how many stored nodes hold it, and the first instance seen for it. */
export interface KeyEntry {
	key: LeafKey;
	token: number;
	count: number;
	ref: WeakRef<object>;
}

/** A canonical node in the hash-cons table: a weak reference to the node, its structural hash and its id. */
export interface TableEntry {
	readonly hash: number;
	readonly id: number;
	readonly next: TableEntry | undefined;
	deref(): object | undefined;
}

export interface State {
	leaf_key_Map: Map<LeafKey, KeyEntry>;
	/** structural hash -> chain of entries (linked by `next`); `size` counts hash buckets */
	node_table: Map<number, TableEntry>;
	node_entry_Map: WeakMap<object, TableEntry>;
	input_node_Map: WeakMap<object, object>;
}

class NodeEntry extends WeakRef<object> implements TableEntry {
	hash: number;
	id: number;
	size: number;
	epoch: number;
	next: NodeEntry | undefined;
	keys: KeyEntry[] | undefined;
	order: number[] | undefined;

	constructor(node: object, hash: number, id: number, size: number, epoch: number) {
		super(node);
		this.hash = hash;
		this.id = id;
		this.size = size;
		this.epoch = epoch;
		this.next = undefined;
		this.keys = undefined;
		this.order = undefined;
	}
}

function mix(hash: number, value: number): number {
	const word = Math.imul(value, 0xcc9e2d51);
	hash ^= (word << 15) | (word >>> 17);
	return Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
}

function hashString(value: string, seed: number): number {
	const length = value.length;
	let hash = seed ^ length;
	let i = 1;
	if (length >= 32) {
		let lane2 = hash ^ 0x5bd1e995;
		let lane3 = hash ^ 0x27d4eb2f;
		let lane4 = hash ^ 0x165667b1;
		for (; i + 6 < length; i += 8) {
			hash = Math.imul(hash ^ (value.charCodeAt(i - 1) | (value.charCodeAt(i) << 16)), 0x9e3779b1);
			lane2 = Math.imul(lane2 ^ (value.charCodeAt(i + 1) | (value.charCodeAt(i + 2) << 16)), 0x9e3779b1);
			lane3 = Math.imul(lane3 ^ (value.charCodeAt(i + 3) | (value.charCodeAt(i + 4) << 16)), 0x9e3779b1);
			lane4 = Math.imul(lane4 ^ (value.charCodeAt(i + 5) | (value.charCodeAt(i + 6) << 16)), 0x9e3779b1);
			hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
			lane2 = Math.imul(lane2 ^ (lane2 >>> 15), 0x85ebca6b);
			lane3 = Math.imul(lane3 ^ (lane3 >>> 15), 0x85ebca6b);
			lane4 = Math.imul(lane4 ^ (lane4 >>> 15), 0x85ebca6b);
		}
		hash = Math.imul(hash ^ ((lane2 << 8) | (lane2 >>> 24)), 0x9e3779b1);
		hash = Math.imul(hash ^ ((lane3 << 16) | (lane3 >>> 16)), 0x9e3779b1);
		hash = Math.imul(hash ^ ((lane4 << 24) | (lane4 >>> 8)), 0x9e3779b1);
	}
	for (; i < length; i += 2) {
		hash = Math.imul(hash ^ (value.charCodeAt(i - 1) | (value.charCodeAt(i) << 16)), 0x9e3779b1);
		hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
	}
	if (i === length) hash = Math.imul(hash ^ value.charCodeAt(i - 1), 0x9e3779b1);
	return hash;
}

function hashNumber(value: number, seed: number): number {
	if ((value | 0) === value) return Math.imul((value | 0) ^ seed, 0x9e3779b1);
	if (value !== value) return HASH_NAN;
	FLOAT[0] = value;
	const hash = Math.imul(FLOAT_WORDS[0] ^ seed, 0x9e3779b1);
	return Math.imul(Math.imul(hash ^ (hash >>> 15), 0x85ebca6b) ^ FLOAT_WORDS[1], 0x9e3779b1);
}

function sameValueZero(a: unknown, b: unknown): boolean {
	return a === b || (a !== a && b !== b);
}

function kindOf(value: unknown): number {
	switch (typeof value) {
		case "number":
			return 0;
		case "bigint":
			return 1;
		case "string":
			return 2;
		case "boolean":
			return 3;
		case "undefined":
			return 4;
	}
	return value === null ? 5 : 6;
}

function defaultLeaf(value: object): unknown {
	if (typeof value === "function") return value;
	throw new TypeError(`haesh cannot hash ${TO_STRING.call(value)}`);
}

function isRecord(value: object): boolean {
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function sortedKeys(value: object): string[] {
	const keys = Object.keys(value);
	for (let i = 1; i < keys.length; i++) {
		if (keys[i - 1] > keys[i]) {
			if (keys.length > INSERTION_SORT_LIMIT) return keys.sort();
			for (let k = i; k < keys.length; k++) {
				const key = keys[k];
				let j = k;
				for (; j > 0 && keys[j - 1] > key; j--) keys[j] = keys[j - 1];
				keys[j] = key;
			}
			return keys;
		}
	}
	return keys;
}

/** The `æ` function that `createHaesh` returns. */
export interface Haesh<Leaf extends object = Function> {
	/**
	 * Returns the canonical node for the structure of `value`.
	 *
	 * @param previous A canonical value that this instance returned earlier,
	 * used as a hint: subtrees equal to it are reused without hashing them
	 * again. A value that is not canonical in this instance, or that comes
	 * from another instance or from before `destroy()`, is ignored. The hint
	 * never changes the result.
	 */
	<
		T extends
			| null
			| undefined
			| ObjectValue<Leaf>
			| ArrayValue<Leaf>
			| ReadonlyDeep<ObjectValue<Leaf>>
			| ReadonlyDeep<ArrayValue<Leaf>>
	>(
		value: T,
		previous?: unknown
	): ReadonlyDeep<T>;
}

/**
 * Marks an array as an unordered multiset for the instance that returned it,
 * and returns the array itself. Throws a TypeError for a result of that
 * instance's `æ`: copy it first.
 */
export type Unordered = <T extends readonly unknown[]>(array: T) => T;

/**
 * `Leaf` types the nested objects that `æ` accepts besides records, tuples
 * and primitives. It is inferred from the parameter type of the `leaf`
 * option, for example `leaf: (value: Date | Function) => ...`.
 */
export function createHaesh<Leaf extends object = Function>(
	options: CreateOptions<Leaf> = {}
): readonly [haesh: Haesh<Leaf>, destroy: () => void, unordered: Unordered] {
	const freeze = options.freeze ?? false;
	const leafKeyOf = (options.leaf ?? defaultLeaf) as (value: object) => unknown;
	const seed = (Math.random() * 0x100000000) | 0;

	let table = new Map<number, NodeEntry>();
	let nodeEntries = new WeakMap<object, NodeEntry>();
	const state: State = {
		leaf_key_Map: new Map(),
		node_table: table,
		node_entry_Map: nodeEntries,
		input_node_Map: new WeakMap(),
	};
	options.ref?.(state);

	let epoch = 0;
	let nextId = 0;
	let canonical: unknown;
	let identityIds = new WeakMap<object, number>();
	let marked = new WeakSet<object>();
	const walkKeys = new Map<object, KeyEntry>();
	const createdKeys: KeyEntry[] = [];
	const replacedKeyEntries: KeyEntry[] = [];
	const replacedKeyRefs: Array<WeakRef<object>> = [];
	const addedEntries: NodeEntry[] = [];
	const valueStack: unknown[] = [];
	const hashStack: number[] = [];
	let stackTop = 0;
	let sortBase = 0;
	let walking = false;

	let registry = new FinalizationRegistry(finalize);

	function finalize(held: NodeEntry | NodeEntry[]): void {
		if (!IS_ARRAY(held)) {
			settle(held);
			return;
		}
		for (const entry of held) settle(entry);
	}

	function settle(entry: NodeEntry): void {
		if (entry.epoch !== epoch) return;
		const node = entry.deref();
		if (node !== undefined) {
			registry.register(node, entry);
			return;
		}
		releaseKeys(entry);
		unlink(entry);
	}

	function releaseKeys(entry: NodeEntry): void {
		const keys = entry.keys;
		if (keys === undefined) return;
		for (const key of keys) {
			key.count--;
			if (key.count === 0 && state.leaf_key_Map.get(key.key) === key) state.leaf_key_Map.delete(key.key);
		}
	}

	function unlink(entry: NodeEntry): void {
		let previous = table.get(entry.hash);
		if (previous === entry) {
			if (entry.next === undefined) table.delete(entry.hash);
			else table.set(entry.hash, entry.next);
			return;
		}
		while (previous !== undefined) {
			if (previous.next === entry) {
				previous.next = entry.next;
				return;
			}
			previous = previous.next;
		}
	}

	function holdKeys(entry: NodeEntry, base: number, length: number): void {
		for (let i = 0; i < length; i++) {
			const value = valueStack[base + i];
			if ((typeof value !== "object" && typeof value !== "function") || value === null) continue;
			const key = walkKeys.get(value);
			if (key === undefined) continue;
			(entry.keys ??= []).push(key);
			key.count++;
		}
	}

	function store(node: object, hash: number, length: number, base: number): NodeEntry {
		const id = nextId++;
		const entry = new NodeEntry(node, hash, id, length, epoch);
		addedEntries.push(entry);
		entry.next = table.get(hash);
		table.set(hash, entry);
		nodeEntries.set(node, entry);
		if (walkKeys.size !== 0) holdKeys(entry, base, length);
		canonical = node;
		return entry;
	}

	function keyEntry(key: LeafKey, value: object): KeyEntry {
		let entry = state.leaf_key_Map.get(key);
		if (entry === undefined) {
			entry = { key, token: nextId++, count: 0, ref: new WeakRef(value) };
			createdKeys.push(entry);
			state.leaf_key_Map.set(key, entry);
		} else if (entry.ref.deref() === undefined) {
			replacedKeyRefs.push(entry.ref);
			replacedKeyEntries.push(entry);
			entry.ref = new WeakRef(value);
		}
		return entry;
	}

	function hashOfLeaf(value: object): number {
		const identity = identityIds.get(value);
		if (identity !== undefined) {
			canonical = value;
			return identity;
		}
		let entry = walkKeys.get(value);
		if (entry === undefined) {
			const key = leafKeyOf(value);
			if (key === value) {
				const id = nextId++;
				identityIds.set(value, id);
				canonical = value;
				return id;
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
		canonical = first;
		return entry.token;
	}

	function idOf(value: object): number {
		return nodeEntries.get(value)?.id ?? identityIds.get(value) ?? (walkKeys.get(value) as KeyEntry).token;
	}

	function compareValues(a: unknown, b: unknown): number {
		const kind = kindOf(a) - kindOf(b);
		if (kind !== 0) return kind;
		switch (typeof a) {
			case "number": {
				const other = b as number;
				if (a !== a) return other !== other ? 0 : -1;
				if (other !== other) return 1;
				return a < other ? -1 : a > other ? 1 : 0;
			}
			case "bigint":
			case "string":
				return a < (b as typeof a) ? -1 : a > (b as typeof a) ? 1 : 0;
			case "boolean":
				return Number(a) - Number(b);
			case "object":
			case "function":
				if (a === null) return 0;
				return idOf(a) - idOf(b as object);
			default:
				return 0;
		}
	}

	function compareSlots(a: number, b: number): number {
		return compareValues(valueStack[sortBase + a], valueStack[sortBase + b]);
	}

	function clearSlots(base: number): void {
		for (let i = base; i < stackTop; i++) valueStack[i] = undefined;
		stackTop = base;
	}

	function sameObject(node: object, keys: string[], base: number): boolean {
		const record = node as Record<string, unknown>;
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			const value = valueStack[base + i];
			if (!sameValueZero(record[key], value)) return false;
			if ((value === undefined || typeof value === "function") && !HAS_OWN.call(record, key)) return false;
		}
		return true;
	}

	function hashOfObject(value: Record<string, unknown>): number {
		const keys = sortedKeys(value);
		const length = keys.length;
		const base = stackTop;
		let hash = mix(SEED_OBJECT ^ seed, length);
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			hash = mix(hash, hashString(key, seed));
			hash = mix(hash, hashOf(value[key]));
			valueStack[stackTop++] = canonical;
		}

		for (let entry = table.get(hash); entry !== undefined; entry = entry.next) {
			const node = entry.deref();
			if (node !== undefined && entry.size === length && !IS_ARRAY(node) && sameObject(node, keys, base)) {
				clearSlots(base);
				canonical = node;
				return entry.id;
			}
		}

		const copy: Record<string, unknown> = {};
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			if (key === "__proto__") {
				Object.defineProperty(copy, key, { value: valueStack[base + i], enumerable: true, writable: true, configurable: true });
			} else {
				copy[key] = valueStack[base + i];
			}
		}
		const entry = store(freeze ? Object.freeze(copy) : copy, hash, length, base);
		clearSlots(base);
		return entry.id;
	}

	function sameItems(node: unknown[], base: number): boolean {
		let i = 0;
		for (; i < node.length; i++) if (!sameValueZero(node[i], valueStack[base + i])) break;
		return i === node.length;
	}

	function sameMembers(node: unknown[], base: number, order: number[], stored: number[]): boolean {
		let i = 0;
		for (; i < node.length; i++) if (!sameValueZero(node[stored[i]], valueStack[base + order[i]])) break;
		return i === node.length;
	}

	function hashOfArray(value: unknown[]): number {
		const length = value.length;
		const base = stackTop;
		let hash = mix(SEED_ARRAY ^ seed, length);
		for (let i = 0; i < length; i++) {
			hash = mix(hash, hashOf(value[i]));
			valueStack[stackTop++] = canonical;
		}

		for (let entry = table.get(hash); entry !== undefined; entry = entry.next) {
			const node = entry.deref();
			if (
				node !== undefined &&
				entry.order === undefined &&
				IS_ARRAY(node) &&
				node.length === length &&
				sameItems(node, base)
			) {
				clearSlots(base);
				canonical = node;
				return entry.id;
			}
		}

		const copy = new Array(length);
		for (let i = 0; i < length; i++) copy[i] = valueStack[base + i];
		const entry = store(freeze ? Object.freeze(copy) : copy, hash, length, base);
		clearSlots(base);
		return entry.id;
	}

	function hashOfUnordered(value: unknown[]): number {
		const length = value.length;
		const base = stackTop;
		const order = new Array<number>(length);
		for (let i = 0; i < length; i++) {
			hashStack[i + base] = hashOf(value[i]);
			valueStack[stackTop++] = canonical;
			order[i] = i;
		}
		sortBase = base;
		order.sort(compareSlots);
		let hash = mix(SEED_UNORDERED ^ seed, length);
		for (let i = 0; i < length; i++) hash = mix(hash, hashStack[base + order[i]]);

		for (let entry = table.get(hash); entry !== undefined; entry = entry.next) {
			const node = entry.deref() as unknown[] | undefined;
			if (node !== undefined && entry.order !== undefined && node.length === length && sameMembers(node, base, order, entry.order)) {
				clearSlots(base);
				canonical = node;
				return entry.id;
			}
		}

		const copy = new Array(length);
		for (let i = 0; i < length; i++) copy[i] = valueStack[base + i];
		const entry = store(freeze ? Object.freeze(copy) : copy, hash, length, base);
		entry.order = order;
		clearSlots(base);
		return entry.id;
	}

	interface StringHash {
		tag: number;
		value: string;
		hash: number;
	}

	let stringHashes: WeakRef<StringHash[]> | undefined;

	function hashLongString(value: string): number {
		let cache = stringHashes?.deref();
		if (!cache) {
			cache = [];
			stringHashes = new WeakRef(cache);
		}
		const length = value.length;
		let tag = length;
		for (let i = 0; i < 8; i++) {
			tag = mix(tag, value.charCodeAt(i) | (value.charCodeAt(length - i - 1) << 16));
			tag = mix(tag, value.charCodeAt((length >>> 1) - 4 + i));
		}
		const slot = tag & 63;
		const known = cache[slot];
		if (known?.tag === tag && known.value === value) return known.hash;
		const hash = hashString(value, seed);
		cache[slot] = { tag, value, hash };
		return hash;
	}

	function hashOf(value: unknown): number {
		// Returning before the switch was faster for numeric arrays in PR #29 benchmarks.
		if (typeof value === "number") {
			canonical = value;
			return hashNumber(value, seed);
		}
		switch (typeof value) {
			case "object": {
				if (value === null) {
					canonical = value;
					return HASH_NULL;
				}
				const known = nodeEntries.get(value);
				if (known !== undefined) {
					canonical = value;
					return known.id;
				}
				if (IS_ARRAY(value)) return marked.has(value) ? hashOfUnordered(value) : hashOfArray(value);
				if (isRecord(value)) return hashOfObject(value as Record<string, unknown>);
				return hashOfLeaf(value);
			}
			case "string":
				canonical = value;
				return value.length < 4096 ? hashString(value, seed) : hashLongString(value);
			case "boolean":
				canonical = value;
				return value ? HASH_TRUE : HASH_FALSE;
			case "undefined":
				canonical = value;
				return HASH_UNDEFINED;
			case "bigint":
				canonical = value;
				return hashString(value.toString(), seed) ^ BIGINT_TAG;
			case "function":
				return hashOfLeaf(value);
			default:
				throw new TypeError("haesh cannot hash symbol");
		}
	}

	function canonicalWith(value: unknown, previous: unknown): unknown {
		if (typeof value !== "object" && typeof value !== "function") {
			if (typeof value === "symbol") hashOf(value);
			return sameValueZero(value, previous) ? previous : value;
		}
		if (value === null) return value;
		if (value === previous && (nodeEntries.has(value) || identityIds.has(value))) return value;
		if (
			typeof value === "object" &&
			typeof previous === "object" &&
			previous !== null &&
			!nodeEntries.has(value) &&
			nodeEntries.has(previous)
		) {
			if (IS_ARRAY(value)) {
				if (IS_ARRAY(previous)) return canonicalArrayWith(value, previous);
			} else if (!IS_ARRAY(previous) && isRecord(value)) {
				return canonicalObjectWith(value as Record<string, unknown>, previous as Record<string, unknown>);
			}
		}
		hashOf(value);
		return canonical;
	}

	function canonicalArrayWith(value: unknown[], previous: unknown[]): unknown {
		const length = value.length;
		const base = stackTop;
		const isUnordered = marked.has(value);
		let changed = length !== previous.length || isUnordered !== ((nodeEntries.get(previous) as NodeEntry).order !== undefined);
		for (let i = 0; i < length; i++) {
			const before = previous[i];
			const child = canonicalWith(value[i], before);
			if (!sameValueZero(child, before)) changed = true;
			valueStack[stackTop++] = child;
		}
		if (!changed) {
			clearSlots(base);
			return previous;
		}
		const shallow = new Array(length);
		for (let i = 0; i < length; i++) shallow[i] = valueStack[base + i];
		clearSlots(base);
		if (isUnordered) marked.add(shallow);
		hashOf(shallow);
		return canonical;
	}

	function canonicalObjectWith(value: Record<string, unknown>, previous: Record<string, unknown>): unknown {
		const keys = sortedKeys(value);
		const length = keys.length;
		const base = stackTop;
		let changed = false;
		for (let i = 0; i < length; i++) {
			const key = keys[i];
			if (HAS_OWN.call(previous, key)) {
				const before = previous[key];
				const child = canonicalWith(value[key], before);
				if (!sameValueZero(child, before)) changed = true;
				valueStack[stackTop++] = child;
			} else {
				changed = true;
				valueStack[stackTop++] = canonicalWith(value[key], undefined);
			}
		}
		if (!changed && length === (nodeEntries.get(previous) as NodeEntry).size) {
			clearSlots(base);
			return previous;
		}
		const shallow = Object.create(null) as Record<string, unknown>;
		for (let i = 0; i < length; i++) shallow[keys[i]] = valueStack[base + i];
		clearSlots(base);
		hashOf(shallow);
		return canonical;
	}

	function resetWalk(): void {
		canonical = undefined;
		addedEntries.length = 0;
		createdKeys.length = 0;
		replacedKeyEntries.length = 0;
		replacedKeyRefs.length = 0;
		walkKeys.clear();
	}

	function rollBackWalk(): void {
		clearSlots(0);
		for (let i = addedEntries.length - 1; i >= 0; i--) {
			const entry = addedEntries[i];
			unlink(entry);
			const node = entry.deref();
			if (node !== undefined) nodeEntries.delete(node);
			releaseKeys(entry);
			entry.epoch = -1;
		}
		for (let i = 0; i < replacedKeyEntries.length; i++) replacedKeyEntries[i].ref = replacedKeyRefs[i];
		for (const entry of createdKeys) state.leaf_key_Map.delete(entry.key);
	}

	function haesh<
		T extends
			| null
			| undefined
			| ObjectValue<Leaf>
			| ArrayValue<Leaf>
			| ReadonlyDeep<ObjectValue<Leaf>>
			| ReadonlyDeep<ArrayValue<Leaf>>
	>(value: T, previous?: unknown): ReadonlyDeep<T> {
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
		if (nodeEntries.has(value)) return value as ReadonlyDeep<T>;
		if (!IS_ARRAY(value) && !isRecord(value)) {
			throw new TypeError(`haesh cannot hash ${TO_STRING.call(value)}`);
		}
		let node: object;
		walking = true;
		try {
			if (typeof previous === "object" && previous !== null && nodeEntries.has(previous)) {
				node = canonicalWith(value, previous) as object;
			} else {
				hashOf(value);
				node = canonical as object;
			}
		} catch (error) {
			walking = false;
			rollBackWalk();
			resetWalk();
			throw error;
		}
		walking = false;
		canonical = undefined;
		if (addedEntries.length !== 0) registry.register(node, addedEntries.length === 1 ? addedEntries[0] : addedEntries.slice());
		if (addedEntries.length !== 0 || walkKeys.size !== 0) resetWalk();
		state.input_node_Map.set(value, node);
		return node as ReadonlyDeep<T>;
	}

	function destroy(): void {
		if (walking) {
			throw new TypeError("haesh cannot be destroyed while it hashes a value, from a leaf hook or a getter");
		}
		stringHashes = undefined;
		epoch++;
		registry = new FinalizationRegistry(finalize);
		table = new Map();
		nodeEntries = new WeakMap();
		identityIds = new WeakMap();
		marked = new WeakSet();
		state.node_table = table;
		state.node_entry_Map = nodeEntries;
		state.leaf_key_Map = new Map();
		state.input_node_Map = new WeakMap();
	}

	function unordered<T extends readonly unknown[]>(array: T): T {
		if (nodeEntries.has(array)) {
			throw new TypeError("haesh cannot mark a result of æ as unordered; copy it first: unordered([...array])");
		}
		marked.add(array);
		state.input_node_Map.delete(array);
		return array;
	}

	return [haesh, destroy, unordered] as const;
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

/**
 * Makes records, arrays, tuples, Maps and Sets readonly at every depth.
 * Adapted from `ReadonlyDeep` in type-fest 4.35.0 by Sindre Sorhus
 * (https://github.com/sindresorhus/type-fest), used under CC0-1.0.
 */
type ReadonlyDeep<T> = T extends string | number | bigint | boolean | symbol | null | undefined | void | Date | RegExp
	? T
	: T extends new (...args: any[]) => unknown
		? T
		: T extends (...args: any[]) => unknown
			? {} extends ReadonlyObjectDeep<T>
				? T
				: HasMultipleCallSignatures<T> extends true
					? T
					: ((...args: Parameters<T>) => ReturnType<T>) & ReadonlyObjectDeep<T>
			: T extends Readonly<ReadonlyMap<infer K, infer V>>
				? Readonly<ReadonlyMap<ReadonlyDeep<K>, ReadonlyDeep<V>>>
				: T extends Readonly<ReadonlySet<infer Item>>
					? Readonly<ReadonlySet<ReadonlyDeep<Item>>>
					: T extends readonly [] | readonly [...never[]]
						? readonly []
						: T extends readonly [infer Head, ...infer Tail]
							? readonly [ReadonlyDeep<Head>, ...ReadonlyDeep<Tail>]
							: T extends readonly [...infer Init, infer Last]
								? readonly [...ReadonlyDeep<Init>, ReadonlyDeep<Last>]
								: T extends ReadonlyArray<infer Item>
									? ReadonlyArray<ReadonlyDeep<Item>>
									: T extends object
										? ReadonlyObjectDeep<T>
										: unknown;

type ReadonlyObjectDeep<T extends object> = { readonly [K in keyof T]: ReadonlyDeep<T[K]> };

type HasMultipleCallSignatures<T extends (...args: any[]) => unknown> =
	T extends { (...args: infer A): unknown; (...args: infer B): unknown }
		? B extends A
			? A extends B
				? false
				: true
			: true
		: false;
