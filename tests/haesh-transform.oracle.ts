/*
This oracle owns the promises of babel-plugin-haesh, the JSX transform that
wraps top-level components in `__haeshMemo` and object or array literals in
`__haeshCanon`, and of the Vite adapter that runs it. It owns
`babel-plugin/src/index.ts#babelPluginHaesh` (the default export),
`vite-plugin/src/transform.ts#transform`, and the parser-neutral rules they
use: `transform-core/src/index.ts#isOptedOut`, `#isComponentName`,
`#isDepsHookCall` and `#isPrimitiveLiteral`.

```ts
transformSync(code, { plugins: [[haesh, { memo, canonicalizeJsxProps, canonicalizeHookDeps }]] })
// function App() { return <div style={{ a: 1 }} /> }
// → function App() { return <div style={__haeshCanon({ a: 1 })} /> }
//   App = __haeshMemo(App)
// const __haeshCanon = (v) => v; useMemo(f, [__haeshCanon(x)])
// → import { __haeshCanon as _haeshCanon }; useMemo(f, [_haeshCanon(__haeshCanon(x))])
transform(code, id, options) // → null when nothing was wrapped, else { code, map }
```

The laws, approved by Martin Adamko, 2026-12-10, each checked for all eight
combinations of `memo`, `canonicalizeJsxProps` and `canonicalizeHookDeps`:
idempotence: the plugin applied to its own output gives the code Babel prints
for that output without the plugin. Opt-out: a file with the `"use no haesh"`
file directive comes out as Babel prints it without the plugin, and inside a
function with a `"use no haesh"` directive in any position every JSX attribute
value and hook dependency array is printed as without the plugin. Modified flag:
`metadata.haeshModified` is true exactly when the output differs from the
same `transformSync` call without the plugin. Wrap sites: the plugin wraps
exactly the sites the model predicts from the module's structure, keeps a
dependency that already calls the runtime `__haeshCanon` import, and imports
each helper it used that no import binds, and the Vite
`transform` returns null exactly when the model predicts no site, and
otherwise the same sites. Same render: every exported component renders the
same static HTML before and after the transform. Composition: Babel with the
plugins [haesh, X] in one pass gives the code of haesh, then X, in two
passes, for a fixed plugin X that renames `p_<name>` identifiers to
`q_<name>`. Runtime import binding: the output parses as an ES module, adds no
call named like a helper import that resolves elsewhere, imports no local
name twice, declares every name the source declares and no other beside the
helper imports, and a second run changes nothing. The plugin never renames a
user binding: a helper takes its own name when the source neither binds nor
references that name in any scope, else an import of it that nothing
shadows, else a fresh name. A user `__haeshCanon(x)` is already canonical
only when `__haeshCanon` resolves to the runtime helper. Import merge (approved 2026-12-13): the plugin adds helpers to
an existing value import from the runtime module, and adds a declaration only
when the module has none it can extend.

A memoized component keeps its name. `function X` becomes `X = __haeshMemo(X)`,
so the export is a memo object with no name of its own, and React DevTools
shows the inner function's name `X`. A `displayName` set before the wrap sits
on the inner function and one set after sits on the memo, and either one
still wins. `const X = () => ...` becomes `const X = __haeshMemo(() => ...)`:
the arrow is now an anonymous argument, so without more the export shows
`Memo`. Name: for every exported component declared by a function
declaration, a named `export default function`, or a `const`, `let` or
`export const` whose initializer is an arrow or function expression, the
transformed module's export shows the name React DevTools reads (the memo's
`displayName`, else the inner function's `displayName` or `name`), and that
is the last `displayName` the module assigns, else the declared name.

The generator (tests/jsx-module.arbitrary.ts) builds a small module from a
fixed grammar: components in every top-level form the plugin handles or must
skip, JSX with literal, identifier, object and array attribute values, `key`,
`ref`, spread and valueless attributes, hook calls with dependency arrays
that mix primitives, bigint, identifiers, literals, a `getHook()` call, holes and spread, the directive
as file directive and as function directive, an inner function that
declares `__haeshMemo` or `__haeshCanon` as an identity const, parameter
default or function, a dependency `__haeshCanon(p_local)` (with a module
identity function of that name unless the runtime import binds it), an
existing runtime import
in ten shapes (three of them bind the local `__haeshMemo` to a default
import, to `__haeshCanon`, or to a type, and one binds `__haeshCanon` to
`__haeshMemo`), module-level uses of a component
name (a `displayName` assignment and a reference before a hoisted
declaration, a `displayName` assignment and a JSX element after any
declaration, a reassignment after a hoisted declaration), and each option set, omitted or not. Every module also has
`let Empty;`, `export class Klass {}`, a `useMemo()` call without
arguments and a `React[useMemo](...)` call; the model numbers only hook
calls with arguments. Hook callees `getHook()` and `hooks[0]` (rare) call
`useMemo` through a call or a computed member: the plugin leaves their
dependency arrays alone. Each component reads only its props and module
constants, so
it renders deterministically. The model reads that structure, not Babel, and
names each site by a unique attribute name, component name, or the hook
call's position among the module's `use*` calls.

Not generated: TypeScript syntax other than `import type`, class components
that render,
components below the top level other than inner helpers, negative numbers,
`undefined`, template literals, useImperativeHandle, or object keys in
another order than a, b, c (the runtime's one haesh instance keeps the
first-seen key order across histories). Render compares static server markup
only: effects, memo bail-outs and re-renders are not exercised.
*/
import fc from "fast-check";
import { parseSync, transformSync, traverse, types as t } from "@babel/core";
import type { NodePath, PluginItem, PluginObj } from "@babel/core";
import { transformSync as esbuildTransform } from "esbuild";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { differs, oracleProperty, oracleRuns, pass, violation } from "@tanstack/oracles";
import type { Observation, Verdict } from "@tanstack/oracles";
import babelPluginHaesh from "../babel-plugin/src/index.ts";
import { transform as viteTransform } from "../vite-plugin/src/transform.ts";
import * as runtime from "../react/src/runtime.ts";
import { BINDS_CANON, declaresCanon, jsxModule, moduleBodies, moduleCallsCanon, numberModule, renderModule } from "./jsx-module.arbitrary.ts";
import type {
	Attrs,
	Body,
	Child,
	Component,
	Dep,
	Directive,
	Element,
	Expr,
	HelperCallDep,
	Hook,
	HookCallee,
	Inner,
	JsxModule,
	ObjectExpr,
	PropAttr,
	RuntimeImport,
	Uses,
} from "./jsx-module.arbitrary.ts";

const ORACLE_RUNS = oracleRuns(15);
const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------- histories

/** Plugin options as passed: an omitted option takes its default from babel-plugin/README.md. */
interface Options {
	memo?: boolean;
	canonicalizeJsxProps?: boolean;
	canonicalizeHookDeps?: boolean;
}

const DEFAULT_OPTIONS: Required<Options> = { memo: false, canonicalizeJsxProps: false, canonicalizeHookDeps: false };

interface History {
	module: JsxModule;
	options: Options;
	id: "module.jsx" | "module.tsx";
	/** Keys in sorted order: a canonical record may not keep the order of React's props object. */
	props: { count: number; label: string };
}

/** The numbered module, its source, and the file name: `import type` needs the TypeScript parser. */
interface Plan extends History {
	source: string;
	effective: Required<Options>;
}

const arbitrary: fc.Arbitrary<History> = fc.record({
	module: jsxModule,
	options: fc.record({ memo: fc.boolean(), canonicalizeJsxProps: fc.boolean(), canonicalizeHookDeps: fc.boolean() }, { requiredKeys: [] }),
	id: fc.constantFrom<History["id"]>("module.jsx", "module.tsx"),
	props: fc.record({ count: fc.constantFrom(0, 2), label: fc.constantFrom("x", "y") }),
});

function resolve(history: History): Plan {
	const module = numberModule(history.module);
	const id = module.runtimeImport === "typeOnly" || module.runtimeImport === "typeMemo" ? "module.tsx" : history.id;
	return { ...history, module, id, source: renderModule(module), effective: { ...DEFAULT_OPTIONS, ...history.options } };
}

const ALL_ON: Options = { memo: true, canonicalizeJsxProps: true, canonicalizeHookDeps: true };
const ALL_OFF: Options = { memo: false, canonicalizeJsxProps: false, canonicalizeHookDeps: false };
const PROPS = { count: 2, label: "x" };

const lit = (value: string | number | boolean | null): Expr => ({ kind: "literal", value });
const ident = (name: "p_local" | "p_list" | "p_label" | "props"): Expr => ({ kind: "ident", name });
const obj = (entries: ObjectExpr["entries"]): Expr => ({ kind: "object", entries });
const arr = (...items: Array<Expr>): Expr => ({ kind: "array", items });
const prop = (expr: Expr): PropAttr => ({ id: "", value: { kind: "expression", expr } });
const attrsOf = (props: Array<PropAttr>, rest: Partial<Attrs> = {}): Attrs => ({ spread: false, props, key: null, ref: false, ...rest });
const host = (attrs: Attrs, children: Array<Child> = []): Element => ({ kind: "host", tag: "div", attrs, children });
const show = (attrs: Attrs, children: Array<Child> = []): Element => ({ kind: "show", attrs, children });
const hookOf = (callee: HookCallee, deps: Array<Dep> | null): Hook => ({ id: 0, callee, deps });
const block = (root: Element, rest: { directive?: Directive; hooks?: Array<Hook>; inner?: Inner | null } = {}): Extract<Body, { kind: "block" }> => ({
	kind: "block",
	directive: rest.directive ?? "none",
	hooks: rest.hooks ?? [],
	inner: rest.inner ?? null,
	root,
});
const innerOf = (root: Element, rest: Partial<Inner> = {}): Inner => ({ name: "inner", directive: "none", shadow: null, hooks: [], nested: null, root, ...rest });
const CALLS_CANON: HelperCallDep = { kind: "helperCall" };

