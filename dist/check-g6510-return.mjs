#!/usr/bin/env node
/**
 * G6510 return to the jog start after an X/Y face probe (#47).
 *
 * With L, the face is probed L below the jog Z. A multi-point face (S) ends
 * backed off the face at its far point, so a straight move back to the jog start
 * at probe depth crosses ground the cycle never probed. G6510 must raise to the
 * jog Z first. A single contact dives at the start and probes straight out, so
 * moving straight back retraces its own probe line, then it raises.
 *
 * The check runs G6510's return block for each case (axis X/Y, with/without L,
 * with/without S) with a small if/elif/else evaluator and compares the G6550
 * moves, in order. It also pins the single-contact dive at the start.
 *
 * Usage (from repo root):
 *   node dist/check-g6510-return.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REL = "macros/probing/G6510.g";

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

/** Index just past the block opened by lines[idx]. */
function blockEnd(lines, idx) {
	let j = idx + 1;
	while (j < lines.length && lines[j].indent > lines[idx].indent) j++;
	return j;
}

/** Evaluate an RRF condition over the few variables the return block may use. */
function cond(code, env) {
	const m = /^(?:if|elif)\s*\{(.*)\}$/.exec(code);
	if (!m) throw new Error(`unparsed condition: ${code}`);
	const expr = m[1].replace(/var\.(\w+)/g, (_, name) => {
		if (!(name in env)) throw new Error(`condition uses var.${name}, which the check doesn't model: ${code}`);
		return JSON.stringify(env[name]);
	});
	if (/[A-Za-z_]/.test(expr.replace(/\b(null|true|false)\b/g, ""))) {
		throw new Error(`condition the check can't evaluate: ${code}`);
	}
	return Boolean(Function(`"use strict"; return (${expr});`)());
}

/** Run lines[from, to) at one indent level; collect G6550 / G53 moves. */
function run(lines, from, to, env, moves) {
	let i = from;
	while (i < to) {
		const l = lines[i];
		if (/^if\b/.test(l.code)) {
			let taken = false;
			let j = i;
			while (j < to && lines[j].indent === l.indent && (j === i ? /^if\b/ : /^(elif\b|else$)/).test(lines[j].code)) {
				const end = blockEnd(lines, j);
				if (!taken && (lines[j].code === "else" || cond(lines[j].code, env))) {
					taken = true;
					run(lines, j + 1, end, env, moves);
				}
				j = end;
			}
			i = j;
			continue;
		}
		if (/^(G6550|G53)\b/.test(l.code)) moves.push(l.code);
		i++;
	}
}

const text = fs.existsSync(path.join(ROOT, REL)) ? fs.readFileSync(path.join(ROOT, REL), "utf8") : null;
if (text == null) {
	failures.push(`${REL}: file not found`);
} else {
	const lines = codeLines(text);

	// The return: the top-level if on the X/Y axes, up to the apply.
	const start = lines.findIndex((l) => l.indent === 0 && l.code === "if { var.probeAxis == 0 || var.probeAxis == 1 }");
	const apply = lines.findIndex((l) => l.indent === 0 && l.code === "if { exists(param.U) && param.U != null }" && lines.indexOf(l) > start);
	if (start < 0 || apply < 0) {
		failures.push(`${REL}: can't find the X/Y return block before the U apply`);
	} else {
		const XY = "G6550 X{var.startX} Y{var.startY}";
		const Z = "G6550 Z{var.startZ}";
		const cases = [
			{ hasL: false, faceLen: null, want: [XY], why: "no L, one contact: straight back at jog Z" },
			{ hasL: false, faceLen: 40, want: [XY], why: "no L, face line: straight back at jog Z" },
			{ hasL: true, faceLen: null, want: [XY, Z], why: "L, one contact: retrace the probe line, then raise" },
			{ hasL: true, faceLen: 40, want: [Z, XY], why: "L, face line: raise to jog Z first, then back to the start" },
		];
		for (const axis of [0, 1]) {
			for (const c of cases) {
				const moves = [];
				try {
					run(lines, start, apply, { probeAxis: axis, hasL: c.hasL, faceLen: c.faceLen }, moves);
				} catch (e) {
					failures.push(`${REL}: ${e.message}`);
					break;
				}
				if (JSON.stringify(moves) !== JSON.stringify(c.want)) {
					failures.push(
						`${REL}: axis ${axis}, ${c.why}: expected ${JSON.stringify(c.want)}, got ${JSON.stringify(moves)}`
					);
				}
			}
		}
	}

	// One contact with L dives at the start before probing, so the way back retraces it.
	const single = lines.findIndex((l) => l.indent === 0 && l.code === "elif { var.faceLen == null }");
	const body = single < 0 ? [] : lines.slice(single + 1, blockEnd(lines, single));
	const dive = body.findIndex((l) => l.code === "if { var.hasL }");
	const probe = body.findIndex((l) => /^G6512\b/.test(l.code));
	if (dive < 0 || body[dive + 1]?.code !== "G6550 Z{var.probeZ}" || probe < dive) {
		failures.push(`${REL}: one contact with L must dive at the start (G6550 Z{var.probeZ}) before G6512`);
	}

	// The face line runs at probe Z.
	const faceLine = lines.filter((l) => /^M98 P"nxt-probe-face-line\.g"/.test(l.code));
	if (faceLine.length !== 2 || !faceLine.every((l) => /\sZ\{var\.probeZ\}\s/.test(l.code))) {
		failures.push(`${REL}: both nxt-probe-face-line.g calls must pass Z{var.probeZ}`);
	}
}

if (failures.length) {
	console.error("check-g6510-return: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-g6510-return: ok");
