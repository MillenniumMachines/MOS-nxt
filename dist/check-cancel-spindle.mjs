#!/usr/bin/env node
/**
 * A cancelled job stops the spindle (#204).
 *
 * RRF can run cancel.g without pause.g (cancel from a feed hold, M226 P0, an axis that isn't
 * homed). It doesn't stop the spindle itself on a cancel, and skips stop.g when there is a
 * cancel.g. So cancel.g must raise Z and stop the spindle:
 *
 * - cancel.g runs G27 Z1 unconditionally, after M7001 (so variable spindle speed is off).
 * - G27.g raises Z and then runs M5.9 unconditionally, so the stop can't be skipped.
 * - M5.9.g sends M5 unconditionally.
 *
 * Usage (from repo root): node dist/check-cancel-spindle.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

/** Code lines of a macro, indented ones (inside an if or while) marked. */
function lines(rel) {
	return readFileSync(join(ROOT, rel), "utf8").split(/\r?\n/)
		.map((raw) => raw.replace(/;.*$/, "").trimEnd())
		.filter((l) => l.trim())
		.map((l) => ({ top: !/^\s/.test(l), code: l.trim() }));
}

/** Index of the first unconditional line matching re, or -1 with a failure. */
function find(rel, ls, re, what) {
	const i = ls.findIndex(({ top, code }) => top && re.test(code));
	if (i < 0) failures.push(`${rel}: ${what}`);
	return i;
}

{
	const rel = "macros/system/cancel.g";
	const ls = lines(rel);
	const vssc = find(rel, ls, /^M7001$/, "doesn't send M7001");
	const park = find(rel, ls, /^G27 Z1$/, "doesn't run G27 Z1 unconditionally (a cancelled job can leave the spindle running)");
	if (vssc >= 0 && park >= 0 && park < vssc) failures.push(`${rel}: G27 Z1 must come after M7001`);
}

{
	const rel = "macros/utilities/G27.g";
	const ls = lines(rel);
	const stop = find(rel, ls, /^M5\.9$/, "doesn't run M5.9 unconditionally");
	const raise = ls.findIndex(({ code }) => /^G53 G0 Z\{\s*move\.axes\[2\]\.max\s*\}$/.test(code));
	if (raise < 0) failures.push(`${rel}: doesn't raise Z to its maximum`);
	else if (stop >= 0 && raise > stop) failures.push(`${rel}: must raise Z before it stops the spindle`);
}

{
	const rel = "macros/spindle/M5.9.g";
	find(rel, lines(rel), /^M5$/, "doesn't send M5 unconditionally");
}

if (failures.length) {
	for (const f of failures) console.error(`FAIL ${f}`);
	process.exit(1);
}
console.log("check-cancel-spindle: OK");