const NO_USES: Uses = { before: false, after: false, reassign: false };
const EVERY_USE: Uses = { before: true, after: true, reassign: true };
const BEFORE_ONLY: Uses = { before: true, after: false, reassign: false };

const EVERY_FORM_COMPONENTS: Array<Component> = [
	{
		name: "C",
		form: "function",
		modifier: "plain", uses: NO_USES,
		body: block(
			host(
				attrsOf(
					[
						prop(obj({ a: lit(1) })),
						prop(arr(ident("p_label"))),
						{ id: "", value: { kind: "string", value: "s" } },
						{ id: "", value: { kind: "shorthand" } },
						prop(ident("p_local")),
					],
					{ spread: true, key: obj({ a: lit(1) }), ref: true },
				),
				[show(attrsOf([prop(obj({ b: { kind: "member", name: "count" } }))]), [{ kind: "text" }]), { kind: "value", source: "props.label" }],
			),
			{
				hooks: [
					hookOf("useMemo", [ident("p_local"), lit(1), obj({ a: lit(1) }), { kind: "hole" }]),
					hookOf("React.useCallback", [{ kind: "member", name: "label" }]),
					hookOf("useEffect", [{ kind: "spread" }, ident("p_list")]),
					hookOf("useCustom", [ident("p_local")]),
					hookOf("other.useMemo", [ident("p_local")]),
					hookOf("React.useMemo", null),
				],
				inner: innerOf(show(attrsOf([prop(arr(lit(1), lit(0)))])), {
					directive: "noHaesh",
					hooks: [hookOf("useMemo", [ident("p_local")])],
					nested: host(attrsOf([prop(obj({ c: lit("x") }))])),
				}),
			},
		),
	},
	{ name: "C", form: "const-arrow", modifier: "plain", uses: NO_USES, body: { kind: "expression", root: show(attrsOf([prop(arr(lit(1), lit(0)))])) } },
	{
		name: "C",
		form: "const-pair",
		modifier: "plain", uses: NO_USES,
		body: block(show(attrsOf([prop(obj({ a: ident("p_list") }))])), {
			directive: "strict",
			hooks: [hookOf("getHook()", [ident("p_label"), obj({ b: lit(1) })]), hookOf("hooks[0]", [ident("p_label"), obj({ b: lit(1) })])],
			inner: innerOf(host(attrsOf([prop(arr())])), { name: "Inner", hooks: [hookOf("useLayoutEffect", [ident("p_local")])] }),
		}),
	},
	{ name: "helper", form: "function", modifier: "plain", uses: NO_USES, body: block(show(attrsOf([prop(obj({ a: lit(0) }))]))) },
	{ name: "C", form: "export-function", modifier: "async", uses: NO_USES, body: block(host(attrsOf([prop(obj({}))]))) },
	{ name: "C", form: "memo-call", modifier: "plain", uses: NO_USES, body: block(show(attrsOf([prop(arr(lit(2.5)))]))) },
	{ name: "C", form: "wrap-call", modifier: "plain", uses: NO_USES, body: block(show(attrsOf([prop(obj({ b: lit(true) }))]))) },
	{ name: "C", form: "export-const", modifier: "plain", uses: NO_USES, body: { kind: "noJsx" } },
	{
		name: "C",
		form: "let-arrow",
		modifier: "plain", uses: NO_USES,
		body: block(show(attrsOf([prop(obj({ a: lit(false) }))])), { directive: "noHaesh", hooks: [hookOf("useMemo", [ident("p_local")])] }),
	},
	{ name: "C", form: "const-function", modifier: "generator", uses: NO_USES, body: block(host(attrsOf([prop(arr())]))) },
	{ name: "C", form: "export-const", modifier: "plain", uses: NO_USES, body: block(show(attrsOf([prop(obj({ c: lit(null) }))]))) },
];

const EVERY_FORM_MODULE: JsxModule = {
	fileDirective: "none",
	runtimeImport: "none",
	components: EVERY_FORM_COMPONENTS,
	defaultComponent: {
		name: null,
		modifier: "plain", uses: NO_USES,
		body: block(show(attrsOf([prop(arr(ident("p_label")))])), { hooks: [hookOf("useInsertionEffect", [ident("p_local")])] }),
	},
};

/** One component that needs both helpers under memo and canonicalizeJsxProps. */
function oneComponent(runtimeImport: RuntimeImport, body: Extract<Body, { kind: "block" }>): JsxModule {
	return { fileDirective: "none", runtimeImport, components: [{ name: "C", form: "function", modifier: "plain", uses: NO_USES, body }], defaultComponent: null };
}

const OBJECT_PROP = block(host(attrsOf([prop(obj({ a: lit(1) }))])));
const OMITTED: Options = {};
const MEMO_AND_CANON: Options = { ...ALL_OFF, memo: true, canonicalizeJsxProps: true };

const HOISTED_USES: JsxModule = {
	fileDirective: "none",
	runtimeImport: "none",
	components: [
		{ name: "C", form: "function", modifier: "plain", uses: EVERY_USE, body: OBJECT_PROP },
		{ name: "C", form: "export-function", modifier: "plain", uses: EVERY_USE, body: OBJECT_PROP },
		{ name: "C", form: "const-arrow", modifier: "plain", uses: EVERY_USE, body: OBJECT_PROP },
	],
	defaultComponent: null,
};
const DEFAULT_USES: JsxModule = {
	fileDirective: "none",
	runtimeImport: "none",
	components: [{ name: "C", form: "const-arrow", modifier: "plain", uses: NO_USES, body: OBJECT_PROP }],
	defaultComponent: { name: "CDefault", modifier: "plain", uses: EVERY_USE, body: OBJECT_PROP },
};

const MEMO_SITE = "memo site";
const PROP_SITE = "jsx prop site";
const DEP_SITE = "hook dep site";
const FILE_DIRECTIVE = "file directive";
const FUNCTION_DIRECTIVE = "function directive";
const NO_SITE = "no site";
const EXISTING_IMPORT = "existing runtime import";
const USE_BEFORE = "module-level use before a hoisted declaration";
const USE_AFTER = "module-level use after a declaration";
const NAME_BEFORE = "displayName set only before a hoisted declaration";
const NAME_TAKEN = "an existing import binds the name of a helper the module uses to something else";
const CONST_NAMED = "a wrapped const or let component with no displayName";
const CONST_RENAMED = "a wrapped const or let component with a displayName";
const SHADOWED = "a canon site inside an inner function that declares the name __haeshCanon";
const ADDED_IMPORT = "the plugin adds a helper to a module whose runtime imports cannot take it";
const FRESH_NAME = "the plugin imports a helper under a fresh name";
const USER_CALL = "a dependency calls a __haeshCanon that is not the runtime helper";
const KEPT_CALL = "a dependency already calls the runtime __haeshCanon";
const OPT_OUT_SHADOW = "a function with the directive declares a helper name";
const UNBOUND_CALL = "a dependency calls __haeshCanon and the module does not bind that name";
const STATES = [
	MEMO_SITE, PROP_SITE, DEP_SITE, FILE_DIRECTIVE, FUNCTION_DIRECTIVE, NO_SITE, EXISTING_IMPORT, USE_BEFORE, USE_AFTER, NAME_BEFORE, NAME_TAKEN, CONST_NAMED, CONST_RENAMED,
	SHADOWED, ADDED_IMPORT, FRESH_NAME, USER_CALL, KEPT_CALL, OPT_OUT_SHADOW, UNBOUND_CALL,
];

function built(module: JsxModule, options: Options) {
	return (generated: History): History => ({ module, options, id: generated.id, props: PROPS });
}

