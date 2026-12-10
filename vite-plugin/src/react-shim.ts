// Re-export shim — implementation lives in haesh-react. Keeps the
// "vite-plugin-haesh/react" alias replacement working. The star re-export
// carries the full react surface through at runtime; TS only models the
// explicit hook exports (haesh-react/react's own `export * from "react"` is
// invisible to TS because @types/react uses `export =`).
export * from "haesh-react/react";
export { default } from "haesh-react/react";
