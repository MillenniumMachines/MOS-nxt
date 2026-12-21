#!/usr/bin/env node
/**
 * The maintenance counters (nxt-run-maintenance.g) save 0:/sys/nxt-maintenance.g every
 * nxtMaintPersistEvery active daemon passes, and once activity has ended. A pass that came
 * in the same whole second as the one before added no tool-life or coolant time, so it
 * counted as the end of activity: with the spindle running, a tool loaded and the axes still,
 * the file was saved every 2–3 s (#184). A short stop between moves ended it the same way.
 *
 * Runs nxt-run-maintenance.g pass by pass, with the globals nxt-vars.g declares, and checks:
 *   - with the spindle running and a tool loaded, every pass is active: saves come only
 *     every nxtMaintPersistEvery passes, and tool life still counts the right seconds;
 *   - the end of activity saves once, a few seconds after the last active pass, and not
 *     at each short stop between moves;
 *   - coolant runtime works the same way;
 *   - an idle machine, or the probe tool with the spindle on, never saves;
 *   - every global the macro declares for itself is also declared in nxt-vars.g.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAINT = "macros/daemon/nxt-run-maintenance.g";
const VARS = "macros/system/nxt-vars.g";
const MACROS = { "nxt-tool-life-ensure.g": "macros/system/nxt-tool-life-ensure.g" };
const SAVE = "nxt/nxt-save-maintenance.g";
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

// ---------------------------------------------------------------- evaluator

class Return { }

/** RRF expression -> JS. String literals first, so nothing inside them is rewritten. */
function toJs(expr) {
	const lits = [];
	let s = expr.replace(/"((?:[^"]|"")*)"/g, (_, body) => {
		lits.push(JSON.stringify(body.replace(/""/g, '"')));
		return `\u0000${lits.length - 1}\u0000`;
	});
	s = s
		.replace(/exists\(global\.(\w+)\)/g, '("$1" in g)')
		.replace(/inputs\[state\.thisInput\]\.active/g, "true")
		.replace(/state\.upTime/g, "Math.floor(om.t / 1000)")
		.replace(/state\.msUpTime/g, "(om.t % 1000)")
		.replace(/state\.status/g, "om.status")
		.replace(/state\.currentTool/g, "om.currentTool")
		.replace(/limits\.tools/g, "om.limitsTools")
		.replace(/#move\.axes/g, "om.axes.length")
		.replace(/\bmove\.axes\[/g, "om.axes[")
		.replace(/#spindles/g, "om.spindles.length")
		.replace(/\bspindles\[/g, "om.spindles[")
		.replace(/#state\.gpOut/g, "om.gpOut.length")
		.replace(/\bstate\.gpOut\[/g, "om.gpOut[")
		.replace(/#fans/g, "om.fans.length")
		.replace(/\bfans\[/g, "om.fans[")
		.replace(/#global\.(\w+)/g, "g.$1.length")
		.replace(/\bvar\.(\w+)/g, "v.$1")
		.replace(/\bglobal\.(\w+)/g, "g.$1")
		.replace(/\bvector\(/g, "vec(")
		.replace(/(?<![.\w])(min|max|floor|abs)\(/g, "Math.$1(")
		.replace(/\u0000(\d+)\u0000/g, (_, i) => lits[Number(i)]);
	const left = s.replace(/"(?:[^"\\]|\\.)*"/g, "").replace(/\b(om|v|g|Math)\.\w+/g, "").replace(/\.length/g, "");
	if (/[A-Za-z_]\w*\.[A-Za-z]/.test(left) || /\bfileexists\(/.test(s)) throw new Error(`unmodelled expression: ${expr}`);
	return s;
}

function evaluate(expr, ctx) {
	const e = expr.trim().replace(/^\{([\s\S]*)\}$/, "$1");
	const vec = (n, val) => Array.from({ length: n }, () => val);
	// eslint-disable-next-line no-new-func
	return new Function("om", "v", "g", "Math", "vec", `return (${toJs(e)});`)(ctx.om, ctx.v, ctx.g, Math, vec);
}

function blockEnd(lines, i) {
	let j = i + 1;
	while (j < lines.length && lines[j].indent > lines[i].indent) j++;
	return j;
}

function command(code, ctx) {
	const word = code.split(/\s/)[0];
	let m;
	if (word === "M98" && (m = code.match(/^M98 P"([^"]+)"$/))) {
		if (m[1] === SAVE) { ctx.world.saves.push(ctx.om.t); return; }
		if (MACROS[m[1]]) { runMacro(MACROS[m[1]], ctx.world); return; }
	}
	if (word === "M106" && (m = code.match(/^M106 P0 S(\{.*\})$/))) { ctx.om.fans[0].requestedValue = evaluate(m[1], ctx); return; }
	throw new Error(`unmodelled command: ${code}`);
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
		} else if ((m = code.match(/^while\s+(\{.*\})$/))) {
			for (let n = 0; evaluate(m[1], ctx); n++) {
				if (n > 1000) throw new Error(`runaway loop: ${code}`);
				run(lines, i + 1, end, ctx);
			}
		} else if ((m = code.match(/^var\s+(\w+)\s*=\s*(.*)$/)) || (m = code.match(/^set\s+var\.(\w+)\s*=\s*(.*)$/))) {
			ctx.v[m[1]] = evaluate(m[2], ctx);
		} else if ((m = code.match(/^global\s+(\w+)\s*=\s*(.*)$/))) {
			if (m[1] in ctx.g) throw new Error(`global ${m[1]} declared twice`);
			ctx.g[m[1]] = evaluate(m[2], ctx);
		} else if ((m = code.match(/^set\s+global\.(\w+)\[(.+?)\]\s*=\s*(.*)$/))) {
			if (!Array.isArray(ctx.g[m[1]])) throw new Error(`indexed set of ${m[1]}, which isn't a vector`);
			ctx.g[m[1]][evaluate(m[2], ctx)] = evaluate(m[3], ctx);
		} else if ((m = code.match(/^set\s+global\.(\w+)\s*=\s*(.*)$/))) {
			if (!(m[1] in ctx.g)) throw new Error(`set of undeclared global ${m[1]}`);
			ctx.g[m[1]] = evaluate(m[2], ctx);
		} else if (code === "M99") {
			throw new Return();
		} else {
			command(code, ctx);
		}
		if (!/^(if|elif|else)\b/.test(code)) taken = false;
		i = end;
	}
}

function runMacro(rel, world) {
	const lines = codeLines(rel);
	const ctx = { world, om: world.om, g: world.g, v: {} };
	try { run(lines, 0, lines.length, ctx); } catch (e) {
		if (!(e instanceof Return)) throw e;
	}
}

// ---------------------------------------------------------------- globals from nxt-vars.g

const omAtBoot = () => ({
	t: 100000, status: "idle", currentTool: -1, limitsTools: 50,
	axes: Array.from({ length: 4 }, () => ({ homed: true, machinePosition: 0 })),
	spindles: [{ current: 0 }],
	gpOut: [{ pwm: 0 }, { pwm: 0 }],
	fans: [{ requestedValue: 1 }],
});

/** Top-level "global X = …" lines of nxt-vars.g that this evaluator can work out. */
function varsGlobals() {
	const g = {};
	const ctx = { om: omAtBoot(), g, v: {} };
	for (const { code, indent } of codeLines(VARS)) {
		const m = indent === 0 && code.match(/^global\s+(\w+)\s*=\s*(.*)$/);
		if (!m) continue;
		try { g[m[1]] = evaluate(m[2], ctx); } catch { /* not needed here */ }
	}
	return g;
}

const VARS_GLOBALS = varsGlobals();
for (const name of ["nxtFeatMaint", "nxtAxisTravel", "nxtMaintLastPos", "nxtMaintLastTime", "nxtMaintPrimed", "nxtMaintTick", "nxtMaintPersistEvery", "nxtToolLife"]) {
	if (!(name in VARS_GLOBALS)) fail(`${VARS}: doesn't declare global ${name} at the top level`);
}
// The periodic save is a backstop: at 4 passes a second, at most one save every 10 s.
if (!(VARS_GLOBALS.nxtMaintPersistEvery >= 40)) {
	fail(`${VARS}: nxtMaintPersistEvery = ${VARS_GLOBALS.nxtMaintPersistEvery}; at least 40, so a running machine saves at most every 10 s`);
}

// Every global the macro declares for itself, after a partial deploy, nxt-vars.g declares too.
{
	const lines = codeLines(MAINT);
	for (let i = 0; i < lines.length - 1; i++) {
		const m = lines[i].code.match(/^if \{ !exists\(global\.(\w+)\) \}$/);
		const d = m && lines[i + 1].code.match(/^global\s+(\w+)\s*=/);
		if (d && d[1] === m[1] && !(m[1] in VARS_GLOBALS)) {
			fail(`${MAINT}:${lines[i + 1].n}: declares global ${m[1]} for itself, but ${VARS} doesn't declare it`);
		}
	}
}

// ---------------------------------------------------------------- scenarios

function world(over = {}) {
	const g = structuredClone(VARS_GLOBALS);
	Object.assign(g, { nxtSpindleID: 0, nxtProbeToolID: 49, nxtFeatIdleActions: false }, over);
	return { om: omAtBoot(), g, saves: [] };
}

/** Run one daemon pass every passMs for ms, calling each(w) before each pass. */
function passes(w, passMs, ms, each = () => {}) {
	for (let elapsed = 0; elapsed < ms; elapsed += passMs) {
		w.om.t += passMs;
		each(w);
		runMacro(MAINT, w);
	}
}

const savesSince = (w, t0) => w.saves.filter((t) => t > t0);
const near = (got, want, tol) => Math.abs(got - want) <= tol;

let scenarios = 0;
function scenario(name, fn) {
	scenarios++;
	try { fn(); } catch (e) { fail(`${name}: ${e.message}`); }
}

function check(name, cond, w, detail) {
	if (!cond) fail(`${name}: ${detail} (saves at ${JSON.stringify(w.saves.map((t) => (t - 100000) / 1000))} s)`);
}

const every = (w) => w.g.nxtMaintPersistEvery;

for (const passMs of [700, 250]) {
	scenario(`spindle on with a tool, axes still, ${passMs} ms passes`, () => {
		const w = world();
		passes(w, passMs, 1000); // primes; nothing running yet
		w.om.currentTool = 1;
		w.om.spindles[0].current = 12000;
		const t0 = w.om.t;
		const n = Math.round(120000 / passMs);
		passes(w, passMs, 120000);
		const want = Math.floor(n / every(w));
		const got = savesSince(w, t0).length;
		check(`spindle on, ${passMs} ms passes`, got >= want - 1 && got <= want + 1, w,
			`${got} saves in 120 s, expected ${want} ± 1 (every ${every(w)} passes)`);
		check(`spindle on, ${passMs} ms passes`, near(w.g.nxtToolLife?.[1] ?? 0, 120, 2), w,
			`tool life ${w.g.nxtToolLife?.[1]} s after 120 s`);
	});
}

scenario("spindle stops: one save a few seconds later", () => {
	const w = world();
	passes(w, 700, 1000);
	w.om.currentTool = 1;
	w.om.spindles[0].current = 12000;
	passes(w, 700, 30000);
	w.om.spindles[0].current = 0;
	const tStop = w.om.t;
	passes(w, 700, 30000);
	const after = savesSince(w, tStop);
	check("spindle stops", after.length === 1, w, `${after.length} saves in the 30 s after the stop, expected 1`);
	if (after.length === 1) {
		const s = (after[0] - tStop) / 1000;
		check("spindle stops", s >= 3 && s <= 7, w, `saved ${s} s after the stop, expected 3–7 s`);
	}
});

scenario("moves with short stops, no spindle: no save at each stop", () => {
	const w = world();
	passes(w, 250, 1000);
	const t0 = w.om.t;
	for (let cycle = 0; cycle < 20; cycle++) {
		if (cycle > 0) passes(w, 250, 1000); // a 1 s stop between moves
		passes(w, 250, 2000, (x) => { x.om.axes[0].machinePosition += 1; }); // moving, 1 mm a pass
	}
	const tLastMove = w.om.t;
	const during = savesSince(w, t0).length;
	const active = Math.round((20 * 2000) / 250);
	check("moves with short stops", during <= Math.floor(active / every(w)) + 1, w,
		`${during} saves during 20 moves with 1 s stops, expected about ${Math.floor(active / every(w))}`);
	passes(w, 250, 20000);
	const after = savesSince(w, tLastMove);
	check("moves with short stops", after.length === 1, w, `${after.length} saves after the last move, expected 1`);
	if (after.length === 1) {
		const s = (after[0] - tLastMove) / 1000;
		check("moves with short stops", s >= 3 && s <= 7, w, `saved ${s} s after the last move, expected 3–7 s`);
	}
	check("moves with short stops", near(w.g.nxtAxisTravel[0], active, 0.001), w, `X travel ${w.g.nxtAxisTravel[0]} mm, expected ${active}`);
});

for (const passMs of [700, 250]) scenario(`coolant on, nothing else, ${passMs} ms passes`, () => {
	const w = world({ nxtFeatureCoolantControl: true, nxtCoolantMistID: 1 });
	passes(w, passMs, 1000);
	w.om.gpOut[1].pwm = 1;
	const t0 = w.om.t;
	passes(w, passMs, 60000);
	const want = Math.floor(Math.round(60000 / passMs) / every(w));
	const got = savesSince(w, t0).length;
	check(`coolant on, ${passMs} ms passes`, got >= want - 1 && got <= want + 1, w,
		`${got} saves in 60 s of coolant, expected ${want} ± 1 (every ${every(w)} passes)`);
	check("coolant on", near(w.g.nxtCoolantRuntime, 60, 2), w, `coolant runtime ${w.g.nxtCoolantRuntime} s after 60 s`);
	w.om.gpOut[1].pwm = 0;
	const tOff = w.om.t;
	passes(w, passMs, 20000);
	const after = savesSince(w, tOff);
	check("coolant off", after.length === 1, w, `${after.length} saves after the coolant went off, expected 1`);
	if (after.length === 1) {
		const s = (after[0] - tOff) / 1000;
		check("coolant off", s >= 3 && s <= 7, w, `saved ${s} s after the coolant went off, expected 3–7 s`);
	}
});

scenario("idle machine never saves", () => {
	const w = world();
	passes(w, 250, 60000);
	check("idle", w.saves.length === 0, w, `${w.saves.length} saves while idle`);
});

scenario("probe tool with the spindle on: no tool life, no saves", () => {
	const w = world();
	passes(w, 700, 1000);
	w.om.currentTool = 49;
	w.om.spindles[0].current = 12000;
	passes(w, 700, 30000);
	check("probe tool", w.saves.length === 0, w, `${w.saves.length} saves`);
	check("probe tool", (w.g.nxtToolLife?.[49] ?? null) === null, w, `probe tool life ${w.g.nxtToolLife?.[49]}`);
});

if (failures.length) {
	console.error("check-maint-save: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log(`check-maint-save: ok (${scenarios} scenarios: maintenance saves every ${VARS_GLOBALS.nxtMaintPersistEvery} active passes and once after activity)`);
