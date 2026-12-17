#!/usr/bin/env node
/**
 * Calibration removals (#22, #23): G9000, M5015 and M5018, the travel-table backlash
 * (nxtCalTravel*), the span deflection globals (nxtCalDefSpan*), their helper macros and the
 * CalTravelResults panel are gone. Nothing may still call or describe them.
 *
 * Pinned:
 *   - The removed files don't exist.
 *   - Nothing in macros/, ui/src/, docs/, GCODE.md or README.md names any of them, except
 *     README.md's upgrade note that links #132: it tells people who call them that they're gone.
 *
 * Usage (from repo root): node dist/check-cal-removed.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

const REMOVED_FILES = [
	"macros/probing/G9000.g",
	"macros/utilities/M5015.g",
	"macros/utilities/M5018.g",
	"macros/system/nxt-cal-probe-face.g",
	"macros/system/nxt-cal-travel-seed.g",
	"ui/src/components/panels/CalTravelResults.vue",
];

const REMOVED_NAMES =
	/\bG9000\b|\bM5015\b|\bM5018\b|nxtCalTravel|nxtCalDefSpan|nxt-cal-probe-face|nxt-cal-travel-seed|CalTravelResults/;

/** Folders and files to scan. */
const SCAN = ["macros", "ui/src", "docs", "GCODE.md", "README.md"];
/** README.md's upgrade note on the removals: the line that links this PR may name them. */
const README_NOTE = /MOS-nxt\/pull\/132\)/;
const TEXT_EXT = new Set([".g", ".ts", ".vue", ".json", ".md", ".mjs", ".js"]);

for (const rel of REMOVED_FILES) {
	if (fs.existsSync(path.join(ROOT, rel))) failures.push(`${rel} must be removed`);
}

function scan(rel) {
	const abs = path.join(ROOT, rel);
	if (!fs.existsSync(abs)) return;
	const st = fs.statSync(abs);
	if (st.isDirectory()) {
		for (const name of fs.readdirSync(abs)) {
			if (name === "node_modules" || name.startsWith(".")) continue;
			scan(path.join(rel, name));
		}
		return;
	}
	if (!TEXT_EXT.has(path.extname(rel))) return;
	const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
	lines.forEach((line, i) => {
		const m = line.match(REMOVED_NAMES);
		if (!m) return;
		if (rel === "README.md" && README_NOTE.test(line)) return;
		failures.push(`${rel}:${i + 1}: refers to removed ${m[0]}`);
	});
}

for (const rel of SCAN) scan(rel);

if (failures.length) {
	console.error("check-cal-removed: FAIL");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-cal-removed: OK");
