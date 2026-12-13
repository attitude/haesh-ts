import { types as t, type NodePath, type PluginObj, type PluginPass } from "@babel/core";
import {
	CANON_HELPER,
	isCanonHelperCall,
	isComponentName,
	isDepsHookCall,
	isOptedOut,
	isPrimitiveLiteral,
	type Callee,
	type LiteralKind,
} from "haesh-transform-core";

export interface HaeshBabelOptions {
	memo?: boolean; // default false — wrap top-level JSX components in __haeshMemo
	canonicalizeJsxProps?: boolean; // default false — wrap JSX object/array literal attrs
	canonicalizeHookDeps?: boolean; // default false — wrap non-primitive hook dep elements
	runtimeModule?: string; // default "haesh-react/runtime" — import source for helpers
}

// Per-file state lives on the PluginPass so one plugin instance can transform
// many files without leaking flags between them. `haeshModified` is mirrored to
// file metadata so transformSync callers can tell whether anything changed.
interface HaeshState extends PluginPass {
	haeshUsedMemo: boolean;
	haeshUsedCanon: boolean;
	haeshFileDisabled: boolean;
	haeshRuntimeModule: string;
}

/** True if a function's block body has the `"use no haesh"` directive. */
function fnHasNoHaesh(node: t.Function): boolean {
	const body = (node as { body?: t.Node }).body;
	if (!body || !t.isBlockStatement(body)) return false;
	return isOptedOut(body.directives.map((d) => d.value.value));
}

function literalKind(node: t.Node): LiteralKind | null {
	if (t.isStringLiteral(node)) return "string";
	if (t.isNumericLiteral(node)) return "number";
	if (t.isBooleanLiteral(node)) return "boolean";
	if (t.isNullLiteral(node)) return "null";
	if (t.isBigIntLiteral(node)) return "bigint";
	return null;
}

