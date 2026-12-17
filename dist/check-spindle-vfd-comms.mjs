#!/usr/bin/env node
/**
 * M3.9 / M4.9 / M5.9 with ArborCTL: never carry on blind.
 *
 * A job paused itself at M3.9 and left the spindle running: M3.9 called ArborCTL's
 * control-spindle.g while ArborCTL's daemon was running it too, ArborCTL lost the
 * VFD's reply and stopped talking to the VFD, and M5.9 (in pause.g) waited out the
 * decel time without saying the stop never reached it. So:
 *
 * - No macro calls arborctl/control-spindle.g: only ArborCTL's daemon talks to the VFD.
 * - M3.9 / M4.9 stop the job (M5, then abort) before the M3 / M4 when ArborCTL can't
 *   control the spindle, and after the wait when the VFD doesn't report it running.
 *   Running but not yet at speed carries on, as before.
 * - M5.9 waits for OK (M291 S2) when it can't confirm the stop, also when RRF already
 *   shows the spindle stopped; from the daemon, trigger or autopause channels it echoes.
 *   Past the decel time it keeps waiting while the VFD's frequency is still falling,
 *   up to 3 times the decel time, so a decel time a little short doesn't ask for OK.
 * - In every macro, an apostrophe inside a string is written '' (RRF reads 'x as a
 *   lower-case x and drops the quote, so "isn't" would print "isnt").
 *
 * The three macros run through a small evaluator against simulated ArborCTL states,
 * with a clock that G4 advances and a daemon callback that updates ArborCTL's globals.
 *
 * Usage (from repo root): node dist/check-spindle-vfd-comms.mjs
 * Exit 0 = pass, 1 = violations.
 */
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

function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const code = stripComment(raw).replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

// ---------------------------------------------------------------- apostrophes, direct calls

function walk(dir, files = []) {
	for (const name of readdirSync(dir)) {
		const abs = join(dir, name);
		if (statSync(abs).isDirectory()) walk(abs, files);
		else if (name.endsWith(".g") || name.endsWith(".g.example")) files.push(abs);
	}
	return files;
}

for (const abs of walk(join(ROOT, "macros"))) {
	const rel = relative(ROOT, abs);
	const text = readFileSync(abs, "utf8");
	for (const { n, code } of codeLines(text)) {
		if (/arborctl\/control-spindle\.g/.test(code)) {
			failures.push(`${rel}:${n}: calls ArborCTL's control-spindle.g; only ArborCTL's daemon may talk to the VFD`);
		}
		for (const lit of code.match(/"(?:[^"]|"")*"/g) || []) {
			if (/'(?!')[A-Za-z]/.test(lit.replace(/''/g, ""))) {
				failures.push(`${rel}:${n}: apostrophe before a letter in ${lit}: write '' (RRF drops a single ')`);
			}
		}
	}
}

// ---------------------------------------------------------------- evaluator

class Return { }
class Abort { constructor(msg) { this.msg = msg; } }