const constructed = [
	{ name: "every form, all options on", enters: [MEMO_SITE, PROP_SITE, DEP_SITE, FUNCTION_DIRECTIVE, CONST_NAMED], build: built(EVERY_FORM_MODULE, ALL_ON) },
	{
		name: "every form under the file directive, all options on",
		enters: [FILE_DIRECTIVE, FUNCTION_DIRECTIVE, NO_SITE],
		build: built({ ...EVERY_FORM_MODULE, fileDirective: "first" }, ALL_ON),
	},
	{ name: "every form, all options off", enters: [FUNCTION_DIRECTIVE, NO_SITE], build: built(EVERY_FORM_MODULE, ALL_OFF) },
	{ name: "every form, all options omitted", enters: [FUNCTION_DIRECTIVE, NO_SITE], build: built(EVERY_FORM_MODULE, OMITTED) },
	{
		name: "existing import { __haeshCanon }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, EXISTING_IMPORT],
		build: built(oneComponent("canon", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import { __haeshCanon as canonAlias }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, EXISTING_IMPORT],
		build: built(oneComponent("canonAlias", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import type { Foo }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, ADDED_IMPORT],
		build: built(oneComponent("typeOnly", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import * as R, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, ADDED_IMPORT],
		build: built(oneComponent("namespace", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "one useMemo dependency, canonicalizeHookDeps",
		enters: [DEP_SITE],
		build: built(oneComponent("none", block(host(attrsOf([])), { hooks: [hookOf("useMemo", [ident("p_local")])] })), {
			...ALL_OFF,
			canonicalizeHookDeps: true,
		}),
	},
	{
		name: '"use strict"; "use no haesh" over an object prop, all options on',
		enters: [FUNCTION_DIRECTIVE, MEMO_SITE],
		build: built(oneComponent("none", { ...OBJECT_PROP, directive: "strictThenNoHaesh" }), ALL_ON),
	},
	{
		name: "opted-out function declarations and default export, all options on",
		enters: [FUNCTION_DIRECTIVE, MEMO_SITE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "function", modifier: "plain", uses: NO_USES, body: { ...OBJECT_PROP, directive: "noHaesh" } },
					{ name: "C", form: "export-function", modifier: "plain", uses: NO_USES, body: { ...OBJECT_PROP, directive: "noHaesh" } },
				],
				defaultComponent: { name: null, modifier: "plain", uses: NO_USES, body: { ...OBJECT_PROP, directive: "noHaesh" } },
			},
			ALL_ON,
		),
	},
	{
		name: "function declarations and default export without JSX, all options on",
		enters: [MEMO_SITE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "function", modifier: "plain", uses: NO_USES, body: { kind: "noJsx" } },
					{ name: "C", form: "export-function", modifier: "plain", uses: NO_USES, body: { kind: "noJsx" } },
				],
				defaultComponent: { name: null, modifier: "plain", uses: NO_USES, body: { kind: "noJsx" } },
			},
			ALL_ON,
		),
	},
	{
		name: "module-level uses of function, exported and const components, memo on",
		enters: [MEMO_SITE, USE_BEFORE, USE_AFTER, CONST_RENAMED],
		build: built(HOISTED_USES, { ...ALL_OFF, memo: true }),
	},
	{
		name: "displayName before hoisted declarations only, memo on",
		enters: [MEMO_SITE, USE_BEFORE, NAME_BEFORE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "function", modifier: "plain", uses: BEFORE_ONLY, body: OBJECT_PROP },
					{ name: "C", form: "export-function", modifier: "plain", uses: BEFORE_ONLY, body: OBJECT_PROP },
				],
				defaultComponent: { name: "CDefault", modifier: "plain", uses: BEFORE_ONLY, body: OBJECT_PROP },
			},
			{ ...ALL_OFF, memo: true },
		),
	},
	{
		name: "module-level uses of the named default export, memo on",
		enters: [MEMO_SITE, USE_BEFORE, USE_AFTER],
		build: built(DEFAULT_USES, { ...ALL_OFF, memo: true }),
	},
	{
		name: "fragment root and async default export, all options on",
		enters: [MEMO_SITE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [{ name: "C", form: "function", modifier: "plain", uses: NO_USES, body: block({ kind: "fragment", children: [host(attrsOf([]))] }) }],
				defaultComponent: { name: null, modifier: "async", uses: NO_USES, body: block(host(attrsOf([]))) },
			},
			ALL_ON,
		),
	},
	{
		name: "useMemo over every dependency kind, canonicalizeHookDeps",
		enters: [DEP_SITE],
		build: built(
			oneComponent(
				"none",
				block(host(attrsOf([])), {
					hooks: [hookOf("useMemo", [lit("x"), lit(true), lit(null), { kind: "bigint" }]), hookOf("useMemo", [{ kind: "call" }, lit(0), ident("p_local")])],
				}),
			),
			{ ...ALL_OFF, canonicalizeHookDeps: true },
		),
	},
	{
		name: "existing import { __haeshCanon, __haeshMemo }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, EXISTING_IMPORT],
		build: built(oneComponent("canonMemo", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import Runtime, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE],
		build: built(oneComponent("default", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import __haeshMemo (default), memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, NAME_TAKEN],
		build: built(oneComponent("memoDefault", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import { __haeshCanon as __haeshMemo }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, EXISTING_IMPORT, NAME_TAKEN],
		build: built(oneComponent("canonAsMemo", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import { type __haeshMemo }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, NAME_TAKEN],
		build: built(oneComponent("typeMemo", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "existing import { __haeshMemo as __haeshCanon }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE, EXISTING_IMPORT, NAME_TAKEN],
		build: built(oneComponent("memoAsCanon", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "let arrow and const function expression components, memo on",
		enters: [MEMO_SITE, CONST_NAMED, CONST_RENAMED],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "let-arrow", modifier: "plain", uses: NO_USES, body: OBJECT_PROP },
					{ name: "C", form: "const-function", modifier: "plain", uses: BEFORE_ONLY, body: OBJECT_PROP },
				],
				defaultComponent: null,
			},
			{ ...ALL_OFF, memo: true },
		),
	},
	{
		name: "inner functions that declare the helper names, existing import { __haeshMemo as __haeshCanon }, all options on",
		enters: [MEMO_SITE, PROP_SITE, DEP_SITE, EXISTING_IMPORT, NAME_TAKEN, SHADOWED, FRESH_NAME, USER_CALL],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "memoAsCanon",
				components: (["const", "param", "function"] as const).flatMap((form) =>
					(["__haeshCanon", "__haeshMemo"] as const).map(
						(name): Component => ({
							name: "C",
							form: "function",
							modifier: "plain",
							uses: NO_USES,
							body: block(host(attrsOf([])), {
								hooks: [hookOf("useMemo", [CALLS_CANON])],
								inner: innerOf(host(attrsOf([prop(obj({ a: lit(1) }))])), {
									shadow: { name, form },
									hooks: [hookOf("useMemo", [ident("p_local"), CALLS_CANON])],
									nested: host(attrsOf([prop(arr(lit(1)))])),
								}),
							}),
						}),
					),
				),
				defaultComponent: null,
			},
			ALL_ON,
		),
	},
	{
		name: "existing import { __haeshCanon } that an inner const shadows, dependencies that call __haeshCanon, an opted-out inner function, all options on",
		enters: [MEMO_SITE, PROP_SITE, DEP_SITE, EXISTING_IMPORT, FUNCTION_DIRECTIVE, SHADOWED, FRESH_NAME, USER_CALL, KEPT_CALL, OPT_OUT_SHADOW],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "canon",
				components: [
					{
						name: "C",
						form: "function",
						modifier: "plain",
						uses: NO_USES,
						body: block(host(attrsOf([prop(obj({ b: lit(1) }))])), {
							hooks: [hookOf("useMemo", [ident("p_local"), CALLS_CANON])],
							inner: innerOf(host(attrsOf([prop(obj({ a: lit(1) }))])), {
								shadow: { name: "__haeshCanon", form: "const" },
								hooks: [hookOf("useCallback", [CALLS_CANON])],
							}),
						}),
					},
					{
						name: "C",
						form: "const-arrow",
						modifier: "plain",
						uses: NO_USES,
						body: block(host(attrsOf([])), {
							inner: innerOf(host(attrsOf([prop(arr(lit(1)))])), { directive: "noHaesh", shadow: { name: "__haeshMemo", form: "function" } }),
						}),
					},
				],
				defaultComponent: null,
			},
			ALL_ON,
		),
	},
	{
		name: "a module function __haeshCanon that dependencies call, an opted-out inner function that shadows it, all options on",
		enters: [MEMO_SITE, PROP_SITE, DEP_SITE, FUNCTION_DIRECTIVE, FRESH_NAME, USER_CALL, OPT_OUT_SHADOW],
		build: built(
			oneComponent(
				"none",
				block(host(attrsOf([prop(obj({ b: lit(1) }))])), {
					hooks: [hookOf("useMemo", [ident("p_local"), CALLS_CANON])],
					inner: innerOf(host(attrsOf([prop(obj({ a: lit(1) }))])), {
						directive: "noHaesh",
						shadow: { name: "__haeshCanon", form: "param" },
						hooks: [hookOf("useMemo", [CALLS_CANON])],
					}),
				}),
			),
			ALL_ON,
		),
	},
	{
		name: "an async component whose dependency calls an unbound __haeshCanon, all options on",
		enters: [MEMO_SITE, DEP_SITE, FRESH_NAME, USER_CALL, UNBOUND_CALL],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "const-arrow", modifier: "async", uses: NO_USES, body: block(host(attrsOf([])), { hooks: [hookOf("useEffect", [CALLS_CANON])] }) },
					{ name: "C", form: "function", modifier: "plain", uses: NO_USES, body: block(host(attrsOf([]))) },
				],
				defaultComponent: null,
			},
			ALL_ON,
		),
	},
];

const EVERY_FORM =constructed[0].name;
const UNDER_FILE_DIRECTIVE = constructed[1].name;
const OPTIONS_OFF = constructed[2].name;
const EXISTING_CANON = constructed[4].name;
const HOISTED = constructed[12].name;
const LET_AND_FUNCTION = constructed[23].name;
const SHADOWS = constructed[24].name;
const SHADOWED_IMPORT = constructed[25].name;
const OPTED_OUT_SHADOW = constructed[26].name;

const histories = {
	arbitrary,
	states: STATES,
	runs: ORACLE_RUNS,
	fixedSeeds: [20261209],
	constructed,
	bases: 1,
};

