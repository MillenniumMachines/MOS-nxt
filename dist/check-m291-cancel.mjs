#!/usr/bin/env node
/**
 * Cancel on a message box stops the routine (#128).
 *
 * With M291 J1, and with S3 and no J (RRF treats it the same), Cancel ends only the
 * macro that showed the box: the macro that called it carries on, and a job carries
 * on after Cancel in G6600 or in the Z touch-off of a tool change (G37.1). With J2,
 * Cancel sets result to -1 and the macro goes on, so it can stop properly. So:
 *
 * - Every M291 with a Cancel button uses J2: S3, and S4-S7 with a J parameter.
 * - Each J2 box is followed by "if { result != 0 }" (or == -1 / < 0), and that block
 *   leaves the macro (abort or M99).
 * - G37.1: Cancel in a tool change (nxtToolChangeState 4) sets nxtToolChangeCancelled
 *   and returns (tool change macros never abort); called any other way, it aborts.
 * - tpost.g: after G37.1, a cancel there hands over to nxt-tc-cancelled.g (which ends
 *   a running job with M0), after the park and the G68 restore, then M99.
 *
 * Usage (from repo root): node dist/check-m291-cancel.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

/** Code part of a line: the text before a ';' that isn't inside a string. */
function stripComment(raw) {
	let inStr = false;
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i];
		if (c === '"') inStr = !inStr;
		else if (c === ";" && !inStr) return raw.slice(0, i);
	}
	return raw;
}

