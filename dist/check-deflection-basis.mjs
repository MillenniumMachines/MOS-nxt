#!/usr/bin/env node
/**
 * Probe deflection basis (#22): the X/Y steps/mm and backlash nxtProbeDeflection was measured
 * with, global.nxtProbeDeflectionBasis = {stepsX, stepsY, backlashX, backlashY}.
 *
 * Pinned (comments stripped):
 *   - nxt-vars.g declares it null (filled by Calibration, saved in nxt-user-vars.g).
 *   - M4006 compares it with move.axes[0/1].stepsPerMm (0.01%, relative) and .backlash
 *     (0.002 mm; 0.0025 in the macro, as the object model gives backlash to 3 decimals) and only
 *     echoes a warning: a job still starts. Nothing in M4006 says "Phase" any more.
 *   - nxt-mos-import.g clears it where it imports a deflection from MillenniumOS (measured on
 *     another setup), and only if it exists.
 *   - Configuration: a deflection typed there sets deflectionTyped, and its Save then records
 *     the live move.axes steps/mm and backlash as the basis (null with D cleared), after
 *     carryCalibrationFromOm and before persistNxtUserConfig.
 *
 * Usage (from repo root): node dist/check-deflection-basis.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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

function read(rel) {
	const abs = path.join(ROOT, rel);
	if (!fs.existsSync(abs)) {
		failures.push(`${rel} not found`);
		return null;
	}
	return fs.readFileSync(abs, "utf8");
}

// --- nxt-vars.g ---
{
	const rel = "macros/system/nxt-vars.g";
	const text = read(rel);
	if (text != null && !codeLines(text).some((l) => l.indent === 0 && l.code === "global nxtProbeDeflectionBasis = null")) {
		failures.push(`${rel}: must declare global nxtProbeDeflectionBasis = null`);
	}
}

// --- M4006 ---
{
	const rel = "macros/utilities/M4006.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const at = (l) => `${rel}:${l.n}`;
		const GUARD = "if { exists(global.nxtProbeDeflectionBasis) && global.nxtProbeDeflectionBasis != null }";
		const gi = lines.findIndex((l) => l.code === GUARD);
		if (gi < 0) {
			failures.push(`${rel}: must test the basis with ${GUARD}`);
		} else {
			const zeroAbort = lines.findIndex((l) => /^abort\b/.test(l.code) && /factory zero/i.test(l.code));
			if (zeroAbort < 0 || zeroAbort > gi) {
				failures.push(`${rel}: the basis check must come after the existing deflection checks`);
			}
			const body = [];
			for (let j = gi + 1; j < lines.length && lines[j].indent > lines[gi].indent; j++) body.push(lines[j]);
			const has = (re) => body.some((l) => re.test(l.code));
			for (const [axis, idx] of [["X", 0], ["Y", 1]]) {
				const steps = new RegExp(
					`abs\\(move\\.axes\\[${idx}\\]\\.stepsPerMm - var\\.basis\\[${idx}\\]\\) > 0\\.0001 \\* abs\\(var\\.basis\\[${idx}\\]\\)`
				);
				if (!has(steps)) failures.push(`${rel}: must compare ${axis} steps/mm with basis[${idx}] at 0.01% (0.0001 relative)`);
				const bl = new RegExp(
					`abs\\(move\\.axes\\[${idx}\\]\\.backlash - var\\.basis\\[${idx + 2}\\]\\) > 0\\.0025\\b`
				);
				if (!has(bl)) failures.push(`${rel}: must compare ${axis} backlash with basis[${idx + 2}] at 0.0025 mm`);
			}
			if (!has(/^var basis = \{ global\.nxtProbeDeflectionBasis \}$/)) {
				failures.push(`${rel}: must copy the basis into var basis`);
			}
			if (!has(/^if \{ #global\.nxtProbeDeflectionBasis >= 4 \}$/)) {
				failures.push(`${rel}: must check the basis has 4 values before reading it`);
			}
			const echo = body.find((l) => /^echo\b/.test(l.code));
			if (!echo || !/measure the 1-2-3 block in position 1 again/i.test(echo.code)) {
				failures.push(`${rel}: a stale basis must echo a warning naming position 1`);
			}
			for (const l of body) {
				if (/^(abort|M99|M291)\b/.test(l.code)) {
					failures.push(`${at(l)}: a stale basis only warns (echo); it must not stop or ask (${l.code.slice(0, 40)})`);
				}
			}
		}
		for (const l of lines) {
			if (/Phase/i.test(l.code)) failures.push(`${at(l)}: the calibration has steps now, not phases`);
		}
		if (/Phase/.test(text.split(/\r?\n/).filter((r) => r.trim().startsWith(";")).join("\n"))) {
			failures.push(`${rel}: comments still say "Phase"`);
		}
	}
}

// --- nxt-mos-import.g ---
{
	const rel = "macros/system/nxt-mos-import.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const i = lines.findIndex((l) => l.code === "set global.nxtProbeDeflectionBasis = null");
		const anc = i < 0 ? [] : ancestors(lines, i).map((a) => a.code);
		if (i < 0) {
			failures.push(`${rel}: must clear nxtProbeDeflectionBasis when it imports a deflection`);
		} else {
			if (!anc.includes("if { exists(global.nxtProbeDeflectionBasis) }")) {
				failures.push(`${rel}:${lines[i].n}: clear the basis only if it exists`);
			}
			if (!anc.includes("if { exists(global.mosTPD) }")) {
				failures.push(`${rel}:${lines[i].n}: clear the basis where the MillenniumOS deflection is imported`);
			}
		}
	}
}

// --- Configuration panel: a typed D records the live basis at Save ---
{
	const rel = "ui/src/components/panels/ConfigurationPanel.vue";
	const text = read(rel);
	if (text != null) {
		const fnBody = (name) => {
			const start = text.indexOf(`async ${name}(`);
			const end = start < 0 ? -1 : text.indexOf("\n    },", start);
			return start < 0 || end < 0 ? "" : text.slice(start, end);
		};
		const edit = fnBody("onProbeDeflectionComponent");
		if (!/this\.deflectionTyped = true/.test(edit)) {
			failures.push(`${rel}: editing the deflection must set deflectionTyped`);
		}
		const save = fnBody("saveConfiguration");
		const carry = save.indexOf("carryCalibrationFromOm(");
		const typed = save.indexOf("if (this.deflectionTyped)");
		const persist = save.indexOf("persistNxtUserConfig(");
		if (carry < 0 || typed < 0 || persist < 0 || !(carry < typed && typed < persist)) {
			failures.push(
				`${rel}: saveConfiguration must set the basis after carryCalibrationFromOm (which brings back the old one) and before persistNxtUserConfig`
			);
		} else {
			const block = save.slice(typed, persist);
			if (!/liveDeflectionBasis\(this\.\$store\.state\.machine\.model\.move\?\.axes\)/.test(block)) {
				failures.push(`${rel}: a typed deflection's basis is the live move.axes steps/mm and backlash`);
			}
			if (!/nxtProbeDeflection != null && live != null \? deflectionBasisToVector\(live\) : null/.test(block)) {
				failures.push(`${rel}: with the deflection cleared the basis must be null`);
			}
			if (!/this\.configDraft\.nxtProbeDeflectionBasis = basis/.test(block) || !/updateVariable\('nxtProbeDeflectionBasis', basis\)/.test(block)) {
				failures.push(`${rel}: the basis goes into the draft (saved) and the live global (M4006, Calibration)`);
			}
		}
		for (const name of ["syncConfigDraftFromOm"]) {
			const start = text.indexOf(`${name}() {`);
			const fn = start < 0 ? "" : text.slice(start, text.indexOf("\n    },", start));
			if (!/this\.deflectionTyped = false/.test(fn)) failures.push(`${rel}: ${name} must reset deflectionTyped`);
		}
	}
}

if (failures.length) {
	console.error("check-deflection-basis: FAIL");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-deflection-basis: OK");
