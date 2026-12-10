# haesh-transform-core

Parser-neutral decision rules for the [haesh](../README.md) compiler plugins. The rules take names, directives and plain callee descriptions, not AST nodes. [`babel-plugin-haesh`](../babel-plugin/README.md) uses them, and `vite-plugin-haesh` uses them through that plugin. A plugin for another parser, for example SWC or oxc, can use the same rules.

| Export | What it decides |
| --- | --- |
| `isComponentName(name)` | The name starts with an uppercase letter |
| `isOptedOut(directives)` | The directives include `"use no haesh"` |
| `isPrimitiveLiteral(kind)` | The literal kind is a primitive, so it needs no canonicalization |
| `isCanonHelperCall(callee)` | The callee is `__haeshCanon`, so the value needs no second wrap |
| `isDepsHookCall(callee)` | The callee is `useX` or `React.useX` for a hook that takes a dependency array |
| `NO_HAESH_DIRECTIVE`, `CANON_HELPER` | The directive text and the helper name |

The hooks that take a dependency array are `useEffect`, `useLayoutEffect`, `useInsertionEffect`, `useMemo`, `useCallback` and `useImperativeHandle`.
