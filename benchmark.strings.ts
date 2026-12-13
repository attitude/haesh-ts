import { createHaesh } from "./src/index.ts";

const count = 512;
let sink = 0;
console.log("Characters, string distribution, median nanoseconds per record");
for (const length of [128, 1024, 4096, 16384]) {
	for (const scenario of ["shared", "rotating", "distinct", "middle", "same samples", "equal copies"]) {
		const times: number[] = [];
		for (let sample = 0; sample < 15; sample++) {
			const [hash] = createHaesh();
			const unique = scenario === "shared" ? 1 : scenario === "rotating" ? 32 : count;
			const texts = Array.from({ length: unique }, (_, id) => {
				const key = String(id).padStart(3, "0");
				if (scenario === "middle") return key.padStart(length / 2, "x").padEnd(length, "x");
				if (scenario === "same samples") return key.padStart(11, "x").padEnd(length, "x");
				if (scenario === "equal copies") return String(sample).padEnd(length, "x");
				return key.padEnd(length, "x");
			});
			const records = Array.from({ length: count }, (_, id) => ({ id, text: texts[id % unique] }));
			const start = performance.now();
			for (const record of records) sink += hash(record).id;
			if (sample >= 4) times.push((performance.now() - start) * 1e6 / count);
		}
		times.sort((a, b) => a - b);
		console.log(length, scenario, Math.round(times[5]));
	}
}
console.log("Sum of record ids", sink);
