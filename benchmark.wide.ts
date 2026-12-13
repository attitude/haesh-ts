import { createHaesh } from "./src/index.ts";

const count = 1024;
const warmup = 12;
const samples = 19;

console.log("Fresh equal inputs, median nanoseconds per call");
for (const length of [4, 32, 256]) {
	const keys = Array.from({ length }, (_, i) => "field" + String(i).padStart(3, "0"));
	for (const shape of ["numbers", "strings", "mixed", "records", "objects"]) {
		const inputs = Array.from({ length: count }, (_, id) => {
			const numbers = keys.map((_, i) => id + i);
			if (shape === "numbers") return numbers;
			if (shape === "strings") return numbers.map(String);
			if (shape === "mixed") return numbers.map((n, i) => (i % 2 ? String(n) : n));
			if (shape === "objects") return numbers.map((value) => ({ value }));
			return Object.fromEntries(keys.map((key, i) => [key, numbers[i]]));
		});
		const [hash] = createHaesh();
		const expected = inputs.map((value) => hash(value));
		const times: number[] = [];
		for (let i = 0; i < warmup + samples; i++) {
			const fresh = inputs.map((value) =>
				Array.isArray(value) ? (shape === "objects" ? value.map((element) => ({ ...element })) : value.slice()) : { ...value }
			);
			let matches = 0;
			const start = performance.now();
			for (let j = 0; j < count; j++) matches += Number(hash(fresh[j]) === expected[j]);
			if (i >= warmup) times.push((performance.now() - start) * 1e6 / count);
			if (matches !== count) throw new Error("Identity changed");
		}
		console.log(shape, length, Math.round(times.sort((a, b) => a - b)[Math.floor(samples / 2)]));
	}
}
