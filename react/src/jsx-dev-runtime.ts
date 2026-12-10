// Approach D (dev): delegates to react's jsx-dev-runtime with props canonicalization.
import { Fragment, jsxDEV as reactJsxDEV } from "react/jsx-dev-runtime";
import { canonicalizeProps } from "./jsx-shared.ts";

export { Fragment };

export function jsxDEV(
	type: any,
	props: any,
	key: any,
	isStaticChildren: any,
	source: any,
	self: any
): any {
	return reactJsxDEV(type, canonicalizeProps(props), key, isStaticChildren, source, self);
}