// ---------------------------------------------------------------- model

interface Sites {
	memo: Array<string>;
	attrs: Array<string>;
	deps: Array<string>;
	imports: Array<string>;
	canonTotal: number;
}

/** The name React DevTools shows for one export. */
interface Shown {
	name: string;
	shown: string | null;
}

interface Expected {
	sites: Sites;
	/** Exports declared by a function declaration, a named default export, or a const or let with a function initializer, sorted by export name. */
	names: Array<Shown>;
	/** Functions with a "use no haesh" directive in any position. */
	optOutFunctions: number;
	renderable: Array<string>;
	/** Canon sites inside an inner function that declares the name __haeshCanon. */
	shadowedCanon: number;
	/** Import declarations from the runtime module in the output. */
	runtimeDeclarations: number;
	/** Memo and canon calls the plugin adds. */
	wrapped: number;
	/** The helpers the plugin adds a call of. */
	used: Array<string>;
	/** Dependencies `__haeshCanon(p_local)` the plugin wraps, and the ones it keeps because they call the runtime helper. */
	userCalls: number;
	keptCalls: number;
}

const BOUND_FORMS = new Set(["const-arrow", "let-arrow", "const-pair", "const-function", "export-const"]);
const WRAPPED_FORMS = new Set(["function", "export-function", ...BOUND_FORMS]);
const DEP_HOOKS = new Set<HookCallee>([
	"useEffect",
	"useLayoutEffect",
	"useInsertionEffect",
	"useMemo",
	"useCallback",
	"React.useMemo",
	"React.useCallback",
]);
interface HelperImport {
	imported: string;
	local: string;
}

/** The value imports of a helper that a module already has. */
const EXISTING_HELPERS: Record<RuntimeImport, Array<HelperImport>> = {
	none: [],
	canon: [{ imported: "__haeshCanon", local: "__haeshCanon" }],
	canonMemo: [
		{ imported: "__haeshCanon", local: "__haeshCanon" },
		{ imported: "__haeshMemo", local: "__haeshMemo" },
	],
	canonAlias: [{ imported: "__haeshCanon", local: "canonAlias" }],
	typeOnly: [],
	namespace: [],
	default: [],
	memoDefault: [],
	canonAsMemo: [{ imported: "__haeshCanon", local: "__haeshMemo" }],
	typeMemo: [],
	memoAsCanon: [{ imported: "__haeshMemo", local: "__haeshCanon" }],
};

/** Shapes with a value import declaration from the runtime module that can take a named specifier. */
const MERGEABLE = new Set<RuntimeImport>(["canon", "canonMemo", "canonAlias", "default", "memoDefault", "canonAsMemo", "typeMemo", "memoAsCanon"]);

/** The helper whose local name the import binds to something other than that helper. */
const TAKEN_HELPER: Record<RuntimeImport, string | null> = {
	none: null,
	canon: null,
	canonMemo: null,
	canonAlias: null,
	typeOnly: null,
	namespace: null,
	default: null,
	memoDefault: "__haeshMemo",
	canonAsMemo: "__haeshMemo",
	typeMemo: "__haeshMemo",
	memoAsCanon: "__haeshCanon",
};

/** The site observation's stand-in for a local name the plugin chose: the source does not contain it. */
const FRESH = "<fresh>";

function optsOut(directive: Directive): boolean {
	return directive === "noHaesh" || directive === "strictThenNoHaesh";
}

function isUpper(name: string): boolean {
	return /^[A-Z]/.test(name);
}

/** Show, every plain named component, and "default" for a plain default export. */
function renderableNames(module: JsxModule): Array<string> {
	return [
		"Show",
		...module.components.filter((entry) => entry.modifier === "plain").map((entry) => entry.name),
		...(module.defaultComponent?.modifier === "plain" ? ["default"] : []),
	];
}

/** The last `displayName` the module assigns (`after` prints after `before`), else the declared name. */
function shownName(name: string, uses: Uses): string {
	if (uses.after) return `${name} after`;
	if (uses.before) return `${name} before`;
	return name;
}

/** Show, every plain component of a form the plugin wraps, and "default" for a plain named default export. */
function namedExports(module: JsxModule): Array<Shown> {
	const declared = module.components.filter((entry) => entry.modifier === "plain" && WRAPPED_FORMS.has(entry.form));
	const fallback = module.defaultComponent;
	return [
		{ name: "Show", shown: "Show" },
		...declared.map((entry) => ({ name: entry.name, shown: shownName(entry.name, entry.uses) })),
		...(fallback !== null && fallback.name !== null && fallback.modifier === "plain" ? [{ name: "default", shown: shownName(fallback.name, fallback.uses) }] : []),
	].sort((a, b) => a.name.localeCompare(b.name));
}

function model(plan: Plan): Expected {
	const { module, effective: options } = plan;
	const enabled = module.fileDirective === "none";
	const memo: Array<string> = [];
	const attrs: Array<string> = [];
	const deps: Array<string> = [];
	const nested: Array<string> = [];
	let optOutFunctions = 0;
	let shadowedCanon = 0;
	let userCalls = 0;
	let keptCalls = 0;
	/** What `__haeshCanon` names at module level: the helper the runtime import binds to it, else the module's identity function. */
	const moduleCanon = EXISTING_HELPERS[module.runtimeImport].find(({ local }) => local === "__haeshCanon")?.imported ?? null;

	const visitElement = (node: Element, off: boolean): void => {
		if (node.kind !== "fragment") {
			for (const attr of node.attrs.props) {
				if (attr.value.kind !== "expression") continue;
				const literal = attr.value.expr.kind === "object" || attr.value.expr.kind === "array";
				if (!literal || off || !enabled || !options.canonicalizeJsxProps) continue;
				attrs.push(attr.id);
			}
		}
		for (const child of node.children) if (child.kind !== "text" && child.kind !== "value") visitElement(child, off);
	};
	const visitHooks = (hooks: ReadonlyArray<Hook>, off: boolean, canon: string | null): void => {
		for (const entry of hooks) {
			entry.deps?.forEach((element, index) => {
				if (element.kind !== "helperCall") return;
				if (canon === "__haeshMemo") nested.push("nested");
				if (canon !== "__haeshCanon") return;
				keptCalls++;
				deps.push(`h${entry.id}[${index}]`);
			});
			if (off || !enabled || !options.canonicalizeHookDeps || !DEP_HOOKS.has(entry.callee) || entry.deps === null) continue;
			if (entry.deps.some((element) => element.kind === "spread")) continue;
			entry.deps.forEach((element, index) => {
				if (element.kind === "literal" || element.kind === "bigint" || element.kind === "hole") return;
				if (element.kind === "helperCall" && canon === "__haeshCanon") return;
				if (element.kind === "helperCall") userCalls++;
				deps.push(`h${entry.id}[${index}]`);
			});
		}
	};
	const visitBody = (body: Body): void => {
		if (body.kind === "noJsx") return;
		if (body.kind === "expression") return visitElement(body.root, false);
		const off = optsOut(body.directive);
		if (off) optOutFunctions++;
		visitHooks(body.hooks, off, moduleCanon);
		if (body.inner !== null) {
			if (optsOut(body.inner.directive)) optOutFunctions++;
			const innerOff = off || optsOut(body.inner.directive);
			const before = attrs.length + deps.length;
			visitHooks(body.inner.hooks, innerOff, body.inner.shadow?.name === "__haeshCanon" ? null : moduleCanon);
			if (body.inner.nested !== null) visitElement(body.inner.nested, innerOff);
			visitElement(body.inner.root, innerOff);
			if (body.inner.shadow?.name === "__haeshCanon") shadowedCanon += attrs.length + deps.length - before;
		}
		visitElement(body.root, off);
	};

	if (enabled && options.memo) {
		memo.push("Show");
		for (const entry of module.components) {
			const optOut = entry.body.kind === "block" && optsOut(entry.body.directive);
			if (isUpper(entry.name) && WRAPPED_FORMS.has(entry.form) && entry.modifier === "plain" && entry.body.kind !== "noJsx" && !optOut) {
				memo.push(entry.name);
			}
		}
		const fallback = module.defaultComponent;
		if (
			fallback !== null &&
			(fallback.name === null || isUpper(fallback.name)) &&
			fallback.modifier === "plain" &&
			fallback.body.kind === "block" &&
			!optsOut(fallback.body.directive)
		) {
			memo.push("default");
		}
	}
	for (const entry of module.components) visitBody(entry.body);
	if (module.defaultComponent !== null) visitBody(module.defaultComponent.body);

	const canonWrapped = attrs.length + deps.length - keptCalls;
	const used = [...(memo.length > 0 ? ["__haeshMemo"] : []), ...(canonWrapped > 0 ? ["__haeshCanon"] : [])];
	const existing = EXISTING_HELPERS[module.runtimeImport];
	const shadows: Array<string> = moduleBodies(module).flatMap((body) => (body.kind === "block" && body.inner?.shadow != null ? [body.inner.shadow.name] : []));
	const bound = (name: string): boolean =>
		existing.some(({ local }) => local === name) || TAKEN_HELPER[module.runtimeImport] === name || shadows.includes(name) || (name === "__haeshCanon" && moduleCallsCanon(module));
	const added = used.flatMap((helper) => {
		if (!bound(helper)) return [helper];
		return existing.some(({ imported, local }) => imported === helper && !shadows.includes(local)) ? [] : [`${helper} as ${FRESH}`];
	});
	const imports = [...existing.map(({ imported, local }) => (imported === local ? imported : `${imported} as ${local}`)), ...added];
	return {
		sites: { memo: [...memo, ...nested].sort(), attrs: attrs.sort(), deps: deps.sort(), imports: imports.sort(), canonTotal: attrs.length + deps.length },
		names: namedExports(module),
		optOutFunctions,
		renderable: renderableNames(module),
		shadowedCanon,
		runtimeDeclarations: (module.runtimeImport === "none" ? 0 : 1) + (added.length > 0 && !MERGEABLE.has(module.runtimeImport) ? 1 : 0),
		wrapped: memo.length + canonWrapped,
		used,
		userCalls,
		keptCalls,
	};
}

