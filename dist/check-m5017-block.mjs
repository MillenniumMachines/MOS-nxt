#!/usr/bin/env node
/**
 * M5017 probes the 1-2-3 block standing on its side (a 1 × 3 in face down, 2 in tall) for
 * steps/mm and probe deflection (#22), and with Z1 also Z steps/mm.
 *
 * Pinned (comments stripped):
 *   - P1: 3 in along X, 1 in along Y; P2 the other way round. The sizes come from
 *     global.nxtCalBlockMm {1 in, 2 in, 3 in} when it's set.
 *   - The top is touched with G6512 Z before G6503; G6503 runs from 5 mm above the top
 *     with L10 (side touches 5 mm below the top) and S1 N3 C8 O5 E10 T5.
 *   - Both sizes are checked against ±0.5 mm (abort) before the result is written.
 *   - Only protected moves and probe cycles move the machine: no G0 / G1 / G53 / G38.
 *   - Z1: an M291 S3 (J2, result tested) before the Z touches; 3 bed touches B mm in
 *     front of the −Y face (default 30, so the probe body clears the block), then 3 on
 *     the top.
 *   - global.nxtCalBlockMeas is declared-or-set with the 12 values.
 *
 * Usage (from repo root): node dist/check-m5017-block.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/utilities/M5017.g";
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

/** The lines inside the block opened by lines[i] (deeper indent). */
function blockAfter(lines, i) {
	const out = [];
	for (let j = i + 1; j < lines.length && lines[j].indent > lines[i].indent; j++) out.push(lines[j]);
	return out;
}

const abs = path.join(ROOT, REL);
if (!fs.existsSync(abs)) {
	console.error(`check-m5017-block: ${REL} not found`);
	process.exit(1);
}
const lines = codeLines(fs.readFileSync(abs, "utf8"));
const at = (l) => `${REL}:${l.n}`;
const find = (re) => lines.findIndex((l) => re.test(l.code));
const has = (code) => lines.some((l) => l.code === code);

// --- Sizes by position ---
if (!has("var sizeX = { var.pos == 1 ? var.inch3 : var.inch1 }") || !has("var sizeY = { var.pos == 1 ? var.inch1 : var.inch3 }")) {
	failures.push(`${REL}: P1 must be 3 in along X and 1 in along Y, P2 the other way round`);
}
const mmIdx = find(/^if \{ exists\(global\.nxtCalBlockMm\) && global\.nxtCalBlockMm != null \}$/);
const mmBody = mmIdx >= 0 ? blockAfter(lines, mmIdx).map((l) => l.code).join("\n") : "";
if (
	mmBody !==
	[
		"set var.inch1 = { global.nxtCalBlockMm[0] }",
		"set var.inch2 = { global.nxtCalBlockMm[1] }",
		"set var.inch3 = { global.nxtCalBlockMm[2] }"
	].join("\n")
) {
	failures.push(`${REL}: must take the block's measured sizes from nxtCalBlockMm[0..2] when set`);
}

// --- The top first, then G6503 from 5 mm above it, sides 5 mm below it ---
const topIdx = find(/^G6512 Z\{var\.startZ - \d+\} I\{var\.probeId\}$/);
const g6503Idx = find(/^G6503\b/);
if (topIdx < 0) failures.push(`${REL}: must find the top with G6512 Z from the start`);
if (g6503Idx < 0) {
	failures.push(`${REL}: must measure the sizes with G6503`);
} else {
	const g = lines[g6503Idx].code;
	const p = Object.fromEntries([...g.matchAll(/\b([A-Z])(\{[^}]*\}|[-\d.]+)/g)].slice(1).map((m) => [m[1], m[2]]));
	for (const [k, v] of Object.entries({ S: "1", N: "3", C: "8", O: "5", E: "10", T: "5" })) {
		if (p[k] !== v) failures.push(`${at(lines[g6503Idx])}: G6503 must get ${k}${v}`);
	}
	if (p.W !== "{var.sizeX}" || p.H !== "{var.sizeY}") failures.push(`${at(lines[g6503Idx])}: G6503 W/H must be sizeX/sizeY`);
	const above = lines[g6503Idx - 1]?.code.match(/^G6550 Z\{var\.topZ \+ ([\d.]+)\} I\{var\.probeId\}$/);
	if (!above || !p.L || Number(p.L) - Number(above[1]) !== 5) {
		failures.push(`${at(lines[g6503Idx])}: G6503 must start just above the top with an L that puts the sides 5 mm below it`);
	}
	if (topIdx >= 0 && topIdx > g6503Idx) failures.push(`${REL}: the top must be touched before G6503`);
}