function codeLines(abs) {
	const out = [];
	readFileSync(abs, "utf8").split(/\r?\n/).forEach((raw, i) => {
		const code = stripComment(raw).replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

/** Lines indented under lines[i]. */
function block(lines, i) {
	const out = [];
	for (let j = i + 1; j < lines.length && lines[j].indent > lines[i].indent; j++) out.push(lines[j]);
	return out;
}

function walk(dir, files = []) {
	for (const name of readdirSync(dir)) {
		const abs = join(dir, name);
		if (statSync(abs).isDirectory()) walk(abs, files);
		else if (/\.(g|g\.example|install)$/.test(name)) files.push(abs);
	}
	return files;
}

/** S and J of an M291 line, with strings and {…} expressions blanked out first. */
function m291Params(code) {
	const bare = code.replace(/"(?:[^"]|"")*"/g, '""').replace(/\{[^{}]*\}/g, "{}");
	const s = bare.match(/\sS(\d+|\{\})/);
	const j = bare.match(/\sJ(\d+|\{\})/);
	return { S: s ? s[1] : "1", J: j ? j[1] : null };
}

const RESULT_CHECK = /^if\s+\{\s*result\s*(!=\s*0|==\s*-1|<\s*0)\s*\}$/;

let boxes = 0;
let cancellable = 0;
for (const abs of walk(join(ROOT, "macros"))) {
	const rel = relative(ROOT, abs);
	const lines = codeLines(abs);
	lines.forEach((l, i) => {
		if (!/^M291\b/.test(l.code)) return;
		boxes++;
		const { S, J } = m291Params(l.code);
		if (S === "{}" || J === "{}") {
			failures.push(`${rel}:${l.n}: M291 with an expression for S or J; this check can't tell what Cancel does`);
			return;
		}
		const s = Number(S);
		// RRF: S3 always shows Cancel; S4-S7 show it when J > 0; S0-S2 never. Cancel ends
		// the macro unless J is 2.
		const hasCancel = s === 3 || (s >= 4 && J !== null && Number(J) > 0);
		if (!hasCancel) return;
		cancellable++;
		if (J !== "2") {
			failures.push(`${rel}:${l.n}: M291 S${S}${J === null ? " with no J" : ` J${J}`}: Cancel ends only this macro and the caller carries on; use J2 and check result`);
			return;
		}
		const next = lines[i + 1];
		if (!next || !RESULT_CHECK.test(next.code) || next.indent !== l.indent) {
			failures.push(`${rel}:${l.n}: M291 J2 must be followed by "if { result != 0 }" (Cancel leaves result at -1)`);
			return;
		}
		const body = block(lines, i + 1).map((b) => b.code);
		if (!body.some((c) => /^abort\b/.test(c) || c === "M99")) {
			failures.push(`${rel}:${next.n}: the Cancel branch must leave the macro (abort or M99)`);
		}
	});
}
if (cancellable < 60) failures.push(`only ${cancellable} M291 boxes with Cancel found; is the scan broken?`);

// --- G37.1: a tool change hands the cancel to tpost.g; anything else aborts ---
{
	const rel = "macros/probing/G37.1.g";
	const lines = codeLines(join(ROOT, rel));
	const checks = lines.map((l, i) => i).filter((i) => RESULT_CHECK.test(lines[i].code));
	if (checks.length < 3) failures.push(`${rel}: expected a Cancel check after each of its 3 prompts, found ${checks.length}`);
	for (const i of checks) {
		const body = block(lines, i);
		const inner = body.findIndex((b) => /^if\s+\{\s*global\.nxtToolChangeState\s*==\s*4\s*\}$/.test(b.code));
		const innerBody = inner < 0 ? [] : block(body, inner).map((b) => b.code);
		const ok = inner === 0
			&& innerBody.includes("set global.nxtToolChangeCancelled = true")
			&& innerBody[innerBody.length - 1] === "M99"
			&& body.some((b) => b.indent === body[0].indent && /^abort\b/.test(b.code));
		if (!ok) {
			failures.push(`${rel}:${lines[i].n}: Cancel must set nxtToolChangeCancelled and M99 in a tool change (nxtToolChangeState 4), else abort`);
		}
	}
}

// --- tpost.g: after G37.1, a cancel there goes to nxt-tc-cancelled.g once parked ---
{
	const rel = "macros/tooling/tpost.g";
	const lines = codeLines(join(ROOT, rel));
	const g371 = lines.findIndex((l) => l.code === "G37.1");
	const read = lines.findIndex((l, i) => i > g371 && /^set\s+var\.(\w+)\s*=.*global\.nxtToolChangeCancelled/.test(l.code));
	const name = read < 0 ? null : lines[read].code.match(/^set\s+var\.(\w+)/)[1];
	const park = lines.findIndex((l, i) => i > g371 && l.indent === 0 && l.code === "G27");
	const restore = lines.findIndex((l, i) => i > g371 && /nxt-job-g68-restore\.g/.test(l.code));
	const done = lines.findIndex((l, i) => i > g371 && l.indent === 0 && l.code === "set global.nxtToolChangeState = null");
	const hand = name === null ? -1 : lines.findIndex((l, i) => i > read && l.indent === 0 && l.code === `if { var.${name} }`);
	const body = hand < 0 ? [] : block(lines, hand).map((b) => b.code);
	if (g371 < 0) failures.push(`${rel}: G37.1 call not found`);
	else if (read !== g371 + 1) failures.push(`${rel}:${lines[g371].n}: read nxtToolChangeCancelled into a local var right after G37.1`);
	else if (hand < 0) failures.push(`${rel}: no "if { var.${name} }" block after G37.1`);
	else {
		if (!(park >= 0 && park < hand && restore >= 0 && restore < hand && done >= 0 && done < hand)) {
			failures.push(`${rel}:${lines[hand].n}: hand the G37.1 cancel over only after the G27 park, the G68 restore and clearing nxtToolChangeState`);
		}
		if (!body.includes('M98 P"nxt-tc-cancelled.g"') || body[body.length - 1] !== "M99") {
			failures.push(`${rel}:${lines[hand].n}: the G37.1 cancel must run nxt-tc-cancelled.g, then M99`);
		}
	}
}

if (failures.length) {
	console.error(`check-m291-cancel: ${failures.length} failure(s)`);
	for (const f of failures) console.error(`  - ${f}`);
	process.exit(1);
}
console.log(`check-m291-cancel: OK (${boxes} M291 boxes, ${cancellable} with Cancel, all J2 and checked)`);
