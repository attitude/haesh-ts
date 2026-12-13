import fc from "fast-check";

// Built from fc.record, fc.oneof, fc.array and primitive constants only, with
// no .map or .chain, so that the oracle framework can take back every
// constructed history.

/** A literal that Babel parses as a primitive literal node. */
export type Primitive = string | number | boolean | null;

/** Module-level bindings that every module declares; `p_` names are the ones the composition plugin renames. */
export type Binding = "p_local" | "p_list" | "p_label" | "props";

export interface LiteralExpr {
	kind: "literal";
	value: Primitive;
}

export interface IdentExpr {
	kind: "ident";
	name: Binding;
}

/** `props.label` or `props.count`. */
export interface MemberExpr {
	kind: "member";
	name: "label" | "count";
}

/** Printed in the key order a, b, c, so a canonical record never reorders keys. */
export interface ObjectExpr {
	kind: "object";
	entries: { a?: Expr; b?: Expr; c?: Expr };
}

export interface ArrayExpr {
	kind: "array";
	items: Array<Expr>;
}

export type Expr = LiteralExpr | IdentExpr | MemberExpr | ObjectExpr | ArrayExpr;

export interface ExpressionValue {
	kind: "expression";
	expr: Expr;
}

export interface StringValue {
	kind: "string";
	value: string;
}

export interface ShorthandValue {
	kind: "shorthand";
}

export type AttrValue = ExpressionValue | StringValue | ShorthandValue;

/** A named attribute: `data-<id>` on a host element, `<id>` on `Show`. `numberModule` assigns the id. */
export interface PropAttr {
	id: string;
	value: AttrValue;
}

/** Printed in this order: `{...p_local}`, the named props, `key={...}`, `ref={{ current: null }}`. */
export interface Attrs {
	spread: boolean;
	props: Array<PropAttr>;
	key: Expr | null;
	ref: boolean;
}

export interface TextChild {
	kind: "text";
}

export interface ValueChild {
	kind: "value";
	source: "props.label" | "props.count" | "p_label";
}

export interface HostElement {
	kind: "host";
	tag: "div" | "span" | "section";
	attrs: Attrs;
	children: Array<Child>;
}

/** `<Show>`, the module's component that prints its props as JSON. It never carries `ref`. */
export interface ShowElement {
	kind: "show";
	attrs: Attrs;
	children: Array<Child>;
}

export interface FragmentElement {
	kind: "fragment";
	children: Array<Child>;
}

export type Element = HostElement | ShowElement | FragmentElement;
export type Child = Element | TextChild | ValueChild;

export type HookCallee =
	| "useEffect"
	| "useLayoutEffect"
	| "useInsertionEffect"
	| "useMemo"
	| "useCallback"
	| "React.useMemo"
	| "React.useCallback"
	| "useCustom"
	| "other.useMemo"
	| "getHook()"
	| "hooks[0]";

export interface HoleDep {
	kind: "hole";
}

/** `...p_list`. */
export interface SpreadDep {
	kind: "spread";
}

/** `1n`. */
export interface BigIntDep {
	kind: "bigint";
}

/** `getHook()`. */
export interface CallDep {
	kind: "call";
}

/** `__haeshCanon(p_local)`: a call of whatever `__haeshCanon` names where the dependency array sits. */
export interface HelperCallDep {
	kind: "helperCall";
}

export type Dep = Expr | HoleDep | SpreadDep | BigIntDep | CallDep | HelperCallDep;

/** `id` is the hook call's position among the module's `use*` calls in source order; `numberModule` assigns it. */
export interface Hook {
	id: number;
	callee: HookCallee;
	deps: Array<Dep> | null;
}

/**
 * The directive prologue of a function body. `strictThenNoHaesh` is
 * `"use strict"; "use no haesh"`, which opts out like `noHaesh`.
 */
export type Directive = "none" | "noHaesh" | "strict" | "strictThenNoHaesh";

/** A binding of a helper's name inside an inner function to an identity function: a const, a function declaration, or a parameter the caller passes it to. */
export interface Shadow {
	name: "__haeshMemo" | "__haeshCanon";
	form: "const" | "param" | "function";
}

/** A function declared inside a component and called from its JSX; `nested` is a plain arrow inside it. */
export interface Inner {
	name: string;
	directive: Directive;
	shadow: Shadow | null;
	hooks: Array<Hook>;
	nested: Element | null;
	root: Element;
}

