#!/usr/bin/env node
/**
 * M5017 probes the 1-2-3 block standing on its side (a 1 × 3 in face down, 2 in tall) for
 * steps/mm and probe deflection (#22), and with Z1 also Z steps/mm.
 *
 * Pinned (comments stripped):
 *   - P1: 3 in along X, 1 in along Y; P2 the other way round. The sizes come from
 *     global.nxtCalBlockMm {1 in, 2 in, 3 in} when it's set.
 *   - The top is touched with G6512 Z 3/8 of the 1 in size across the short side from the
 *     start (in front of the middle in P1, left of it in P2), before the sides. A holed
 *     block's holes run down the middle of each face, however they're spaced along it.
 *   - Then the probe looks 6 mm beyond the short side's half-size (G38.3, 3 mm below the
 *     top): finding the block there means it isn't turned the way the position says, or it's
 *     lying flat, and M5017 stops with "Is the block in position …?" before any side touch.
 *     That G38.3 and the lift after a find are the only raw moves; everything else is a
 *     protected move or a probe cycle.
 *   - P1/P2: G6503 runs from 5 mm above the top with L10 (side touches 5 mm below the top)
 *     and S1 N3 C8 O5 E10 T5. Z1 doesn't: one G6512 touch per face is enough for the
 *     centre and the position check.
 *   - Both sizes are checked against ±0.5 mm (abort) before the result is written.
 *   - Z1: an M291 S3 (J2, result tested) before the Z touches, saying where they go; 3 bed
 *     touches B mm in front of the −Y face (default 30, so the probe body clears the
 *     block), then 2 on the top 12.7 mm either side of the middle and 3/8 in in front of it
 *     (off the hole line); each set must agree
 *     within 0.05 mm (a touch in a slot or on a chip stops it).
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
if (
	!has("var topOff = { var.inch1 * 3 / 8 }") ||
	!has("var topX = { var.pos == 1 ? var.startX : var.startX - var.topOff }") ||
	!has("var topY = { var.pos == 1 ? var.startY - var.topOff : var.startY }") ||
	topIdx < 1 ||
	lines[topIdx - 1].code !== "G6550 X{var.topX} Y{var.topY} I{var.probeId}"
) {
	failures.push(`${REL}: the top touch must be 3/8 in across the short side from the start (off a holed block's hole line)`);
}

// --- Look beside the block before any side touch ---
const lookMove = lines.findIndex((l) => l.code === "G6550 X{var.lookX} Y{var.lookY} I{var.probeId}");
const LOOK = "G53 G38.3 K{var.probeId} F{min(sensors.probes[var.probeId].speeds[0], 200)} Z{var.topZ - 3}";
const lookIf = lines.findIndex((l) => l.code === "if { sensors.probes[var.probeId].value[0] != 0 }");
const lookBody = lookIf >= 0 ? blockAfter(lines, lookIf).map((l) => l.code) : [];
if (
	!has("var lookOff = { var.inch1 / 2 + 6 }") ||
	!has("var lookX = { var.pos == 1 ? var.startX : var.startX + var.lookOff }") ||
	!has("var lookY = { var.pos == 1 ? var.startY + var.lookOff : var.startY }") ||
	lookMove < 0 ||
	lines[lookMove + 1]?.code !== LOOK ||
	lines[lookMove + 2]?.code !== "M400" ||
	lookIf !== lookMove + 3 ||
	lookBody[0] !== "G53 G1 Z{var.safeZ} F{sensors.probes[var.probeId].travelSpeed}" ||
	!/^abort \{.*Is the block in position/.test(lookBody[lookBody.length - 1] ?? "")
) {
	failures.push(`${REL}: must look ${"6 mm"} beyond the short side (G38.3 to 3 mm below the top) and stop with "Is the block in position …?" if the block is there`);
}
const firstSide = lines.findIndex((l) => /^(G6503\b|G6512 [XY])/.test(l.code));
if (lookMove >= 0 && (lookMove < topIdx || (firstSide >= 0 && lookMove > firstSide))) {
	failures.push(`${REL}: the look beside the block must come after the top touch and before any side touch`);
}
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

// --- Z1: one touch per face instead of G6503 ---
const facesIf = find(/^if \{ var\.withZ \}$/);
const facesBody = facesIf >= 0 ? blockAfter(lines, facesIf) : [];
const facesElse = facesIf >= 0 ? lines[facesIf + facesBody.length + 1] : null;
const elseBody = facesElse?.code === "else" ? blockAfter(lines, facesIf + facesBody.length + 1) : [];
const facesText = facesBody.map((l) => l.code).join("\n");
if (
	!/^while \{ iterations < 4 \}$/m.test(facesText) ||
	!/G6512 X\{var\.tgt\} I\{var\.probeId\}/.test(facesText) ||
	!/G6512 Y\{var\.tgt\} I\{var\.probeId\}/.test(facesText) ||
	/G6503/.test(facesText) ||
	!elseBody.some((l) => /^G6503\b/.test(l.code))
) {
	failures.push(`${REL}: Z1 must touch each face once (G6512) and only P1/P2 run G6503`);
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
	if (l.code === LOOK || l.code === "G53 G1 Z{var.safeZ} F{sensors.probes[var.probeId].travelSpeed}") continue;
	if (/^(G0|G1|G2|G3|G53|G38)\b/.test(l.code) || /nxt-cal-probe-face/.test(l.code)) {
		failures.push(`${at(l)}: ${l.code.slice(0, 50)}: only G6550 / G6512 / G6503 may move the machine`);
	}
}

// --- Z1 ---
const zIdx = lines.findIndex((l, i) => l.code === "if { var.withZ }" && blockAfter(lines, i).some((b) => /^M291\b/.test(b.code)));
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
const topLoop = zBody.findIndex((l) => l.code === "while { var.zi < 2 }");
const topText = topLoop >= 0 ? blockAfter(zBody, topLoop).map((x) => x.code).join("\n") : "";
if (
	loops.length !== 1 ||
	!/G6550 X\{var\.px\} Y\{var\.bedY\}[\s\S]*G6512 Z\{var\.bedTarget\}/.test(loopText[0]) ||
	topLoop < zBody.indexOf(loops[0]?.[0]) ||
	!/var px = \{ var\.cx \+ \(2 \* var\.zi - 1\) \* 12\.7 \}[\s\S]*G6550 X\{var\.px\} Y\{var\.cy - var\.topOff\}[\s\S]*G6512 Z\{/.test(topText) ||
	ask > zBody.indexOf(loops[0]?.[0])
) {
	failures.push(`${REL}: Z1 must touch the bed 3 times at bedY, then the top twice 12.7 mm either side of the middle and topOff in front of it, after asking`);
}
for (const [what, spread] of [
	["bed", "if { var.bedMax - var.bedMin > 0.05 }"],
	["top", "if { var.topMax - var.topMin > 0.05 }"],
]) {
	const i = zCodes.indexOf(spread);
	const body = i >= 0 ? blockAfter(zBody, i) : [];
	if (i < 0 || !body.some((l) => /^abort\b/.test(l.code))) failures.push(`${REL}: Z1 must stop when the ${what} touches differ by over 0.05 mm`);
}
if (!zCodes.some((c) => /^var zMsg = \{.*20 mm either side/.test(c))) {
	failures.push(`${REL}: Z1's prompt must say where the bed touches go (middle and 20 mm either side)`);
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