/** RRF expression -> JS. String literals first, so nothing inside them is rewritten. */
function toJs(expr) {
	const lits = [];
	let s = expr.replace(/"((?:[^"]|"")*)"/g, (_, body) => {
		lits.push(JSON.stringify(body.replace(/""/g, '"').replace(/''/g, "'")));
		return `\u0000${lits.length - 1}\u0000`;
	});
	s = s
		.replace(/\bfloor\(/g, "Math.floor(")
		.replace(/exists\(global\.(\w+)\)/g, '("$1" in g)')
		.replace(/exists\(param\.(\w+)\)/g, '("$1" in p)')
		.replace(/#global\.(\w+)/g, "g.$1.length")
		.replace(/#spindles/g, "om.spindles.length")
		.replace(/inputs\[state\.thisInput\]\.name/g, "om.chan")
		.replace(/inputs\[state\.thisInput\]\.active/g, "true")
		.replace(/state\.upTime/g, "Math.floor(om.t / 1000)")
		.replace(/state\.msUpTime/g, "(om.t % 1000)")
		.replace(/\bspindles\[/g, "om.spindles[")
		.replace(/\bvar\.(\w+)/g, "v.$1")
		.replace(/\bglobal\.(\w+)/g, "g.$1")
		.replace(/\bparam\.(\w+)/g, "p.$1")
		.replace(/\biterations\b/g, "it")
		.replace(/\bresult\b/g, "om.result")
		.replace(/\babs\(/g, "Math.abs(")
		.replace(/\^/g, "+")
		.replace(/\u0000(\d+)\u0000/g, (_, i) => lits[Number(i)]);
	if (/\bfileexists\(/.test(s)) throw new Error(`fileexists() isn't modelled (a direct ArborCTL call?): ${expr}`);
	const left = s.replace(/"(?:[^"\\]|\\.)*"/g, "").replace(/\b(om|v|g|p|Math)\.\w+/g, "").replace(/\.length/g, "");
	if (/[A-Za-z_]\w*\.[A-Za-z]/.test(left)) throw new Error(`unmodelled expression: ${expr}`);
	return s;
}

function evaluate(expr, ctx, it) {
	const e = expr.trim().replace(/^\{([\s\S]*)\}$/, "$1");
	// eslint-disable-next-line no-new-func
	return new Function("om", "v", "g", "p", "it", "Math", `return (${toJs(e)});`)(ctx.om, ctx.v, ctx.g, ctx.p, it, Math);
}

/** G/M-code parameters: letter followed by {expr}, "string" or a number. */
function params(code, ctx, it) {
	const out = {};
	const re = /\s([A-Z])(\{[^}]*\}|"(?:[^"]|"")*"|[-\d.]+)/g;
	let m;
	while ((m = re.exec(code))) {
		const val = m[2];
		out[m[1]] = val.startsWith("{") ? evaluate(val, ctx, it)
			: val.startsWith('"') ? val.slice(1, -1).replace(/''/g, "'") : Number(val);
	}
	return out;
}

function blockEnd(lines, i) {
	let j = i + 1;
	while (j < lines.length && lines[j].indent > lines[i].indent) j++;
	return j;
}

function advance(ctx, ms) {
	for (let left = ms; left > 0; left -= 250) {
		ctx.om.t += Math.min(250, left);
		if (ctx.daemon) ctx.daemon(ctx);
	}
}

function command(code, ctx, it) {
	const word = code.split(/\s/)[0];
	const p = params(code, ctx, it);
	const sp = ctx.om.spindles[0];
	switch (word) {
		case "M3": case "M4":
			sp.state = word === "M3" ? "forward" : "reverse"; sp.current = p.S ?? sp.current; sp.active = p.S ?? sp.active;
			ctx.om.result = 0; ctx.log.push(`${word} S${p.S}`); break;
		case "M5":
			sp.state = "stopped"; sp.current = 0; ctx.log.push("M5"); break;
		case "G4":
			advance(ctx, p.P ?? (p.S ?? 0) * 1000); break;
		case "M291":
			ctx.log.push(`M291 S${p.S}: ${p.P}`); break;
		case "M400": break;
		default: throw new Error(`unmodelled command: ${code}`);
	}
}

function run(lines, from, to, ctx, it) {
	let i = from;
	let taken = false; // an if/elif in this chain ran
	while (i < to) {
		const { code } = lines[i];
		const end = blockEnd(lines, i);
		let m;
		if ((m = code.match(/^if\s+(\{.*\})$/))) {
			taken = !!evaluate(m[1], ctx, it);
			if (taken) run(lines, i + 1, end, ctx, it);
		} else if ((m = code.match(/^elif\s+(\{.*\})$/))) {
			if (!taken && evaluate(m[1], ctx, it)) { taken = true; run(lines, i + 1, end, ctx, it); }
		} else if (code === "else") {
			if (!taken) run(lines, i + 1, end, ctx, it);
		} else if ((m = code.match(/^while\s+(\{.*\})$/))) {
			for (let n = 0; evaluate(m[1], ctx, n); n++) {
				if (n > 10000) throw new Error(`runaway loop at line ${lines[i].n}`);
				const r = run(lines, i + 1, end, ctx, n);
				if (r === "break") break;
			}
		} else if (code === "continue") {
			return "continue";
		} else if (code === "break") {
			return "break";
		} else if ((m = code.match(/^var\s+(\w+)\s*=\s*(.*)$/))) {
			ctx.v[m[1]] = evaluate(m[2], ctx, it);
		} else if ((m = code.match(/^set\s+var\.(\w+)\s*=\s*(.*)$/))) {
			ctx.v[m[1]] = evaluate(m[2], ctx, it);
		} else if ((m = code.match(/^echo\s+(.*)$/))) {
			ctx.log.push(`echo: ${evaluate(m[1], ctx, it)}`);
		} else if ((m = code.match(/^abort\s+(.*)$/))) {
			throw new Abort(evaluate(m[1], ctx, it));
		} else if (code === "M99") {
			throw new Return();
		} else {
			command(code, ctx, it);
		}
		if (!/^(if|elif|else)\b/.test(code)) taken = false;
		i = end;
	}
	return null;
}

function runMacro(rel, scenario) {
	const lines = codeLines(readFileSync(join(ROOT, rel), "utf8"));
	const ctx = {
		om: { t: 100000, chan: scenario.chan ?? "File", result: 0, spindles: [{ state: scenario.rrfState ?? "stopped", current: scenario.rrfCurrent ?? 0, active: 9000, min: 0, max: 24000, canReverse: true }] },
		v: {}, g: structuredClone(scenario.globals), p: scenario.params ?? {}, log: [], daemon: scenario.daemon,
	};
	let aborted = null;
	try { run(lines, 0, lines.length, ctx, 0); } catch (e) {
		if (e instanceof Abort) aborted = e.msg;
		else if (!(e instanceof Return)) return { error: e.message, log: ctx.log };
	}
	return { log: ctx.log, aborted, ms: ctx.om.t - 100000 };
}

// ---------------------------------------------------------------- scenarios

const base = {
	nxtExpertMode: false, nxtSpindleID: 0, nxtSpindleAccelSec: 12, nxtSpindleDecelSec: 7, nxtDaemonEnabled: true,
};
const arbor = (over = {}) => ({
	...base, arborctlLdd: true, arborctlDaemonEnabled: true, arborVFDConfig: [[5, 2, 1]],
	arborVFDCommReady: [true], arborVFDCommLost: [false], arborVFDStatus: [[false, 0, 0, 0, false]], ...over,
});
/** Daemon that reports the VFD stable / stopped `ms` after the macro started. */
const settles = (ms, status) => (ctx) => { if (ctx.om.t - 100000 >= ms) ctx.g.arborVFDStatus[0] = status; };
/**
 * Daemon for a VFD slowing down: output frequency falls from `fromHz` by `hzPerSec`,
 * read once a second like ArborCTL's passes, and stays at `holdHz` if it gets there.
 * 0 Hz reads as stopped. `also(ctx, sec)` runs on every read.
 */
const slows = (fromHz, hzPerSec, holdHz = 0, also) => (ctx) => {
	const sec = Math.floor((ctx.om.t - 100000) / 1000);
	const hz = Math.max(holdHz, fromHz - hzPerSec * sec);
	ctx.g.arborVFDStatus[0] = hz > 0 ? [true, 0, hz, hz * 60, false] : [false, 0, 0, 0, false];
	if (also) also(ctx, sec);
};

function expect(name, res, { aborts, started, prompt, echoes, maxMs, minMs }) {
	const tag = `${name}:`;
	if (res.error) {
		failures.push(`${tag} the check can't run this macro: ${res.error}`);
		return;
	}
	if (aborts !== undefined) {
		if (aborts && !(res.aborted && aborts.test(res.aborted))) failures.push(`${tag} expected the job stopped (${aborts}), got ${res.aborted ?? "no abort"}`);
		if (!aborts && res.aborted) failures.push(`${tag} unexpected abort: ${res.aborted}`);
	}
	const sent = res.log.some((l) => /^M[34] S/.test(l));
	if (started === true && !sent) failures.push(`${tag} expected the spindle started`);
	if (started === false && sent) failures.push(`${tag} started the spindle (${res.log.join(" | ")})`);
	if (res.aborted && !res.log.includes("M5")) failures.push(`${tag} stopped the job without M5`);
	const prompted = res.log.find((l) => l.startsWith("M291 S2"));
	if (prompt && !(prompted && prompt.test(prompted))) failures.push(`${tag} expected an OK prompt (${prompt}), got ${prompted ?? res.log.join(" | ")}`);
	if (prompt === false && prompted) failures.push(`${tag} unexpected prompt: ${prompted}`);
	if (echoes && !res.log.some((l) => l.startsWith("echo:") && echoes.test(l))) failures.push(`${tag} expected an echo (${echoes}), got ${res.log.join(" | ")}`);
	if (maxMs !== undefined && res.ms > maxMs) failures.push(`${tag} waited ${res.ms} ms (max ${maxMs})`);
	if (minMs !== undefined && res.ms < minMs) failures.push(`${tag} waited only ${res.ms} ms (min ${minMs})`);
}

for (const [rel, word] of [["macros/spindle/M3.9.g", "M3"], ["macros/spindle/M4.9.g", "M4"]]) {
	const go = (name, sc, exp) => expect(`${word}.9 ${name}`, runMacro(rel, { params: { S: 9000 }, ...sc }), exp);
	go("without ArborCTL", { globals: base }, { aborts: false, started: true });
	go("ArborCTL reaches speed", { globals: arbor(), daemon: settles(1000, [true, 1, 150, 9000, true]) }, { aborts: false, started: true, maxMs: 1500 });
	go("VFD not responding", { globals: arbor({ arborVFDCommLost: [true] }) }, { aborts: /isn't responding/, started: false });
	go("ArborCTL not connected", { globals: arbor({ arborVFDCommReady: [false] }) }, { aborts: /isn't connected/, started: false });
	go("ArborCTL daemon paused", { globals: arbor({ arborctlDaemonEnabled: false }) }, { aborts: /daemon is paused/, started: false });
	go("nxt daemon paused", { globals: arbor({ nxtDaemonEnabled: false }) }, { aborts: /daemon is paused/, started: false });
	go("ArborCTL not loaded", { globals: arbor({ arborctlLdd: false }) }, { aborts: /hasn't loaded/, started: false });
	go("VFD stops answering while starting", { globals: arbor(), daemon: (ctx) => { if (ctx.om.t - 100000 >= 1000) ctx.g.arborVFDCommLost[0] = true; } }, { aborts: /isn't responding/, maxMs: 1500 });
	go("VFD never runs", { globals: arbor() }, { aborts: /doesn't report it running/ });
	go("running, not at speed", { globals: arbor(), daemon: settles(500, [true, 1, 120, 7200, false]) }, { aborts: false, echoes: /not at speed/ });
}

{
	const rel = "macros/spindle/M5.9.g";
	const go = (name, sc, exp) => expect(`M5.9 ${name}`, runMacro(rel, sc), exp);
	const running = { rrfState: "forward", rrfCurrent: 9000 };
	go("without ArborCTL", { ...running, globals: base }, { aborts: false, prompt: false });
	go("ArborCTL stops it", { ...running, globals: arbor({ arborVFDStatus: [[true, 1, 150, 9000, true]] }), daemon: settles(2000, [false, 0, 0, 0, false]) }, { aborts: false, prompt: false, maxMs: 2500 });
	go("VFD not responding", { ...running, globals: arbor({ arborVFDCommLost: [true], arborVFDStatus: [[true, 1, 0, 0, false]] }) }, { prompt: /isn't responding/, maxMs: 0 });
	go("ArborCTL not connected", { ...running, globals: arbor({ arborVFDCommReady: [false], arborVFDStatus: [[true, 1, 0, 0, false]] }) }, { prompt: /isn't connected/ });
	go("still running after the decel time", { ...running, globals: arbor({ arborVFDStatus: [[true, 1, 150, 9000, true]] }) }, { prompt: /doesn't report it stopped after 7s \(150 Hz\)/, maxMs: 7000 });
	// Decel time a little short (7 s; 24000 RPM took about 8.6 s on an H100): keep waiting.
	const at24k = { rrfState: "forward", rrfCurrent: 24000, globals: arbor({ arborVFDStatus: [[true, 1, 400, 24000, true]] }) };
	go("still slowing after the decel time", { ...at24k, daemon: slows(400, 46) }, { prompt: false, echoes: /still slowing down after 7s/, minMs: 8000, maxMs: 9500 });
	go("stops slowing after the decel time", { ...at24k, daemon: slows(400, 50, 60) }, { prompt: /doesn't report it stopped after 10s \(60 Hz\)/, minMs: 9500, maxMs: 10500 });
	go("stops slowing before the decel time", { ...at24k, daemon: slows(400, 100, 200) }, { prompt: /after 7s \(200 Hz\)/, maxMs: 7000 });
	go("slowing for longer than 3x the decel time", { ...at24k, daemon: slows(400, 10) }, { prompt: /after 21s/, minMs: 21000, maxMs: 21250 });
	go("VFD stops answering while slowing", { ...at24k, daemon: slows(400, 30, 0, (ctx, sec) => { if (sec >= 9) ctx.g.arborVFDCommLost[0] = true; }) }, { prompt: /isn't responding/, minMs: 9000, maxMs: 9250 });
	go("RRF stopped, VFD not responding", { globals: arbor({ arborVFDCommLost: [true], arborVFDStatus: [[true, 1, 0, 0, false]] }) }, { prompt: /isn't responding/ });
	go("RRF stopped, VFD still slowing", { globals: arbor({ arborVFDStatus: [[true, 0, 80, 4800, false]] }), daemon: settles(1500, [false, 0, 0, 0, false]) }, { prompt: false, maxMs: 2000 });
	go("RRF stopped, ArborCTL never connected", { globals: arbor({ arborVFDCommReady: [false], arborVFDStatus: [[true, 0, 0, 0, false]] }) }, { prompt: false, maxMs: 0 });
	go("idle", { globals: arbor() }, { prompt: false, maxMs: 0 });
	go("from the daemon", { ...running, chan: "Daemon", globals: arbor({ arborVFDCommLost: [true] }) }, { prompt: false, echoes: /can't confirm/ });
}

if (failures.length) {
	console.error("check-spindle-vfd-comms: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-spindle-vfd-comms: ok (M3.9 / M4.9 / M5.9 with ArborCTL; no direct ArborCTL calls; string apostrophes)");