export interface BlockBody {
	kind: "block";
	directive: Directive;
	hooks: Array<Hook>;
	inner: Inner | null;
	root: Element;
}

export interface ExpressionBody {
	kind: "expression";
	root: Element;
}

/** `{ return props.count; }`. */
export interface NoJsxBody {
	kind: "noJsx";
}

export type Body = BlockBody | ExpressionBody | NoJsxBody;

/**
 * Module-level statements that name the component. `before` prints
 * `<name>.displayName = "<name> before";` and `const before<name> = [<name>];`
 * before the declaration when the name is hoisted (`function`,
 * `export-function`, a named default), else after it. `after` prints
 * `<name>.displayName = "<name> after";` and
 * `const element<name> = <<name> />;` after the declaration. `reassign`
 * prints `<name> = wrap(<name>);` after a hoisted declaration, and nothing
 * for other forms, whose name may be a `const`. The anonymous default has no
 * name, so it prints none of them.
 */
export interface Uses {
	before: boolean;
	after: boolean;
	reassign: boolean;
}

export type ArrowForm = "const-arrow" | "let-arrow" | "const-pair" | "export-const" | "memo-call";
export type FunctionForm = "function" | "const-function" | "export-function" | "wrap-call";

export interface ArrowComponent {
	name: string;
	form: ArrowForm;
	modifier: "plain" | "async";
	body: Body;
	uses: Uses;
}

export interface FunctionComponent {
	name: string;
	form: FunctionForm;
	modifier: "plain" | "async" | "generator";
	body: BlockBody | NoJsxBody;
	uses: Uses;
}

export type Component = ArrowComponent | FunctionComponent;

/** `export default function <name>(props)`; a null name is the anonymous default. */
export interface DefaultComponent {
	name: string | null;
	modifier: "plain" | "async" | "generator";
	body: BlockBody | NoJsxBody;
	uses: Uses;
}

export type FileDirective = "none" | "first" | "afterStrict";

/**
 * An import from "haesh-react/runtime" that the module already has.
 * `canonAlias`, `typeOnly` and `namespace` are shapes the plugin must not
 * merge its bare helpers into. `memoDefault`, `canonAsMemo` and `typeMemo`
 * bind the local name `__haeshMemo`, and `memoAsCanon` the local name
 * `__haeshCanon`, to something other than that helper.
 */
export type RuntimeImport =
	| "none"
	| "canon"
	| "canonMemo"
	| "canonAlias"
	| "typeOnly"
	| "namespace"
	| "default"
	| "memoDefault"
	| "canonAsMemo"
	| "typeMemo"
	| "memoAsCanon";

/**
 * A small JSX module. Every module also declares the fixed preamble and
 * `function Show`, and an identity `function __haeshCanon` when a dependency
 * of a plain component calls `__haeshCanon` and the runtime import does not
 * bind that name. Calls from async and generator components alone, which
 * never render, leave the name unbound.
 */
export interface JsxModule {
	fileDirective: FileDirective;
	runtimeImport: RuntimeImport;
	components: Array<Component>;
	defaultComponent: DefaultComponent | null;
}

export const RUNTIME_MODULE = "haesh-react/runtime";

function weighted<T>(...entries: Array<[T, number]>): fc.Arbitrary<T> {
	return fc.oneof(...entries.map(([value, weight]) => ({ weight, arbitrary: fc.constant(value) })));
}

const leafExpr: fc.Arbitrary<Expr> = fc.oneof(
	fc.record({ kind: fc.constant("literal" as const), value: fc.constantFrom<Primitive>("x", "y", "", 0, 1, 2.5, true, false, null) }),
	fc.record({ kind: fc.constant("ident" as const), name: fc.constantFrom<Binding>("p_local", "p_list", "p_label", "props") }),
	fc.record({ kind: fc.constant("member" as const), name: fc.constantFrom<MemberExpr["name"]>("label", "count") }),
);

function containers(inner: fc.Arbitrary<Expr>): fc.Arbitrary<Expr> {
	return fc.oneof(
		fc.record({ kind: fc.constant("object" as const), entries: fc.record({ a: inner, b: inner, c: inner }, { requiredKeys: [] }) }),
		fc.record({ kind: fc.constant("array" as const), items: fc.array(inner, { maxLength: 3 }) }),
	);
}

