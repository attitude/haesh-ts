import { $ } from "bun";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One benchmark file on one runtime, the allowed relative and absolute increase of each case, and how to read the cases from its output. A case fails only when it exceeds both. */
interface Benchmark {
	file: string;
	runtime: "bun" | "node";
	limit: number;
	floor: number;
	cases: (output: string) => Array<[string, number]>;
}

/** The values of one case across rounds, per tree, and the benchmark that printed it. */
interface Samples {
	benchmark: Benchmark;
	base: number[];
	head: number[];
}

const rounds = 7;

function matches(pattern: RegExp) {
	return (output: string) => Array.from(output.matchAll(pattern), (match): [string, number] => [match[1], Number(match[2])]);
}

const honest = matches(/^ {2}(.+?) +([\d.]+) ns\/op/gm);
const wide = matches(/^(\w+ \d+) (\d+)$/gm);
const strings = matches(/^(\d+ [a-z ]+) (\d+)$/gm);

const benchmarks: Benchmark[] = [
	{ file: "benchmark.honest.ts", runtime: "bun", limit: 0.1, floor: 0, cases: (output) => honest(output.split("==========")[0]) },
	{ file: "benchmark.wide.ts", runtime: "bun", limit: 0.1, floor: 250, cases: wide },
	{ file: "benchmark.wide.ts", runtime: "node", limit: Infinity, floor: 0, cases: wide },
	{ file: "benchmark.strings.ts", runtime: "bun", limit: 0.1, floor: 250, cases: strings },
	{ file: "benchmark.strings.ts", runtime: "node", limit: Infinity, floor: 0, cases: strings },
	{ file: "benchmark.memory.ts", runtime: "bun", limit: 0.02, floor: 0, cases: matches(/^(.+ \(bytes\)) ([\d.]+)$/gm) },
];

function median(values: number[]) {
	return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

function run({ file, runtime }: Benchmark, cwd: string) {
	const result = Bun.spawnSync([runtime, file], { cwd });
	if (result.exitCode !== 0) throw new Error(`${runtime} ${file} failed in ${cwd}\n${result.stderr}`);
	return result.stdout.toString();
}

const root = await mkdtemp(join(tmpdir(), "haesh-bench-"));
const trees = { base: join(root, "base"), head: join(root, "head") };
try {
	for (const tree of Object.values(trees)) {
		await mkdir(tree);
		for (const file of new Set(benchmarks.map((benchmark) => benchmark.file))) await cp(file, join(tree, file));
		await symlink(join(process.cwd(), "node_modules"), join(tree, "node_modules"));
	}
	await $`git archive ${process.argv[2]} src | tar -x -C ${trees.base}`;
	await cp("src", join(trees.head, "src"), { recursive: true });

	const samples = new Map<string, Samples>();
	function measure(selected: Benchmark[]) {
		for (let round = 0; round < rounds; round++) {
			for (const benchmark of selected) {
				for (const tree of round % 2 ? (["head", "base"] as const) : (["base", "head"] as const)) {
					for (const [name, value] of benchmark.cases(run(benchmark, trees[tree]))) {
						const key = `${benchmark.runtime} ${benchmark.file} ${name}`;
						const entry = samples.get(key) ?? { benchmark, base: [], head: [] };
						entry[tree].push(value);
						samples.set(key, entry);
					}
				}
			}
		}
	}
	function change({ base, head }: Samples) {
		return median(head) / median(base) - 1;
	}
	function passes(entry: Samples) {
		return change(entry) <= entry.benchmark.limit || median(entry.head) - median(entry.base) <= entry.benchmark.floor;
	}
	function failing() {
		return new Set(Array.from(samples.values()).filter((entry) => !passes(entry)).map((entry) => entry.benchmark));
	}

	measure(benchmarks);
	measure(Array.from(failing()));

	console.log("| Case | Base | Head | Change | Result |\n| --- | ---: | ---: | ---: | --- |");
	for (const [name, entry] of samples) {
		const pass = passes(entry);
		if (!pass) process.exitCode = 1;
		console.log(`| ${name} | ${median(entry.base).toFixed(1)} | ${median(entry.head).toFixed(1)} | ${(change(entry) * 100).toFixed(1)}% | ${entry.benchmark.limit === Infinity ? "not checked" : pass ? "pass" : "fail"} |`);
	}
} finally {
	await rm(root, { recursive: true });
}
