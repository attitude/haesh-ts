/*
This oracle owns the promises of babel-plugin-haesh, the JSX transform that
wraps top-level components in `__haeshMemo` and object or array literals in
`__haeshCanon`, and of the Vite adapter that runs it. It owns
`babel-plugin/src/index.ts#babelPluginHaesh` (the default export) and
`vite-plugin/src/transform.ts#transform`.

```ts
transformSync(code, { plugins: [[haesh, { memo, canonicalizeJsxProps, canonicalizeHookDeps }]] })
// function App() { return <div style={{ a: 1 }} /> }
// → const App = __haeshMemo(function App() { return <div style={__haeshCanon({ a: 1 })} /> })
transform(code, id, options) // → null when nothing was wrapped, else { code, map }
```

The laws, approved by Martin Adamko, 2026-12-10, each checked for all eight
combinations of `memo`, `canonicalizeJsxProps` and `canonicalizeHookDeps`:
idempotence: the plugin applied to its own output gives the code Babel prints
for that output without the plugin. Opt-out: a file with the `"use no haesh"`
file directive comes out as Babel prints it without the plugin, and inside a
function whose first directive is `"use no haesh"` every JSX attribute value
and hook dependency array is printed as without the plugin. Modified flag:
`metadata.haeshModified` is true exactly when the output differs from the
same `transformSync` call without the plugin. Wrap sites: the plugin wraps
exactly the sites the model predicts from the module's structure and imports
exactly the helpers it used beside the ones the module imported, and the Vite
`transform` returns null exactly when the model predicts no site, and
otherwise the same sites. Same render: every exported component renders the
same static HTML before and after the transform. Composition: Babel with the
plugins [haesh, X] in one pass gives the code of haesh, then X, in two
passes, for a fixed plugin X that renames `p_<name>` identifiers to
`q_<name>`. Runtime import binding: the output parses as an ES module, every
helper it calls has exactly one value binding from the runtime module (not
type-only, not a namespace), no local name is imported twice, and a second
run changes nothing.

The generator (tests/jsx-module.arbitrary.ts) builds a small module from a
fixed grammar: components in every top-level form the plugin handles or must
skip, JSX with literal, identifier, object and array attribute values, `key`,
`ref`, spread and valueless attributes, hook calls with dependency arrays
that mix primitives, identifiers, literals, holes and spread, the directive
as file directive and as function directive, an existing runtime import
in five shapes, and each option set, omitted or not. Every module also has
`let Empty;`, `export class Klass {}`, a `useMemo()` call without
arguments and a `React[useMemo](...)` call; the model numbers only hook
calls with arguments. Hook callees `getHook()` and `hooks[0]` (rare) call
`useMemo` through a call or a computed member: the plugin leaves their
dependency arrays alone. Each component reads only its props and module
constants, so
it renders deterministically. The model reads that structure, not Babel, and
names each site by a unique attribute name, component name, or the hook
call's position among the module's `use*` calls.

Limits, each temporary until session extract-parser-neutral-h fixes the
plugin; each has a constructed history whose check requires today's buggy
output and fails with "bug fixed: remove this limit" once the plugin changes.
The oracle framework takes back every constructed history through the
arbitrary, so the arbitrary emits these shapes too, rarely, and the checks
exclude or pin them:
LIMIT-HOOKDEPS-IDEMPOTENT: with canonicalizeHookDeps a second run wraps an
existing `__haeshCanon(x)` dependency again; under that option idempotence
unwraps one nested `__haeshCanon` in each hook dependency, compares exactly,
and requires the double wrap.
LIMIT-DIRECTIVE-POSITION: a function directive counts only as the first
directive, so `"use strict"; "use no haesh"` is still transformed; the
wrap-site model predicts that, and the opt-out law requires it.
LIMIT-IMPORT-ALIAS: with `import { __haeshCanon as canonAlias }` the plugin
calls an unbound `__haeshCanon`. LIMIT-IMPORT-TYPE: with `import type { Foo }`
it adds the helpers to the type-only import. LIMIT-IMPORT-NAMESPACE: with
`import * as R` it prints `import * as R, { ... }`, which does not parse.
A limit applies only when the wrap-site model uses a helper the shape breaks:
`__haeshCanon` for the alias, any helper for the other two. The runtime
import law requires each shape's own failure: no binding, a type-only
binding, or output that does not parse. Same render skips all three shapes;
idempotence, opt-out, wrap sites and composition skip only the namespace
shape, whose output does not parse; wrap sites leaves Babel's imports to the
runtime import law under the other two.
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
import { jsxModule, numberModule, renderModule } from "./jsx-module.arbitrary.ts";
import type {
	Attrs,
	Body,
	Child,
	Component,
	Dep,
	Directive,
	Element,
	Expr,
	Hook,
	HookCallee,
	Inner,
	JsxModule,
	ObjectExpr,
	PropAttr,
	RuntimeImport,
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
	const id = module.runtimeImport === "typeOnly" ? "module.tsx" : history.id;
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
const innerOf = (root: Element, rest: Partial<Inner> = {}): Inner => ({ name: "inner", directive: "none", hooks: [], nested: null, root, ...rest });

const EVERY_FORM_COMPONENTS: Array<Component> = [
	{
		name: "C",
		form: "function",
		modifier: "plain",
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
	{ name: "C", form: "const-arrow", modifier: "plain", body: { kind: "expression", root: show(attrsOf([prop(arr(lit(1), lit(0)))])) } },
	{
		name: "C",
		form: "const-pair",
		modifier: "plain",
		body: block(show(attrsOf([prop(obj({ a: ident("p_list") }))])), {
			directive: "strict",
			hooks: [hookOf("getHook()", [ident("p_label"), obj({ b: lit(1) })]), hookOf("hooks[0]", [ident("p_label"), obj({ b: lit(1) })])],
			inner: innerOf(host(attrsOf([prop(arr())])), { name: "Inner", hooks: [hookOf("useLayoutEffect", [ident("p_local")])] }),
		}),
	},
	{ name: "helper", form: "function", modifier: "plain", body: block(show(attrsOf([prop(obj({ a: lit(0) }))]))) },
	{ name: "C", form: "export-function", modifier: "async", body: block(host(attrsOf([prop(obj({}))]))) },
	{ name: "C", form: "memo-call", modifier: "plain", body: block(show(attrsOf([prop(arr(lit(2.5)))]))) },
	{ name: "C", form: "wrap-call", modifier: "plain", body: block(show(attrsOf([prop(obj({ b: lit(true) }))]))) },
	{ name: "C", form: "export-const", modifier: "plain", body: { kind: "noJsx" } },
	{
		name: "C",
		form: "let-arrow",
		modifier: "plain",
		body: block(show(attrsOf([prop(obj({ a: lit(false) }))])), { directive: "noHaesh", hooks: [hookOf("useMemo", [ident("p_local")])] }),
	},
	{ name: "C", form: "const-function", modifier: "generator", body: block(host(attrsOf([prop(arr())]))) },
	{ name: "C", form: "export-const", modifier: "plain", body: block(show(attrsOf([prop(obj({ c: lit(null) }))]))) },
];

const EVERY_FORM_MODULE: JsxModule = {
	fileDirective: "none",
	runtimeImport: "none",
	components: EVERY_FORM_COMPONENTS,
	defaultComponent: {
		name: null,
		modifier: "plain",
		body: block(show(attrsOf([prop(arr(ident("p_label")))])), { hooks: [hookOf("useInsertionEffect", [ident("p_local")])] }),
	},
};

/** One component that needs both helpers under memo and canonicalizeJsxProps. */
function oneComponent(runtimeImport: RuntimeImport, body: Extract<Body, { kind: "block" }>): JsxModule {
	return { fileDirective: "none", runtimeImport, components: [{ name: "C", form: "function", modifier: "plain", body }], defaultComponent: null };
}

