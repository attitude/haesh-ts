import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: { haesh: new URL("./src/index.ts", import.meta.url).pathname },
	},
	test: {
		include: ["tests/**/*.oracle.ts"],
		pool: "forks",
		execArgv: ["--expose-gc"],
	},
});
