#!/usr/bin/env node
// Counts the Supported/Tested/REPL checkmarks in CHOICES.md's opcode coverage
// table, for keeping that section's intro paragraph numbers in sync after
// editing rows.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const choicesPath = join(dirname(fileURLToPath(import.meta.url)), "..", "CHOICES.md");
const lines = readFileSync(choicesPath, "utf8").split(/\r?\n/);

let supported = 0;
let tested = 0;
let repl = 0;
const missingTested = [];
const missingRepl = [];

for (const line of lines) {
   if (!line.startsWith("|0x")) continue;
   const columns = line.split("|").map((c) => c.trim());
   const isSupported = columns[4] === "✓";
   const isTested = columns[5] === "✓";
   const isRepl = columns[7] === "✓";
   const label = `${columns[1]} (${columns[2]})`;

   if (isSupported) {
      supported++;
      if (!isTested) missingTested.push(label);
      if (!isRepl) missingRepl.push(label);
   }
   if (isTested) tested++;
   if (isRepl) repl++;
}

console.log(`supported=${supported} tested=${tested} repl=${repl}`);
if (missingTested.length > 0) {
   console.log(`missing tested (${missingTested.length}): ${missingTested.join(", ")}`);
}
if (missingRepl.length > 0) {
   console.log(`missing repl (${missingRepl.length}): ${missingRepl.join(", ")}`);
}
