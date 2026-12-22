import { mkdirSync, writeFileSync } from "node:fs";
import { playground } from "../api/src/playground.ts";

const output = new URL("./dist/", import.meta.url);
mkdirSync(output, { recursive: true });
writeFileSync(new URL("index.html", output), playground);
