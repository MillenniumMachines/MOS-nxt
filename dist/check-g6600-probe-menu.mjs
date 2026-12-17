#!/usr/bin/env node
/**
 * G6600's probe cycle menu (#147).
 *
 * DWC shows M291 boxes as modal dialogs, so a job waiting in G6600 can't be
 * probed from the Probing Cycles panel: the probing has to start from G6600's
 * own menu. The menu lists the guided cycles and comes back after each one
 * until Skip / Done. This check pins:
 *
 * - no "DWC panel done" handoff;
 * - the two menus (first pass with Skip, later passes with Done) list the same
 *   cycles in the same order, then Skip/Done, then Cancel;
 * - the pick is read straight after the menu, Cancel aborts and Skip/Done
 *   leaves the loop, and the probe is made ready before any cycle runs;
 * - each menu entry runs its own cycle on this WCS (W is 0-indexed, as the
 *   guided macros read it), so a reordered list can't run the wrong cycle;
 * - each guided macro still reads W as the 0-indexed work offset;
 * - Vise corner passes C (the probe distance the operator entered) and O to
 *   G6520, whose own defaults search only 5 + 2 mm down for the top.
 *
 * Usage (from repo root):
 *   node dist/check-g6600-probe-menu.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REL = "macros/probing/G6600.g";

/** Menu label → the call its branch must make. */
const CYCLES = {
	"Vise corner": {
		code: /^G6520 U\{var\.wcsNum\} .* C\{var\.zDist\} O\{global\.nxtOvertravel\}$/,
		what: "G6520 U{var.wcsNum} … C{var.zDist} O{global.nxtOvertravel}",
	},
	"Rectangle block": { code: "G6503.1 W{var.wpIdx}" },
	"Rectangle pocket": { code: "G6502.1 W{var.wpIdx}" },
	Bore: { code: "G6500.1 W{var.wpIdx}" },
	Boss: { code: "G6501.1 W{var.wpIdx}" },
	Web: { code: "G6504.1 W{var.wpIdx}" },
	Pocket: { code: "G6505.1 W{var.wpIdx}" },
	"Outside corner": { code: "G6508.1 W{var.wpIdx}" },
	"Single surface": { code: "G6510.1 W{var.wpIdx}" },
};

const failures = [];
const fail = (msg) => failures.push(`${REL}: ${msg}`);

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

/** K{"a","b",…} of an M291 line, or null. */
function choices(code) {
	const m = /\bK\{([^}]*)\}/.exec(code);
	if (!m) return null;
	return [...m[1].matchAll(/"((?:[^"]|"")*)"/g)].map((x) => x[1]);
}

const matches = (code, want) => (want instanceof RegExp ? want.test(code) : code === want);

const text = fs.readFileSync(path.join(ROOT, REL), "utf8");
const lines = codeLines(text);

if (/DWC panel done/i.test(text)) {
	fail('offers "DWC panel done": DWC shows the box as a modal dialog, so the panel can\'t be used while it waits');
}

const wpIdx = lines.find((l) => l.code === "var wpIdx = { var.wcsNum - 1 }");
if (!wpIdx) fail("var wpIdx = { var.wcsNum - 1 } (0-indexed work offset) not found");

