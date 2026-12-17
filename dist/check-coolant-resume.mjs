#!/usr/bin/env node
/**
 * Pausing turns the coolant off, and resuming turns the same outputs back on (#152:
 * air blast on its own, M7.1, stayed off, so the rest of the job ran without it).
 *
 * Runs the real M7, M7.1, M8, M9 and pause.g, and what they call, through a small
 * evaluator with made-up output pins: coolant on, pause.g, then resume.g's M9 R1.
 *
 * Usage (from repo root): node dist/check-coolant-resume.mjs
 * Exit 0 = pass, 1 = violations.
 */
import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MACROS = join(dirname(fileURLToPath(import.meta.url)), "..", "macros");
const files = new Map(
	readdirSync(MACROS, { recursive: true }).filter((f) => f.endsWith(".g")).map((f) => [basename(f), join(MACROS, f)]),
);

function codeLines(name) {
	if (!files.has(name)) throw new Error(`${name} not found`);
	return readFileSync(files.get(name), "utf8").split(/\r?\n/)
		.map((raw) => raw.split(";")[0].trimEnd())
		.filter((code) => code.trim())
		.map((code) => ({ indent: code.length - code.trimStart().length, code: code.trim() }));
}

const RETURN = Symbol("M99");

/** RRF expression -> value */
function evaluate(expr, { om, g }, v, p, it) {
	const js = expr.trim().replace(/^\{(.*)\}$/, "$1")
		.replace(/exists\((global|param)\.(\w+)\)/g, '("$2" in $1)')
		.replace(/inputs\[state\.thisInput\]\.active/g, "true")
		.replace(/fileexists\([^)]*\)/g, "false")
		.replace(/#([\w.]+)/g, "$1.length")
		.replace(/\bvar\./g, "v.")
		.replace(/\biterations\b/g, "it")
		.replace(/\bmin\(/g, "Math.min(")
		.replace(/\^/g, "+");
	const vector = (n, x) => Array(n).fill(x);
	return new Function("state", "limits", "global", "param", "v", "it", "vector", `return (${js});`)(
		om.state, om.limits, g, p, v, it, vector);
}

function macro(name, machine, p = {}) {
	const lines = codeLines(name);
	try {
		run(lines, 0, lines.length, machine, {}, p, 0);
	} catch (e) {
		if (e !== RETURN) throw e;
	}
}

function command(code, machine, v, p, it) {
	const word = code.split(/\s/)[0];
	const arg = (letter) => {
		const m = code.match(new RegExp(`\\s${letter}(\\{[^}]*\\}|"[^"]*"|[\\d.]+)`));
		return m && evaluate(m[1], machine, v, p, it);
	};
	if (word === "M99") throw RETURN;
	else if (word === "M98") macro(arg("P"), machine);
	else if (word === "M42") machine.om.state.gpOut[arg("P")].pwm = arg("S");
	else if (word === "G27") macro("M9.g", machine); // all G27 does to the outputs
	else if (/^M(7|7\.1|8|9)$/.test(word)) macro(`${word}.g`, machine);
	else if (!/^(M400|echo)$/.test(word)) throw new Error(`unmodelled command: ${code}`);
}

function run(lines, from, to, machine, v, p, it) {
	let taken = false; // an if/elif in this chain ran
	for (let i = from, end; i < to; i = end) {
		const { indent, code } = lines[i];
		for (end = i + 1; end < to && lines[end].indent > indent;) end++;
		const value = (expr) => evaluate(expr, machine, v, p, it);
		const block = (n) => run(lines, i + 1, end, machine, v, p, n);
		let m;
		if ((m = code.match(/^(if|elif) (.*)$/))) {
			const go = (m[1] === "if" || !taken) && !!value(m[2]);
			taken = go || (m[1] === "elif" && taken);
			if (go) block(it);
		} else if (code === "else") {
			if (!taken) block(it);
		} else if ((m = code.match(/^while (.*)$/))) {
			for (let n = 0; evaluate(m[1], machine, v, p, n); n++) block(n);
		} else if ((m = code.match(/^(?:set )?(var|global)[ .](\w+)(?:\[(.*?)\])?\s*=\s*(.*)$/))) {
			const scope = m[1] === "var" ? v : machine.g;
			if (m[3] === undefined) scope[m[2]] = value(m[4]);
			else scope[m[2]][value(m[3])] = value(m[4]);
		} else command(code, machine, v, p, it);
	}
}

const AIR = 1, FLOOD = 3, MIST = 4;

/** The pins that are on after each step: coolant on, paused, resumed */
function pauseAndResume(codes, globals = {}) {
	const machine = {
		om: { limits: { gpOutPorts: 64 }, state: { gpOut: [null, { pwm: 0 }, null, { pwm: 0 }, { pwm: 0 }], upTime: 100, msUpTime: 0 } },
		g: {
			nxtFeatureCoolantControl: true, nxtCoolantAirID: AIR, nxtCoolantMistID: MIST, nxtCoolantFloodID: FLOOD,
			nxtCoolantMistRequested: false, nxtCoolantFloodRequested: false, nxtPinStates: null,
			nxtCoolantPulseActive: false, nxtCoolantPulsePhaseOn: true, nxtCoolantPulseLastMs: 0, nxtCoolantPulseOnSec: 5,
			nxtCoolantPulseOffSec: 25, nxtCoolantMistPulseEnabled: false, nxtCoolantFloodPulseEnabled: false, ...globals,
		},
	};
	const on = () => machine.om.state.gpOut.flatMap((o, i) => (o?.pwm > 0 ? [i] : []));
	for (const code of codes) macro(`${code}.g`, machine);
	const before = on();
	macro("pause.g", machine);
	const paused = on();
	macro("M9.g", machine, { R: 1 });
	return { before, paused, resumed: on() };
}

const failures = [];
for (const [name, codes, want, globals] of [
	["air", ["M7.1"], [AIR]],
	["mist", ["M7"], [AIR, MIST]],
	["flood", ["M8"], [FLOOD]],
	["flood with air", ["M8", "M7.1"], [AIR, FLOOD]],
	["mist, no air output", ["M7"], [MIST], { nxtCoolantAirID: null }],
	["no coolant", [], []],
]) {
	try {
		const got = JSON.stringify(pauseAndResume(codes, globals));
		const wanted = JSON.stringify({ before: want, paused: [], resumed: want });
		if (got !== wanted) failures.push(`${name}: pins on are ${got}, should be ${wanted}`);
	} catch (e) {
		failures.push(`${name}: ${e.message}`);
	}
}
if (!codeLines("resume.g").some((l) => l.code === "M9 R1")) failures.push("resume.g no longer calls M9 R1: update this check");

if (failures.length) {
	console.error("check-coolant-resume: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-coolant-resume: ok");
