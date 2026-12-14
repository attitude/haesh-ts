import type { ReadonlyDeep } from "type-fest";
import type { ArrayValue, Haesh, ObjectValue } from "../src";

type Equal<A, B> = (<G>() => G extends A ? 1 : 2) extends <G>() => G extends B ? 1 : 2 ? true : false;
type Expect<T extends true> = T;

class Point {
	constructor(public x: number, public tags: string[]) {}
}

interface Callable {
	(value: number): string;
	meta: { list: number[] };
}

interface Overloaded {
	(value: number): string;
	(value: string): number;
	meta: { list: number[] };
}

type Leaf =
	| Function
	| (() => void)
	| Callable
	| Overloaded
	| typeof Point
	| Point
	| Date
	| RegExp
	| Map<string, number[]>
	| Set<number[]>
	| ReadonlyMap<string, { a: number[] }>;

declare const haesh: Haesh<Leaf>;
declare const defaultHaesh: Haesh;

type Input = Parameters<Haesh<Leaf>>[0];

function result<T extends Input>(value: T) {
	return haesh(value);
}

type Of<T> = T extends Input ? ReturnType<typeof result<T>> : never;

type Shapes = [
	{ a: number; b: string; c: bigint; d: boolean; e: null; f: undefined },
	{ a: { b: { c: number[] } } },
	{ a?: number[]; readonly b: string[] },
	{ [key: string]: number[] },
	{ [key: symbol]: { a: number[] } },
	{ a: number[] | null | undefined | { b: string[] } },
	{ a: any },
	number[],
	readonly number[],
	(number | string[])[],
	number[][],
	[],
	readonly [],
	[number, string[]],
	readonly [number, { a: number[] }],
	[number, string?],
	[number?, string[]?],
	[number, ...string[][]],
	[...number[], string[]],
	[number, ...string[], boolean[]],
	never[],
	null,
	undefined,
	{ a: number[] } | number[] | null,
	{ f: Function },
	{ f: () => void },
	{ f: Callable },
	{ f: Overloaded },
	{ f: typeof Point },
	{ p: Point },
	{ d: Date; r: RegExp },
	{ m: Map<string, number[]> },
	{ s: Set<number[]> },
	{ m: ReadonlyMap<string, { a: number[] }> },
	[Date, Map<string, number[]>, Set<number[]>],
	{ readonly a: readonly number[]; readonly b: { readonly c: readonly [number, string] } },
	ObjectValue<Leaf>,
	ArrayValue<Leaf>,
];

type ShapesReachHaesh = Expect<[Shapes[number]] extends [Input] ? true : false>;

type Matches = { [I in keyof Shapes]: Equal<Of<Shapes[I]>, ReadonlyDeep<Shapes[I]>> };

type AllShapesMatch = Expect<Equal<Matches[number], true>>;

type InputMatches = Expect<
	Equal<Input, null | undefined | ObjectValue<Leaf> | ArrayValue<Leaf> | ReadonlyDeep<ObjectValue<Leaf>> | ReadonlyDeep<ArrayValue<Leaf>>>
>;

declare const defaultInput: { a: number[]; f: () => number; g: Function };
const defaultResult = defaultHaesh(defaultInput);
type DefaultLeafMatches = Expect<Equal<typeof defaultResult, ReadonlyDeep<typeof defaultInput>>>;

declare const defaultObject: ObjectValue;
declare const defaultArray: ArrayValue;
const defaultObjectResult = defaultHaesh(defaultObject);
const defaultArrayResult = defaultHaesh(defaultArray);
type DefaultObjectValueMatches = Expect<Equal<typeof defaultObjectResult, ReadonlyDeep<ObjectValue>>>;
type DefaultArrayValueMatches = Expect<Equal<typeof defaultArrayResult, ReadonlyDeep<ArrayValue>>>;

type MutableArrayRejected = Expect<Equal<Equal<Of<number[]>, number[]>, false>>;
type NestedMutableArrayRejected = Expect<Equal<Equal<Of<{ a: number[] }>, { readonly a: number[] }>, false>>;
type MutablePropertyRejected = Expect<Equal<Equal<Of<{ a: number }>, { a: number }>, false>>;
type TupleAsArrayRejected = Expect<Equal<Equal<Of<[number, string]>, readonly (number | string)[]>, false>>;
type MutableMapRejected = Expect<Equal<Equal<Of<{ m: Map<string, number[]> }>, { readonly m: Map<string, number[]> }>, false>>;
type OtherShapeRejected = Expect<Equal<Equal<Of<{ a: number[] }>, ReadonlyDeep<{ a: string[] }>>, false>>;
