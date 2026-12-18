#!/usr/bin/env node
/**
 * Stock Preparation: simulate the G-code its generator writes (coverage, rapids, plunges, climb).
 * The checks are in ui/scripts/stock-prep-gcode-tests.ts; this runs them with tsx.
 *
 * Usage: node dist/check-stock-prep.mjs
 */
"use strict";

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const result = spawnSync("npx", ["--yes", "tsx", path.join(ROOT, "ui/scripts/stock-prep-gcode-tests.ts")], {
	cwd: ROOT,
	stdio: "inherit",
});
if (result.error) {
	console.error("check-stock-prep:", result.error.message);
}
process.exit(result.status ?? 1);
