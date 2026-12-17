#!/usr/bin/env node
/**
 * G6503 S1: sizes only, for calibration (#22). M5017 measures the 1-2-3 block with G6503
 * and must not overwrite the user's probe result slot or set a WCS.
 *
 * Pinned (comments stripped):
 *   - `var sizesOnly = { exists(param.S) && param.S == 1 }`.
 *   - Every nxtProbeResults write, every M6520 and the "P or U is required" abort sit
 *     under `if { !var.sizesOnly }`, so with S1 none of them can run and P/U aren't needed.
 *   - global.nxtProbeBlockSize is declared-or-set to { var.actualWidth, var.actualHeight }
 *     in every mode (not under the S test), after the sizes are worked out.
 *   - With S1 every G6512 backs off at 200 mm/min (B), so a loose block isn't shaken; without S1
 *     B is null, so normal probing keeps its rapid back-off.
 *
 * Usage (from repo root): node dist/check-g6503-block-size.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/probing/G6503.g";
const failures = [];

/** Code lines without comments: { n (1-based), indent, code }. */
function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const code = raw.split(";")[0].replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

/** The lines that open the blocks enclosing lines[i], innermost first. */
function ancestors(lines, i) {
	const out = [];
	let indent = lines[i].indent;
	for (let j = i - 1; j >= 0 && indent > 0; j--) {
		if (lines[j].indent >= indent) continue;
		indent = lines[j].indent;
		out.push(lines[j]);
	}
	return out;
}

const abs = path.join(ROOT, REL);
if (!fs.existsSync(abs)) {
	console.error(`check-g6503-block-size: ${REL} not found`);
	process.exit(1);
}
const lines = codeLines(fs.readFileSync(abs, "utf8"));
const at = (l) => `${REL}:${l.n}`;
const GUARD = "if { !var.sizesOnly }";
const guarded = (i) => ancestors(lines, i).some((a) => a.code === GUARD);

if (!lines.some((l) => l.code === "var sizesOnly = { exists(param.S) && param.S == 1 }")) {
	failures.push(`${REL}: must read S1 as var sizesOnly = { exists(param.S) && param.S == 1 }`);
}

let resultWrites = 0;
for (const [i, l] of lines.entries()) {
	const write = /^set global\.nxtProbeResults\[/.test(l.code);
	const wcs = /^M6520\b/.test(l.code);
	const needsSlot = /^abort\b.*P or U is required/.test(l.code);
	if (write) resultWrites++;
	if ((write || wcs || needsSlot) && !guarded(i)) {
		failures.push(`${at(l)}: ${l.code.slice(0, 60)} must sit under ${GUARD} (S1 writes no result, no WCS)`);
	}
}
if (resultWrites === 0) failures.push(`${REL}: expected the nxtProbeResults writes (normal mode)`);

const VALUES = "{ var.actualWidth, var.actualHeight }";
const sizeIdx = lines.findIndex((l) => /^var actualHeight = /.test(l.code));
const declIdx = lines.findIndex((l) => l.code === "if { !exists(global.nxtProbeBlockSize) }");
if (
	declIdx < 0 ||
	lines[declIdx + 1]?.code !== `global nxtProbeBlockSize = ${VALUES}` ||
	lines[declIdx + 2]?.code !== "else" ||
	lines[declIdx + 3]?.code !== `set global.nxtProbeBlockSize = ${VALUES}`
) {
	failures.push(`${REL}: nxtProbeBlockSize must be declared-or-set to ${VALUES}`);
} else {
	if (sizeIdx < 0 || declIdx < sizeIdx) failures.push(`${at(lines[declIdx])}: nxtProbeBlockSize before the sizes`);
	if (lines[declIdx].indent !== 0) failures.push(`${at(lines[declIdx])}: nxtProbeBlockSize must be set in every mode`);
}

const backIdx = lines.findIndex((l) => l.code === "var backFeed = { var.sizesOnly ? 200 : null }");
if (backIdx < 0 || lines[backIdx].indent !== 0) {
	failures.push(`${REL}: must set var backFeed = { var.sizesOnly ? 200 : null }`);
}
const touches = lines.filter((l) => /^G6512\b/.test(l.code));
if (touches.length !== 4) failures.push(`${REL}: expected 4 G6512 calls (one per face), found ${touches.length}`);
for (const l of touches) {
	if (!/\bB\{var\.backFeed\}/.test(l.code)) failures.push(`${at(l)}: G6512 must pass B{var.backFeed}`);
}

if (failures.length) {
	console.error("check-g6503-block-size: FAILED");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-g6503-block-size: OK");
