// Approach D: automatic JSX runtime that canonicalizes props before delegating
// to react's runtime. Wire via `jsxImportSource: "vite-plugin-haesh"`.
import { Fragment, jsx as reactJsx, jsxs as reactJsxs } from "react/jsx-runtime";
import { canonicalizeProps } from "./jsx-shared.ts";

export { Fragment };

export function jsx(type: any, props: any, key?: any): any {
	return reactJsx(type, canonicalizeProps(props), key);
}

export function jsxs(type: any, props: any, key?: any): any {
	return reactJsxs(type, canonicalizeProps(props), key);
}
