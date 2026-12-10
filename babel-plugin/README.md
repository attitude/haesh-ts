# babel-plugin-haesh

Babel plugin for [haesh](../README.md) auto-memoization: wraps top-level JSX components in `__haeshMemo`, canonicalizes JSX object/array literal props and hook dependency arrays. `"use no haesh"` (file or function directive) opts out. Sets `metadata.haeshModified` when the file changed. The decision rules, for example which names are components and which hooks take a dependency array, come from [`haesh-transform-core`](../transform-core/README.md). The hook rule matches `useX(...)` and `React.useX(...)` calls of `useEffect`, `useLayoutEffect`, `useInsertionEffect`, `useMemo`, `useCallback` and `useImperativeHandle`.

| Option | Default | Effect |
| --- | --- | --- |
| `memo` | `false` | wrap capitalized top-level JSX components in `__haeshMemo(...)` |
| `canonicalizeJsxProps` | `false` | wrap JSX object/array literal attributes in `__haeshCanon(...)` |
| `canonicalizeHookDeps` | `false` | wrap non-primitive hook dep array elements in `__haeshCanon(...)` |
| `runtimeModule` | `"haesh-react/runtime"` | import source for the injected helpers |

Install `haesh-react` in your app too. It is a peer dependency: the plugin adds `haesh-react/runtime` imports to your source files.

```js
// babel.config.js
module.exports = {
	plugins: [["babel-plugin-haesh", { canonicalizeHookDeps: true }]],
};
```
