import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.oracle.ts"],
		pool: "forks",
		execArgv: ["--expose-gc"],
	},
});