const expr1 = fc.oneof(leafExpr, containers(leafExpr));
const expr = fc.oneof({ weight: 2, arbitrary: leafExpr }, { weight: 3, arbitrary: containers(expr1) });

const attrValue: fc.Arbitrary<AttrValue> = fc.oneof(
	{ weight: 6, arbitrary: fc.record({ kind: fc.constant("expression" as const), expr }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("string" as const), value: fc.constantFrom("s", "") }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("shorthand" as const) }) },
);

function attrs(ref: fc.Arbitrary<boolean>): fc.Arbitrary<Attrs> {
	return fc.record({
		spread: fc.boolean(),
		props: fc.array(fc.record({ id: fc.constant(""), value: attrValue }), { maxLength: 8, size: "xsmall" }),
		key: fc.option(expr, { nil: null }),
		ref,
	});
}

const leafChild: fc.Arbitrary<Child> = fc.oneof(
	fc.record({ kind: fc.constant("text" as const) }),
	fc.record({ kind: fc.constant("value" as const), source: fc.constantFrom<ValueChild["source"]>("props.label", "props.count", "p_label") }),
);

function element(children: fc.Arbitrary<Array<Child>>): fc.Arbitrary<Element> {
	return fc.oneof(
		{
			weight: 2,
			arbitrary: fc.record({
				kind: fc.constant("host" as const),
				tag: fc.constantFrom<HostElement["tag"]>("div", "span", "section"),
				attrs: attrs(fc.boolean()),
				children,
			}),
		},
		{ weight: 2, arbitrary: fc.record({ kind: fc.constant("show" as const), attrs: attrs(fc.constant(false)), children }) },
		{ weight: 1, arbitrary: fc.record({ kind: fc.constant("fragment" as const), children }) },
	);
}

const element0 = element(fc.array(leafChild, { maxLength: 2 }));
const element1 = element(fc.array(fc.oneof(leafChild, element0), { maxLength: 3 }));

const dep: fc.Arbitrary<Dep> = fc.oneof(
	{ weight: 6, arbitrary: expr },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("hole" as const) }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("spread" as const) }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("bigint" as const) }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("call" as const) }) },
	{ weight: 1, arbitrary: fc.record({ kind: fc.constant("helperCall" as const) }) },
);

const hook: fc.Arbitrary<Hook> = fc.record({
	id: fc.constant(0),
	callee: weighted<HookCallee>(
		["useEffect", 4],
		["useLayoutEffect", 4],
		["useInsertionEffect", 4],
		["useMemo", 4],
		["useCallback", 4],
		["React.useMemo", 4],
		["React.useCallback", 4],
		["useCustom", 4],
		["other.useMemo", 4],
		["getHook()", 1],
		["hooks[0]", 1],
	),
	deps: fc.option(fc.array(dep, { maxLength: 4 }), { nil: null, freq: 5 }),
});

const directive = weighted<Directive>(["none", 40], ["noHaesh", 20], ["strict", 20], ["strictThenNoHaesh", 1]);

const inner: fc.Arbitrary<Inner> = fc.record({
	name: fc.constantFrom("inner", "Inner"),
	directive,
	shadow: fc.oneof(
		{ weight: 3, arbitrary: fc.constant(null) },
		{ weight: 1, arbitrary: fc.record({ name: fc.constantFrom<Shadow["name"]>("__haeshMemo", "__haeshCanon"), form: fc.constantFrom<Shadow["form"]>("const", "param", "function") }) },
	),
	hooks: fc.array(hook, { maxLength: 2 }),
	nested: fc.option(element0, { nil: null }),
	root: element1,
});

const blockBody: fc.Arbitrary<BlockBody> = fc.record({
	kind: fc.constant("block" as const),
	directive,
	hooks: fc.array(hook, { maxLength: 6, size: "xsmall" }),
	inner: fc.option(inner, { nil: null }),
	root: element1,
});

const expressionBody: fc.Arbitrary<ExpressionBody> = fc.record({ kind: fc.constant("expression" as const), root: element1 });
const noJsxBody: fc.Arbitrary<NoJsxBody> = fc.record({ kind: fc.constant("noJsx" as const) });
const componentName = weighted(["C", 3], ["helper", 1]);
const uses: fc.Arbitrary<Uses> = fc.record({ before: fc.boolean(), after: fc.boolean(), reassign: fc.boolean() });