// --- Size check before the write ---
const declIdx = lines.findIndex((l) => l.code === "if { !exists(global.nxtCalBlockMeas) }");
for (const ax of ["X", "Y"]) {
	const d = find(new RegExp(`^var d${ax} = \\{ abs\\(var\\.meas${ax} - var\\.size${ax}\\) \\}$`));
	const t = find(new RegExp(`^if \\{ var\\.d${ax} > 0\\.5 \\}$`));
	const body = t >= 0 ? blockAfter(lines, t) : [];
	if (d < 0 || t < d || !body.some((l) => /^abort\b/.test(l.code))) {
		failures.push(`${REL}: ${ax} size must be within 0.5 mm of the block (abort otherwise)`);
	} else if (declIdx >= 0 && t > declIdx) {
		failures.push(`${at(lines[t])}: the ${ax} size check must come before the result is written`);
	}
}

// --- Only protected moves ---
for (const l of lines) {
	if (/^(G0|G1|G2|G3|G53|G38)\b/.test(l.code) || /nxt-cal-probe-face/.test(l.code)) {
		failures.push(`${at(l)}: ${l.code.slice(0, 50)}: only G6550 / G6512 / G6503 may move the machine`);
	}
}

// --- Z1 ---
const zIdx = find(/^if \{ var\.withZ \}$/);
const zBody = zIdx >= 0 ? blockAfter(lines, zIdx) : [];
const zCodes = zBody.map((l) => l.code);
const ask = zCodes.findIndex((c) => /^M291\b.*\bJ2\b.*\bS3\b/.test(c));
if (ask < 0 || zCodes[ask + 1] !== "if { result != 0 }") {
	failures.push(`${REL}: Z1 must ask first (M291 S3 J2, then if { result != 0 })`);
}
if (!has("var bedOff = { exists(param.B) ? param.B : 30 }")) failures.push(`${REL}: B must default to 30 mm`);
if (!zCodes.includes("var bedY = { var.cy - var.sizeY / 2 - var.bedOff }")) {
	failures.push(`${REL}: the bed touches must be B mm in front of the -Y face`);
}
const loops = zBody.map((l, i) => [l, i]).filter(([l]) => /^while \{ var\.zi < 3 \}$/.test(l.code));
const loopText = loops.map(([l]) => blockAfter(zBody, zBody.indexOf(l)).map((x) => x.code).join("\n"));
if (
	loops.length !== 2 ||
	!/G6550 X\{var\.px\} Y\{var\.bedY\}[\s\S]*G6512 Z\{var\.bedTarget\}/.test(loopText[0]) ||
	!/G6550 X\{var\.px\} Y\{var\.cy\}[\s\S]*G6512 Z\{/.test(loopText[1]) ||
	ask > zBody.indexOf(loops[0]?.[0])
) {
	failures.push(`${REL}: Z1 must touch the bed 3 times at bedY, then the top 3 times, after asking`);
}

// --- Result ---
const VALUES =
	"{ var.pos, var.measX, var.measY, var.sX, var.sY, var.sZ, var.bX, var.bY, var.defX, var.defY, var.topOut, var.bedOut }";
if (
	declIdx < 0 ||
	lines[declIdx + 1]?.code !== `global nxtCalBlockMeas = ${VALUES}` ||
	lines[declIdx + 2]?.code !== "else" ||
	lines[declIdx + 3]?.code !== `set global.nxtCalBlockMeas = ${VALUES}`
) {
	failures.push(`${REL}: nxtCalBlockMeas must be declared-or-set to ${VALUES}`);
}

if (failures.length) {
	console.error("check-m5017-block: FAILED");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-m5017-block: OK");