function siteCount(expected: Expected): number {
	return expected.wrapped;
}

function reached(plan: Plan, _trace: ReadonlyArray<Observation>, expected: Expected): Array<string> {
	const states: Array<string> = [];
	if (expected.sites.memo.length > 0) states.push(MEMO_SITE);
	if (expected.sites.attrs.length > 0) states.push(PROP_SITE);
	if (expected.sites.deps.length > 0) states.push(DEP_SITE);
	if (plan.module.fileDirective !== "none") states.push(FILE_DIRECTIVE);
	if (expected.optOutFunctions > 0) states.push(FUNCTION_DIRECTIVE);
	if (siteCount(expected) === 0) states.push(NO_SITE);
	if (EXISTING_HELPERS[plan.module.runtimeImport].length > 0) states.push(EXISTING_IMPORT);
	const named = plan.module.defaultComponent?.name == null ? [] : [plan.module.defaultComponent];
	const hoisted = [...plan.module.components.filter((entry) => entry.form === "function" || entry.form === "export-function"), ...named];
	if (hoisted.some((entry) => entry.uses.before)) states.push(USE_BEFORE);
	if (hoisted.some((entry) => entry.uses.before && !entry.uses.after)) states.push(NAME_BEFORE);
	const taken = TAKEN_HELPER[plan.module.runtimeImport];
	if (taken !== null && expected.used.includes(taken)) states.push(NAME_TAKEN);
	if ([...plan.module.components, ...named].some((entry) => entry.uses.after) || hoisted.some((entry) => entry.uses.reassign)) states.push(USE_AFTER);
	const bound = plan.module.components.filter((entry) => BOUND_FORMS.has(entry.form) && expected.sites.memo.includes(entry.name));
	if (bound.some((entry) => !entry.uses.before && !entry.uses.after)) states.push(CONST_NAMED);
	if (bound.some((entry) => entry.uses.before || entry.uses.after)) states.push(CONST_RENAMED);
	if (expected.shadowedCanon > 0) states.push(SHADOWED);
	if (plan.module.runtimeImport !== "none" && expected.runtimeDeclarations === 2) states.push(ADDED_IMPORT);
	if (expected.sites.imports.some((entry) => entry.endsWith(` as ${FRESH}`))) states.push(FRESH_NAME);
	if (expected.userCalls > 0) states.push(USER_CALL);
	if (expected.keptCalls > 0) states.push(KEPT_CALL);
	if (moduleCallsCanon(plan.module) && !declaresCanon(plan.module) && !BINDS_CANON.includes(plan.module.runtimeImport)) states.push(UNBOUND_CALL);
	if (moduleBodies(plan.module).some((body) => body.kind === "block" && body.inner?.shadow != null && (optsOut(body.directive) || optsOut(body.inner.directive)))) states.push(OPT_OUT_SHADOW);
	return states;
}

// ---------------------------------------------------------------- driver

/** A step of the driver that threw, recorded as an observation. */
interface Failed {
	error: string;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? `${error.name}: ${error.message.split("\n")[0]}` : String(error);
}

function attempt<T>(step: () => T): T | Failed {
	try {
		return step();
	} catch (error) {
		return { error: messageOf(error) };
	}
}

function parserPlugins(id: string): Array<"jsx" | "typescript"> {
	return id.endsWith(".tsx") ? ["jsx", "typescript"] : ["jsx"];
}

function runBabel(code: string, id: string, plugins: Array<PluginItem>): { code: string; modified: boolean } {
	const result = transformSync(code, { filename: id, parserOpts: { plugins: parserPlugins(id) }, plugins, babelrc: false, configFile: false });
	return {
		code: result?.code ?? "",
		modified: (result?.metadata as { haeshModified?: unknown } | undefined)?.haeshModified === true,
	};
}

function parse(code: string, id: string, errorRecovery: boolean): t.File {
	const ast = parseSync(code, {
		filename: id,
		parserOpts: { plugins: parserPlugins(id), errorRecovery, sourceType: "module" },
		babelrc: false,
		configFile: false,
	});
	if (ast === null) throw new Error("Babel returned no AST");
	return ast;
}

/** A `useX(...)` or `<object>.useX(...)` call: the driver's own notion of a hook call, not the plugin's. */
/** A hook call in the generator's grammar: `useX(`, `a.useX(`, `getHook()(` or `hooks[0](`. */
function isHookCall(node: t.CallExpression): boolean {
	const callee = node.callee;
	if (t.isIdentifier(callee)) return /^use[A-Z]/.test(callee.name);
	if (t.isCallExpression(callee)) return t.isIdentifier(callee.callee, { name: "getHook" });
	if (!t.isMemberExpression(callee)) return false;
	if (callee.computed) return t.isIdentifier(callee.object, { name: "hooks" });
	return t.isIdentifier(callee.property) && /^use[A-Z]/.test(callee.property.name);
}

function attributeName(node: t.JSXAttribute): string {
	const name = t.isJSXNamespacedName(node.name) ? node.name.name.name : node.name.name;
	return name.replace(/^data-/, "");
}

function memoSite(path: NodePath<t.CallExpression>): string {
	const parent = path.parentPath;
	if (parent?.isExportDefaultDeclaration()) return "default";
	if (parent?.isAssignmentExpression() && t.isIdentifier(parent.node.left) && parent.parentPath?.parentPath?.isProgram() === true) {
		const declared = parent.scope.getBinding(parent.node.left.name)?.path.parentPath;
		return declared?.isExportDefaultDeclaration() === true ? "default" : parent.node.left.name;
	}
	if (parent?.isVariableDeclarator() && t.isIdentifier(parent.node.id)) {
		const owner = parent.parentPath?.parentPath;
		const topLevel = owner?.isProgram() === true || (owner?.isExportNamedDeclaration() === true && owner.parentPath?.isProgram() === true);
		if (topLevel) return parent.node.id.name;
	}
	return "nested";
}

function importedName(specifier: t.ImportSpecifier): string {
	return t.isIdentifier(specifier.imported) ? specifier.imported.name : specifier.imported.value;
}

/** The helper a value import specifier from a source ending in "/runtime" binds, else null. */
function runtimeHelper(path: NodePath | undefined): string | null {
	const declaration = path?.parentPath;
	if (!path?.isImportSpecifier() || path.node.importKind === "type" || !declaration?.isImportDeclaration()) return null;
	if (declaration.node.importKind === "type" || !declaration.node.source.value.endsWith("/runtime")) return null;
	const imported = importedName(path.node);
	return imported.startsWith("__haesh") ? imported : null;
}

/** The helper a call's callee resolves to through scope, whatever the local name, else null. */
function helperOf(path: NodePath<t.Node | null>): string | null {
	if (!path.isCallExpression() || !t.isIdentifier(path.node.callee)) return null;
	return runtimeHelper(path.scope.getBinding(path.node.callee.name)?.path);
}

/** Aliased helper imports keep their local name when the source has it, else show FRESH. Type-only specifiers are not helper imports. */
function observeSites(code: string, id: string, source: string): Sites {
	const memo: Array<string> = [];
	const attrs: Array<string> = [];
	const deps: Array<string> = [];
	const imports: Array<string> = [];
	let canonTotal = 0;
	let hookIndex = 0;
	traverse(parse(code, id, true), {
		CallExpression(path) {
			const helper = helperOf(path);
			if (helper === "__haeshMemo") memo.push(memoSite(path));
			if (helper === "__haeshCanon") canonTotal++;
			if (!isHookCall(path.node) || path.node.arguments.length === 0) return;
			const index = hookIndex++;
			const last = path.get("arguments")[path.node.arguments.length - 1];
			if (!last.isArrayExpression()) return;
			last.get("elements").forEach((element, position) => {
				if (helperOf(element) === "__haeshCanon") deps.push(`h${index}[${position}]`);
			});
		},
		JSXAttribute(path) {
			const value = path.get("value");
			if (value.isJSXExpressionContainer() && helperOf(value.get("expression")) === "__haeshCanon") attrs.push(attributeName(path.node));
		},
		ImportDeclaration(path) {
			for (const specifier of path.node.specifiers) {
				if (!t.isImportSpecifier(specifier) || specifier.importKind === "type") continue;
				const imported = importedName(specifier);
				const local = specifier.local.name;
				const shown = new RegExp(`\\b${local}\\b`).test(source) ? local : FRESH;
				if (imported.startsWith("__haesh")) imports.push(imported === local ? imported : `${imported} as ${shown}`);
			}
		},
	});
	return { memo: memo.sort(), attrs: attrs.sort(), deps: deps.sort(), imports: imports.sort(), canonTotal };
}

