import { heapStats } from "bun:jsc";
import { createHaesh } from "./src/index.ts";

const count = 100_000;
const inputs = Array.from({ length: count }, (_, id) => ({ id }));
const [hash, destroy] = createHaesh();

function heapSize() {
	Bun.gc(true);
	return heapStats().heapSize;
}

const start = heapSize();
const results = inputs.map((input) => hash(input));
const live = heapSize();
console.log("Live heap increase per flat record (bytes)", (live - start) / count);
if (!inputs.every((input, index) => hash(input) === results[index])) throw new Error("Identity changed");

destroy();
await Bun.sleep(0);
const reset = heapSize();
console.log("Heap increase per flat record after destroy with results held (bytes)", (reset - start) / count);
if (!inputs.every((input, index) => input.id === results[index].id)) throw new Error("Result changed");
if (hash(inputs[0]) === results[0]) throw new Error("Identity survived destroy");