const arrowComponent: fc.Arbitrary<Component> = fc.record({
	name: componentName,
	form: fc.constantFrom<ArrowForm>("const-arrow", "let-arrow", "const-pair", "export-const", "memo-call"),
	modifier: weighted<ArrowComponent["modifier"]>(["plain", 3], ["async", 1]),
	body: fc.oneof({ weight: 4, arbitrary: blockBody }, { weight: 2, arbitrary: expressionBody }, { weight: 1, arbitrary: noJsxBody }),
	uses,
});

const functionModifier = weighted<FunctionComponent["modifier"]>(["plain", 6], ["async", 1], ["generator", 1]);
const functionBody = fc.oneof({ weight: 5, arbitrary: blockBody }, { weight: 1, arbitrary: noJsxBody });

const functionComponent: fc.Arbitrary<Component> = fc.record({
	name: componentName,
	form: fc.constantFrom<FunctionForm>("function", "const-function", "export-function", "wrap-call"),
	modifier: functionModifier,
	body: functionBody,
	uses,
});

const defaultComponent: fc.Arbitrary<DefaultComponent> = fc.record({
	name: fc.constantFrom<string | null>(null, "CDefault", "helperDefault"),
	modifier: functionModifier,
	body: functionBody,
	uses,
});

export const jsxModule: fc.Arbitrary<JsxModule> = fc.record({
	fileDirective: weighted<FileDirective>(["none", 8], ["first", 1], ["afterStrict", 1]),
	runtimeImport: weighted<RuntimeImport>(["none", 40], ["canon", 4], ["canonMemo", 4], ["canonAlias", 1], ["typeOnly", 1], ["namespace", 1], ["default", 1], ["memoDefault", 1], ["canonAsMemo", 1], ["typeMemo", 1], ["memoAsCanon", 1]),
	components: fc.array(fc.oneof(arrowComponent, functionComponent), { minLength: 1, maxLength: 12, size: "xsmall" }),
	defaultComponent: fc.option(defaultComponent, { nil: null }),
});

const FUNCTION_FORMS: ReadonlyArray<Component["form"]> = ["function", "const-function", "export-function", "wrap-call"];

function isFunctionComponent(entry: Component): entry is FunctionComponent {
	return FUNCTION_FORMS.includes(entry.form);
}

/**
 * Gives every component its name (`C<i>` or `helper<i>`), every inner function
 * its name, every named attribute its id `p<n>`, and every hook its position
 * among the module's `use*` calls, in the order `renderModule` prints them.
 */
export function numberModule(module: JsxModule): JsxModule {
	let attrCount = 0;
	let hookCount = 0;
	const numberElement = (node: Element): Element => {
		const children = node.children.map((child) => (child.kind === "text" || child.kind === "value" ? child : numberElement(child)));
		if (node.kind === "fragment") return { ...node, children };
		const props = node.attrs.props.map((attr) => ({ ...attr, id: `p${attrCount++}` }));
		return { ...node, attrs: { ...node.attrs, props }, children };
	};
	const numberHooks = (hooks: Array<Hook>): Array<Hook> => hooks.map((entry) => ({ ...entry, id: hookCount++ }));
	const numberInner = (value: Inner, index: string): Inner => {
		const hooks = numberHooks(value.hooks);
		const nested = value.nested === null ? null : numberElement(value.nested);
		return { ...value, name: `${value.name}${index}`, hooks, nested, root: numberElement(value.root) };
	};
	const numberBlock = (body: BlockBody, index: string): BlockBody => {
		const hooks = numberHooks(body.hooks);
		const innerFn = body.inner === null ? null : numberInner(body.inner, index);
		return { ...body, hooks, inner: innerFn, root: numberElement(body.root) };
	};
	const numberBody = <T extends Body>(body: T, index: string): T => {
		if (body.kind === "block") return numberBlock(body, index) as T;
		if (body.kind === "expression") return { ...body, root: numberElement(body.root) };
		return body;
	};
	const components = module.components.map((entry, index): Component => {
		const name = `${entry.name}${index}`;
		if (isFunctionComponent(entry)) return { ...entry, name, body: numberBody(entry.body, String(index)) };
		return { ...entry, name, body: numberBody(entry.body, String(index)) };
	});
	const defaultEntry =
		module.defaultComponent === null ? null : { ...module.defaultComponent, body: numberBody(module.defaultComponent.body, "Default") };
	return { ...module, components, defaultComponent: defaultEntry };
}

