// Re-export shim: the runtime moved to haesh-react. This module keeps the
// "vite-plugin-haesh/runtime" subpath (and injected imports) working.
export { __haeshCanon, __haeshMemo, __haeshPropsEqual } from "haesh-react/runtime";
