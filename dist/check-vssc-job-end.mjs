#!/usr/bin/env node
/**
 * Variable Spindle Speed Control ends with its job, and never starts the spindle (#149).
 *
 * The posts turn VSSC on with M7000 near the start of a job and off with M7001 at the
 * end of the program, so a cancelled job left it on. And with no tool selected, the
 * daemon tick (and M7001) set the speed with M3 / M4, which start the spindle: a stop
 * landing between the tick reading the spindle's state and setting the speed could
 * start the spindle again. So:
 *
 * - cancel.g sends M7001; stop.g sends it at a real job end (not while paused).
 * - M7000 records whether a job turned VSSC on (nxtVSJob); the tick sends M7001 once
 *   that job has ended (job.file.fileName is null), which covers an abort in a macro,
 *   where RRF runs neither cancel.g nor stop.g. Turned on from the console, it stays on.
 * - nxt-run-vssc.g and M7001.g set the speed only with M568 F, only while a tool is
 *   selected, and never send M3 / M4.
 *
 * The three macros run through a small evaluator against simulated job, tool and
 * spindle states, with a clock that advances by the daemon interval each tick.
 *
 * Usage (from repo root): node dist/check-vssc-job-end.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const fail = (msg) => failures.push(msg);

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

function codeLines(rel) {
	const out = [];
	readFileSync(join(ROOT, rel), "utf8").split(/\r?\n/).forEach((raw, i) => {
		const code = stripComment(raw).replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

const TICK = "macros/spindle/nxt-run-vssc.g";
const M7000 = "macros/spindle/M7000.g";
const M7001 = "macros/spindle/M7001.g";

// ---------------------------------------------------------------- static checks

for (const rel of [TICK, M7001]) {
	for (const { n, code } of codeLines(rel)) {
		if (/^M[34](\s|$)/.test(code)) fail(`${rel}:${n}: ${code}: VSSC must not send M3 / M4 (they start a stopped spindle)`);
	}
}

{
	const rel = "macros/system/cancel.g";
	if (!codeLines(rel).some(({ code, indent }) => code === "M7001" && indent === 0)) {
		fail(`${rel}: doesn't send M7001 (a cancelled job leaves VSSC on)`);
	}
}

{
	const rel = "macros/system/stop.g";
	const lines = codeLines(rel);
	const gate = lines.findIndex(({ code }) => /^if\s+\{\s*!var\.nxtStopPaused\s*\}$/.test(code));
	if (gate < 0) fail(`${rel}: no "if { !var.nxtStopPaused }" block`);
	else {
		let ok = false;
		for (let j = gate + 1; j < lines.length && lines[j].indent > lines[gate].indent; j++) {
			if (lines[j].code === "M7001") ok = true;
		}
		if (!ok) fail(`${rel}: doesn't send M7001 at a job end (inside "if { !var.nxtStopPaused }")`);
	}
}

if (!codeLines("macros/system/nxt-vars.g").some(({ code }) => /^global\s+nxtVSJob\s*=\s*false\b/.test(code))) {
	fail("macros/system/nxt-vars.g: doesn't declare global nxtVSJob = false");
}

// ---------------------------------------------------------------- evaluator

class Return { }
class Abort { constructor(msg) { this.msg = msg; } }

/** RRF expression -> JS. String literals first, so nothing inside them is rewritten. */
function toJs(expr) {
	const lits = [];
	let s = expr.replace(/"((?:[^"]|"")*)"/g, (_, body) => {
		lits.push(JSON.stringify(body.replace(/""/g, '"')));
		return `\u0000${lits.length - 1}\u0000`;
	});
	s = s
		.replace(/exists\(global\.(\w+)\)/g, '("$1" in g)')
		.replace(/exists\(param\.(\w+)\)/g, '("$1" in p)')
		.replace(/#spindles/g, "om.spindles.length")
		.replace(/inputs\[state\.thisInput\]\.active/g, "true")
		.replace(/state\.upTime/g, "Math.floor(om.t / 1000)")
		.replace(/state\.msUpTime/g, "(om.t % 1000)")
		.replace(/state\.status/g, "om.status")
		.replace(/state\.currentTool/g, "om.currentTool")
		.replace(/limits\.tools/g, "om.limitsTools")
		.replace(/job\.file\.fileName/g, "om.fileName")
		.replace(/\bspindles\[/g, "om.spindles[")
		.replace(/\bvar\.(\w+)/g, "v.$1")
		.replace(/\bglobal\.(\w+)/g, "g.$1")
		.replace(/\bparam\.(\w+)/g, "p.$1")
		.replace(/\babs\(/g, "Math.abs(")
		.replace(/\bsin\(/g, "Math.sin(")
		.replace(/\bround\(/g, "Math.round(")
		.replace(/\bmod\(/g, "fmod(")
		.replace(/\bpi\b/g, "Math.PI")
		.replace(/\^/g, "+")
		.replace(/\u0000(\d+)\u0000/g, (_, i) => lits[Number(i)]);
	const left = s.replace(/"(?:[^"\\]|\\.)*"/g, "").replace(/\b(om|v|g|p|Math)\.\w+/g, "").replace(/\.length/g, "");
	if (/[A-Za-z_]\w*\.[A-Za-z]/.test(left) || /\bfileexists\(/.test(s)) throw new Error(`unmodelled expression: ${expr}`);
	return s;
}

function evaluate(expr, ctx) {
	const e = expr.trim().replace(/^\{([\s\S]*)\}$/, "$1");
	const fmod = (a, b) => a % b;
	// eslint-disable-next-line no-new-func
	return new Function("om", "v", "g", "p", "Math", "fmod", `return (${toJs(e)});`)(ctx.om, ctx.v, ctx.g, ctx.p, Math, fmod);
}

/** G/M-code parameters: letter followed by {expr}, "string" or a number. */
function params(code, ctx) {
	const out = {};
	const re = /\s([A-Z])(\{[^}]*\}|"(?:[^"]|"")*"|[-\d.]+)/g;
	let m;
	while ((m = re.exec(code))) {
		const val = m[2];
		out[m[1]] = val.startsWith("{") ? evaluate(val, ctx) : val.startsWith('"') ? val.slice(1, -1) : Number(val);
	}
	return out;
}

function blockEnd(lines, i) {
	let j = i + 1;
	while (j < lines.length && lines[j].indent > lines[i].indent) j++;
	return j;
}

function command(code, ctx) {
	const word = code.split(/\s/)[0];
	const p = params(code, ctx);
	const sp = ctx.om.spindles[0];
	// A stop from another input channel can land between the tick reading the spindle's
	// state and this command running (RRF takes turns between channels).
	if (/^M(568|3|4)$/.test(word) && ctx.world.stopLandsFirst) { sp.state = "stopped"; sp.active = 0; }
	switch (word) {
		case "M568": // the selected tool's spindle RPM; RRF leaves a stopped spindle off
			ctx.log.push(`M568 F${p.F}`);
			if (sp.state === "forward" || sp.state === "reverse") sp.active = p.F;
			break;
		case "M3": case "M4":
			ctx.log.push(`${word} S${p.S}`); sp.state = word === "M3" ? "forward" : "reverse"; sp.active = p.S; break;
		case "M7001":
			ctx.log.push("M7001"); runMacro(M7001, ctx.world); break;
		default: throw new Error(`unmodelled command: ${code}`);
	}
}

function run(lines, from, to, ctx) {
	let taken = false;
	for (let i = from; i < to;) {
		const { code } = lines[i];
		const end = blockEnd(lines, i);
		let m;
		if ((m = code.match(/^if\s+(\{.*\})$/))) {
			taken = !!evaluate(m[1], ctx);
			if (taken) run(lines, i + 1, end, ctx);
		} else if ((m = code.match(/^elif\s+(\{.*\})$/))) {
			if (!taken && evaluate(m[1], ctx)) { taken = true; run(lines, i + 1, end, ctx); }
		} else if (code === "else") {
			if (!taken) run(lines, i + 1, end, ctx);
		} else if ((m = code.match(/^var\s+(\w+)\s*=\s*(.*)$/)) || (m = code.match(/^set\s+var\.(\w+)\s*=\s*(.*)$/))) {
			ctx.v[m[1]] = evaluate(m[2], ctx);
		} else if ((m = code.match(/^set\s+global\.(\w+)\s*=\s*(.*)$/))) {
			if (!(m[1] in ctx.g)) throw new Error(`set of undeclared global ${m[1]}`);
			ctx.g[m[1]] = evaluate(m[2], ctx);
		} else if ((m = code.match(/^abort\s+(.*)$/))) {
			throw new Abort(evaluate(m[1], ctx));
		} else if (code === "M99") {
			throw new Return();
		} else {
			command(code, ctx);
		}
		if (!/^(if|elif|else)\b/.test(code)) taken = false;
		i = end;
	}
}

/** Run one macro in the world (shared object model, globals and log). Returns the abort message, if any. */
function runMacro(rel, world, p = {}) {
	const lines = codeLines(rel);
	const ctx = { world, om: world.om, g: world.g, log: world.log, v: {}, p };
	try { run(lines, 0, lines.length, ctx); } catch (e) {
		if (e instanceof Abort) return e.msg;
		if (!(e instanceof Return)) throw e;
	}
	return null;
}

// ---------------------------------------------------------------- scenarios

function world({ job = true, status = job ? "processing" : "idle", tool = 1, spindle = "forward", rpm = 9000 } = {}) {
	return {
		om: {
			t: 100000, status, currentTool: tool, limitsTools: 50, fileName: job ? "0:/gcodes/part.gcode" : null,
			spindles: [{ state: spindle, active: spindle === "stopped" ? 0 : rpm, min: 0, max: 24000 }],
		},
		g: {
			nxtLoaded: true, nxtSpindleID: 0, nxtDaemonInterval: 250,
			nxtVSEnabled: false, nxtVSP: 0, nxtVSV: 0, nxtVSPS: 0, nxtVSPT: 0, nxtVSJob: false,
		},
		log: [],
	};
}

/** Run the tick n times, 250 ms apart. */
function ticks(w, n) {
	for (let i = 0; i < n; i++) {
		w.om.t += 250;
		if (w.g.nxtVSEnabled) runMacro(TICK, w);
	}
}

function check(name, cond, w, detail = "") {
	if (!cond) fail(`${name}${detail ? `: ${detail}` : ""} (log: ${JSON.stringify(w.log)}, globals: ${JSON.stringify(w.g)})`);
}

let scenarios = 0;
function guarded(name, fn) {
	scenarios++;
	try { fn(); } catch (e) { fail(`${name}: ${e.message}`); }
}

const started = (w) => w.log.filter((l) => /^M[34]\b/.test(l));
const speeds = (w) => w.log.filter((l) => l.startsWith("M568")).map((l) => Number(l.slice(6)));

guarded("job with a tool: VSSC varies the speed with M568 F", () => {
	const w = world();
	runMacro(M7000, w, { P: 4000, V: 200 });
	check("M7000 in a job sets nxtVSJob", w.g.nxtVSEnabled && w.g.nxtVSJob === true, w);
	ticks(w, 40);
	const f = speeds(w);
	check("job with a tool: speed varies", f.length > 10, w, `${f.length} M568`);
	check("job with a tool: within base ± V/2", f.every((x) => x >= 8900 && x <= 9100), w, `${Math.min(...f)}..${Math.max(...f)}`);
	check("job with a tool: no M3/M4", started(w).length === 0, w);
});

guarded("no tool selected: VSSC leaves the speed alone", () => {
	const w = world({ tool: -1 });
	runMacro(M7000, w, { P: 4000, V: 200 });
	ticks(w, 40);
	check("no tool: no commands from the tick", w.log.length === 0, w);
	check("no tool: spindle speed unchanged", w.om.spindles[0].active === 9000, w);
});

guarded("paused job: VSSC waits and stays on", () => {
	const w = world();
	runMacro(M7000, w, { P: 4000, V: 200 });
	ticks(w, 8);
	w.om.status = "paused";
	w.om.spindles[0].state = "stopped";
	w.log.length = 0;
	ticks(w, 20);
	check("paused: no commands", w.log.length === 0, w);
	check("paused: still on", w.g.nxtVSEnabled && w.g.nxtVSJob, w);
});

// cancel.g sends M7001 itself (checked above). An abort in a macro called from the job
// runs neither cancel.g nor stop.g: RRF stops the spindle and closes the file, and the
// tick has to notice.
guarded("job aborted by a macro", () => {
	const w = world();
	runMacro(M7000, w, { P: 4000, V: 200 });
	ticks(w, 8);
	Object.assign(w.om, { status: "idle", fileName: null });
	Object.assign(w.om.spindles[0], { state: "stopped", active: 0 });
	w.log.length = 0;
	ticks(w, 2);
	check("job aborted: the tick turns VSSC off", !w.g.nxtVSEnabled && !w.g.nxtVSJob && w.g.nxtVSPS === 0, w);
	check("job aborted: M7001 only, no speed change", w.log.join() === "M7001", w);
	// The next spindle start from the console runs at a constant speed.
	Object.assign(w.om.spindles[0], { state: "forward", active: 9000 });
	ticks(w, 20);
	check("job aborted: console spindle afterwards stays at 9000", w.om.spindles[0].active === 9000 && w.log.join() === "M7001", w);
});

guarded("console: M7000 outside a job stays on", () => {
	const w = world({ job: false });
	runMacro(M7000, w, { P: 4000, V: 200 });
	check("console: nxtVSJob false", w.g.nxtVSEnabled && w.g.nxtVSJob === false, w);
	ticks(w, 40);
	check("console: still on and varying", w.g.nxtVSEnabled && speeds(w).length > 10, w);
});

guarded("M7001 with a tool restores the base speed", () => {
	const w = world({ rpm: 9070 });
	Object.assign(w.g, { nxtVSEnabled: true, nxtVSP: 4000, nxtVSV: 200, nxtVSPS: 9000, nxtVSPT: 99000, nxtVSJob: true });
	runMacro(M7001, w);
	check("M7001 with a tool: M568 F9000", w.log.join() === "M568 F9000" && w.om.spindles[0].active === 9000, w);
	check("M7001 clears its state", !w.g.nxtVSEnabled && !w.g.nxtVSJob && w.g.nxtVSPS === 0 && w.g.nxtVSPT === 0, w);
});

for (const [name, opts] of [["no tool, running", { tool: -1 }], ["tool, stopped", { spindle: "stopped" }], ["no tool, reverse", { tool: -1, spindle: "reverse" }]]) {
	guarded(`M7001 (${name})`, () => {
		const w = world(opts);
		Object.assign(w.g, { nxtVSEnabled: true, nxtVSP: 4000, nxtVSV: 200, nxtVSPS: 9000, nxtVSPT: 99000, nxtVSJob: true });
		const state = w.om.spindles[0].state;
		runMacro(M7001, w);
		check(`M7001 (${name}): sends nothing`, w.log.length === 0 && w.om.spindles[0].state === state, w);
		check(`M7001 (${name}): clears its state`, !w.g.nxtVSEnabled && !w.g.nxtVSJob, w);
	});
}

// A stop that lands mid-tick, with and without a tool selected: the spindle stays stopped.
for (const tool of [1, -1]) {
	guarded(`stop during a tick (tool ${tool})`, () => {
		const w = world({ tool });
		runMacro(M7000, w, { P: 4000, V: 200 });
		ticks(w, 6);
		w.stopLandsFirst = true;
		ticks(w, 20);
		check(`stop during a tick (tool ${tool}): no M3/M4`, started(w).length === 0, w);
		if (tool >= 0) check(`stop during a tick (tool ${tool}): the spindle stays stopped`, w.log.length > 0 && w.om.spindles[0].state === "stopped", w);
		else check(`stop during a tick (tool ${tool}): nothing sent`, w.log.length === 0, w);
	});
}

if (failures.length) {
	console.error(`check-vssc-job-end: ${failures.length} failure(s)`);
	for (const f of failures) console.error(`  - ${f}`);
	process.exit(1);
}
console.log(`check-vssc-job-end: OK (static checks and ${scenarios} scenarios)`);