// ------------------------------------------------------------------ printing

const BOUND_HOOKS: ReadonlyArray<HookCallee> = ["useMemo", "React.useMemo", "useCustom", "other.useMemo", "getHook()", "hooks[0]"];
const CALLBACK_HOOKS: ReadonlyArray<HookCallee> = ["useCallback", "React.useCallback"];

function printExpr(node: Expr): string {
	switch (node.kind) {
		case "literal":
			return typeof node.value === "string" ? JSON.stringify(node.value) : String(node.value);
		case "ident":
			return node.name;
		case "member":
			return `props.${node.name}`;
		case "object": {
			const entries = (["a", "b", "c"] as const).flatMap((key) => {
				const value = node.entries[key];
				return value === undefined ? [] : [`${key}: ${printExpr(value)}`];
			});
			return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
		}
		case "array":
			return `[${node.items.map(printExpr).join(", ")}]`;
	}
}

function printDep(entry: Dep): string {
	switch (entry.kind) {
		case "hole":
			return "";
		case "spread":
			return "...p_list";
		case "bigint":
			return "1n";
		case "call":
			return "getHook()";
		case "helperCall":
			return "__haeshCanon(p_local)";
		default:
			return printExpr(entry);
	}
}

function printDeps(deps: Array<Dep>): string {
	const parts = deps.map(printDep);
	const trailingHole = deps.length > 0 && deps[deps.length - 1].kind === "hole";
	return `[${parts.join(", ")}${trailingHole ? "," : ""}]`;
}

function printProp(attr: PropAttr, host: boolean): string {
	const name = host ? `data-${attr.id}` : attr.id;
	if (attr.value.kind === "shorthand") return name;
	if (attr.value.kind === "string") return `${name}=${JSON.stringify(attr.value.value)}`;
	return `${name}={${printExpr(attr.value.expr)}}`;
}

function printAttrs(value: Attrs, host: boolean): string {
	const parts = [
		...(value.spread ? ["{...p_local}"] : []),
		...value.props.map((attr) => printProp(attr, host)),
		...(value.key === null ? [] : [`key={${printExpr(value.key)}}`]),
		...(value.ref && host ? ["ref={{ current: null }}"] : []),
	];
	return parts.map((part) => ` ${part}`).join("");
}

function printChild(child: Child): string {
	if (child.kind === "text") return "t";
	if (child.kind === "value") return `{${child.source}}`;
	return printElement(child, []);
}

function printElement(node: Element, extra: ReadonlyArray<string>): string {
	const children = [...node.children.map(printChild), ...extra].join("");
	if (node.kind === "fragment") return `<>${children}</>`;
	const tag = node.kind === "host" ? node.tag : "Show";
	return `<${tag}${printAttrs(node.attrs, node.kind === "host")}>${children}</${tag}>`;
}

function printDirective(value: Directive): string {
	switch (value) {
		case "none":
			return "";
		case "noHaesh":
			return '"use no haesh";\n';
		case "strict":
			return '"use strict";\n';
		case "strictThenNoHaesh":
			return '"use strict";\n"use no haesh";\n';
	}
}

/** The hook call statement and the JSX child that shows its value, if any. */
function printHook(entry: Hook): { statement: string; child: string | null } {
	const deps = entry.deps === null ? "" : `, ${printDeps(entry.deps)}`;
	if (BOUND_HOOKS.includes(entry.callee)) {
		return {
			statement: `const h${entry.id} = ${entry.callee}(() => JSON.stringify([props.label, p_label])${deps});\n`,
			child: `{h${entry.id}}`,
		};
	}
	if (CALLBACK_HOOKS.includes(entry.callee)) {
		return { statement: `const h${entry.id} = ${entry.callee}(() => p_label${deps});\n`, child: `{h${entry.id}()}` };
	}
	return { statement: `${entry.callee}(() => undefined${deps});\n`, child: null };
}