function slice(code: string, node: t.Node): string {
	return code.slice(node.start ?? 0, node.end ?? 0);
}

/** The text of each function with a "use no haesh" directive in any position. */
function observeOptOut(code: string, id: string): Array<string> {
	const functions: Array<string> = [];
	traverse(parse(code, id, true), {
		Function(path) {
			const body = path.node.body;
			if (t.isBlockStatement(body) && body.directives.some((directive) => directive.value.value === "use no haesh")) functions.push(slice(code, path.node));
		},
	});
	return functions;
}

interface Declared {
	name: string;
	/** A value import of a helper from the runtime module. */
	helper: boolean;
}

/** Every binding of every scope, sorted by name. */
function observeDeclared(code: string, id: string): Array<Declared> {
	const scopes = new Set<NodePath["scope"]>();
	traverse(parse(code, id, true), {
		Scopable(path) {
			scopes.add(path.scope);
		},
	});
	return [...scopes]
		.flatMap((scope) => Object.entries(scope.bindings).map(([name, binding]) => ({ name, helper: runtimeHelper(binding.path) !== null })))
		.sort((a, b) => a.name.localeCompare(b.name));
}

interface Binding {
	local: string;
	imported: string;
	source: string;
	typeOnly: boolean;
	namespace: boolean;
}

interface ImportObservation {
	bindings: Array<Binding>;
	/** Calls named like a helper import of the output that resolve to another binding, in the output and in the source. */
	stray: { output: number; source: number };
	/** Import declarations from a source ending in "/runtime". */
	runtimeDeclarations: number;
}

/** Calls whose callee is one of `names` and resolves to something other than a runtime helper. */
function strayCalls(code: string, id: string, names: ReadonlyArray<string>): number {
	let count = 0;
	traverse(parse(code, id, true), {
		CallExpression(path) {
			if (t.isIdentifier(path.node.callee) && names.includes(path.node.callee.name) && helperOf(path) === null) count++;
		},
	});
	return count;
}

/** Parsed strictly as an ES module: every import binding, and the calls named like a helper import that resolve elsewhere. */
function observeImports(code: string, id: string, baseline: string): ImportObservation {
	const bindings: Array<Binding> = [];
	let runtimeDeclarations = 0;
	traverse(parse(code, id, false), {
		ImportDeclaration(path) {
			const declaration = path.node;
			if (declaration.source.value.endsWith("/runtime")) runtimeDeclarations++;
			for (const specifier of declaration.specifiers) {
				bindings.push({
					local: specifier.local.name,
					imported: t.isImportSpecifier(specifier) ? importedName(specifier) : t.isImportDefaultSpecifier(specifier) ? "default" : "*",
					source: declaration.source.value,
					typeOnly: declaration.importKind === "type" || (t.isImportSpecifier(specifier) && specifier.importKind === "type"),
					namespace: t.isImportNamespaceSpecifier(specifier),
				});
			}
		},
	});
	const helpers = bindings.filter((binding) => !binding.typeOnly && binding.source.endsWith("/runtime") && binding.imported.startsWith("__haesh")).map((binding) => binding.local);
	return { bindings, stray: { output: strayCalls(code, id, helpers), source: strayCalls(baseline, id, helpers) }, runtimeDeclarations };
}

interface Rendered {
	name: string;
	html?: string;
	error?: string;
}

const MODULES: Record<string, unknown> = { react: React, "react/jsx-runtime": jsxRuntime };

function load(name: string): unknown {
	if (name in MODULES) return MODULES[name];
	if (name.endsWith("/runtime")) return runtime;
	throw new Error(`unexpected import ${name}`);
}

/** The module's exports, compiled by esbuild with the automatic JSX runtime. */
function evaluate(code: string, id: string): Record<string, unknown> {
	const compiled = esbuildTransform(code, { loader: id.endsWith(".tsx") ? "tsx" : "jsx", jsx: "automatic", format: "cjs" }).code;
	const module = { exports: {} as Record<string, unknown> };
	new Function("require", "module", "exports", compiled)(load, module, module.exports);
	return module.exports;
}

const REACT_MEMO = Symbol.for("react.memo");

/** React's getComponentNameFromType for functions and memo objects, which React DevTools shows. */
function reactName(type: unknown): string | null {
	if (typeof type === "function") return (type as { displayName?: string }).displayName || type.name || null;
	if (typeof type !== "object" || type === null || (type as { $$typeof?: symbol }).$$typeof !== REACT_MEMO) return null;
	const memo = type as { displayName?: string; type: unknown };
	return memo.displayName || reactName(memo.type) || "Memo";
}

