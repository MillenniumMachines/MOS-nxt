#!/usr/bin/env node
/**
 * M5014 measures backlash with a dial indicator (#23), Buildbotics' method: read the
 * dial at the same commanded position after arriving from each side.
 *
 *   - A: away by L, back by L (the last move is toward the face), M400, read.
 *   - B: toward by L, back by L (the last move is away from the face), M400, read.
 *   - backlash = |mean(B − A)|; steps/mm and where the dial was zeroed cancel.
 *
 * The axis's M425 must be 0 during the test (V1, the Check, keeps it), and restored on
 * every exit. RRF 3.7.1 M291 (GCodes7.cpp DoMessageBox): J1 aborts the macro on Cancel,
 * so nothing after it runs; J2 sets result to -1 and the macro carries on, so it can
 * restore M425 before it aborts. J is read the same way for every S mode.
 *
 * Pinned (comments stripped):
 *   - move.axes[].backlash is saved before the first M425 <axis>0, and that zeroing sits
 *     under `if { !var.verify }`.
 *   - From the zeroing on, every abort follows the M425 line that restores the saved
 *     values.
 *   - Every M291 uses J2 and is followed by `if { result != 0 }`.
 *   - The pair loop: four relative G1 moves, away / toward / toward / away, with M400
 *     and an S6 reading after the 2nd and the 4th; M425 restored after the loop.
 *   - Z: D defaults to +1, -1 is refused.
 *   - global.nxtCalBacklashMeas is written with 7 values, declared if it doesn't exist.
 *
 * Usage (from repo root): node dist/check-m5014-backlash.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/utilities/M5014.g";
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
	console.error(`check-m5014-backlash: ${REL} not found`);
	process.exit(1);
}
const lines = codeLines(fs.readFileSync(abs, "utf8"));
const at = (l) => `${REL}:${l.n}`;

const RESTORE = /^M425 X\{var\.saved\[0\]\} Y\{var\.saved\[1\]\} Z\{var\.saved\[2\]\}$/;
const ZERO = /^M425 [XYZ]0$/;

// --- The saved values come first; the zeroing only without V1 ---
const saveIdx = lines.findIndex((l) =>
	/^var saved = \{ move\.axes\[0\]\.backlash, move\.axes\[1\]\.backlash, move\.axes\[2\]\.backlash \}$/.test(l.code)
);
const zeroIdx = lines.findIndex((l) => ZERO.test(l.code));
if (saveIdx < 0) failures.push(`${REL}: must save move.axes[0..2].backlash in var saved`);
if (zeroIdx < 0) failures.push(`${REL}: must set the axis's M425 to 0 for the test`);
if (saveIdx >= 0 && zeroIdx >= 0 && saveIdx > zeroIdx) {
	failures.push(`${at(lines[zeroIdx])}: M425 is zeroed before the saved values are read`);
}
for (const [i, l] of lines.entries()) {
	if (!ZERO.test(l.code)) continue;
	// Walk up the enclosing blocks (each ancestor has a smaller indent than the last).
	let guarded = false;
	let indent = l.indent;
	for (let j = i - 1; j >= 0 && indent > 0; j--) {
		if (lines[j].indent >= indent) continue;
		indent = lines[j].indent;
		if (/^if \{ !var\.verify \}$/.test(lines[j].code)) guarded = true;
	}
	if (!guarded) failures.push(`${at(l)}: ${l.code} must sit under if { !var.verify } (V1 keeps M425)`);
}

// --- Every abort after the zeroing restores M425 first ---
if (zeroIdx >= 0) {
	for (let i = zeroIdx + 1; i < lines.length; i++) {
		if (!/^abort\b/.test(lines[i].code)) continue;
		if (!RESTORE.test(lines[i - 1].code)) {
			failures.push(`${at(lines[i])}: abort after the zeroing must follow the M425 restore line`);
		}
	}
}

// --- M291: J2, then a result test ---
const prompts = lines.map((l, i) => [l, i]).filter(([l]) => /^M291\b/.test(l.code));
if (prompts.length < 4) failures.push(`${REL}: expected the setup, zero and two reading prompts`);
for (const [l, i] of prompts) {
	if (!/\bJ2\b/.test(l.code)) failures.push(`${at(l)}: M291 must use J2 so Cancel can restore M425`);
	if (!/^if \{ result != 0 \}$/.test(lines[i + 1]?.code ?? "")) {
		failures.push(`${at(l)}: M291 must be followed by if { result != 0 }`);
	}
}

// --- The pair loop ---
const loopIdx = lines.findIndex((l) => /^while \{ var\.n < var\.pairs \}$/.test(l.code));
if (loopIdx < 0) {
	failures.push(`${REL}: pair loop "while { var.n < var.pairs }" not found`);
} else {
	const body = blockAfter(lines, loopIdx);
	const AWAY = /^G1 X\{var\.aX\} Y\{var\.aY\} Z\{var\.aZ\} F\{var\.feed\}$/;
	const TOWARD = /^G1 X\{0 - var\.aX\} Y\{0 - var\.aY\} Z\{0 - var\.aZ\} F\{var\.feed\}$/;
	const seq = body
		.filter((l) => /^(G1|G90|G91|M400|M291)\b/.test(l.code))
		.map((l) => {
			if (AWAY.test(l.code)) return "away";
			if (TOWARD.test(l.code)) return "toward";
			if (/^M291\b/.test(l.code)) return /\bS6\b/.test(l.code) ? "read" : "M291?";
			return l.code.split(" ")[0];
		});
	const want = ["G91", "away", "toward", "G90", "M400", "read", "G91", "toward", "away", "G90", "M400", "read"];
	if (seq.join(",") !== want.join(",")) {
		failures.push(`${at(lines[loopIdx])}: pair loop moves must be ${want.join(" ")}, got ${seq.join(" ")}`);
	}
	if (body.some((l) => /^(G0|G53)\b/.test(l.code) || (/^G1\b/.test(l.code) && !AWAY.test(l.code) && !TOWARD.test(l.code)))) {
		failures.push(`${at(lines[loopIdx])}: only the relative away / toward legs may move inside the loop`);
	}
	const after = lines.slice(loopIdx + 1 + body.length);
	if (!RESTORE.test(after[0]?.code ?? "")) {
		failures.push(`${REL}: M425 must be restored right after the pair loop`);
	}
}

// --- Z: D +1 by default, -1 refused ---
const zIdx = lines.findIndex((l) => /^if \{ var\.axisIdx == 2 \}$/.test(l.code));
const zBody = zIdx >= 0 ? blockAfter(lines, zIdx) : [];
const zRefuse = zBody.findIndex((l) => /^if \{ exists\(param\.D\) && param\.D < 0 \}$/.test(l.code));
if (zRefuse < 0 || !/^abort\b/.test(zBody[zRefuse + 1]?.code ?? "")) {
	failures.push(`${REL}: Z must refuse D-1`);
}
if (!zBody.some((l) => /^set var\.dirAway = 1$/.test(l.code))) {
	failures.push(`${REL}: Z must default to D+1`);
}

// --- Result global: 7 values, declared when missing ---
const VALUES = "{ var.axisIdx, abs(var.m), var.m, var.dMin, var.dMax, var.vFlag, var.inEffect }";
const declIdx = lines.findIndex((l) => l.code === "if { !exists(global.nxtCalBacklashMeas) }");
if (
	declIdx < 0 ||
	lines[declIdx + 1]?.code !== `global nxtCalBacklashMeas = ${VALUES}` ||
	lines[declIdx + 2]?.code !== "else" ||
	lines[declIdx + 3]?.code !== `set global.nxtCalBacklashMeas = ${VALUES}`
) {
	failures.push(`${REL}: nxtCalBacklashMeas must be declared-or-set to ${VALUES}`);
}

// --- No A axis, the old travel globals are gone ---
if (lines.some((l) => /nxtCalTravel|nxt-cal-travel-seed/.test(l.code))) {
	failures.push(`${REL}: must not use the old travel globals`);
}

if (failures.length) {
	console.error("check-m5014-backlash: FAILED");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-m5014-backlash: OK");