const loopIdx = lines.findIndex((l) => l.indent === 0 && l.code === "while true");
if (loopIdx < 0) {
	fail("no top-level `while true` menu loop");
} else {
	const loop = lines.slice(loopIdx + 1, blockEnd(lines, loopIdx));
	const top = loop.filter((l) => l.indent === loop[0].indent);
	const topIndent = loop[0].indent;

	// The two menus.
	const menus = loop.filter((l) => /^M291\b/.test(l.code) && /R"Workpiece probe"/.test(l.code) && /\bS4\b/.test(l.code));
	const labels = Object.keys(CYCLES);
	if (menus.length !== 2) {
		fail(`expected 2 menu M291 S4 boxes in the loop (Skip, then Done), found ${menus.length}`);
	} else {
		const [first, later] = menus.map((l) => choices(l.code));
		const want = (end) => [...labels, end, "Cancel"];
		for (const [k, end, line] of [[first, "Skip", menus[0]], [later, "Done", menus[1]]]) {
			if (JSON.stringify(k) !== JSON.stringify(want(end))) {
				fail(`line ${line.n}: menu must be ${JSON.stringify(want(end))}, got ${JSON.stringify(k)}`);
			}
		}
	}

	// Pick read straight after the menu if/else, then Cancel / Skip-Done.
	const pickAt = top.findIndex((l) => l.code === "set var.pick = { input }");
	if (pickAt !== 2 || top[0]?.code !== "if { !var.probed }" || top[1]?.code !== "else") {
		fail("the loop must start with the menu if/else, then `set var.pick = { input }`");
	}
	const branchBody = (cond) => {
		const i = loop.findIndex((l) => l.indent === topIndent && l.code === cond);
		return i < 0 ? null : loop.slice(i + 1, blockEnd(loop, i));
	};
	const cancel = branchBody(`if { var.pick == ${labels.length + 1} }`);
	if (!cancel || !/^abort\b/.test(cancel[0]?.code ?? "")) fail(`Cancel (pick ${labels.length + 1}) must abort`);
	const done = branchBody(`if { var.pick == ${labels.length} }`);
	if (!done || done[0]?.code !== "break") fail(`Skip/Done (pick ${labels.length}) must break out of the loop`);

	// Probe ready before the cycle chain.
	const ready = top.findIndex((l) => l.code === 'M98 P"nxt-probe-tool-ready.g"');
	const chain = top.findIndex((l) => l.code === "if { var.pick == 0 }");
	const doneAt = top.findIndex((l) => l.code === `if { var.pick == ${labels.length} }`);
	if (ready < 0 || chain < 0 || !(doneAt < ready && ready < chain)) {
		fail('M98 P"nxt-probe-tool-ready.g" must run after the Cancel/Skip checks and before the cycles');
	}

	// Each entry runs its own cycle.
	if (chain >= 0) {
		const startIdx = loop.indexOf(top[chain]);
		let i = startIdx;
		for (const [n, label] of labels.entries()) {
			const cond = n === 0 ? "if { var.pick == 0 }" : `elif { var.pick == ${n} }`;
			if (loop[i]?.indent !== topIndent || loop[i]?.code !== cond) {
				fail(`expected \`${cond}\` for "${label}" at line ${loop[i]?.n ?? "?"}, got \`${loop[i]?.code ?? "end"}\``);
				break;
			}
			const end = blockEnd(loop, i);
			const body = loop.slice(i + 1, end);
			const want = CYCLES[label];
			const calls = body.filter((l) => /^G65\d\d(\.\d)?\b/.test(l.code));
			if (calls.length !== 1 || !matches(calls[0].code, want.code)) {
				fail(`"${label}" (pick ${n}) must run ${want.what ?? want.code}, runs ${JSON.stringify(calls.map((l) => l.code))}`);
			}
			i = end;
		}
		if (loop[i]?.code !== "else" || !/^abort\b/.test(loop[i + 1]?.code ?? "")) {
			fail("the cycle chain must end with else → abort");
		}
		const after = top.slice(top.indexOf(loop[i]) + 1);
		if (!after.some((l) => l.code === "set var.probed = true")) fail("`set var.probed = true` must follow the cycle chain");
	}
}

// The guided macros read W as the 0-indexed work offset.
for (const [label, { code }] of Object.entries(CYCLES)) {
	if (code instanceof RegExp) continue;
	const name = code.split(" ")[0];
	const rel = `macros/probing/${name}.g`;
	let body;
	try {
		body = fs.readFileSync(path.join(ROOT, rel), "utf8");
	} catch {
		failures.push(`${rel}: missing (menu entry "${label}")`);
		continue;
	}
	if (!/set var\.workOffset = \{ param\.W \}|set var\.wcsU = \{ param\.W \+ 1 \}/.test(body)) {
		failures.push(`${rel}: doesn't read W as the 0-indexed work offset, which G6600 passes`);
	}
}

if (failures.length) {
	console.error("check-g6600-probe-menu: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-g6600-probe-menu: ok");
