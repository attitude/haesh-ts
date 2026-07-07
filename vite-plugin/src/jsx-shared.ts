import { __haeshCanon } from "./runtime.ts";

/**
 * Canonicalize a props object copy-on-write: for each own key except `children`
 * and `ref`, run __haeshCanon on the value. If nothing changed, the original
 * props object is returned; otherwise it is cloned once and the canonical values
 * written into the clone. `key` never appears in props with the automatic runtime.
 */
export function canonicalizeProps<P>(props: P): P {
	if (props === null || typeof props !== "object") return props;
	let clone: Record<string, unknown> | null = null;
	for (const key in props as Record<string, unknown>) {
		if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
		if (key === "children" || key === "ref") continue;
		const value = (props as Record<string, unknown>)[key];
		const canon = __haeshCanon(value);
		if (canon !== value) {
			if (clone === null) clone = { ...(props as Record<string, unknown>) };
			clone[key] = canon;
		}
	}
	return (clone as P) ?? props;
}
