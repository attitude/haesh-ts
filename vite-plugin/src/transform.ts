import { transformSync, types as t, type PluginObj, type NodePath } from "@babel/core";

export interface HaeshPluginOptions {
	memo?: boolean; // default true — approach A
	canonicalizeJsxProps?: boolean; // default true — approach B kernel
	canonicalizeHookDeps?: boolean; // default false — approach C
	preset?: "inject" | "runtime" | "hybrid" | "runtime-hybrid"; // flag bundles; explicit flags override
	include?: RegExp; // default /\.[jt]sx$/
	exclude?: RegExp; // default /node_modules/
}

export interface ResolvedOptions {
	memo: boolean;
	canonicalizeJsxProps: boolean;
	canonicalizeHookDeps?: boolean;
}

const HOOK_NAMES = new Set([
	"useEffect",
	"useLayoutEffect",
	"useInsertionEffect",
	"useMemo",
	"useCallback",
	"useImperativeHandle",
]);

const RUNTIME = "vite-plugin-haesh/runtime";

function isUpper(name: string): boolean {
	return /^[A-Z]/.test(name);
}

/** True if a function's block body starts with the `"use no haesh"` directive. */
function fnHasNoHaesh(node: t.Function): boolean {
	const body = (node as { body?: t.Node }).body;
	if (!body || !t.isBlockStatement(body)) return false;
	const directives = body.directives;
	return directives.length > 0 && directives[0].value.value === "use no haesh";
}

/** True if any enclosing function carries the `"use no haesh"` directive. */
function enclosingNoHaesh(path: NodePath): boolean {
	let fn = path.getFunctionParent();
	while (fn) {
		if (fnHasNoHaesh(fn.node)) return true;
		fn = fn.getFunctionParent();
	}
	return false;
}

function isPrimitiveLiteral(node: t.Node): boolean {
	return (
		t.isStringLiteral(node) ||
		t.isNumericLiteral(node) ||
		t.isBooleanLiteral(node) ||
		t.isNullLiteral(node) ||
		t.isBigIntLiteral(node)
	);
}

/** Hook name for a bare `useX(...)` or `React.useX(...)` callee, else null. */
function calleeHookName(callee: t.Node): string | null {
	if (t.isIdentifier(callee)) return callee.name;
	if (
		t.isMemberExpression(callee) &&
		!callee.computed &&
		t.isIdentifier(callee.object) &&
		callee.object.name === "React" &&
		t.isIdentifier(callee.property)
	) {
		return callee.property.name;
	}
	return null;
}

/** True if the function's body contains (or is) a JSXElement or JSXFragment. */
function hasJsx(fnPath: NodePath): boolean {
	const body = (fnPath.node as { body?: t.Node }).body;
	if (body && (t.isJSXElement(body) || t.isJSXFragment(body))) return true;
	let found = false;
	fnPath.traverse({
		JSXElement(p) {
			found = true;
			p.stop();
		},
		JSXFragment(p) {
			found = true;
			p.stop();
		},
	});
	return found;
}

