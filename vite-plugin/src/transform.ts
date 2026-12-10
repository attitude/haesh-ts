import { transformSync } from "@babel/core";
import babelPluginHaesh from "babel-plugin-haesh";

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

// Thin glue over babel-plugin-haesh: the AST logic lives there; this wrapper
// pins the runtime import to vite-plugin-haesh's re-export shim and keeps the
// null-on-unmodified contract Vite expects (read from Babel file metadata).
export function transform(
	code: string,
	id: string,
	options: ResolvedOptions
): { code: string; map: any } | null {
	const isTs = /\.tsx?$/.test(id);
	const parserPlugins: string[] = ["jsx"];
	if (isTs) parserPlugins.push("typescript");

	const result = transformSync(code, {
		filename: id,
		parserOpts: { plugins: parserPlugins as any },
		plugins: [
			[
				babelPluginHaesh,
				{
					memo: options.memo,
					canonicalizeJsxProps: options.canonicalizeJsxProps,
					canonicalizeHookDeps: options.canonicalizeHookDeps ?? false,
					runtimeModule: "vite-plugin-haesh/runtime",
				},
			],
		],
		sourceMaps: true,
		babelrc: false,
		configFile: false,
		ast: false,
		code: true,
	});

	if (!result || result.code == null) return null;
	if (!(result.metadata as { haeshModified?: boolean } | undefined)?.haeshModified) return null;
	return { code: result.code, map: result.map };
}