function printHooks(hooks: ReadonlyArray<Hook>): { statements: string; children: Array<string> } {
	const printed = hooks.map(printHook);
	return {
		statements: printed.map((entry) => entry.statement).join(""),
		children: printed.flatMap((entry) => (entry.child === null ? [] : [entry.child])),
	};
}

function printShadow(value: Shadow | null): string {
	if (value?.form === "const") return `const ${value.name} = (value) => value;\n`;
	if (value?.form === "function") return `function ${value.name}(value) {\nreturn value;\n}\n`;
	return "";
}

function printInner(value: Inner): string {
	const hooks = printHooks(value.hooks);
	const nestedName = `nested${value.name}`;
	const nested = value.nested === null ? "" : `const ${nestedName} = () => ${printElement(value.nested, [])};\n`;
	const extra = [...hooks.children, ...(value.nested === null ? [] : [`{${nestedName}()}`])];
	const param = value.shadow?.form === "param" ? value.shadow.name : "";
	return `const ${value.name} = (${param}) => {\n${printDirective(value.directive)}${printShadow(value.shadow)}${hooks.statements}${nested}return ${printElement(value.root, extra)};\n};\n`;
}

function printBlock(body: BlockBody | NoJsxBody): string {
	if (body.kind === "noJsx") return "{\nreturn props.count;\n}";
	const hooks = printHooks(body.hooks);
	const innerText = body.inner === null ? "" : printInner(body.inner);
	const extra = [...hooks.children, ...(body.inner === null ? [] : [`{${body.inner.name}(${body.inner.shadow?.form === "param" ? "(value) => value" : ""})}`])];
	return `{\n${printDirective(body.directive)}${hooks.statements}${innerText}return ${printElement(body.root, extra)};\n}`;
}

function printArrow(entry: ArrowComponent): string {
	const prefix = entry.modifier === "async" ? "async " : "";
	const body = entry.body.kind === "expression" ? printElement(entry.body.root, []) : printBlock(entry.body);
	return `${prefix}(props) => ${body}`;
}

function printFunction(name: string | null, modifier: DefaultComponent["modifier"], body: BlockBody | NoJsxBody): string {
	const prefix = modifier === "async" ? "async " : "";
	const star = modifier === "generator" ? "*" : "";
	return `${prefix}function${star}${name === null ? " " : ` ${name}`}(props) ${printBlock(body)}`;
}

function printUses(name: string, value: Uses, hoisted: boolean): { before: string; after: string } {
	const before = value.before ? `${name}.displayName = "${name} before";\nconst before${name} = [${name}];\n` : "";
	const after = value.after ? `${name}.displayName = "${name} after";\nconst element${name} = <${name} />;\n` : "";
	const reassign = value.reassign ? `${name} = wrap(${name});\n` : "";
	return hoisted ? { before, after: `${reassign}${after}` } : { before: "", after: `${before}${after}` };
}

function printComponent(entry: Component, index: number): string {
	const hoisted = entry.form === "function" || entry.form === "export-function";
	const printedUses = printUses(entry.name, entry.uses, hoisted);
	return `${printedUses.before}${printDeclaration(entry, index)}${printedUses.after}`;
}

function printDefault(entry: DefaultComponent): string {
	const declaration = `export default ${printFunction(entry.name, entry.modifier, entry.body)}\n`;
	if (entry.name === null) return declaration;
	const printedUses = printUses(entry.name, entry.uses, true);
	return `${printedUses.before}${declaration}${printedUses.after}`;
}

function printDeclaration(entry: Component, index: number): string {
	switch (entry.form) {
		case "function":
			return `${printFunction(entry.name, entry.modifier, entry.body)}\n`;
		case "export-function":
			return `export ${printFunction(entry.name, entry.modifier, entry.body)}\n`;
		case "const-function":
			return `const ${entry.name} = ${printFunction(null, entry.modifier, entry.body)};\n`;
		case "wrap-call":
			return `const ${entry.name} = wrap(${printFunction(null, entry.modifier, entry.body)});\n`;
		case "const-arrow":
			return `const ${entry.name} = ${printArrow(entry)};\n`;
		case "let-arrow":
			return `let ${entry.name} = ${printArrow(entry)};\n`;
		case "const-pair":
			return `const x${index} = 0, ${entry.name} = ${printArrow(entry)};\n`;
		case "export-const":
			return `export const ${entry.name} = ${printArrow(entry)};\n`;
		case "memo-call":
			return `const ${entry.name} = memo(${printArrow(entry)});\n`;
	}
}

