import { transform, type HaeshPluginOptions } from "./transform.ts";
import type { Plugin } from "vite";

export type { HaeshPluginOptions };
export { transform };

const PRESETS = {
	// approaches A+B+C, all-Babel
	inject: { memo: true, canonicalizeJsxProps: true, canonicalizeHookDeps: true },
	// approach E via jsxImportSource; Babel does nothing
	runtime: { memo: false, canonicalizeJsxProps: false, canonicalizeHookDeps: false },
	// synthesis: runtime handles components+props, Babel handles dep arrays
	hybrid: { memo: false, canonicalizeJsxProps: false, canonicalizeHookDeps: true },
	// approach C′ synthesis: no Babel at all — memo jsx runtime + react shim
	// (resolve.alias) canonicalizes hook deps at runtime
	"runtime-hybrid": { memo: false, canonicalizeJsxProps: false, canonicalizeHookDeps: false },
} as const;

// No preset preserves the original behavior { memo, canonicalizeJsxProps, no hook-deps }.
const NO_PRESET = { memo: true, canonicalizeJsxProps: true, canonicalizeHookDeps: false };

export default function haesh(options: HaeshPluginOptions = {}): Plugin {
	const base = options.preset ? PRESETS[options.preset] : NO_PRESET;
	const memo = options.memo ?? base.memo;
	const canonicalizeJsxProps = options.canonicalizeJsxProps ?? base.canonicalizeJsxProps;
	const canonicalizeHookDeps = options.canonicalizeHookDeps ?? base.canonicalizeHookDeps;
	const include = options.include ?? /\.[jt]sx$/;
	const exclude = options.exclude ?? /node_modules/;
	const needsRuntimeJsx =
		options.preset === "runtime" ||
		options.preset === "hybrid" ||
		options.preset === "runtime-hybrid";
	const needsReactShim = options.preset === "runtime-hybrid";

	return {
		name: "vite-plugin-haesh",
		enforce: "pre",
		config() {
			if (!needsRuntimeJsx) return;
			// Point Vite's default esbuild JSX pipeline at the auto-memo runtime.
			// Users of @vitejs/plugin-react must additionally pass jsxImportSource to
			// that plugin — we can't reach into it.
			const esbuild = {
				jsx: "automatic" as const,
				jsxImportSource: "vite-plugin-haesh/memo",
			};
			if (!needsReactShim) return { esbuild };
			return {
				esbuild,
				resolve: {
					alias: [
						{
							// Exact match only: deep imports like `react/jsx-runtime`
							// are untouched. @vitejs/plugin-react users still need to
							// pass jsxImportSource to that plugin themselves.
							find: /^react$/,
							replacement: "vite-plugin-haesh/react",
							customResolver(this: any, source: string, importer: string | undefined) {
								// The shim itself imports `react` — resolve the real
								// react for it, or we'd alias into a cycle.
								if (importer && importer.includes("react-shim")) {
									return this.resolve("react", importer, { skipSelf: true });
								}
								return this.resolve(source, importer, { skipSelf: true });
							},
						},
					],
				},
			};
		},
		transform(code, id) {
			if (exclude.test(id) || !include.test(id)) return null;
			return transform(code, id, { memo, canonicalizeJsxProps, canonicalizeHookDeps });
		},
	};
}