function toCallee(node: t.Node): Callee {
	if (t.isIdentifier(node)) return { type: "identifier", name: node.name };
	if (t.isMemberExpression(node)) {
		return {
			type: "member",
			computed: node.computed,
			objectName: t.isIdentifier(node.object) ? node.object.name : null,
			propertyName: t.isIdentifier(node.property) ? node.property.name : null,
		};
	}
	return { type: "other" };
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

/** True if the function's body contains (or is) a JSXElement or JSXFragment. */
function hasJsx(fnPath: NodePath): boolean {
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

const memoCall = (expr: t.Expression) =>
	t.callExpression(t.identifier("__haeshMemo"), [expr]);
const canonCall = (expr: t.Expression) =>
	t.callExpression(t.identifier(CANON_HELPER), [expr]);

function markModified(state: HaeshState): void {
	(state.file.metadata as Record<string, unknown>).haeshModified = true;
}

function importsHelper(path: NodePath, name: string, runtimeModule: string): boolean {
	const declaration = path.parentPath;
	return (
		path.isImportSpecifier() &&
		path.node.importKind !== "type" &&
		t.isIdentifier(path.node.imported, { name }) &&
		declaration !== null &&
		declaration.isImportDeclaration() &&
		declaration.node.importKind !== "type" &&
		declaration.node.source.value === runtimeModule
	);
}

function claimHelper(state: HaeshState, scope: NodePath["scope"], name: string): void {
	for (let current: NodePath["scope"] | undefined = scope; current; current = current.parent) {
		const binding = current.getOwnBinding(name);
		if (binding && !importsHelper(binding.path, name, state.haeshRuntimeModule)) current.rename(name);
	}
}

function markMemo(state: HaeshState): void {
	claimHelper(state, state.file.scope, "__haeshMemo");
	state.haeshUsedMemo = true;
	markModified(state);
}

function markCanon(state: HaeshState, scope: NodePath["scope"]): void {
	claimHelper(state, scope, CANON_HELPER);
	state.haeshUsedCanon = true;
	markModified(state);
}

function isMemoComponent(declPath: NodePath<t.FunctionDeclaration>): boolean {
	const node = declPath.node;
	return (!node.id || isComponentName(node.id.name)) && !node.async && !node.generator && !fnHasNoHaesh(node) && hasJsx(declPath);
}

function isMemoCall(node: t.Node): boolean {
	return t.isCallExpression(node) && t.isIdentifier(node.callee, { name: "__haeshMemo" });
}

function isMemoAssignment(path: NodePath): boolean {
	return path.isAssignmentExpression() && isMemoCall(path.node.right);
}

function wrapFunctionDeclaration(
	declPath: NodePath<t.FunctionDeclaration>,
	stmt: NodePath,
	state: HaeshState
): void {
	const id = declPath.node.id;
	if (!id || !isMemoComponent(declPath)) return;
	if (stmt.scope.getProgramParent().bindings[id.name].constantViolations.some(isMemoAssignment)) return;
	markMemo(state);
	stmt.insertAfter(
		t.expressionStatement(t.assignmentExpression("=", t.identifier(id.name), memoCall(t.identifier(id.name))))
	);
}

function wrapVariableDeclaration(
	declPath: NodePath<t.VariableDeclaration>,
	stmt: NodePath,
	state: HaeshState
): void {
	const named: t.Statement[] = [];
	for (const declaratorPath of declPath.get("declarations")) {
		const d = declaratorPath.node;
		if (!t.isIdentifier(d.id) || !isComponentName(d.id.name)) continue;
		const init = d.init;
		// Only wrap direct function definitions — skip CallExpression (memo/forwardRef/HOCs).
		if (!t.isArrowFunctionExpression(init) && !t.isFunctionExpression(init)) continue;
		if (init.async || (init as t.FunctionExpression).generator) continue;
		if (fnHasNoHaesh(init)) continue;
		const initPath = declaratorPath.get("init") as NodePath<t.Expression>;
		if (!hasJsx(initPath)) continue;
		markMemo(state);
		initPath.replaceWith(memoCall(init));
		named.push(
			t.expressionStatement(
				t.assignmentExpression("??=", t.memberExpression(t.identifier(d.id.name), t.identifier("displayName")), t.stringLiteral(d.id.name))
			)
		);
	}
	stmt.insertAfter(named);
}

function wrapDefaultExport(
	stmt: NodePath<t.ExportDefaultDeclaration>,
	state: HaeshState
): void {
	const declPath = stmt.get("declaration");
	if (!declPath.isFunctionDeclaration()) return;
	if (declPath.node.id) {
		wrapFunctionDeclaration(declPath, stmt, state);
	} else if (isMemoComponent(declPath)) {
		const decl = declPath.node;
		markMemo(state);
		declPath.replaceWith(memoCall(t.functionExpression(null, decl.params, decl.body, decl.generator, decl.async)));
	}
}

function handleTopLevel(stmt: NodePath, state: HaeshState): void {
	if (stmt.isFunctionDeclaration()) {
		wrapFunctionDeclaration(stmt, stmt, state);
	} else if (stmt.isVariableDeclaration()) {
		wrapVariableDeclaration(stmt, stmt, state);
	} else if (stmt.isExportNamedDeclaration() && stmt.node.declaration) {
		const declPath = stmt.get("declaration") as NodePath;
		if (declPath.isFunctionDeclaration()) {
			wrapFunctionDeclaration(declPath, stmt, state);
		} else if (declPath.isVariableDeclaration()) {
			wrapVariableDeclaration(declPath, stmt, state);
		}
	} else if (stmt.isExportDefaultDeclaration()) {
		wrapDefaultExport(stmt, state);
	}
}

export default function babelPluginHaesh(
	_api: unknown,
	options: HaeshBabelOptions = {}
): PluginObj<HaeshState> {
	const doMemo = options.memo ?? false;
	const doCanon = options.canonicalizeJsxProps ?? false;
	const doHookDeps = options.canonicalizeHookDeps ?? false;
	const runtimeModule = options.runtimeModule ?? "haesh-react/runtime";

	return {
		name: "babel-plugin-haesh",
		pre() {
			this.haeshUsedMemo = false;
			this.haeshUsedCanon = false;
			this.haeshRuntimeModule = runtimeModule;
		},
		visitor: {
			Program: {
				enter(programPath, state) {
					state.haeshFileDisabled = isOptedOut(
						programPath.node.directives.map((d) => d.value.value)
					);
					if (state.haeshFileDisabled || !doMemo) return;
					for (const stmt of programPath.get("body")) handleTopLevel(stmt, state);
				},
				exit(programPath, state) {
					if (!state.haeshUsedMemo && !state.haeshUsedCanon) return;
					const names: string[] = [];
					if (state.haeshUsedMemo) names.push("__haeshMemo");
					if (state.haeshUsedCanon) names.push(CANON_HELPER);

					let existing: NodePath<t.ImportDeclaration> | null = null;
					for (const stmt of programPath.get("body")) {
						if (
							stmt.isImportDeclaration() &&
							stmt.node.source.value === runtimeModule &&
							stmt.node.importKind !== "type" &&
							!stmt.node.specifiers.some((spec) => t.isImportNamespaceSpecifier(spec))
						) {
							existing = stmt;
							break;
						}
					}

					const toAdd = names.filter((n) => !programPath.scope.getBinding(n));
					const specifiers = toAdd.map((n) =>
						t.importSpecifier(t.identifier(n), t.identifier(n))
					);
					if (existing) {
						existing.pushContainer("specifiers", specifiers);
						programPath.scope.registerDeclaration(existing);
					} else {
						const [inserted] = programPath.unshiftContainer(
							"body",
							t.importDeclaration(specifiers, t.stringLiteral(runtimeModule))
						);
						programPath.scope.registerDeclaration(inserted);
					}
				},
			},
			JSXAttribute(attrPath, state) {
				if (!doCanon || state.haeshFileDisabled) return;
				if (enclosingNoHaesh(attrPath)) return;
				const nameNode = attrPath.node.name;
				const attrName = t.isJSXNamespacedName(nameNode)
					? nameNode.name.name
					: nameNode.name;
				if (attrName === "key" || attrName === "ref") return;
				const value = attrPath.node.value;
				if (!t.isJSXExpressionContainer(value)) return;
				const expr = value.expression;
				if (!t.isObjectExpression(expr) && !t.isArrayExpression(expr)) return;
				const exprPath = (attrPath.get("value") as NodePath).get(
					"expression"
				) as NodePath<t.Expression>;
				markCanon(state, attrPath.scope);
				exprPath.replaceWith(canonCall(expr));
			},
			// Canonicalize non-primitive hook dependency array elements.
			CallExpression(callPath, state) {
				if (!doHookDeps || state.haeshFileDisabled) return;
				if (enclosingNoHaesh(callPath)) return;
				if (!isDepsHookCall(toCallee(callPath.node.callee))) return;
				const args = callPath.node.arguments;
				const last = args[args.length - 1];
				if (!t.isArrayExpression(last)) return;
				// Leave the whole array untouched if it contains a spread element.
				if (last.elements.some((el) => el != null && t.isSpreadElement(el))) return;
				const lastPath = callPath.get(
					`arguments.${args.length - 1}`
				) as NodePath<t.ArrayExpression>;
				for (const elPath of lastPath.get("elements")) {
					const el = elPath.node;
					if (!el || isPrimitiveLiteral(literalKind(el))) continue;
					if (t.isCallExpression(el) && isCanonHelperCall(toCallee(el.callee))) continue;
					markCanon(state, elPath.scope);
					(elPath as NodePath<t.Expression>).replaceWith(canonCall(el as t.Expression));
				}
			},
		},
	};
}
