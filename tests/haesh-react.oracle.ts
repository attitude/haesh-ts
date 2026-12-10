// @vitest-environment happy-dom
/*
This oracle owns the promises of the haesh-react runtime: structural equality
through `__haeshCanon` and `__haeshPropsEqual`, and the render counts that
follow from it in `__haeshMemo` and `useHaeshState`. It owns
`react/src/runtime.ts#__haeshCanon`, `react/src/runtime.ts#__haeshPropsEqual`,
`react/src/runtime.ts#__haeshMemo` and `react/src/hooks.ts#useHaeshState`.

```ts
__haeshCanon({ a: [1] }) === __haeshCanon({ a: [1] }) // → true
__haeshCanon({ a: undefined }) === __haeshCanon({}) // → false
__haeshPropsEqual({ a: { b: -0 } }, { a: { b: 0 } }) // → true: nested values compare by haesh
__haeshPropsEqual({ a: -0 }, { a: 0 }) // → false: top-level values compare by Object.is
const Memo = __haeshMemo(Component) // renders again only when its props change structurally
const [state, setState] = useHaeshState({ a: 1 }); setState({ a: 1 }) // → no commit
```

The laws, approved by Martin Adamko, 2026-12-10:
Equality: `__haeshCanon(a) === __haeshCanon(b)` exactly when a and b are
structurally equal; `__haeshPropsEqual(p, q)` is reflexive, symmetric, and
true exactly when p and q have the same own key set and each value pair is
equal: top-level values by Object.is, or, when both are objects, by structure.
Render counts: a component wrapped in `__haeshMemo` renders again exactly when
its props change structurally; a `useHaeshState` setState with a structurally
equal value causes no extra render, a structurally different value causes one.

Structural equality, as probed on the runtime: records by own key set in any
order, tuples by position, a tuple never equals a record. Inside objects NaN
equals NaN and -0 equals 0; `{ a: undefined }` differs from `{}`; 1 differs
from 1n; the same function instance is equal, distinct functions are not. An
object that holds a class instance anywhere is unhashable: `__haeshCanon`
returns it unchanged, so it is equal only to itself by reference.

The model compares the plan's shapes, never the runtime. Each record and
tuple node in a plan has an id, and the driver builds one object per id, so
the model knows which values share a reference. Histories build the second
value of a pair, the next props and the next state from the previous one: the
same reference, a fresh deep copy, a fresh root over shared children, a
one-node edit (replace a value, delete or add a key or item) with or without
shared children, or an independent value.

React calls a component again after a setState with an equal value when the
fiber still has pending work from its last update, and then bails out
without committing; plain `useState` does the same (probed: the sets
{a:1},{a:2},{a:2},{a:2} give 1,2,3,3 calls and 1,2,2,2 commits for both
hooks). So for `useHaeshState` a render is a committed render, counted with a
layout effect. `__haeshMemo` renders are component calls.

Limits: keys are the letters a, b and c, so `key`, `ref` and prototype member
names are not generated; symbol keys and values are not generated. Values
mutated after a call are not covered. `__haeshCanon` is checked only on
records and tuples, because it returns primitives unchanged and a top-level
NaN is not === to itself. A component already wrapped in React `memo` is not
generated: `__haeshMemo` returns it unchanged. The props law holds one
mounted memo component per history; the state law one component, and its
updater form is checked for the value it returns, not for the prev it gets.
*/
import fc from "fast-check";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { oracleProperty, oracleRuns, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import { useHaeshState } from "../react/src/hooks.ts";
import { __haeshCanon, __haeshMemo, __haeshPropsEqual } from "../react/src/runtime.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORACLE_RUNS = oracleRuns(15);
const TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------- histories

type Key = "a" | "b" | "c";

interface NumberLeaf {
	kind: "number";
	value: number;
}

interface StringLeaf {
	kind: "string";
	value: string;
}

interface BooleanLeaf {
	kind: "boolean";
	value: boolean;
}

interface BigintLeaf {
	kind: "bigint";
	value: bigint;
}

interface NullLeaf {
	kind: "null";
}

interface UndefinedLeaf {
	kind: "undefined";
}

/** One of the run's two function instances. */
interface FunctionLeaf {
	kind: "function";
	instance: number;
}

/** One of the run's two class instances. */
interface InstanceLeaf {
	kind: "instance";
	instance: number;
}

type Leaf = NumberLeaf | StringLeaf | BooleanLeaf | BigintLeaf | NullLeaf | UndefinedLeaf | FunctionLeaf | InstanceLeaf;

interface RecordShape {
	kind: "record";
	entries: Array<[Key, Shape]>;
}

interface TupleShape {
	kind: "tuple";
	items: Array<Shape>;
}

type Shape = Leaf | RecordShape | TupleShape;

interface ReplaceEdit {
	op: "replace";
	path: number;
	shape: Shape;
}

interface DeleteEdit {
	op: "delete";
	path: number;
}

interface AddEdit {
	op: "add";
	path: number;
	key: Key;
	shape: Shape;
}

type Edit = ReplaceEdit | DeleteEdit | AddEdit;

interface SameRelation {
	kind: "same";
}

interface CopyRelation {
	kind: "copy";
}

/** A fresh root over the previous value's children. */
interface ShareRelation {
	kind: "share";
}

interface EditRelation {
	kind: "edit";
	share: boolean;
	edit: Edit;
}

interface OtherRelation {
	kind: "other";
	shape: Shape;
}

type Relation = SameRelation | CopyRelation | ShareRelation | EditRelation | OtherRelation;

interface Pair {
	a: Shape;
	relation: Relation;
}

interface EqualityHistory {
	pairs: Array<Pair>;
}

interface StateStep {
	relation: Relation;
	updater: boolean;
}

interface RenderHistory {
	memo: { initial: RecordShape; steps: Array<Relation> };
	state: { initial: Shape; lazy: boolean; steps: Array<StateStep> };
}

const key = fc.constantFrom<Key>("a", "b", "c");

const leaf: fc.Arbitrary<Leaf> = fc.oneof(
	{ arbitrary: fc.record({ kind: fc.constant("number" as const), value: fc.constantFrom(0, -0, 1, Number.NaN) }), weight: 3 },
	fc.record({ kind: fc.constant("string" as const), value: fc.constantFrom("x", "1") }),
	fc.record({ kind: fc.constant("boolean" as const), value: fc.boolean() }),
	fc.record({ kind: fc.constant("bigint" as const), value: fc.constant(1n) }),
	fc.record({ kind: fc.constant("null" as const) }),
	fc.record({ kind: fc.constant("undefined" as const) }),
	fc.record({ kind: fc.constant("function" as const), instance: fc.nat(1) }),
	fc.record({ kind: fc.constant("instance" as const), instance: fc.nat(1) }),
);

function recordOf(value: fc.Arbitrary<Shape>): fc.Arbitrary<RecordShape> {
	return fc.record({ kind: fc.constant("record" as const), entries: fc.array(fc.tuple(key, value), { maxLength: 3 }) });
}

function tupleOf(value: fc.Arbitrary<Shape>): fc.Arbitrary<TupleShape> {
	return fc.record({ kind: fc.constant("tuple" as const), items: fc.array(value, { maxLength: 3 }) });
}

const inner: fc.Arbitrary<Shape> = fc.oneof({ arbitrary: leaf, weight: 3 }, recordOf(leaf), tupleOf(leaf));
const shape: fc.Arbitrary<Shape> = fc.oneof({ arbitrary: leaf, weight: 2 }, recordOf(inner), tupleOf(inner));
const topRecord = recordOf(shape);
const top: fc.Arbitrary<Shape> = fc.oneof({ arbitrary: topRecord, weight: 3 }, tupleOf(shape));

const path = fc.nat(15);
const replacement = fc.oneof({ arbitrary: leaf, weight: 3 }, inner);

const edit: fc.Arbitrary<Edit> = fc.oneof(
	fc.record({ op: fc.constant("replace" as const), path, shape: replacement }),
	fc.record({ op: fc.constant("delete" as const), path }),
	fc.record({ op: fc.constant("add" as const), path, key, shape: replacement }),
);

function relationOf(other: fc.Arbitrary<Shape>): fc.Arbitrary<Relation> {
	return fc.oneof(
		{ arbitrary: fc.record({ kind: fc.constant("same" as const) }), weight: 1 },
		{ arbitrary: fc.record({ kind: fc.constant("copy" as const) }), weight: 3 },
		{ arbitrary: fc.record({ kind: fc.constant("share" as const) }), weight: 2 },
		{ arbitrary: fc.record({ kind: fc.constant("edit" as const), share: fc.boolean(), edit }), weight: 4 },
		{ arbitrary: fc.record({ kind: fc.constant("other" as const), shape: other }), weight: 1 },
	);
}

const equalityArbitrary: fc.Arbitrary<EqualityHistory> = fc.record({
	pairs: fc.array(fc.record({ a: top, relation: relationOf(top) }), { minLength: 1, maxLength: 6 }),
});

const renderArbitrary: fc.Arbitrary<RenderHistory> = fc.record({
	memo: fc.record({
		initial: topRecord,
		steps: fc.array(relationOf(topRecord), { minLength: 1, maxLength: 5 }),
	}),
	state: fc.record({
		initial: shape,
		lazy: fc.boolean(),
		steps: fc.array(fc.record({ relation: relationOf(shape), updater: fc.boolean() }), { minLength: 1, maxLength: 5 }),
	}),
});

// ---------------------------------------------------------------- plans

interface RecordNode {
	kind: "record";
	id: number;
	entries: ReadonlyArray<readonly [Key, Node]>;
}

interface TupleNode {
	kind: "tuple";
	id: number;
	items: ReadonlyArray<Node>;
}

/** A shape whose records and tuples carry ids: one id, one object in the driver. */
type Node = Leaf | RecordNode | TupleNode;

interface EqualityPlan {
	pairs: ReadonlyArray<{ a: Node; b: Node }>;
}

interface RenderPlan {
	props: ReadonlyArray<RecordNode>;
	state: { initial: Node; lazy: boolean; steps: ReadonlyArray<{ value: Node; updater: boolean }> };
}

interface Ids {
	next: number;
}

function nodeOf(shape: Shape, ids: Ids): Node {
	if (shape.kind === "record") return recordNodeOf(shape, ids);
	if (shape.kind === "tuple") return { kind: "tuple", id: ids.next++, items: shape.items.map((item) => nodeOf(item, ids)) };
	return shape;
}

/** The first entry of a repeated key wins. */
function recordNodeOf(shape: RecordShape, ids: Ids): RecordNode {
	const entries = shape.entries.filter(([name], index) => shape.entries.findIndex(([first]) => first === name) === index);
	return { kind: "record", id: ids.next++, entries: entries.map(([name, value]) => [name, nodeOf(value, ids)] as const) };
}

function deepCopy(node: Node, ids: Ids): Node {
	if (node.kind === "record") return { kind: "record", id: ids.next++, entries: node.entries.map(([name, value]) => [name, deepCopy(value, ids)] as const) };
	if (node.kind === "tuple") return { kind: "tuple", id: ids.next++, items: node.items.map((item) => deepCopy(item, ids)) };
	return node;
}

function freshRoot(node: Node, ids: Ids): Node {
	if (node.kind === "record" || node.kind === "tuple") return { ...node, id: ids.next++ };
	return node;
}

type Path = ReadonlyArray<number>;

/** Child positions of every node, in pre-order. */
function pathsOf(node: Node, at: Path = []): Array<Path> {
	const children = node.kind === "record" ? node.entries.map(([, value]) => value) : node.kind === "tuple" ? node.items : [];
	return [at, ...children.flatMap((child, index) => pathsOf(child, [...at, index]))];
}

function nodeAt(node: Node, at: Path): Node {
	if (at.length === 0) return node;
	const [index, ...rest] = at;
	if (node.kind === "record") return nodeAt(node.entries[index][1], rest);
	if (node.kind === "tuple") return nodeAt(node.items[index], rest);
	return node;
}

/** Copies the nodes along `at` with fresh ids and replaces the node at its end. */
function rebuildAt(node: Node, at: Path, change: (target: Node) => Node, ids: Ids): Node {
	if (at.length === 0) return change(node);
	const [index, ...rest] = at;
	if (node.kind === "record") {
		return {
			kind: "record",
			id: ids.next++,
			entries: node.entries.map(([name, value], position) => [name, position === index ? rebuildAt(value, rest, change, ids) : value] as const),
		};
	}
	if (node.kind === "tuple") {
		return { kind: "tuple", id: ids.next++, items: node.items.map((item, position) => (position === index ? rebuildAt(item, rest, change, ids) : item)) };
	}
	return node;
}

function containerChange(target: Node, change: Edit, ids: Ids): Node {
	if (target.kind === "record") {
		if (change.op === "delete") return { kind: "record", id: ids.next++, entries: target.entries.slice(1) };
		if (change.op === "add") {
			const value = nodeOf(change.shape, ids);
			const kept = target.entries.filter(([name]) => name !== change.key);
			return { kind: "record", id: ids.next++, entries: [...kept, [change.key, value] as const] };
		}
	}
	if (target.kind === "tuple") {
		if (change.op === "delete") return { kind: "tuple", id: ids.next++, items: target.items.slice(1) };
		if (change.op === "add") return { kind: "tuple", id: ids.next++, items: [...target.items, nodeOf(change.shape, ids)] };
	}
	return target;
}

/** A replace edit never targets the root, so a record stays a record and props stay props. */
function edited(node: Node, relation: EditRelation, ids: Ids): Node {
	const base = relation.share ? node : deepCopy(node, ids);
	const change = relation.edit;
	const all = pathsOf(base);
	const candidates =
		change.op === "replace"
			? all.filter((at) => at.length > 0)
			: all.filter((at) => {
					const kind = nodeAt(base, at).kind;
					return kind === "record" || kind === "tuple";
				});
	if (candidates.length === 0) return freshRoot(base, ids);
	const at = candidates[change.path % candidates.length];
	if (change.op === "replace") return rebuildAt(base, at, () => nodeOf(change.shape, ids), ids);
	return rebuildAt(base, at, (target) => containerChange(target, change, ids), ids);
}

function related(previous: Node, relation: Relation, ids: Ids): Node {
	switch (relation.kind) {
		case "same":
			return previous;
		case "copy":
			return deepCopy(previous, ids);
		case "share":
			return freshRoot(previous, ids);
		case "edit":
			return edited(previous, relation, ids);
		case "other":
			return nodeOf(relation.shape, ids);
	}
}

function resolveEquality(history: EqualityHistory): EqualityPlan {
	const ids: Ids = { next: 0 };
	return {
		pairs: history.pairs.map((pair) => {
			const a = nodeOf(pair.a, ids);
			return { a, b: related(a, pair.relation, ids) };
		}),
	};
}

function relatedRecord(previous: RecordNode, relation: Relation, ids: Ids): RecordNode {
	const next = related(previous, relation, ids);
	return next.kind === "record" ? next : previous;
}

/** A function given to useState or setState is an initializer or an updater, so a function value always goes through one. */
function resolveRender(history: RenderHistory): RenderPlan {
	const ids: Ids = { next: 0 };
	const props: Array<RecordNode> = [recordNodeOf(history.memo.initial, ids)];
	for (const relation of history.memo.steps) props.push(relatedRecord(props[props.length - 1], relation, ids));
	const initial = nodeOf(history.state.initial, ids);
	let previous = initial;
	const steps = history.state.steps.map((step) => {
		const value = related(previous, step.relation, ids);
		previous = value;
		return { value, updater: step.updater || value.kind === "function" };
	});
	return { props, state: { initial, lazy: history.state.lazy || initial.kind === "function", steps } };
}

// ---------------------------------------------------------------- model

function isObjectNode(node: Node): boolean {
	return node.kind === "record" || node.kind === "tuple" || node.kind === "instance";
}

function unhashable(node: Node): boolean {
	if (node.kind === "instance") return true;
	if (node.kind === "record") return node.entries.some(([, value]) => unhashable(value));
	if (node.kind === "tuple") return node.items.some(unhashable);
	return false;
}

function identical(x: Node, y: Node): boolean {
	if ((x.kind === "record" || x.kind === "tuple") && x.kind === y.kind) return x.id === y.id;
	if ((x.kind === "instance" || x.kind === "function") && x.kind === y.kind) return x.instance === y.instance;
	return false;
}

type SameNumber = (x: number, y: number) => boolean;

const sameValueZero: SameNumber = (x, y) => x === y || (Number.isNaN(x) && Number.isNaN(y));
const strictlyEqual: SameNumber = (x, y) => x === y && Object.is(x, y);

function sameLeaf(x: Leaf, y: Leaf, same: SameNumber): boolean {
	if (x.kind === "number" && y.kind === "number") return same(x.value, y.value);
	if ((x.kind === "string" && y.kind === "string") || (x.kind === "boolean" && y.kind === "boolean") || (x.kind === "bigint" && y.kind === "bigint")) {
		return x.value === y.value;
	}
	if ((x.kind === "function" && y.kind === "function") || (x.kind === "instance" && y.kind === "instance")) return x.instance === y.instance;
	return x.kind === y.kind && (x.kind === "null" || x.kind === "undefined");
}

function sameKeys(x: RecordNode, y: RecordNode): boolean {
	const names = new Set(x.entries.map(([name]) => name));
	return names.size === y.entries.length && y.entries.every(([name]) => names.has(name));
}

function valueOf(record: RecordNode, name: Key): Node {
	const entry = record.entries.find(([candidate]) => candidate === name);
	return entry === undefined ? { kind: "undefined" } : entry[1];
}

/** Structural equality: an unhashable object equals only itself by reference. */
function structurallyEqual(x: Node, y: Node, same: SameNumber = sameValueZero): boolean {
	if (isObjectNode(x) || isObjectNode(y)) {
		if (!isObjectNode(x) || !isObjectNode(y)) return false;
		if (unhashable(x) || unhashable(y)) return identical(x, y);
		if (x.kind === "record" && y.kind === "record") {
			return sameKeys(x, y) && x.entries.every(([name, value]) => structurallyEqual(value, valueOf(y, name), same));
		}
		if (x.kind === "tuple" && y.kind === "tuple") {
			return x.items.length === y.items.length && x.items.every((item, index) => structurallyEqual(item, y.items[index], same));
		}
		return false;
	}
	if (x.kind === "record" || x.kind === "tuple" || y.kind === "record" || y.kind === "tuple") return false;
	return sameLeaf(x, y, same);
}

/** A top-level value: Object.is for a value that is not an object, structure for two objects. */
function topEqual(x: Node, y: Node): boolean {
	if (isObjectNode(x) || isObjectNode(y)) return structurallyEqual(x, y);
	if (x.kind === "record" || x.kind === "tuple" || y.kind === "record" || y.kind === "tuple") return false;
	return sameLeaf(x, y, Object.is);
}

function propsEqual(p: RecordNode, q: RecordNode): boolean {
	return sameKeys(p, q) && p.entries.every(([name, value]) => topEqual(value, valueOf(q, name)));
}

interface PropsAnswer {
	pq: boolean;
	qp: boolean;
	pp: boolean;
}

interface PairAnswer {
	index: number;
	canon: boolean;
	props: PropsAnswer | null;
}

interface EqualityExpected {
	pairs: Array<PairAnswer>;
}

function equalityModel(plan: EqualityPlan): EqualityExpected {
	return {
		pairs: plan.pairs.map(({ a, b }, index) => {
			const equal = a.kind === "record" && b.kind === "record" ? propsEqual(a, b) : undefined;
			return { index, canon: structurallyEqual(a, b), props: equal === undefined ? null : { pq: equal, qp: equal, pp: true } };
		}),
	};
}

interface RenderExpected {
	memo: Array<{ step: number; renders: number }>;
	state: Array<{ step: number; commits: number }>;
}

function renderModel(plan: RenderPlan): RenderExpected {
	let lastRendered = plan.props[0];
	let renders = 1;
	const memo = plan.props.map((props, step) => {
		if (step > 0 && !propsEqual(lastRendered, props)) {
			renders += 1;
			lastRendered = props;
		}
		return { step, renders };
	});
	let current = plan.state.initial;
	let commits = 1;
	const state = [{ step: 0, commits }];
	plan.state.steps.forEach(({ value }, index) => {
		if (!topEqual(current, value)) {
			commits += 1;
			current = value;
		}
		state.push({ step: index + 1, commits });
	});
	return { memo, state };
}

// ---------------------------------------------------------------- driver

class Box {
	constructor(readonly instance: number) {}
}

function valuesOf(): (node: Node) => unknown {
	const functions = [() => 0, () => 1];
	const instances = [new Box(0), new Box(1)];
	const built = new Map<number, unknown>();
	const build = (node: Node): unknown => {
		switch (node.kind) {
			case "record":
			case "tuple": {
				const existing = built.get(node.id);
				if (existing !== undefined) return existing;
				const value = node.kind === "record" ? Object.fromEntries(node.entries.map(([name, child]) => [name, build(child)])) : node.items.map(build);
				built.set(node.id, value);
				return value;
			}
			case "function":
				return functions[node.instance];
			case "instance":
				return instances[node.instance];
			case "null":
				return null;
			case "undefined":
				return undefined;
			default:
				return node.value;
		}
	};
	return build;
}

type Observe = (checkpoint: string, value: unknown) => void;

interface ErrorObservation {
	phase: "equality" | "memo" | "state";
	message: string;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function equalityDriver(plan: EqualityPlan, observe: Observe): void {
	const build = valuesOf();
	try {
		plan.pairs.forEach((pair, index) => {
			const a = build(pair.a);
			const b = build(pair.b);
			const props =
				pair.a.kind === "record" && pair.b.kind === "record"
					? {
							pq: __haeshPropsEqual(a as Record<string, unknown>, b as Record<string, unknown>),
							qp: __haeshPropsEqual(b as Record<string, unknown>, a as Record<string, unknown>),
							pp: __haeshPropsEqual(a as Record<string, unknown>, a as Record<string, unknown>),
						}
					: null;
			observe("pair", { index, canon: __haeshCanon(a) === __haeshCanon(b), props } satisfies PairAnswer);
		});
	} catch (error) {
		observe("error", { phase: "equality", message: messageOf(error) } satisfies ErrorObservation);
	}
}

/** Errors React reports from a render, and errors thrown out of act, become observations of the phase. */
async function drivePhase(phase: ErrorObservation["phase"], observe: Observe, run: (onError: (error: unknown) => void) => Promise<void>): Promise<void> {
	const onError = (error: unknown) => observe("error", { phase, message: messageOf(error) } satisfies ErrorObservation);
	try {
		await run(onError);
	} catch (error) {
		onError(error);
	}
}

async function driveMemo(plan: RenderPlan, build: (node: Node) => unknown, observe: Observe, onError: (error: unknown) => void): Promise<void> {
	let renders = 0;
	function Inner(_props: Record<string, unknown>) {
		renders += 1;
		return null;
	}
	const Memo = __haeshMemo(Inner);
	const root = createRoot(document.createElement("div"), { onUncaughtError: onError, onCaughtError: onError });
	for (const [step, props] of plan.props.entries()) {
		await act(async () => root.render(createElement(Memo, build(props) as Record<string, unknown>)));
		observe("memo", { step, renders });
	}
	await act(async () => root.unmount());
}

async function driveState(plan: RenderPlan, build: (node: Node) => unknown, observe: Observe, onError: (error: unknown) => void): Promise<void> {
	let commits = 0;
	let setState: (value: unknown) => void = () => undefined;
	const initial = build(plan.state.initial);
	function Stateful() {
		const [, set] = useHaeshState<unknown>(plan.state.lazy ? () => initial : initial);
		setState = set;
		useLayoutEffect(() => {
			commits += 1;
		});
		return null;
	}
	const root = createRoot(document.createElement("div"), { onUncaughtError: onError, onCaughtError: onError });
	await act(async () => root.render(createElement(Stateful)));
	observe("state", { step: 0, commits });
	for (const [index, step] of plan.state.steps.entries()) {
		const value = build(step.value);
		await act(async () => setState(step.updater ? () => value : value));
		observe("state", { step: index + 1, commits });
	}
	await act(async () => root.unmount());
}

async function renderDriver(plan: RenderPlan, observe: Observe): Promise<void> {
	const build = valuesOf();
	await drivePhase("memo", observe, (onError) => driveMemo(plan, build, observe, onError));
	await drivePhase("state", observe, (onError) => driveState(plan, build, observe, onError));
}

// ---------------------------------------------------------------- reach

const EQUAL_FRESH = "structurally equal pair, distinct references";
const DIFFERENT = "structurally different pair";
const SHARED = "pair shares a nested reference";
const UNHASHABLE = "pair holds a class instance";
const ZERO_NAN = "nested -0 or NaN against its equal";
const KEY_SET = "same key count, different key sets";
const TOP_ZERO = "top-level -0 against 0 in props";

function containerIds(node: Node): Array<number> {
	if (node.kind === "record") return [node.id, ...node.entries.flatMap(([, value]) => containerIds(value))];
	if (node.kind === "tuple") return [node.id, ...node.items.flatMap(containerIds)];
	return [];
}

function equalityReached(plan: EqualityPlan, trace: ReadonlyArray<Observation>, expected: EqualityExpected): Array<string> {
	const states = new Set<string>();
	plan.pairs.forEach(({ a, b }, index) => {
		const answer = expected.pairs[index];
		const hashable = !unhashable(a) && !unhashable(b);
		if (!hashable) states.add(UNHASHABLE);
		if (hashable && answer.canon && !identical(a, b)) states.add(EQUAL_FRESH);
		if (hashable && !answer.canon) states.add(DIFFERENT);
		if (hashable && answer.canon && !structurallyEqual(a, b, strictlyEqual)) states.add(ZERO_NAN);
		const below = new Set(containerIds(a).slice(1));
		if (!identical(a, b) && containerIds(b).some((id) => below.has(id))) states.add(SHARED);
		if (a.kind === "record" && b.kind === "record" && a.entries.length === b.entries.length && !sameKeys(a, b)) states.add(KEY_SET);
		if (answer.canon && answer.props?.pq === false) states.add(TOP_ZERO);
	});
	return [...states];
}

const MEMO_EQUAL = "fresh props structurally equal to the rendered ones";
const MEMO_CHANGED = "props changed structurally";
const MEMO_UNHASHABLE = "a prop holds a class instance";
const STATE_EQUAL = "fresh state object structurally equal to the current one";
const STATE_CHANGED = "state changed structurally";
const STATE_UPDATER = "setState with an updater";

function renderReached(plan: RenderPlan, trace: ReadonlyArray<Observation>, expected: RenderExpected): Array<string> {
	const states = new Set<string>();
	plan.props.forEach((props, step) => {
		if (props.entries.some(([, value]) => unhashable(value))) states.add(MEMO_UNHASHABLE);
		if (step === 0) return;
		if (expected.memo[step].renders > expected.memo[step - 1].renders) states.add(MEMO_CHANGED);
		else if (!identical(props, plan.props[step - 1])) states.add(MEMO_EQUAL);
	});
	let current = plan.state.initial;
	plan.state.steps.forEach(({ value, updater }, index) => {
		if (updater) states.add(STATE_UPDATER);
		if (expected.state[index + 1].commits > expected.state[index].commits) {
			states.add(STATE_CHANGED);
			current = value;
		} else if (isObjectNode(value) && !identical(current, value)) {
			states.add(STATE_EQUAL);
		}
	});
	return [...states];
}

// ---------------------------------------------------------------- constructed histories

const num = (value: number): Leaf => ({ kind: "number", value });
const record = (...entries: Array<[Key, Shape]>): RecordShape => ({ kind: "record", entries });
const tuple = (...items: Array<Shape>): TupleShape => ({ kind: "tuple", items });
const box0: Leaf = { kind: "instance", instance: 0 };

const equalityConstructed = [
	{
		name: "fresh copy of a nested record",
		enters: [EQUAL_FRESH],
		build: (): EqualityHistory => ({
			pairs: [
				{
					a: record(["a", record(["b", num(1)], ["c", { kind: "undefined" }])], ["b", { kind: "undefined" }], ["c", tuple({ kind: "string", value: "x" })]),
					relation: { kind: "copy" },
				},
			],
		}),
	},
	{
		name: "one leaf changed under a shared sibling",
		enters: [DIFFERENT, SHARED],
		build: (): EqualityHistory => ({
			pairs: [
				{
					a: record(["a", record(["b", num(1)])], ["c", tuple(num(1))]),
					relation: { kind: "edit", share: true, edit: { op: "replace", path: 3, shape: num(0) } },
				},
			],
		}),
	},
	{
		name: "class instance nested deep, same reference and fresh copy",
		enters: [UNHASHABLE],
		build: (): EqualityHistory => ({
			pairs: [
				{ a: record(["a", record(["b", tuple(box0)])]), relation: { kind: "same" } },
				{ a: record(["a", record(["b", tuple(box0)])]), relation: { kind: "copy" } },
				{ a: record(["a", record(["b", tuple(box0)])]), relation: { kind: "share" } },
			],
		}),
	},
	{
		name: "nested -0 against 0 and NaN against NaN",
		enters: [ZERO_NAN],
		build: (): EqualityHistory => ({
			pairs: [
				{
					a: record(["a", record(["b", num(-0)])], ["c", tuple(num(Number.NaN))]),
					relation: { kind: "other", shape: record(["a", record(["b", num(0)])], ["c", tuple(num(Number.NaN))]) },
				},
			],
		}),
	},
	{
		name: "{ a: undefined } against { b: undefined }",
		enters: [KEY_SET],
		build: (): EqualityHistory => ({
			pairs: [{ a: record(["a", { kind: "undefined" }]), relation: { kind: "other", shape: record(["b", { kind: "undefined" }]) } }],
		}),
	},
	{
		name: "top-level -0 against 0",
		enters: [TOP_ZERO],
		build: (): EqualityHistory => ({
			pairs: [{ a: record(["a", num(-0)]), relation: { kind: "other", shape: record(["a", num(0)]) } }],
		}),
	},
];

const renderConstructed = [
	{
		name: "equal fresh props and state, then a change",
		enters: [MEMO_EQUAL, MEMO_CHANGED, STATE_EQUAL, STATE_CHANGED, STATE_UPDATER],
		build: (): RenderHistory => ({
			memo: {
				initial: record(["a", record(["b", num(1)])]),
				steps: [{ kind: "copy" }, { kind: "edit", share: true, edit: { op: "replace", path: 0, shape: record(["b", num(0)]) } }, { kind: "copy" }],
			},
			state: {
				initial: record(["a", num(1)]),
				lazy: false,
				steps: [
					{ relation: { kind: "copy" }, updater: false },
					{ relation: { kind: "other", shape: record(["a", num(0)]) }, updater: false },
					{ relation: { kind: "copy" }, updater: true },
					{ relation: { kind: "other", shape: record(["a", { kind: "string", value: "x" }]) }, updater: true },
				],
			},
		}),
	},
	{
		name: "class instance in props, lazy initial state",
		enters: [MEMO_UNHASHABLE],
		build: (): RenderHistory => ({
			memo: {
				initial: record(["a", record(["b", box0])]),
				steps: [{ kind: "share" }, { kind: "copy" }],
			},
			state: {
				initial: tuple(num(-0)),
				lazy: true,
				steps: [
					{ relation: { kind: "other", shape: tuple(num(0)) }, updater: false },
					{ relation: { kind: "other", shape: num(-0) }, updater: false },
					{ relation: { kind: "other", shape: num(0) }, updater: false },
				],
			},
		}),
	},
];

// ---------------------------------------------------------------- checks

const L_CANON = "canonical reference equality";
const L_PROPS = "props equality";
const L_MEMO = "memo renders on structural change";
const L_STATE = "state commits on structural change";

function observed<T>(trace: ReadonlyArray<Observation>, checkpoint: string): Array<T> {
	return trace.filter((observation) => observation.checkpoint === checkpoint).map((observation) => observation.value as T);
}

function checkEquality(plan: EqualityPlan, trace: ReadonlyArray<Observation>, expected: EqualityExpected): Verdict {
	const [error] = observed<ErrorObservation>(trace, "error");
	if (error !== undefined) return violation("error", `production threw: ${error.message}`, L_CANON);
	const actual = observed<PairAnswer>(trace, "pair");
	if (actual.length !== expected.pairs.length) {
		return violation("pair", `observed ${actual.length} pairs, the plan has ${expected.pairs.length}`, L_CANON);
	}
	for (const owed of expected.pairs) {
		const seen = actual[owed.index];
		if (seen.canon !== owed.canon) {
			return violation("pair", `pair ${owed.index}: __haeshCanon(a) === __haeshCanon(b) is ${seen.canon}`, L_CANON, { actual: seen.canon, expected: owed.canon });
		}
		if (owed.props === null) continue;
		if (seen.props === null) return violation("pair", `pair ${owed.index}: __haeshPropsEqual was not observed`, L_PROPS);
		if (!seen.props.pp) return violation("pair", `pair ${owed.index}: __haeshPropsEqual(p, p) is false`, L_PROPS);
		if (seen.props.pq !== seen.props.qp) {
			return violation("pair", `pair ${owed.index}: __haeshPropsEqual is not symmetric`, L_PROPS, { actual: seen.props, expected: owed.props });
		}
		if (seen.props.pq !== owed.props.pq) {
			return violation("pair", `pair ${owed.index}: __haeshPropsEqual(p, q) is ${seen.props.pq}`, L_PROPS, { actual: seen.props.pq, expected: owed.props.pq });
		}
	}
	return pass;
}

function checkRenders(plan: RenderPlan, trace: ReadonlyArray<Observation>, expected: RenderExpected): Verdict {
	const [error] = observed<ErrorObservation>(trace, "error");
	if (error !== undefined) {
		return violation("error", `rendering threw in the ${error.phase} phase: ${error.message}`, error.phase === "memo" ? L_MEMO : L_STATE);
	}
	const memo = observed<{ step: number; renders: number }>(trace, "memo");
	if (memo.length !== expected.memo.length) return violation("memo", `observed ${memo.length} memo renders, the plan has ${expected.memo.length}`, L_MEMO);
	for (const owed of expected.memo) {
		if (memo[owed.step].renders !== owed.renders) {
			return violation("memo", `after props ${owed.step} the memo component rendered ${memo[owed.step].renders} times`, L_MEMO, {
				actual: memo.map((entry) => entry.renders),
				expected: expected.memo.map((entry) => entry.renders),
			});
		}
	}
	const state = observed<{ step: number; commits: number }>(trace, "state");
	if (state.length !== expected.state.length) return violation("state", `observed ${state.length} state steps, the plan has ${expected.state.length}`, L_STATE);
	for (const owed of expected.state) {
		if (state[owed.step].commits !== owed.commits) {
			return violation("state", `after set ${owed.step} the component committed ${state[owed.step].commits} times`, L_STATE, {
				actual: state.map((entry) => entry.commits),
				expected: expected.state.map((entry) => entry.commits),
			});
		}
	}
	return pass;
}

// ---------------------------------------------------------------- calibrations

function corruptFirst<T>(
	trace: ReadonlyArray<Observation>,
	checkpoint: string,
	matches: (value: T) => boolean,
	change: (value: T) => T,
): ReadonlyArray<Observation> | undefined {
	const index = trace.findIndex((observation) => observation.checkpoint === checkpoint && matches(observation.value as T));
	if (index === -1) return undefined;
	return trace.map((observation, at) => (at === index ? { checkpoint, value: change(observation.value as T) } : observation));
}

oracleProperty({
	resolve: resolveEquality,
	model: equalityModel,
	reached: equalityReached,
	driver: equalityDriver,
	timeout: TIMEOUT_MS,
	owns: ["react/src/runtime.ts#__haeshCanon", "react/src/runtime.ts#__haeshPropsEqual"],
	id: "haesh-react-equality",
	law: {
		statement:
			"For every two records or tuples a and b, __haeshCanon(a) === __haeshCanon(b) exactly when a and b are structurally equal. For every two props records p and q, __haeshPropsEqual is reflexive and symmetric, and __haeshPropsEqual(p, q) is true exactly when p and q have the same own key set and each value pair is Object.is-equal or two structurally equal objects.",
		authority: "Approved by Martin Adamko, 2026-12-10.",
		limits:
			"Structural equality as probed: inside objects NaN equals NaN and -0 equals 0; { a: undefined } differs from {}; 1 differs from 1n; a tuple differs from a record; the same function instance is equal, distinct ones are not; an object that holds a class instance anywhere is unhashable, so __haeshCanon returns it unchanged and it equals only itself by reference. __haeshPropsEqual compares top-level values with Object.is (so -0 against 0 at top level is unequal) and nested values with haesh. __haeshCanon is not checked on primitives. Keys are a, b and c; no symbols, no values mutated after a call.",
	},
	histories: {
		arbitrary: equalityArbitrary,
		states: [EQUAL_FRESH, DIFFERENT, SHARED, UNHASHABLE, ZERO_NAN, KEY_SET, TOP_ZERO],
		runs: ORACLE_RUNS,
		fixedSeeds: [20261209],
		constructed: equalityConstructed,
		bases: 1,
	},
	check: checkEquality,
	calibrations: [
		{
			name: "a fresh equal copy gets another canonical reference",
			law: L_CANON,
			history: { constructed: "fresh copy of a nested record" },
			corrupt: (trace) =>
				corruptFirst<PairAnswer>(
					trace,
					"pair",
					(pair) => pair.canon,
					(pair) => ({ ...pair, canon: false }),
				),
		},
		{
			name: "props equality is not symmetric",
			law: L_PROPS,
			history: { constructed: "{ a: undefined } against { b: undefined }" },
			corrupt: (trace) =>
				corruptFirst<PairAnswer>(
					trace,
					"pair",
					(pair) => pair.props !== null,
					(pair) => ({ ...pair, props: pair.props === null ? null : { ...pair.props, qp: !pair.props.pq } }),
				),
		},
		{
			name: "props equality treats top-level -0 as 0",
			law: L_PROPS,
			history: { constructed: "top-level -0 against 0" },
			corrupt: (trace) =>
				corruptFirst<PairAnswer>(
					trace,
					"pair",
					(pair) => pair.props !== null,
					(pair) => ({ ...pair, props: { pq: true, qp: true, pp: true } }),
				),
		},
	],
});

oracleProperty({
	resolve: resolveRender,
	model: renderModel,
	reached: renderReached,
	driver: renderDriver,
	timeout: TIMEOUT_MS,
	owns: ["react/src/runtime.ts#__haeshMemo", "react/src/hooks.ts#useHaeshState"],
	id: "haesh-react-render-counts",
	law: {
		statement:
			"A component wrapped in __haeshMemo renders again exactly when its props change structurally (same own key set, each value Object.is-equal or two structurally equal objects). A useHaeshState setState, direct or through an updater, with a value structurally equal to the current state causes no extra render; a structurally different value causes one.",
		authority: "Approved by Martin Adamko, 2026-12-10.",
		limits:
			"For useHaeshState a render is a committed render, counted with a layout effect: React may call the component once more after an equal set and then bail out without a commit, and plain useState does the same. Memo renders are component calls. Top-level state values compare by Object.is, objects by structure. A component already wrapped in React memo is not generated. The updater is checked for the value it returns, not for the prev it receives. Keys are a, b and c, so key and ref are never props.",
	},
	histories: {
		arbitrary: renderArbitrary,
		states: [MEMO_EQUAL, MEMO_CHANGED, MEMO_UNHASHABLE, STATE_EQUAL, STATE_CHANGED, STATE_UPDATER],
		runs: ORACLE_RUNS,
		fixedSeeds: [20261209],
		constructed: renderConstructed,
		bases: 1,
	},
	check: checkRenders,
	calibrations: [
		{
			name: "the memo component renders on equal props",
			law: L_MEMO,
			history: { constructed: "equal fresh props and state, then a change" },
			corrupt: (trace) =>
				corruptFirst<{ step: number; renders: number }>(
					trace,
					"memo",
					(entry) => entry.step === 1,
					(entry) => ({ ...entry, renders: entry.renders + 1 }),
				),
		},
		{
			name: "an equal set commits",
			law: L_STATE,
			history: { constructed: "equal fresh props and state, then a change" },
			corrupt: (trace) =>
				corruptFirst<{ step: number; commits: number }>(
					trace,
					"state",
					(entry) => entry.step === 1,
					(entry) => ({ ...entry, commits: entry.commits + 1 }),
				),
		},
	],
});