/** The shown name of every export, sorted by export name. */
function observeNames(code: string, id: string): Array<Shown> {
	return Object.entries(evaluate(code, id))
		.map(([name, value]) => ({ name, shown: reactName(value) }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function renderAll(code: string, id: string, names: ReadonlyArray<string>, props: History["props"]): Array<Rendered> {
	let exported: Record<string, unknown>;
	try {
		exported = evaluate(code, id);
	} catch (error) {
		return names.map((name) => ({ name, error: `evaluate: ${messageOf(error)}` }));
	}
	return names.map((name) => {
		try {
			return { name, html: renderToStaticMarkup(React.createElement(exported[name] as React.FC<History["props"]>, props)) };
		} catch (error) {
			return { name, error: messageOf(error) };
		}
	});
}

/** X of the composition law: renames every `p_<name>` identifier to `q_<name>`. */
function renamePlugin(): PluginObj {
	return {
		name: "rename-p-to-q",
		visitor: {
			Identifier(path) {
				if (path.node.name.startsWith("p_")) path.node.name = `q_${path.node.name.slice(2)}`;
			},
		},
	};
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): void {
	const haesh: PluginItem = [babelPluginHaesh, { ...plan.options }];
	const first = attempt(() => runBabel(plan.source, plan.id, [haesh]));
	if (isFailed(first)) {
		observe("transform", first);
		return;
	}
	const baseline = runBabel(plan.source, plan.id, []);
	observe("transform", { code: first.code, modified: first.modified, baseline: baseline.code });
	observe("sites", attempt(() => observeSites(first.code, plan.id, plan.source)));
	observe("opt-out", attempt(() => ({ output: observeOptOut(first.code, plan.id), baseline: observeOptOut(baseline.code, plan.id) })));
	observe("imports", attempt(() => observeImports(first.code, plan.id, baseline.code)));
	observe("declared", attempt(() => ({ output: observeDeclared(first.code, plan.id), baseline: observeDeclared(baseline.code, plan.id) })));
	observe("names", attempt(() => observeNames(first.code, plan.id)));
	observe(
		"idempotence",
		attempt(() => ({ second: runBabel(first.code, plan.id, [haesh]).code, again: runBabel(first.code, plan.id, []).code })),
	);
	observe(
		"vite",
		attempt(() => {
			const result = viteTransform(plan.source, plan.id, { ...plan.options, memo: plan.effective.memo, canonicalizeJsxProps: plan.effective.canonicalizeJsxProps });
			return result === null ? null : observeSites(result.code, plan.id, plan.source);
		}),
	);
	const names = renderableNames(plan.module);
	observe("render", {
		original: renderAll(plan.source, plan.id, names, plan.props),
		transformed: renderAll(first.code, plan.id, names, plan.props),
	});
	observe(
		"composition",
		attempt(() => ({
			onePass: runBabel(plan.source, plan.id, [haesh, renamePlugin]).code,
			twoPass: runBabel(first.code, plan.id, [renamePlugin]).code,
		})),
	);
}

// ---------------------------------------------------------------- checks

interface TransformObservation {
	code: string;
	modified: boolean;
	baseline: string;
}

interface IdempotenceObservation {
	second: string;
	again: string;
}

interface OptOutObservation {
	output: Array<string>;
	baseline: Array<string>;
}

interface DeclaredObservation {
	output: Array<Declared>;
	baseline: Array<Declared>;
}

interface RenderObservation {
	original: Array<Rendered>;
	transformed: Array<Rendered>;
}

interface CompositionObservation {
	onePass: string;
	twoPass: string;
}

function isFailed(value: unknown): value is Failed {
	return typeof value === "object" && value !== null && "error" in value;
}

/** The value at a checkpoint, or a violation when it is missing or its step threw. */
function read<T>(trace: ReadonlyArray<Observation>, checkpoint: string, law: string): T | Verdict {
	const entry = trace.find((observation) => observation.checkpoint === checkpoint);
	if (entry === undefined) return violation(checkpoint, `no ${checkpoint} observation`, law);
	if (isFailed(entry.value)) return violation(checkpoint, `${checkpoint} threw: ${entry.value.error}`, law);
	return entry.value as T;
}

function isVerdict(value: unknown): value is Verdict {
	return typeof value === "object" && value !== null && "kind" in value && (value.kind === "violation" || value.kind === "pass");
}

const L_IDEMPOTENT = "idempotence";
const L_OPT_OUT = "opt-out";
const L_MODIFIED = "modified flag";
const L_SITES = "wrap sites";
const L_RENDER = "same render";
const L_COMPOSITION = "composition";
const L_IMPORTS = "runtime import binding";
const L_NAMES = "name";
const L_MERGE = "runtime import merge";

function idempotenceVerdict(value: IdempotenceObservation, law: string): Verdict {
	return differs("idempotence", law, value.second, value.again, "the plugin changed its own output") ?? pass;
}

function checkIdempotent(_plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const value = read<IdempotenceObservation>(trace, "idempotence", L_IDEMPOTENT);
	if (isVerdict(value)) return value;
	return idempotenceVerdict(value, L_IDEMPOTENT);
}

function stripSpace(texts: Array<string>): Array<string> {
	return texts.map((text) => text.replace(/\s+/g, ""));
}

function checkOptOut(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const transformed = read<TransformObservation>(trace, "transform", L_OPT_OUT);
	if (isVerdict(transformed)) return transformed;
	if (plan.module.fileDirective !== "none") {
		return (
			differs("transform", L_OPT_OUT, transformed.code, transformed.baseline, "a file with the file directive changed") ??
			differs("transform", L_OPT_OUT, transformed.modified, false, "a file with the file directive reports haeshModified") ??
			pass
		);
	}
	const optOut = read<OptOutObservation>(trace, "opt-out", L_OPT_OUT);
	if (isVerdict(optOut)) return optOut;
	return (
		differs("opt-out", L_OPT_OUT, optOut.output.length, expected.optOutFunctions, "the count of opted-out functions differs") ??
		differs("opt-out", L_OPT_OUT, stripSpace(optOut.output), stripSpace(optOut.baseline), "an opted-out function changed") ??
		pass
	);
}

function checkModified(_plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const value = read<TransformObservation>(trace, "transform", L_MODIFIED);
	if (isVerdict(value)) return value;
	return differs("transform", L_MODIFIED, value.modified, value.code !== value.baseline, "haeshModified disagrees with the output") ?? pass;
}

function withoutImports(sites: Sites): Omit<Sites, "imports"> {
	return { memo: sites.memo, attrs: sites.attrs, deps: sites.deps, canonTotal: sites.canonTotal };
}

function checkSites(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const sites = read<Sites>(trace, "sites", L_SITES);
	if (isVerdict(sites)) return sites;
	const vite = read<Sites | null>(trace, "vite", L_SITES);
	if (isVerdict(vite)) return vite;
	return (
		differs("sites", L_SITES, sites, expected.sites, "the Babel plugin's wrap sites differ from the model") ??
		(siteCount(expected) === 0
			? differs("vite", L_SITES, vite, null, "Vite returned code for a module with no wrap site")
			: vite === null
				? violation("vite", "Vite returned null for a module with wrap sites", L_SITES)
				: differs("vite", L_SITES, withoutImports(vite), withoutImports(expected.sites), "Vite's wrap sites differ from the model")) ??
		pass
	);
}

function checkRender(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const value = read<RenderObservation>(trace, "render", L_RENDER);
	if (isVerdict(value)) return value;
	const failed = value.original.filter((entry) => entry.error !== undefined);
	if (failed.length > 0) return violation("render", "the original module does not render", L_RENDER, { actual: failed, expected: [] });
	return (
		differs("render", L_RENDER, value.original.map((entry) => entry.name), expected.renderable, "the rendered components differ") ??
		differs("render", L_RENDER, value.transformed, value.original, "the transformed module renders different HTML") ??
		pass
	);
}

function checkComposition(_plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const value = read<CompositionObservation>(trace, "composition", L_COMPOSITION);
	if (isVerdict(value)) return value;
	return differs("composition", L_COMPOSITION, value.onePass, value.twoPass, "one pass [haesh, X] differs from haesh, then X") ?? pass;
}

/** The first broken clause of the runtime import law, or pass. */
function checkImports(_plan: Plan, trace: ReadonlyArray<Observation>): Verdict {
	const value = read<ImportObservation>(trace, "imports", L_IMPORTS);
	if (isVerdict(value)) return value;
	const declared = read<DeclaredObservation>(trace, "declared", L_IMPORTS);
	if (isVerdict(declared)) return declared;
	const idempotence = read<IdempotenceObservation>(trace, "idempotence", L_IMPORTS);
	if (isVerdict(idempotence)) return idempotence;
	const locals = value.bindings.map((binding) => binding.local);
	const duplicates = locals.filter((local, index) => locals.indexOf(local) !== index);
	const before = declared.baseline.map((entry) => entry.name);
	const kept = declared.output.filter((entry) => !entry.helper || before.includes(entry.name)).map((entry) => entry.name);
	return (
		differs("imports", L_IMPORTS, value.stray.output, value.stray.source, "a call named like a helper import resolves to another binding") ??
		differs("imports", L_IMPORTS, duplicates, [], "a local name is imported twice") ??
		differs("declared", L_IMPORTS, kept, before, "the output declares other names than the source beside the helper imports it adds") ??
		idempotenceVerdict(idempotence, L_IMPORTS)
	);
}

function checkMerge(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const value = read<ImportObservation>(trace, "imports", L_MERGE);
	if (isVerdict(value)) return value;
	return (
		differs("imports", L_MERGE, value.runtimeDeclarations, expected.runtimeDeclarations, "the count of runtime import declarations differs") ?? pass
	);
}

function checkNames(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const value = read<Array<Shown>>(trace, "names", L_NAMES);
	if (isVerdict(value)) return value;
	const owed = new Set(expected.names.map((entry) => entry.name));
	return differs("names", L_NAMES, value.filter((entry) => owed.has(entry.name)), expected.names, "an export shows another name in React DevTools") ?? pass;
}

function replace(trace: ReadonlyArray<Observation>, checkpoint: string, change: (value: unknown) => unknown): ReadonlyArray<Observation> {
	return trace.map((entry) => (entry.checkpoint === checkpoint ? { ...entry, value: change(entry.value) } : entry));
}

// ---------------------------------------------------------------- laws

const shared = { resolve, model, reached, driver, histories, timeout: TIMEOUT_MS };
const AUTHORITY = "babel-plugin/README.md:3-10. Approved by Martin Adamko, 2026-12-10.";
const DECISION =
	"Decision by Martin Adamko (GitHub attitude), 2026-12-13: the plugin never renames a user binding; it picks each helper's local name, and a call is already canonical only when its callee resolves to the runtime helper import.";

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh", "transform-core/src/index.ts#isDepsHookCall", "transform-core/src/index.ts#isPrimitiveLiteral"],
	id: "haesh-transform-idempotent",
	law: {
		statement:
			"For every generated module and option combination, user bindings and calls of the helper names included, transformSync with the plugin applied to the plugin's own output gives the code transformSync prints for that output without the plugin.",
		authority: `${AUTHORITY} ${DECISION}`,
		limits: "Grammar limits as in the header.",
	},
	check: checkIdempotent,
	calibrations: [
		{
			name: "the second run changes the output",
			law: L_IDEMPOTENT,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, second: `${entry.second};` };
				}),
		},
		{
			name: "the second run changes a hook dependency array",
			law: L_IDEMPOTENT,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, second: entry.second.replace("[__haeshCanon(p_local)", "[p_local") };
				}),
		},
		{
			name: "the second run wraps a dependency the first run wrapped under a fresh name",
			law: L_IDEMPOTENT,
			history: { constructed: SHADOWS },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, second: entry.second.replace("_haeshCanon(__haeshCanon(p_local))", "_haeshCanon(_haeshCanon(__haeshCanon(p_local)))") };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh", "transform-core/src/index.ts#isOptedOut"],
	id: "haesh-transform-opt-out",
	law: {
		statement:
			'For every generated module and option combination, a file with the "use no haesh" file directive comes out as transformSync prints it without the plugin, with haeshModified not true; and every function with a "use no haesh" directive in any position, the names it declares included, is printed as without the plugin.',
		authority: `${AUTHORITY} ${DECISION}`,
		limits: "Whether an opted-out component is memo-wrapped is judged by haesh-transform-wrap-sites. Function text is compared without whitespace.",
	},
	check: checkOptOut,
	calibrations: [
		{
			name: "the file directive output differs from Babel's print",
			law: L_OPT_OUT,
			history: { constructed: UNDER_FILE_DIRECTIVE },
			corrupt: (trace) => replace(trace, "transform", (value) => ({ ...(value as TransformObservation), code: "changed" })),
		},
		{
			name: "an attribute inside an opted-out function is wrapped",
			law: L_OPT_OUT,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "opt-out", (value) => {
					const entry = value as OptOutObservation;
					return { ...entry, output: entry.output.map((text) => text.replace("={", "={__haeshCanon(")) };
				}),
		},
		{
			name: "an opted-out function's parameter __haeshCanon is renamed",
			law: L_OPT_OUT,
			history: { constructed: OPTED_OUT_SHADOW },
			corrupt: (trace) =>
				replace(trace, "opt-out", (value) => {
					const entry = value as OptOutObservation;
					return { ...entry, output: entry.output.map((text) => text.replaceAll("__haeshCanon", "_haeshCanon")) };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh", "transform-core/src/index.ts#isOptedOut"],
	id: "haesh-transform-modified-flag",
	law: {
		statement:
			"For every generated module and option combination, metadata.haeshModified is true exactly when the output differs from the same transformSync call without the plugin.",
		authority: AUTHORITY,
		limits: "Grammar limits as in the header.",
	},
	check: checkModified,
	calibrations: [
		{
			name: "a changed file reports haeshModified false",
			law: L_MODIFIED,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) => replace(trace, "transform", (value) => ({ ...(value as TransformObservation), modified: false })),
		},
	],
});