const OBJECT_PROP = block(host(attrsOf([prop(obj({ a: lit(1) }))])));
const OMITTED: Options = {};
const MEMO_AND_CANON: Options = { ...ALL_OFF, memo: true, canonicalizeJsxProps: true };

const MEMO_SITE = "memo site";
const PROP_SITE = "jsx prop site";
const DEP_SITE = "hook dep site";
const FILE_DIRECTIVE = "file directive";
const FUNCTION_DIRECTIVE = "function directive";
const NO_SITE = "no site";
const EXISTING_IMPORT = "existing runtime import";
const STATES = [MEMO_SITE, PROP_SITE, DEP_SITE, FILE_DIRECTIVE, FUNCTION_DIRECTIVE, NO_SITE, EXISTING_IMPORT];

function built(module: JsxModule, options: Options) {
	return (generated: History): History => ({ module, options, id: generated.id, props: PROPS });
}

const constructed = [
	{ name: "every form, all options on", enters: [MEMO_SITE, PROP_SITE, DEP_SITE, FUNCTION_DIRECTIVE], build: built(EVERY_FORM_MODULE, ALL_ON) },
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
		name: "LIMIT-HOOKDEPS-IDEMPOTENT: one useMemo dependency, canonicalizeHookDeps",
		enters: [DEP_SITE],
		build: built(oneComponent("none", block(host(attrsOf([])), { hooks: [hookOf("useMemo", [ident("p_local")])] })), {
			...ALL_OFF,
			canonicalizeHookDeps: true,
		}),
	},
	{
		name: 'LIMIT-DIRECTIVE-POSITION: "use strict"; "use no haesh" over an object prop, canonicalizeJsxProps',
		enters: [PROP_SITE],
		build: built(oneComponent("none", { ...OBJECT_PROP, directive: "strictThenNoHaesh" }), { ...ALL_OFF, canonicalizeJsxProps: true }),
	},
	{
		name: "LIMIT-IMPORT-ALIAS: import { __haeshCanon as canonAlias }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE],
		build: built(oneComponent("canonAlias", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "LIMIT-IMPORT-TYPE: import type { Foo }, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE],
		build: built(oneComponent("typeOnly", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "LIMIT-IMPORT-NAMESPACE: import * as R, memo and canonicalizeJsxProps",
		enters: [MEMO_SITE, PROP_SITE],
		build: built(oneComponent("namespace", OBJECT_PROP), MEMO_AND_CANON),
	},
	{
		name: "opted-out function declarations and default export, all options on",
		enters: [FUNCTION_DIRECTIVE, MEMO_SITE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [
					{ name: "C", form: "function", modifier: "plain", body: { ...OBJECT_PROP, directive: "noHaesh" } },
					{ name: "C", form: "export-function", modifier: "plain", body: { ...OBJECT_PROP, directive: "noHaesh" } },
				],
				defaultComponent: { name: null, modifier: "plain", body: { ...OBJECT_PROP, directive: "noHaesh" } },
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
					{ name: "C", form: "function", modifier: "plain", body: { kind: "noJsx" } },
					{ name: "C", form: "export-function", modifier: "plain", body: { kind: "noJsx" } },
				],
				defaultComponent: { name: null, modifier: "plain", body: { kind: "noJsx" } },
			},
			ALL_ON,
		),
	},
	{
		name: "fragment root and async default export, all options on",
		enters: [MEMO_SITE],
		build: built(
			{
				fileDirective: "none",
				runtimeImport: "none",
				components: [{ name: "C", form: "function", modifier: "plain", body: block({ kind: "fragment", children: [host(attrsOf([]))] }) }],
				defaultComponent: { name: null, modifier: "async", body: block(host(attrsOf([]))) },
			},
			ALL_ON,
		),
	},
];

const EVERY_FORM = constructed[0].name;
const UNDER_FILE_DIRECTIVE = constructed[1].name;
const OPTIONS_OFF = constructed[2].name;
const EXISTING_CANON = constructed[4].name;
const PIN_HOOKDEPS = constructed[5].name;
const PIN_DIRECTIVE = constructed[6].name;
const PIN_IMPORT_ALIAS = constructed[7].name;
const PIN_IMPORT_TYPE = constructed[8].name;
const PIN_IMPORT_NAMESPACE = constructed[9].name;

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

interface Expected {
	sites: Sites;
	/** Functions whose first directive is "use no haesh". */
	optOutFunctions: number;
	/** Attribute sites inside a function whose directives are "use strict"; "use no haesh" (LIMIT-DIRECTIVE-POSITION). */
	pinnedDirectiveAttrs: Array<string>;
	/** The existing runtime import shape the plugin mishandles for a helper this module needs, or null. */
	importLimit: ImportLimit | null;
	renderable: Array<string>;
}

const WRAPPED_FORMS = new Set(["function", "const-arrow", "let-arrow", "const-pair", "const-function", "export-function", "export-const"]);
const DEP_HOOKS = new Set<HookCallee>([
	"useEffect",
	"useLayoutEffect",
	"useInsertionEffect",
	"useMemo",
	"useCallback",
	"React.useMemo",
	"React.useCallback",
]);
/** How an import shape breaks a helper: no binding, a type-only binding, or output that does not parse. */
type ImportFailure = "unbound" | "typeOnly" | "unparsed";

interface ImportLimit {
	id: "LIMIT-IMPORT-ALIAS" | "LIMIT-IMPORT-TYPE" | "LIMIT-IMPORT-NAMESPACE";
	/** The helpers this import shape leaves without a usable binding when the plugin needs them. */
	breaks: Array<string>;
	failure: ImportFailure;
}

const IMPORT_LIMITS: Record<RuntimeImport, ImportLimit | null> = {
	none: null,
	canon: null,
	canonMemo: null,
	canonAlias: { id: "LIMIT-IMPORT-ALIAS", breaks: ["__haeshCanon"], failure: "unbound" },
	typeOnly: { id: "LIMIT-IMPORT-TYPE", breaks: ["__haeshCanon", "__haeshMemo"], failure: "typeOnly" },
	namespace: { id: "LIMIT-IMPORT-NAMESPACE", breaks: ["__haeshCanon", "__haeshMemo"], failure: "unparsed" },
};
/** The helper imports a module already has, written as the site observation names them. */
const EXISTING_HELPERS: Record<RuntimeImport, Array<string>> = {
	none: [],
	canon: ["__haeshCanon"],
	canonMemo: ["__haeshCanon", "__haeshMemo"],
	canonAlias: ["__haeshCanon as canonAlias"],
	typeOnly: [],
	namespace: [],
};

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

function model(plan: Plan): Expected {
	const { module, effective: options } = plan;
	const enabled = module.fileDirective === "none";
	const memo: Array<string> = [];
	const attrs: Array<string> = [];
	const deps: Array<string> = [];
	const pinnedDirectiveAttrs: Array<string> = [];
	let optOutFunctions = 0;

	const visitElement = (node: Element, off: boolean, pinned: boolean): void => {
		if (node.kind !== "fragment") {
			for (const attr of node.attrs.props) {
				if (attr.value.kind !== "expression") continue;
				const literal = attr.value.expr.kind === "object" || attr.value.expr.kind === "array";
				if (!literal || off || !enabled || !options.canonicalizeJsxProps) continue;
				attrs.push(attr.id);
				if (pinned) pinnedDirectiveAttrs.push(attr.id);
			}
		}
		for (const child of node.children) if (child.kind !== "text" && child.kind !== "value") visitElement(child, off, pinned);
	};
	const visitHooks = (hooks: ReadonlyArray<Hook>, off: boolean): void => {
		for (const entry of hooks) {
			if (off || !enabled || !options.canonicalizeHookDeps || !DEP_HOOKS.has(entry.callee) || entry.deps === null) continue;
			if (entry.deps.some((element) => element.kind === "spread")) continue;
			entry.deps.forEach((element, index) => {
				if (element.kind !== "literal" && element.kind !== "hole") deps.push(`h${entry.id}[${index}]`);
			});
		}
	};
	const visitBody = (body: Body): void => {
		if (body.kind === "noJsx") return;
		if (body.kind === "expression") return visitElement(body.root, false, false);
		const off = body.directive === "noHaesh";
		const pinned = body.directive === "strictThenNoHaesh";
		if (off) optOutFunctions++;
		visitHooks(body.hooks, off);
		if (body.inner !== null) {
			if (body.inner.directive === "noHaesh") optOutFunctions++;
			const innerOff = off || body.inner.directive === "noHaesh";
			const innerPinned = pinned || body.inner.directive === "strictThenNoHaesh";
			visitHooks(body.inner.hooks, innerOff);
			if (body.inner.nested !== null) visitElement(body.inner.nested, innerOff, innerPinned);
			visitElement(body.inner.root, innerOff, innerPinned);
		}
		visitElement(body.root, off, pinned);
	};

	if (enabled && options.memo) {
		memo.push("Show");
		for (const entry of module.components) {
			const optOut = entry.body.kind === "block" && entry.body.directive === "noHaesh";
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
			fallback.body.directive !== "noHaesh"
		) {
			memo.push("default");
		}
	}
	for (const entry of module.components) visitBody(entry.body);
	if (module.defaultComponent !== null) visitBody(module.defaultComponent.body);

	const used = [...(memo.length > 0 ? ["__haeshMemo"] : []), ...(attrs.length + deps.length > 0 ? ["__haeshCanon"] : [])];
	const imports = [...new Set([...EXISTING_HELPERS[module.runtimeImport], ...used])];
	return {
		sites: { memo: memo.sort(), attrs: attrs.sort(), deps: deps.sort(), imports: imports.sort(), canonTotal: attrs.length + deps.length },
		optOutFunctions,
		pinnedDirectiveAttrs,
		importLimit: importLimitFor(module.runtimeImport, used),
		renderable: renderableNames(module),
	};
}

/** The limit that applies only when the module needs a helper its import shape breaks. */
function importLimitFor(runtimeImport: RuntimeImport, used: ReadonlyArray<string>): ImportLimit | null {
	const limit = IMPORT_LIMITS[runtimeImport];
	return limit !== null && used.some((helper) => limit.breaks.includes(helper)) ? limit : null;
}

/** True when the module's import limit is one of `ids`, so the calling law does not judge it. */
function skippedBy(expected: Expected, ...ids: Array<ImportLimit["id"]>): boolean {
	return expected.importLimit !== null && ids.includes(expected.importLimit.id);
}

function siteCount(expected: Expected): number {
	return expected.sites.memo.length + expected.sites.canonTotal;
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

function isCallTo(node: t.Node, name: string): boolean {
	return t.isCallExpression(node) && t.isIdentifier(node.callee, { name });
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

function lastArrayArgument(node: t.CallExpression): t.ArrayExpression | null {
	const last = node.arguments[node.arguments.length - 1];
	return last !== undefined && t.isArrayExpression(last) ? last : null;
}

function attributeName(node: t.JSXAttribute): string {
	const name = t.isJSXNamespacedName(node.name) ? node.name.name.name : node.name.name;
	return name.replace(/^data-/, "");
}

function memoSite(path: NodePath<t.CallExpression>): string {
	const parent = path.parentPath;
	if (parent?.isExportDefaultDeclaration()) return "default";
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

function observeSites(code: string, id: string): Sites {
	const memo: Array<string> = [];
	const attrs: Array<string> = [];
	const deps: Array<string> = [];
	const imports: Array<string> = [];
	let canonTotal = 0;
	let hookIndex = 0;
	traverse(parse(code, id, true), {
		CallExpression(path) {
			if (isCallTo(path.node, "__haeshMemo")) memo.push(memoSite(path));
			if (isCallTo(path.node, "__haeshCanon")) canonTotal++;
			if (!isHookCall(path.node) || path.node.arguments.length === 0) return;
			const index = hookIndex++;
			lastArrayArgument(path.node)?.elements.forEach((element, position) => {
				if (element !== null && isCallTo(element, "__haeshCanon")) deps.push(`h${index}[${position}]`);
			});
		},
		JSXAttribute(path) {
			const value = path.node.value;
			if (t.isJSXExpressionContainer(value) && isCallTo(value.expression, "__haeshCanon")) attrs.push(attributeName(path.node));
		},
		ImportDeclaration(path) {
			for (const specifier of path.node.specifiers) {
				if (!t.isImportSpecifier(specifier)) continue;
				const imported = importedName(specifier);
				if (imported.startsWith("__haesh")) imports.push(imported === specifier.local.name ? imported : `${imported} as ${specifier.local.name}`);
			}
		},
	});
	return { memo: memo.sort(), attrs: attrs.sort(), deps: deps.sort(), imports: imports.sort(), canonTotal };
}

function slice(code: string, node: t.Node): string {
	return code.slice(node.start ?? 0, node.end ?? 0);
}

/** For each function whose first directive is "use no haesh": the text of its JSX attributes and hook dependency arrays. */
function observeOptOut(code: string, id: string): Array<Array<string>> {
	const functions: Array<Array<string>> = [];
	traverse(parse(code, id, true), {
		Function(path) {
			const body = path.node.body;
			if (!t.isBlockStatement(body) || body.directives[0]?.value.value !== "use no haesh") return;
			const texts: Array<string> = [];
			path.traverse({
				JSXAttribute(inner) {
					const value = inner.node.value;
					texts.push(`${attributeName(inner.node)}=${value === null || value === undefined ? "" : slice(code, value)}`);
				},
				CallExpression(inner) {
					const array = isHookCall(inner.node) ? lastArrayArgument(inner.node) : null;
					if (array !== null) texts.push(slice(code, array));
				},
			});
			functions.push(texts);
		},
	});
	return functions;
}

/** The code with each hook dependency `__haeshCanon(__haeshCanon(x))` printed as its inner call (LIMIT-HOOKDEPS-IDEMPOTENT). */
function unwrapDoubleCanon(code: string, id: string): string {
	const edits: Array<{ start: number; end: number; text: string }> = [];
	traverse(parse(code, id, true), {
		CallExpression(path) {
			const array = isHookCall(path.node) ? lastArrayArgument(path.node) : null;
			for (const element of array?.elements ?? []) {
				if (element === null || !isCallTo(element, "__haeshCanon") || !t.isCallExpression(element)) continue;
				const inner = element.arguments[0];
				if (inner === undefined || !isCallTo(inner, "__haeshCanon")) continue;
				edits.push({ start: element.start ?? 0, end: element.end ?? 0, text: slice(code, inner) });
			}
		},
	});
	return edits.sort((a, b) => b.start - a.start).reduce((text, edit) => `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`, code);
}

interface Binding {
	local: string;
	imported: string;
	source: string;
	typeOnly: boolean;
	namespace: boolean;
}

interface ImportObservation {
	used: Array<string>;
	bindings: Array<Binding>;
}

/** Parsed strictly as an ES module: the helpers the output calls, and every import binding. */
function observeImports(code: string, id: string): ImportObservation {
	const used = new Set<string>();
	const bindings: Array<Binding> = [];
	traverse(parse(code, id, false), {
		CallExpression(path) {
			for (const name of ["__haeshMemo", "__haeshCanon"]) if (isCallTo(path.node, name)) used.add(name);
		},
		ImportDeclaration(path) {
			const declaration = path.node;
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
	return { used: [...used].sort(), bindings };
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

function renderAll(code: string, id: string, names: ReadonlyArray<string>, props: History["props"]): Array<Rendered> {
	let exported: Record<string, unknown>;
	try {
		const compiled = esbuildTransform(code, { loader: id.endsWith(".tsx") ? "tsx" : "jsx", jsx: "automatic", format: "cjs" }).code;
		const module = { exports: {} as Record<string, unknown> };
		new Function("require", "module", "exports", compiled)(load, module, module.exports);
		exported = module.exports;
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
	observe("sites", attempt(() => observeSites(first.code, plan.id)));
	observe("opt-out", attempt(() => ({ output: observeOptOut(first.code, plan.id), baseline: observeOptOut(baseline.code, plan.id) })));
	observe("imports", attempt(() => observeImports(first.code, plan.id)));
	observe(
		"idempotence",
		attempt(() => {
			const second = runBabel(first.code, plan.id, [haesh]).code;
			const again = runBabel(first.code, plan.id, []).code;
			return { second, again, secondUnwrapped: unwrapDoubleCanon(second, plan.id) };
		}),
	);
	observe(
		"vite",
		attempt(() => {
			const result = viteTransform(plan.source, plan.id, { ...plan.options, memo: plan.effective.memo, canonicalizeJsxProps: plan.effective.canonicalizeJsxProps });
			return result === null ? null : observeSites(result.code, plan.id);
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
	/** The second run with one nested `__haeshCanon` call unwrapped in each hook dependency. */
	secondUnwrapped: string;
}

interface OptOutObservation {
	output: Array<Array<string>>;
	baseline: Array<Array<string>>;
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
const BUG_FIXED = "bug fixed: remove this limit";

/** The exact idempotence comparison; under canonicalizeHookDeps the double wrap of LIMIT-HOOKDEPS-IDEMPOTENT is unwrapped first. */
function idempotenceVerdict(plan: Plan, value: IdempotenceObservation, law: string): Verdict {
	const actual = plan.effective.canonicalizeHookDeps ? value.secondUnwrapped : value.second;
	return differs("idempotence", law, actual, value.again, "the plugin changed its own output") ?? pass;
}

function checkIdempotent(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	if (skippedBy(expected, "LIMIT-IMPORT-NAMESPACE")) return pass;
	const value = read<IdempotenceObservation>(trace, "idempotence", L_IDEMPOTENT);
	if (isVerdict(value)) return value;
	if (expected.sites.deps.length > 0 && !value.second.includes("__haeshCanon(__haeshCanon(")) {
		return violation("idempotence", `${BUG_FIXED} LIMIT-HOOKDEPS-IDEMPOTENT`, L_IDEMPOTENT, {
			actual: value.second,
			expected: "a dependency wrapped twice",
		});
	}
	return idempotenceVerdict(plan, value, L_IDEMPOTENT);
}

function stripSpace(texts: Array<Array<string>>): Array<Array<string>> {
	return texts.map((entries) => entries.map((entry) => entry.replace(/\s+/g, "")));
}

function checkOptOut(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	if (skippedBy(expected, "LIMIT-IMPORT-NAMESPACE")) return pass;
	const transformed = read<TransformObservation>(trace, "transform", L_OPT_OUT);
	if (isVerdict(transformed)) return transformed;
	if (plan.module.fileDirective !== "none") {
		return (
			differs("transform", L_OPT_OUT, transformed.code, transformed.baseline, "a file with the file directive changed") ??
			differs("transform", L_OPT_OUT, transformed.modified, false, "a file with the file directive reports haeshModified") ??
			pass
		);
	}
	const sites = read<Sites>(trace, "sites", L_OPT_OUT);
	if (isVerdict(sites)) return sites;
	if (expected.pinnedDirectiveAttrs.length > 0 && !expected.pinnedDirectiveAttrs.every((id) => sites.attrs.includes(id))) {
		return violation("sites", `${BUG_FIXED} LIMIT-DIRECTIVE-POSITION`, L_OPT_OUT, {
			actual: sites.attrs,
			expected: expected.pinnedDirectiveAttrs,
		});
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
	if (skippedBy(expected, "LIMIT-IMPORT-NAMESPACE")) return pass;
	const sites = read<Sites>(trace, "sites", L_SITES);
	if (isVerdict(sites)) return sites;
	const vite = read<Sites | null>(trace, "vite", L_SITES);
	if (isVerdict(vite)) return vite;
	const [babelSites, owedSites] =
		expected.importLimit === null ? [sites, expected.sites] : [withoutImports(sites), withoutImports(expected.sites)];
	return (
		differs("sites", L_SITES, babelSites, owedSites, "the Babel plugin's wrap sites differ from the model") ??
		(siteCount(expected) === 0
			? differs("vite", L_SITES, vite, null, "Vite returned code for a module with no wrap site")
			: vite === null
				? violation("vite", "Vite returned null for a module with wrap sites", L_SITES)
				: differs("vite", L_SITES, withoutImports(vite), withoutImports(expected.sites), "Vite's wrap sites differ from the model")) ??
		pass
	);
}

function checkRender(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	if (skippedBy(expected, "LIMIT-IMPORT-ALIAS", "LIMIT-IMPORT-TYPE", "LIMIT-IMPORT-NAMESPACE")) return pass;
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

function checkComposition(_plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	if (skippedBy(expected, "LIMIT-IMPORT-NAMESPACE")) return pass;
	const value = read<CompositionObservation>(trace, "composition", L_COMPOSITION);
	if (isVerdict(value)) return value;
	return differs("composition", L_COMPOSITION, value.onePass, value.twoPass, "one pass [haesh, X] differs from haesh, then X") ?? pass;
}

/** True when `bindings` of a helper show the failure the limit pins. */
function showsFailure(failure: ImportFailure, helper: string, bindings: Array<Binding>): boolean {
	if (failure === "unbound") return bindings.length === 0;
	return failure === "typeOnly" && bindings.length === 1 && bindings[0].imported === helper && bindings[0].typeOnly;
}

/** The first broken clause of the runtime import law; under an import limit, its own failure is required and any other is a violation. */
function checkImports(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): Verdict {
	const limit = expected.importLimit;
	const fixed = (actual: unknown, owed: string): Verdict => violation("imports", `${BUG_FIXED} ${limit?.id ?? ""}`, L_IMPORTS, { actual, expected: owed });
	if (limit?.failure === "unparsed") {
		const raw = trace.find((entry) => entry.checkpoint === "imports")?.value;
		return isFailed(raw) ? pass : fixed(raw, "output that does not parse as an ES module");
	}
	const value = read<ImportObservation>(trace, "imports", L_IMPORTS);
	if (isVerdict(value)) return value;
	let pinned = false;
	for (const helper of value.used) {
		const bindings = value.bindings.filter((binding) => binding.local === helper);
		if (limit !== null && limit.breaks.includes(helper) && showsFailure(limit.failure, helper, bindings)) {
			pinned = true;
			continue;
		}
		const usable = bindings.filter((binding) => binding.imported === helper && !binding.typeOnly && !binding.namespace && binding.source.endsWith("/runtime"));
		if (bindings.length !== 1 || usable.length !== 1) {
			return violation("imports", `${helper} does not have exactly one value binding from the runtime module`, L_IMPORTS, {
				actual: bindings,
				expected: [{ local: helper, imported: helper, source: "<runtime>", typeOnly: false, namespace: false }],
			});
		}
	}
	const locals = value.bindings.map((binding) => binding.local);
	const duplicates = locals.filter((local, index) => locals.indexOf(local) !== index);
	if (duplicates.length > 0) return violation("imports", "a local name is imported twice", L_IMPORTS, { actual: duplicates, expected: [] });
	const idempotence = read<IdempotenceObservation>(trace, "idempotence", L_IMPORTS);
	if (isVerdict(idempotence)) return idempotence;
	const stable = idempotenceVerdict(plan, idempotence, L_IMPORTS);
	if (stable.kind !== "pass") return stable;
	return limit !== null && !pinned ? fixed(value.bindings, `a ${limit.failure} binding of ${limit.breaks.join(" or ")}`) : pass;
}

function replace(trace: ReadonlyArray<Observation>, checkpoint: string, change: (value: unknown) => unknown): ReadonlyArray<Observation> {
	return trace.map((entry) => (entry.checkpoint === checkpoint ? { ...entry, value: change(entry.value) } : entry));
}

/** A trace whose import observation is one valid binding per used helper, and whose second run equals the first. */
function validImports(trace: ReadonlyArray<Observation>): ReadonlyArray<Observation> {
	const valid: ImportObservation = {
		used: ["__haeshCanon", "__haeshMemo"],
		bindings: ["__haeshCanon", "__haeshMemo"].map((name) => ({ local: name, imported: name, source: "x/runtime", typeOnly: false, namespace: false })),
	};
	const same = { second: "a", again: "a", secondUnwrapped: "a" };
	return replace(
		replace(trace, "imports", () => valid),
		"idempotence",
		() => same,
	);
}

// ---------------------------------------------------------------- laws

const shared = { resolve, model, reached, driver, histories, timeout: TIMEOUT_MS };
const AUTHORITY = "babel-plugin/README.md:3-10. Approved by Martin Adamko, 2026-12-10.";
const LIMIT_SCOPE = "a module needs a helper its import shape breaks (__haeshCanon for LIMIT-IMPORT-ALIAS, any helper for LIMIT-IMPORT-TYPE and LIMIT-IMPORT-NAMESPACE)";
const NAMESPACE_SKIP = `LIMIT-IMPORT-NAMESPACE (temporary, until session extract-parser-neutral-h): when ${LIMIT_SCOPE}, the output does not parse, so this law skips the module.`;
const IMPORT_SKIP = `LIMIT-IMPORT-ALIAS, LIMIT-IMPORT-TYPE, LIMIT-IMPORT-NAMESPACE (temporary, until session extract-parser-neutral-h): when ${LIMIT_SCOPE}, the output does not run, so this law skips the module.`;

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-idempotent",
	law: {
		statement:
			"For every generated module and option combination, transformSync with the plugin applied to the plugin's own output gives the code transformSync prints for that output without the plugin.",
		authority: AUTHORITY,
		limits: `LIMIT-HOOKDEPS-IDEMPOTENT (temporary, until session extract-parser-neutral-h): under canonicalizeHookDeps a second run wraps __haeshCanon(x) again, so under that option one nested __haeshCanon call in each hook dependency is unwrapped before the exact comparison, and every history with a dependency site requires the double wrap. ${NAMESPACE_SKIP} Grammar limits as in the header.`,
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
					return { ...entry, second: `${entry.second};`, secondUnwrapped: `${entry.secondUnwrapped};` };
				}),
		},
		{
			name: "the second run changes a hook dependency array",
			law: L_IDEMPOTENT,
			history: { constructed: EVERY_FORM },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, secondUnwrapped: entry.secondUnwrapped.replace("[__haeshCanon(p_local)", "[p_local") };
				}),
		},
		{
			name: "the second run changes the output under LIMIT-IMPORT-TYPE",
			law: L_IDEMPOTENT,
			history: { constructed: PIN_IMPORT_TYPE },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, second: `${entry.second};`, secondUnwrapped: `${entry.secondUnwrapped};` };
				}),
		},
		{
			name: "LIMIT-HOOKDEPS-IDEMPOTENT is fixed",
			law: L_IDEMPOTENT,
			difference: BUG_FIXED,
			history: { constructed: PIN_HOOKDEPS },
			corrupt: (trace) =>
				replace(trace, "idempotence", (value) => {
					const entry = value as IdempotenceObservation;
					return { ...entry, second: entry.again, secondUnwrapped: entry.again };
				}),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-opt-out",
	law: {
		statement:
			'For every generated module and option combination, a file with the "use no haesh" file directive comes out as transformSync prints it without the plugin, with haeshModified not true; and inside every function whose first directive is "use no haesh" each JSX attribute value and hook dependency array is printed as without the plugin.',
		authority: AUTHORITY,
		limits: `LIMIT-DIRECTIVE-POSITION (temporary, until session extract-parser-neutral-h): "use no haesh" counts only as the first function directive; every history with "use strict"; "use no haesh" over an object or array prop requires that prop to be canonicalized. Whether an opted-out component is memo-wrapped is judged by haesh-transform-wrap-sites. Attribute and dependency text is compared without whitespace. ${NAMESPACE_SKIP}`,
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
					return { ...entry, output: entry.output.map((texts) => texts.map((text) => text.replace("={", "={__haeshCanon("))) };
				}),
		},
		{
			name: "an opted-out function appears under LIMIT-IMPORT-ALIAS",
			law: L_OPT_OUT,
			history: { constructed: PIN_IMPORT_ALIAS },
			corrupt: (trace) =>
				replace(trace, "opt-out", (value) => {
					const entry = value as OptOutObservation;
					return { output: [...entry.output, []], baseline: [...entry.baseline, []] };
				}),
		},
		{
			name: "LIMIT-DIRECTIVE-POSITION is fixed",
			law: L_OPT_OUT,
			difference: BUG_FIXED,
			history: { constructed: PIN_DIRECTIVE },
			corrupt: (trace) => replace(trace, "sites", (value) => ({ ...(value as Sites), attrs: [] })),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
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
		{
			name: "a changed file reports haeshModified false under LIMIT-IMPORT-NAMESPACE",
			law: L_MODIFIED,
			history: { constructed: PIN_IMPORT_NAMESPACE },
			corrupt: (trace) => replace(trace, "transform", (value) => ({ ...(value as TransformObservation), modified: false })),
		},
	],
});

oracleProperty({
	...shared,
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh", "vite-plugin/src/transform.ts#transform"],
	id: "haesh-transform-wrap-sites",
	law: {
		statement:
			'For every generated module and option combination, the plugin wraps in __haeshMemo exactly the capitalized top-level components declared as a function declaration, a const or let arrow or function expression, an exported one, or an export default function (named or anonymous) that are not async or generators, contain JSX and have no first "use no haesh" (memo on); in __haeshCanon exactly the object and array literal attribute values other than key and ref outside opted-out functions (canonicalizeJsxProps on), and the non-primitive, non-hole elements of the last-argument array literal of useEffect, useLayoutEffect, useInsertionEffect, useMemo, useCallback, React.useMemo and React.useCallback when it has no spread (canonicalizeHookDeps on); nothing under the file directive; and its __haesh imports are the helpers the module imported plus the ones it used. The Vite transform returns null exactly when the model predicts no site, and otherwise the same wrap sites.',
		authority: AUTHORITY,
		limits: `Import sources are not compared: any source is accepted, and Vite's imports are not compared. LIMIT-DIRECTIVE-POSITION: the model predicts today's behavior for "use strict"; "use no haesh" (no opt-out). Under LIMIT-IMPORT-ALIAS and LIMIT-IMPORT-TYPE Babel's imports are not compared; haesh-transform-runtime-import judges them. ${NAMESPACE_SKIP} Grammar limits as in the header.`,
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
			name: "one memo wrap is missing under LIMIT-IMPORT-ALIAS",
			law: L_SITES,
			history: { constructed: PIN_IMPORT_ALIAS },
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
		limits: `Static server markup only: effects, memo comparisons and re-renders are not exercised. Async and generator components are not rendered. ${IMPORT_SKIP} Grammar limits as in the header.`,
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
	owns: ["babel-plugin/src/index.ts#babelPluginHaesh"],
	id: "haesh-transform-composition",
	law: {
		statement:
			"For every generated module and option combination, file and function directives included, transformSync with the plugins [haesh, X] in one pass gives the same code as haesh, then X, in two passes, where X renames every p_<name> identifier to q_<name>.",
		authority:
			"Approved by Martin Adamko, 2026-12-10 (Metro runs haesh in one pass with the React Native preset; a file directive must not stop other plugins).",
		limits: `X is one fixed renaming plugin that runs after haesh; other plugin orders are not checked. ${NAMESPACE_SKIP} Grammar limits as in the header.`,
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
		{
			name: "X misses the one-pass run under LIMIT-IMPORT-TYPE",
			law: L_COMPOSITION,
			history: { constructed: PIN_IMPORT_TYPE },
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
			"For every generated module and option combination, existing runtime imports included, the output parses as an ES module, every helper it calls (__haeshMemo, __haeshCanon) has exactly one value binding, imported under its own name from the runtime module (not type-only, not a namespace), no local name is imported twice, and a second run changes nothing.",
		authority: "Approved by Martin Adamko, 2026-12-10 (requested by the transform-core session).",
		limits:
			'The runtime module is any source ending in "/runtime". LIMIT-IMPORT-ALIAS, LIMIT-IMPORT-TYPE, LIMIT-IMPORT-NAMESPACE (temporary, until session extract-parser-neutral-h): with import { __haeshCanon as canonAlias }, import type { Foo } or import * as R from the runtime and at least one site, the law requires the own failure of that shape (no __haeshCanon binding, a type-only helper binding, output that does not parse); any other failure is a violation. LIMIT-HOOKDEPS-IDEMPOTENT: the second run is compared exactly after one nested __haeshCanon call in each hook dependency is unwrapped under canonicalizeHookDeps.',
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
			name: "a helper is imported twice under LIMIT-IMPORT-ALIAS",
			law: L_IMPORTS,
			history: { constructed: PIN_IMPORT_ALIAS },
			corrupt: (trace) =>
				replace(trace, "imports", (value) => {
					const entry = value as ImportObservation;
					return { ...entry, bindings: [...entry.bindings, ...entry.bindings.filter((binding) => binding.local === "__haeshMemo")] };
				}),
		},
		{
			name: "a helper is a value binding from another module under LIMIT-IMPORT-TYPE",
			law: L_IMPORTS,
			history: { constructed: PIN_IMPORT_TYPE },
			corrupt: (trace) =>
				replace(trace, "imports", (value) => {
					const entry = value as ImportObservation;
					return { ...entry, bindings: entry.bindings.map((binding) => ({ ...binding, typeOnly: false, source: "elsewhere" })) };
				}),
		},
		{
			name: "LIMIT-IMPORT-ALIAS is fixed",
			law: L_IMPORTS,
			difference: BUG_FIXED,
			history: { constructed: PIN_IMPORT_ALIAS },
			corrupt: validImports,
		},
		{
			name: "LIMIT-IMPORT-TYPE is fixed",
			law: L_IMPORTS,
			difference: BUG_FIXED,
			history: { constructed: PIN_IMPORT_TYPE },
			corrupt: validImports,
		},
		{
			name: "LIMIT-IMPORT-NAMESPACE is fixed",
			law: L_IMPORTS,
			difference: BUG_FIXED,
			history: { constructed: PIN_IMPORT_NAMESPACE },
			corrupt: validImports,
		},
	],
});
