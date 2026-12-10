export const NO_HAESH_DIRECTIVE = "use no haesh";

export const CANON_HELPER = "__haeshCanon";

const DEPS_HOOK_NAMES = new Set([
	"useEffect",
	"useLayoutEffect",
	"useInsertionEffect",
	"useMemo",
	"useCallback",
	"useImperativeHandle",
]);

/** True if the name starts with an uppercase letter, the React component convention. */
export function isComponentName(name: string): boolean {
	return /^[A-Z]/.test(name);
}

/** True if any directive of a file or function body opts it out. */
export function isOptedOut(directives: readonly string[]): boolean {
	return directives.includes(NO_HAESH_DIRECTIVE);
}

export type LiteralKind = "string" | "number" | "boolean" | "null" | "bigint" | "regexp";

const PRIMITIVE_LITERAL_KINDS = new Set<LiteralKind>(["string", "number", "boolean", "null", "bigint"]);

/** True for literal kinds that are primitives and need no canonicalization. */
export function isPrimitiveLiteral(kind: LiteralKind | null): boolean {
	return kind !== null && PRIMITIVE_LITERAL_KINDS.has(kind);
}

export interface IdentifierCallee {
	type: "identifier";
	name: string;
}

export interface MemberCallee {
	type: "member";
	computed: boolean;
	objectName: string | null;
	propertyName: string | null;
}

export interface OtherCallee {
	type: "other";
}

export type Callee = IdentifierCallee | MemberCallee | OtherCallee;

/** True for a call of the canonicalization helper, which needs no second wrap. */
export function isCanonHelperCall(callee: Callee): boolean {
	return callee.type === "identifier" && callee.name === CANON_HELPER;
}

/** True for a bare `useX(...)` or `React.useX(...)` call of a hook that takes a deps array. */
export function isDepsHookCall(callee: Callee): boolean {
	switch (callee.type) {
		case "identifier":
			return DEPS_HOOK_NAMES.has(callee.name);
		case "member":
			return (
				!callee.computed &&
				callee.objectName === "React" &&
				callee.propertyName !== null &&
				DEPS_HOOK_NAMES.has(callee.propertyName)
			);
		case "other":
			return false;
	}
}
