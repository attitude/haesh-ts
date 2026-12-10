// Approach E (dev): jsx-dev-runtime with props canonicalization and auto-memo.
import { Fragment, jsxDEV as reactJsxDEV } from "react/jsx-dev-runtime";
import { canonicalizeProps } from "./jsx-shared.ts";
import { autoMemo } from "./jsx-runtime-memo.ts";

export { Fragment };

export function jsxDEV(
	type: any,
	props: any,
	key: any,
	isStaticChildren: any,
	source: any,
	self: any
): any {
	return reactJsxDEV(
		autoMemo(type) as any,
		canonicalizeProps(props),
		key,
		isStaticChildren,
		source,
		self
	);
}
