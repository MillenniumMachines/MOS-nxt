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
 *   Past the ramp time they keep waiting while the VFD's speed is still changing, up to
 *   3 times the ramp time or 30 s, so a job doesn't cut while the spindle speeds up
 *   (#194). Running, but no longer getting to speed, carries on with a warning.
 * - M5.9 waits for OK (M291 S2) when it can't confirm the stop, also when RRF already
 *   shows the spindle stopped; from the daemon, trigger or autopause channels it echoes.
 *   Past the decel time it keeps waiting while the VFD's frequency is still falling,
 *   up to 3 times the decel time, so a decel time a little short doesn't ask for OK.
 * - In every macro, an apostrophe inside a string is written '' (RRF reads 'x as a
 *   lower-case x and drops the quote, so "isn't" would print "isnt").
 * - Only an ArborCTL reading taken after the command counts: 3 daemon passes on
 *   (daemon.g counts them in nxtDaemonPasses). On a busy machine a pass took about 2 s,
 *   so M3.9 stopped a spindle that was spinning up and M5.9 asked for OK while it
 *   stopped (#182). They wait for the ramp time or that reading, whichever is later,
 *   at most 20 s past the ramp time, and don't trust an older "at speed" or "stopped".
 * - With ArborCTL driving the spindle, the ramp times are ArborCTL's (arborWizardRamp,
 *   which Apply writes to the VFD), not nxt's (#183).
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

// ---------------------------------------------------------------- the daemon pass counter

// Declared at boot, and counted once a pass at the top level of nxt-daemon.g, after
// ArborCTL's poll (the plugin dispatcher and the fallback), with nothing to skip it.
{
	const vars = codeLines(readFileSync(join(ROOT, "macros/system/nxt-vars.g"), "utf8"));
	if (!vars.some((l) => l.indent === 0 && l.code === "global nxtDaemonPasses = 0")) {
		failures.push("macros/system/nxt-vars.g: must declare global nxtDaemonPasses = 0 at the top level");
	}
	const INC = "set global.nxtDaemonPasses = { global.nxtDaemonPasses + 1 }";
	const incs = walk(join(ROOT, "macros")).flatMap((abs) => codeLines(readFileSync(abs, "utf8"))
		.filter((l) => l.code === INC).map((l) => `${relative(ROOT, abs)}:${l.n}`));
	const rel = "macros/daemon/nxt-daemon.g";
	const lines = codeLines(readFileSync(join(ROOT, rel), "utf8"));
	const at = lines.findIndex((l) => l.code === INC);
	if (incs.length !== 1 || at < 0) {
		failures.push(`${rel}: nxtDaemonPasses must be counted once, here (found: ${incs.join(", ") || "none"})`);
	} else {
		const guard = lines[at - 1];
		if (lines[at].indent !== 4 || guard.indent !== 0 || guard.code !== "if { exists(global.nxtDaemonPasses) }") {
			failures.push(`${rel}:${lines[at].n}: count passes in a top-level if { exists(global.nxtDaemonPasses) }`);
		}
		const lastPoll = lines.findLastIndex((l) => /arborctl-daemon-hook\.g"$|nxt-plugin-daemon-dispatch\.g"$/.test(l.code));
		if (lastPoll < 0 || lastPoll > at) failures.push(`${rel}:${lines[at].n}: count passes after ArborCTL's poll`);
		const skip = lines.slice(0, at).find((l) => l.indent === 0 && /^(M99|abort)\b/.test(l.code));
		if (skip) failures.push(`${rel}:${skip.n}: ${skip.code} before the pass count would skip it`);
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
		.replace(/\b(floor|max)\(/g, "Math.$1(")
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

/** Each 250 ms tick runs the daemon; a pass ends every ctx.passMs (default: each tick). */
function advance(ctx, ms) {
	for (let left = ms; left > 0; left -= 250) {
		ctx.om.t += Math.min(250, left);
		const passEnds = (ctx.om.t - 100000) % ctx.passMs === 0;
		if (ctx.daemon) ctx.daemon(ctx, passEnds);
		if (passEnds && !ctx.stalled && "nxtDaemonPasses" in ctx.g) ctx.g.nxtDaemonPasses++;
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
		passMs: scenario.passMs ?? 250, stalled: scenario.stalled ?? false,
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
	nxtExpertMode: false, nxtSpindleID: 0, nxtSpindleAccelSec: 12, nxtSpindleDecelSec: 7, nxtDaemonEnabled: true, nxtDaemonPasses: 0,
};
const arbor = (over = {}) => ({
	...base, arborctlLdd: true, arborctlDaemonEnabled: true, arborVFDConfig: [[5, 2, 1]],
	arborVFDCommReady: [true], arborVFDCommLost: [false], arborVFDStatus: [[false, 0, 0, 0, false]], ...over,
});
/** ArborCTL with an nxt that doesn't count daemon passes: any reading counts, as before. */
const uncounted = (over) => { const g = arbor(over); delete g.nxtDaemonPasses; return g; };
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

/**
 * Daemon for a VFD changing speed: RPM(sec) read once a second, at speed when it's
 * within 60 RPM of `target`. 0 RPM reads as stopped. `also(ctx, sec)` runs on every read.
 */
const ramps = (rpmAt, target, also) => (ctx) => {
	const sec = Math.floor((ctx.om.t - 100000) / 1000);
	const rpm = Math.max(0, rpmAt(sec));
	ctx.g.arborVFDStatus[0] = [rpm > 0, 1, rpm / 60, rpm, rpm > 0 && Math.abs(rpm - target) < 60];
	if (also) also(ctx, sec);
};

function expect(name, res, { aborts, started, prompt, echoes, quiet, maxMs, minMs }) {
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
	const noisy = quiet && res.log.find((l) => l.startsWith("echo:") && quiet.test(l));
	if (noisy) failures.push(`${tag} unexpected ${noisy}`);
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

	// #182: ArborCTL reads the VFD once per 2 s pass. The pass after the command sends
	// it, the next one reads the VFD running, the one after reads it at speed.
	const slow = (statuses) => (ctx, passEnds) => {
		if (!passEnds) return;
		const pass = (ctx.om.t - 100000) / 2000;
		if (statuses[pass]) ctx.g.arborVFDStatus[0] = statuses[pass];
	};
	const ramp25 = arbor({ nxtSpindleAccelSec: 2.5, nxtSpindleDecelSec: 2.5 });
	go("busy daemon, reaches speed after the ramp time", { globals: ramp25, passMs: 2000, daemon: slow({ 2: [true, 1, 100, 6000, false], 3: [true, 1, 150, 9000, true] }) },
		{ aborts: false, started: true, minMs: 6000, maxMs: 6250 });
	go("busy daemon, running but not at speed", { globals: ramp25, passMs: 2000, daemon: slow({ 2: [true, 1, 100, 6000, false] }) },
		{ aborts: false, started: true, echoes: /not at speed after 7s \(6000 RPM\)/, minMs: 7000, maxMs: 7250 }); // 3 s after the last change, at 4 s
	go("busy daemon, VFD never runs", { globals: ramp25, passMs: 2000, daemon: slow({}) },
		{ aborts: /not started after 6s: the VFD doesn't report it running/, minMs: 6000, maxMs: 6250 });
	go("VFD never runs, 2.5 s ramp", { globals: ramp25 }, { aborts: /not started after 2\.5s:/, minMs: 2500, maxMs: 2500 });
	go("at speed before a speed change", { globals: arbor({ arborVFDStatus: [[true, 1, 150, 9000, true]] }), daemon: settles(250, [true, 1, 120, 7200, false]) },
		{ aborts: false, echoes: /not at speed/, minMs: 750 });
	go("daemon stopped counting", { globals: ramp25, stalled: true, daemon: settles(0, [true, 1, 150, 9000, true]) },
		{ aborts: /hasn't read the VFD/, minMs: 22500, maxMs: 22750 });
	go("nxt doesn't count passes", { globals: uncounted({ arborVFDStatus: [[true, 1, 150, 9000, true]] }) }, { aborts: false, started: true, maxMs: 0 });

	// #194: 24000 RPM took about 8.6 s on an H100, with 2.5 s set.
	const S24k = { params: { S: 24000 }, globals: arbor({ arborWizardRamp: [[2.5, 2.5]] }) };
	const up = (sec) => Math.min(24000, 2800 * sec);
	go("still speeding up after the ramp time", { ...S24k, daemon: ramps(up, 24000) },
		{ aborts: false, echoes: /stable after 9s/, quiet: /not at speed/, minMs: 9000, maxMs: 9250 });
	go("still speeding up: says so", { ...S24k, daemon: ramps(up, 24000) }, { aborts: false, echoes: /still changing speed after 2\.5s \(5600 RPM\)\. The spindle accel time/ });
	go("ramp time long enough", { ...S24k, globals: arbor({ arborWizardRamp: [[10, 10]] }), daemon: ramps(up, 24000) },
		{ aborts: false, quiet: /still changing|not at speed/, minMs: 9000, maxMs: 9250 });
	go("stops speeding up below the speed", { ...S24k, daemon: ramps((sec) => Math.min(14000, 2800 * sec), 24000) },
		{ aborts: false, echoes: /not at speed after 8s \(14000 RPM\)/, minMs: 8000, maxMs: 8250 });
	go("speeding up for longer than the limit", { ...S24k, daemon: ramps((sec) => 500 * sec, 24000) },
		{ aborts: false, echoes: /not at speed after 30s/, minMs: 30000, maxMs: 30250 });
	go("speeding up for longer than 3x the ramp time", { ...S24k, globals: arbor({ arborWizardRamp: [[12, 12]] }), daemon: ramps((sec) => 500 * sec, 24000) },
		{ aborts: false, echoes: /not at speed after 36s/, minMs: 36000, maxMs: 36250 });
	go("trips while speeding up", { ...S24k, daemon: ramps((sec) => (sec < 5 ? 2800 * sec : 14000 - 5000 * (sec - 4)), 24000) },
		{ aborts: /doesn't report it running/, maxMs: 11000 });
	go("VFD stops answering past the ramp time", { ...S24k, daemon: ramps(up, 24000, (ctx, sec) => { if (sec >= 6) ctx.g.arborVFDCommLost[0] = true; }) },
		{ aborts: /isn't responding/, minMs: 6000, maxMs: 6250 });
	go("slowing down past the decel time", { globals: arbor({ arborWizardRamp: [[2.5, 2.5]], arborVFDStatus: [[true, 1, 400, 24000, true]] }), rrfState: "forward", rrfCurrent: 24000,
		daemon: ramps((sec) => Math.max(9000, 24000 - 2500 * sec), 9000) }, { aborts: false, echoes: /The spindle decel time/, quiet: /not at speed/, minMs: 6000, maxMs: 6250 });
	go("changing direction at the same speed", { globals: arbor({ arborWizardRamp: [[2.5, 2.5]], arborVFDStatus: [[true, -1, 150, 9000, true]] }), rrfState: "reverse", rrfCurrent: 9000,
		daemon: (ctx) => { const t = (ctx.om.t - 100000) / 1000; const r = Math.abs(9000 - 3000 * Math.floor(t)); ctx.g.arborVFDStatus[0] = [r > 0, 1, r / 60, Math.min(9000, r), t >= 6]; } },
		{ aborts: false, echoes: /stable after 6s/, quiet: /not at speed/, minMs: 6000, maxMs: 6250 });
	// M7000 varies the speed around the commanded one: no reason to wait past the ramp time.
	go("variable spindle speed", { ...S24k, params: { S: 12000 }, daemon: (ctx) => { const r = 12000 + (Math.floor(ctx.om.t / 1000) % 2 ? 250 : -250); ctx.g.arborVFDStatus[0] = [true, 1, r / 60, r, false]; } },
		{ aborts: false, echoes: /not at speed after 2\.5s/, minMs: 2500, maxMs: 2750 });

	// #183: ArborCTL's ramp, not nxt's.
	const ramp4 = arbor({ arborWizardRamp: [[4, 3]] });
	go("ArborCTL's ramp time", { globals: ramp4 }, { aborts: /doesn't report it running/, echoes: /Waiting up to 4s/, minMs: 4000, maxMs: 4250 });
	go("slowing down: ArborCTL's decel time", { globals: arbor({ arborWizardRamp: [[4, 3]], arborVFDStatus: [[true, 1, 400, 24000, true]] }), rrfState: "forward", rrfCurrent: 24000, daemon: settles(250, [true, 1, 300, 18000, false]) },
		{ aborts: false, echoes: /Waiting up to 3s/, minMs: 3000, maxMs: 3250 });
	go("D overrides ArborCTL's ramp", { globals: ramp4, params: { S: 9000, D: 1 } }, { aborts: /doesn't report it running/, minMs: 1000, maxMs: 1250 });
	go("ArborCTL's ramp, spindle not ArborCTL's", { globals: { ...base, arborWizardRamp: [[4, 3]], arborVFDConfig: [null] } }, { aborts: false, started: true, minMs: 12000, maxMs: 12000 });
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

	// #182: a 2 s daemon pass. The pass after M5 sends the stop and still reads 400 Hz,
	// the next reads 150 Hz, the one after reads it stopped.
	const slow = (statuses) => (ctx, passEnds) => {
		if (!passEnds) return;
		const pass = (ctx.om.t - 100000) / 2000;
		if (statuses[pass]) ctx.g.arborVFDStatus[0] = statuses[pass];
	};
	const at400 = { rrfState: "forward", rrfCurrent: 24000, globals: arbor({ nxtSpindleDecelSec: 2.5, arborVFDStatus: [[true, 1, 400, 24000, true]] }) };
	go("busy daemon, stops after the decel time", { ...at400, passMs: 2000, daemon: slow({ 2: [true, 1, 150, 9000, false], 3: [false, 0, 0, 0, false] }) },
		{ prompt: false, quiet: /still slowing/, minMs: 6000, maxMs: 6250 });
	go("busy daemon, never stops", { ...at400, passMs: 2000, daemon: slow({}) },
		{ prompt: /doesn't report it stopped after 6s \(400 Hz\)/, quiet: /still slowing/, minMs: 6000, maxMs: 6250 });
	go("stopped reading from before the M5", { ...running, globals: arbor() }, { prompt: false, minMs: 750, maxMs: 750 });
	go("daemon stopped counting", { ...at400, stalled: true, daemon: settles(0, [false, 0, 0, 0, false]) },
		{ prompt: /hasn't read the VFD/, minMs: 22500, maxMs: 22750 });
	go("nxt doesn't count passes", { ...running, globals: uncounted() }, { prompt: false, maxMs: 0 });

	// #183: ArborCTL's decel time, not nxt's.
	go("ArborCTL's decel time", { ...running, globals: arbor({ arborWizardRamp: [[4, 3]], arborVFDStatus: [[true, 1, 150, 9000, true]] }) },
		{ prompt: /after 3s \(150 Hz\)/, minMs: 3000, maxMs: 3250 });
}

if (failures.length) {
	console.error("check-spindle-vfd-comms: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-spindle-vfd-comms: ok (M3.9 / M4.9 / M5.9 with ArborCTL; no direct ArborCTL calls; string apostrophes)");