export function transform(
	code: string,
	id: string,
	options: ResolvedOptions
): { code: string; map: any } | null {
	const doMemo = options.memo;
	const doCanon = options.canonicalizeJsxProps;
	const doHookDeps = options.canonicalizeHookDeps ?? false;

	let usedMemo = false;
	let usedCanon = false;
	let modified = false;
	let fileDisabled = false;

	const isTs = /\.tsx?$/.test(id);
	const parserPlugins: string[] = ["jsx"];
	if (isTs) parserPlugins.push("typescript");

	const memoCall = (expr: t.Expression) =>
		t.callExpression(t.identifier("__haeshMemo"), [expr]);
	const canonCall = (expr: t.Expression) =>
		t.callExpression(t.identifier("__haeshCanon"), [expr]);

	function wrapFunctionDeclaration(declPath: NodePath<t.FunctionDeclaration>): void {
		const node = declPath.node;
		if (!node.id || !isUpper(node.id.name)) return;
		if (node.async || node.generator) return;
		if (fnHasNoHaesh(node)) return;
		if (!hasJsx(declPath)) return;
		const fnExpr = t.functionExpression(
			node.id,
			node.params,
			node.body,
			node.generator,
			node.async
		);
		declPath.replaceWith(
			t.variableDeclaration("const", [
				t.variableDeclarator(t.identifier(node.id.name), memoCall(fnExpr)),
			])
		);
		usedMemo = true;
		modified = true;
	}

	function wrapVariableDeclaration(declPath: NodePath<t.VariableDeclaration>): void {
		for (const declaratorPath of declPath.get("declarations")) {
			const d = declaratorPath.node;
			if (!t.isIdentifier(d.id) || !isUpper(d.id.name)) continue;
			const init = d.init;
			if (!init) continue;
			// Only wrap direct function definitions — skip CallExpression (memo/forwardRef/HOCs).
			if (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init)) continue;
			if (init.async || (init as t.FunctionExpression).generator) continue;
			if (fnHasNoHaesh(init)) continue;
			const initPath = declaratorPath.get("init") as NodePath<t.Expression>;
			if (!hasJsx(initPath)) continue;
			initPath.replaceWith(memoCall(init));
			usedMemo = true;
			modified = true;
		}
	}

	function wrapDefaultExport(stmt: NodePath<t.ExportDefaultDeclaration>): void {
		const decl = stmt.node.declaration;
		if (!t.isFunctionDeclaration(decl)) return;
		if (decl.id && !isUpper(decl.id.name)) return;
		if (decl.async || decl.generator) return;
		if (fnHasNoHaesh(decl)) return;
		const declPath = stmt.get("declaration") as NodePath;
		if (!hasJsx(declPath)) return;
		const fnExpr = t.functionExpression(
			decl.id ?? null,
			decl.params,
			decl.body,
			decl.generator,
			decl.async
		);
		declPath.replaceWith(memoCall(fnExpr));
		usedMemo = true;
		modified = true;
	}

	function handleTopLevel(stmt: NodePath): void {
		if (stmt.isFunctionDeclaration()) {
			wrapFunctionDeclaration(stmt);
		} else if (stmt.isVariableDeclaration()) {
			wrapVariableDeclaration(stmt);
		} else if (stmt.isExportNamedDeclaration() && stmt.node.declaration) {
			const declPath = stmt.get("declaration") as NodePath;
			if (declPath.isFunctionDeclaration()) {
				wrapFunctionDeclaration(declPath);
			} else if (declPath.isVariableDeclaration()) {
				wrapVariableDeclaration(declPath);
			}
		} else if (stmt.isExportDefaultDeclaration()) {
			wrapDefaultExport(stmt);
		}
	}

	const plugin = (): PluginObj => ({
		name: "haesh-transform",
		visitor: {
			Program: {
				enter(programPath) {
					// Approach F: file-level escape hatch.
					if (
						programPath.node.directives.some((d) => d.value.value === "use no haesh")
					) {
						fileDisabled = true;
						programPath.stop();
						return;
					}
					if (!doMemo) return;
					for (const stmt of programPath.get("body")) handleTopLevel(stmt);
				},
				exit(programPath) {
					if (!usedMemo && !usedCanon) return;
					const names: string[] = [];
					if (usedMemo) names.push("__haeshMemo");
					if (usedCanon) names.push("__haeshCanon");

					let existing: NodePath<t.ImportDeclaration> | null = null;
					for (const stmt of programPath.get("body")) {
						if (stmt.isImportDeclaration() && stmt.node.source.value === RUNTIME) {
							existing = stmt;
							break;
						}
					}

					const already = new Set<string>();
					if (existing) {
						for (const spec of existing.node.specifiers) {
							if (t.isImportSpecifier(spec) && t.isIdentifier(spec.imported)) {
								already.add(spec.imported.name);
							}
						}
					}

					const toAdd = names.filter((n) => !already.has(n));
					if (toAdd.length === 0) return;
					const specifiers = toAdd.map((n) =>
						t.importSpecifier(t.identifier(n), t.identifier(n))
					);
					if (existing) {
						existing.node.specifiers.push(...specifiers);
					} else {
						programPath.node.body.unshift(
							t.importDeclaration(specifiers, t.stringLiteral(RUNTIME))
						);
					}
				},
			},
			JSXAttribute(attrPath) {
				if (!doCanon || fileDisabled) return;
				if (enclosingNoHaesh(attrPath)) return;
				const nameNode = attrPath.node.name;
				const attrName = t.isJSXNamespacedName(nameNode)
					? nameNode.name.name
					: nameNode.name;
				if (attrName === "key" || attrName === "ref") return;
				const value = attrPath.node.value;
				if (!value || !t.isJSXExpressionContainer(value)) return;
				const expr = value.expression;
				if (!t.isObjectExpression(expr) && !t.isArrayExpression(expr)) return;
				const exprPath = (attrPath.get("value") as NodePath).get(
					"expression"
				) as NodePath<t.Expression>;
				exprPath.replaceWith(canonCall(expr));
				usedCanon = true;
				modified = true;
			},
			// Approach C: canonicalize non-primitive hook dependency array elements.
			CallExpression(callPath) {
				if (!doHookDeps || fileDisabled) return;
				if (enclosingNoHaesh(callPath)) return;
				const name = calleeHookName(callPath.node.callee);
				if (!name || !HOOK_NAMES.has(name)) return;
				const args = callPath.node.arguments;
				if (args.length === 0) return;
				const last = args[args.length - 1];
				if (!t.isArrayExpression(last)) return;
				// Leave the whole array untouched if it contains a spread element.
				if (last.elements.some((el) => el != null && t.isSpreadElement(el))) return;
				const lastPath = callPath.get(
					`arguments.${args.length - 1}`
				) as NodePath<t.ArrayExpression>;
				let changed = false;
				for (const elPath of lastPath.get("elements")) {
					const el = elPath.node;
					if (!el || isPrimitiveLiteral(el)) continue;
					(elPath as NodePath<t.Expression>).replaceWith(canonCall(el as t.Expression));
					changed = true;
				}
				if (changed) {
					usedCanon = true;
					modified = true;
				}
			},
		},
	});

	const result = transformSync(code, {
		filename: id,
		parserOpts: { plugins: parserPlugins as any },
		plugins: [plugin],
		sourceMaps: true,
		babelrc: false,
		configFile: false,
		ast: false,
		code: true,
	});

	if (!result || !modified || result.code == null) return null;
	return { code: result.code, map: result.map };
}
