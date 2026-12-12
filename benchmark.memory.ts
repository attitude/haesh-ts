import { heapStats } from "bun:jsc";
import { createHaesh } from "./src/index.ts";

const count = 100_000;
const inputs = Array.from({ length: count }, (_, id) => ({ id }));
const [hash] = createHaesh();

function heapSize() {
	Bun.gc(true);
	return heapStats().heapSize;
}

const start = heapSize();
const results = inputs.map((input) => hash(input));
const live = heapSize();
console.log("Live heap increase per flat record (bytes)", (live - start) / count);
if (!inputs.every((input, index) => hash(input) === results[index])) throw new Error("Identity changed");