function printRuntimeImport(value: RuntimeImport): string {
	const source = JSON.stringify(RUNTIME_MODULE);
	switch (value) {
		case "none":
			return "";
		case "canon":
			return `import { __haeshCanon } from ${source};\n`;
		case "canonMemo":
			return `import { __haeshCanon, __haeshMemo } from ${source};\n`;
		case "canonAlias":
			return `import { __haeshCanon as canonAlias } from ${source};\n`;
		case "typeOnly":
			return `import type { Foo } from ${source};\n`;
		case "namespace":
			return `import * as R from ${source};\n`;
		case "default":
			return `import Runtime from ${source};\n`;
		case "memoDefault":
			return `import __haeshMemo from ${source};\n`;
		case "canonAsMemo":
			return `import { __haeshCanon as __haeshMemo } from ${source};\n`;
		case "typeMemo":
			return `import { type __haeshMemo } from ${source};\n`;
		case "memoAsCanon":
			return `import { __haeshMemo as __haeshCanon } from ${source};\n`;
	}
}

const PREAMBLE = `import React, { memo, useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo } from "react";
const p_local = { a: 1, b: "x" };
const p_list = [1, 2];
const p_label = "y";
let Empty;
export class Klass {}
const p_never = () => useMemo();
const getHook = () => useMemo;
const hooks = [useMemo];
function p_computed() {
const useMemo = "useMemo";
return React[useMemo](() => p_label, [p_list, { b: 1 }]);
}
const p_omit = (key, value) => (key === "children" ? undefined : value);
const wrap = (component) => component;
const other = { useMemo: (compute) => compute() };
function useCustom(compute) {
return compute();
}
function Show(props) {
return <pre>{JSON.stringify(props, p_omit)}{props.children}</pre>;
}
`;

/** Runtime imports that bind the local name `__haeshCanon`. */
export const BINDS_CANON: ReadonlyArray<RuntimeImport> = ["canon", "canonMemo", "memoAsCanon"];

/** The body of every component, the default export's included. */
export function moduleBodies(module: JsxModule): Array<Body> {
	return [...module.components.map((entry) => entry.body), ...(module.defaultComponent === null ? [] : [module.defaultComponent.body])];
}

function hooksOf(bodies: ReadonlyArray<Body>): Array<Hook> {
	return bodies.flatMap((body) => (body.kind === "block" ? [...body.hooks, ...(body.inner?.hooks ?? [])] : []));
}

function callsCanon(bodies: ReadonlyArray<Body>): boolean {
	return hooksOf(bodies).some((entry) => entry.deps?.some((element) => element.kind === "helperCall") === true);
}

/** Whether a dependency anywhere in the module calls `__haeshCanon`. */
export function moduleCallsCanon(module: JsxModule): boolean {
	return callsCanon(moduleBodies(module));
}

/** Whether the module declares its identity `function __haeshCanon`. */
export function declaresCanon(module: JsxModule): boolean {
	const plain = [...module.components, ...(module.defaultComponent === null ? [] : [module.defaultComponent])].filter((entry) => entry.modifier === "plain");
	return callsCanon(plain.map((entry) => entry.body)) && !BINDS_CANON.includes(module.runtimeImport);
}

/** The source text of a numbered module. Plain components that no form exports are exported by a closing `export { ... }`. */
export function renderModule(module: JsxModule): string {
	const fileDirective =
		module.fileDirective === "first" ? '"use no haesh";\n' : module.fileDirective === "afterStrict" ? '"use strict";\n"use no haesh";\n' : "";
	const components = module.components.map(printComponent).join("");
	const defaultText = module.defaultComponent === null ? "" : printDefault(module.defaultComponent);
	const exported = [
		"Show",
		...module.components
			.filter((entry) => entry.modifier === "plain" && entry.form !== "export-function" && entry.form !== "export-const")
			.map((entry) => entry.name),
	];
	const canonFunction = declaresCanon(module) ? "function __haeshCanon(value) {\nreturn value;\n}\n" : "";
	return `${fileDirective}${printRuntimeImport(module.runtimeImport)}${PREAMBLE}${canonFunction}${components}${defaultText}export { ${exported.join(", ")} };\n`;
}
