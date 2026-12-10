// Approach H: opt-in state hook that canonicalizes state values, so structurally
// equal fresh values collapse to the same reference and React can bail out.
import { useCallback, useState } from "react";
import { __haeshCanon } from "./runtime.ts";

export function useHaeshState<T>(
	initial: T | (() => T)
): [T, (value: T | ((prev: T) => T)) => void] {
	const [state, setState] = useState<T>(() =>
		__haeshCanon(typeof initial === "function" ? (initial as () => T)() : initial)
	);
	// Stable setter identity across renders.
	const setHaeshState = useCallback((value: T | ((prev: T) => T)) => {
		if (typeof value === "function") {
			setState((prev) => __haeshCanon((value as (prev: T) => T)(prev)));
		} else {
			setState(__haeshCanon(value));
		}
	}, []);
	return [state, setHaeshState];
}