oracleProperty({
	...shared,
	owns: [
		"babel-plugin/src/index.ts#babelPluginHaesh",
		"vite-plugin/src/transform.ts#transform",
		"transform-core/src/index.ts#isComponentName", "transform-core/src/index.ts#isOptedOut", "transform-core/src/index.ts#isDepsHookCall", "transform-core/src/index.ts#isPrimitiveLiteral",
	],
	id: "haesh-transform-wrap-sites",
	law: {
		statement:
			'For every generated module and option combination, the plugin wraps in __haeshMemo exactly the capitalized top-level components declared as a function declaration, a const or let arrow or function expression, an exported one, or an export default function (named or anonymous) that are not async or generators, contain JSX and have no "use no haesh" directive in any position (memo on); in __haeshCanon exactly the object and array literal attribute values other than key and ref outside opted-out functions (canonicalizeJsxProps on), and the non-primitive, non-hole elements of the last-argument array literal of useEffect, useLayoutEffect, useInsertionEffect, useMemo, useCallback, React.useMemo and React.useCallback when it has no spread (canonicalizeHookDeps on); nothing under the file directive, and a dependency element that already calls the runtime __haeshCanon import is left as it is; each call it adds resolves to the runtime import of its helper; and its __haesh imports are the ones the module imported plus each helper it used that no import binds, imported under its own name when the source neither binds nor references that name anywhere, else under a fresh name. The Vite transform returns null exactly when the model predicts no site, and otherwise the same wrap sites.',
		authority: `${AUTHORITY} ${DECISION}`,
		limits: "Import sources are not compared: any source is accepted, and Vite's imports are not compared. A fresh name is any name the source does not contain. Grammar limits as in the header.",
	},
	check: checkSites,
	calibrations: [
		{
			name: "one memo wrap is missing",
			law: L_SITES,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) => replace(trace, "sites", (value) => ({ ...(value as Sites), memo: (value as Sites).memo.slice(1) })),
		},
		{
			name: "a key attribute is wrapped",
			law: L_SITES,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "sites", (value) => {
					const entry = value as Sites;
					return { ...entry, attrs: [...entry.attrs, "key"].sort(), canonTotal: entry.canonTotal + 1 };
				}),
		},
		{
			name: "Vite returns null for a module that already imports a helper",
			law: L_SITES,
			history: { constructed: EXISTING_CANON },
			corrupt: (trace) => replace(trace, "vite", () => null),
		},
		{
			name: "Vite returns code for a module with no site",
			law: L_SITES,
			history: { constructed: OPTIONS_OFF },
			corrupt: (trace) => replace(trace, "vite", () => ({ memo: [], attrs: [], deps: [], imports: [], canonTotal: 0 })),
		},
		{
			name: "a dependency that calls an inner __haeshCanon counts as already canonical",
			law: L_SITES,
			history: { constructed: SHADOWED_IMPORT },
			corrupt: (trace) =>
				replace(trace, "sites", (value) => {
					const entry = value as Sites;
					return { ...entry, deps: entry.deps.slice(1), canonTotal: entry.canonTotal - 1 };
				}),
		},
		{
			name: "the plugin imports __haeshMemo under its own name beside an inner function __haeshMemo",
			law: L_SITES,
			history: { constructed: SHADOWED_IMPORT },
			corrupt: (trace) =>
				replace(trace, "sites", (value) => {
					const entry = value as Sites;
					return { ...entry, imports: entry.imports.map((name) => (name === `__haeshMemo as ${FRESH}` ? "__haeshMemo" : name)) };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-same-render",
	law: {
		statement:
			"For every generated module and option combination, every exported component of the transformed module, compiled by esbuild with the automatic JSX runtime and the real haesh-react runtime, renders the same renderToStaticMarkup HTML as the original module.",
		authority: AUTHORITY,
		limits: "Static server markup only: effects, memo comparisons and re-renders are not exercised. Async and generator components are not rendered. Grammar limits as in the header.",
	},
	check: checkRender,
	calibrations: [
		{
			name: "a transformed component renders other HTML",
			law: L_RENDER,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "render", (value) => {
					const entry = value as RenderObservation;
					return { ...entry, transformed: entry.transformed.map((rendered) => ({ ...rendered, html: `${rendered.html ?? ""}!` })) };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh", "transform-core/src/index.ts#isOptedOut"],
	id: "haesh-transform-composition",
	law: {
		statement:
			"For every generated module and option combination, file and function directives included, transformSync with the plugins [haesh, X] in one pass gives the same code as haesh, then X, in two passes, where X renames every p_<name> identifier to q_<name>.",
		authority:
			"Approved by Martin Adamko, 2026-12-10 (Metro runs haesh in one pass with the React Native preset; a file directive must not stop other plugins).",
		limits: "X is one fixed renaming plugin that runs after haesh; other plugin orders are not checked. Grammar limits as in the header.",
	},
	check: checkComposition,
	calibrations: [
		{
			name: "the file directive stops X in the one-pass run",
			law: L_COMPOSITION,
			history: { constructed: UNDER_FILE_DIRECTIVE },
			corrupt: (trace) =>
				replace(trace, "composition", (value) => {
					const entry = value as CompositionObservation;
					return { ...entry, onePass: entry.twoPass.replaceAll("q_", "p_") };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-runtime-import",
	law: {
		statement:
			"For every generated module and option combination, existing runtime imports and user bindings of the helper names included, the output parses as an ES module, it has no more calls named like one of its runtime helper imports that resolve to another binding than the source has, no local name is imported twice, it declares in every scope the names the source declares and no other name beside the runtime helper imports it adds, and a second run changes nothing.",
		authority: `Approved by Martin Adamko, 2026-12-10 (requested by the transform-core session). ${DECISION}`,
		limits: 'The runtime module is any source ending in "/runtime". Whether an added call resolves to the runtime import is judged by haesh-transform-wrap-sites.',
	},
	check: checkImports,
	calibrations: [
		{
			name: "a helper is imported twice",
			law: L_IMPORTS,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "imports", (value) => {
					const entry = value as ImportObservation;
					return { ...entry, bindings: [...entry.bindings, ...entry.bindings.filter((binding) => binding.local.startsWith("__haesh"))] };
				}),
		},
		{
			name: "an added call named like a helper import resolves to an inner const",
			law: L_IMPORTS,
			history: { constructed: SHADOWS },
			corrupt: (trace) =>
				replace(trace, "imports", (value) => {
					const entry = value as ImportObservation;
					return { ...entry, stray: { ...entry.stray, output: entry.stray.output + 1 } };
				}),
		},
		{
			name: "an inner const __haeshCanon is renamed",
			law: L_IMPORTS,
			history: { constructed: SHADOWED_IMPORT },
			corrupt: (trace) =>
				replace(trace, "declared", (value) => {
					const entry = value as DeclaredObservation;
					return { ...entry, output: entry.output.map((declared) => (declared.name === "__haeshCanon" && !declared.helper ? { ...declared, name: "_haeshCanon" } : declared)) };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-import-merge",
	law: {
		statement:
			"For every generated module and option combination, the output has as many import declarations from the runtime module as the source when the source has a value import declaration from it without a namespace specifier, and one more when it has none such and the plugin adds a helper.",
		authority: "Approved by Martin Adamko, 2026-12-13, after review: the plugin adds helpers to an existing runtime import; it adds a second declaration only when the source has none, or only a namespace import or an import type declaration.",
		limits: 'The runtime module is any source ending in "/runtime". Sources have at most one runtime import declaration. Grammar limits as in the header.',
	},
	check: checkMerge,
	calibrations: [
		{
			name: "a second runtime import declaration beside import { __haeshCanon }",
			law: L_MERGE,
			history: { constructed: EXISTING_CANON },
			corrupt: (trace) =>
				replace(trace, "imports", (value) => {
					const entry = value as ImportObservation;
					return { ...entry, runtimeDeclarations: entry.runtimeDeclarations + 1 };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-name",
	law: {
		statement:
			"For every generated module and option combination, every exported component declared by a function declaration, a named export default function, or a const, let or export const with an arrow or function expression initializer shows, after the transform, the name React DevTools reads (the memo's displayName, else the inner function's displayName or name): the last displayName the module assigns, before or after the declaration, else the declared name.",
		authority: 'Decision by Martin Adamko (GitHub attitude), 2026-12-13: a memoized component keeps its name ("It might be important, keep unless impossible."); for const and let forms the plugin sets displayName after the wrapped declaration ("Set displayName").',
		limits:
			"Components passed to a call (memo(...), wrap(...)) are not checked: their function is an anonymous argument before the transform too. Anonymous default exports have no name. Names are read as React's getComponentNameFromType reads them, not through DevTools itself. Grammar limits as in the header.",
	},
	check: checkNames,
	calibrations: [
		{
			name: "a memoized function component shows Memo",
			law: L_NAMES,
			history: { constructed: HOISTED },
			corrupt: (trace) =>
				replace(trace, "names", (value) => (value as Array<Shown>).map((entry) => ({ ...entry, shown: "Memo" }))),
		},
		{
			name: "a memoized let or const component shows Memo",
			law: L_NAMES,
			history: { constructed: LET_AND_FUNCTION },
			corrupt: (trace) =>
				replace(trace, "names", (value) => (value as Array<Shown>).map((entry) => (entry.name === "Show" ? entry : { ...entry, shown: "Memo" }))),
		},
	],
});
