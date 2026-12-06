#!/usr/bin/env node
/**
 * Cancelled tool changes select the right tool (#77).
 *
 * tfree / tpre / tpost never abort (abort leaves RRF stuck in Changing Tool), so
 * RRF always finishes the T command. Before this fix it then selected the new
 * tool although nothing was swapped.
 *
 * RRF 3.7.0 (GCodes2.cpp HandleTcode, GCodes4.cpp toolChange0-2):
 *   - T<n> first sets ms.newToolNumber = n. If n is already the current tool it
 *     only re-selects it (no tool change); otherwise it starts a tool change.
 *   - toolChange0 runs tfree (old tool still current); toolChange1 releases the
 *     old tool (no tool current) and runs tpre for newToolNumber; toolChange2
 *     selects newToolNumber and runs tpost if a tool is now selected.
 *   - P bits: 1 tfree, 2 tpre, 4 tpost.
 * So T<old> P0 in tfree, or T-1 P0 in tpre, changes the tool the running change
 * ends on without starting a second one.
 *
 * Wanted:
 *   - Removal cancelled (tfree): keep the old tool. tpost still runs and does the
 *     cancel handling (job: M25, pause.g stops it; else clear the flag).
 *   - Install cancelled (tpre), outside a job: the old tool is out, so end with
 *     no tool; tpost doesn't run, so nxt-tc-install-cancelled.g clears the flag.
 *     In a job: unchanged (tpost requests M25; what follows is #43).
 *   - M4000 "Change cutter" unloads with T-1 P1, so a cancelled removal keeps the
 *     cutter selected and M4000 still stops on its own (tpost doesn't run). Before it
 *     stops it clears the cancel flag and tfree's nxtToolChangeState 2, since with P1
 *     neither tpre nor tpost runs to clear them.
 *   - nxt-probe-tool-ready.g stops when T{probe} didn't select the probe.
 *
 * The check pins those macro lines and runs the T commands it finds through a
 * model of the RRF sequence above.
 *
 * Usage (from repo root):
 *   node dist/check-tool-change-cancel.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const failures = [];

function read(rel) {
	const abs = path.join(ROOT, rel);
	if (!fs.existsSync(abs)) {
		failures.push(`${rel}: file not found`);
		return null;
	}
	return fs.readFileSync(abs, "utf8");
}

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

/** The lines of the block opened by lines[idx]. */
function block(lines, idx) {
	const out = [];
	for (let j = idx + 1; j < lines.length && lines[j].indent > lines[idx].indent; j++) out.push(lines[j]);
	return out;
}

const T_RE = /^T(\{[^}]*\}|-?\d+)(?:\s+P(\d+))?$/;
const isT = (l) => T_RE.test(l.code);
/** "T{state.currentTool} P0" → { target: "state.currentTool", p: 0 }; "T-1 P1" → { target: "-1", p: 1 }. */
function parseT(l) {
	const m = T_RE.exec(l.code);
	return { target: m[1].replace(/^\{\s*|\s*\}$/g, ""), p: m[2] == null ? 7 : Number(m[2]) };
}

const FLAG_SET = "set global.nxtToolChangeCancelled = true";
const HELPER = 'M98 P"nxt-tc-install-cancelled.g"';

// --- tfree.g: every cancel exit keeps the old tool ---
let tfreeT = null;
{
	const rel = "macros/tooling/tfree.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const exits = lines
			.map((l, i) => ({ l, i }))
			.filter(({ l }) => /^if\b/.test(l.code) && block(lines, lines.indexOf(l)).some((b) => b.code === FLAG_SET));
		if (exits.length !== 2) failures.push(`${rel}: expected 2 cancel exits (not homed, operator Cancel), found ${exits.length}`);
		for (const { l, i } of exits) {
			const body = block(lines, i);
			const t = body.findIndex(isT);
			const m99 = body.findIndex((b) => b.code === "M99");
			if (t < 0 || m99 < t || body.findIndex((b) => b.code === FLAG_SET) > t) {
				failures.push(`${rel}:${l.n} cancel exit must set the flag, then T{state.currentTool} P0, then M99`);
				continue;
			}
			if (body[t].code !== "T{state.currentTool} P0") {
				failures.push(`${rel}:${body[t].n} must be "T{state.currentTool} P0" (keep the old tool, no macros)`);
				continue;
			}
			const parsed = parseT(body[t]);
			if (tfreeT && JSON.stringify(tfreeT) !== JSON.stringify(parsed)) {
				failures.push(`${rel}:${body[t].n} both cancel exits must issue the same T`);
			}
			tfreeT = parsed;
		}
		const others = lines.filter((l, i) => isT(l) && !exits.some(({ i: e }) => i > e && i <= e + block(lines, e).length));
		if (others.length) failures.push(`${rel}:${others[0].n} T only in the cancel exits`);
	}
}

// --- tpre.g: passthrough first; install-cancel exits call the helper; no T of its own ---
let tpreOrderOk = false;
{
	const rel = "macros/tooling/tpre.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		if (lines.some(isT)) failures.push(`${rel}: must not issue T itself (nxt-tc-install-cancelled.g does)`);
		const pass = lines.findIndex((l) => l.code === "if { var.nxtTcCancel }");
		const homed = lines.findIndex((l) => l.code === "if { !var.nxtTpHomed }");
		const firstHelper = lines.findIndex((l) => l.code === HELPER);
		if (pass < 0 || block(lines, pass).some((l) => l.code === HELPER) || !block(lines, pass).some((l) => l.code === "M99")) {
			failures.push(`${rel}: the tfree-cancel passthrough (if { var.nxtTcCancel }) must M99 without the install-cancel helper`);
		} else if (homed < 0 || firstHelper < 0 || pass > homed || pass > firstHelper) {
			failures.push(`${rel}: the tfree-cancel passthrough must come before the homed check and every install-cancel exit`);
		} else {
			tpreOrderOk = true;
		}
		// Every exit that cancels the install (sets the flag, or sees it set by sensor-wait) calls the helper.
		lines.forEach((l, i) => {
			if (!/^if\b/.test(l.code) || i === pass) return;
			if (/nxtToolChangeState != 2/.test(l.code)) return; // tfree didn't run: unreachable in 3.7.0 (no tool is current in tpre)
			const body = block(lines, i);
			const own = body.filter((b) => b.indent === body[0]?.indent);
			const cancels = own.some((b) => b.code === FLAG_SET) || l.code === "if { global.nxtToolChangeCancelled }";
			if (!cancels) return;
			const h = own.findIndex((b) => b.code === HELPER);
			const m99 = own.findIndex((b) => b.code === "M99");
			if (h < 0 || m99 !== h + 1) failures.push(`${rel}:${l.n} install-cancel exit must run ${HELPER} just before M99`);
		});
		const helpers = lines.filter((l) => l.code === HELPER).length;
		if (helpers < 6) failures.push(`${rel}: expected the helper on all 6 install-cancel exits, found ${helpers}`);
	}
}

// --- nxt-tc-install-cancelled.g ---
let helperT = null;
let helperJobFirst = false;
{
	const rel = "macros/tooling/nxt-tc-install-cancelled.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const job = lines.findIndex((l) => l.indent === 0 && l.code === "if { var.nxtInJob }");
		const ts = lines.filter(isT);
		const t = lines.findIndex(isT);
		if (job < 0 || !block(lines, job).some((l) => l.code === "M99") || block(lines, job).some(isT)) {
			failures.push(`${rel}: in a job it must M99 before any T (tpost requests M25)`);
		} else if (ts.length !== 1 || lines[t].indent !== 0 || t < job) {
			failures.push(`${rel}: must issue one top-level T, after the job check`);
		} else if (lines[t].code !== "T-1 P0") {
			failures.push(`${rel}:${lines[t].n} must be "T-1 P0" (no tool, no macros)`);
		} else {
			helperT = parseT(lines[t]);
			helperJobFirst = true;
		}
		const tail = t < 0 ? [] : lines.slice(t + 1).filter((l) => l.indent === 0).map((l) => l.code);
		for (const want of ["set global.nxtToolChangeState = null", "set global.nxtToolChangeCancelled = false"]) {
			if (!tail.includes(want)) failures.push(`${rel}: after the T it must "${want}" (tpost won't run)`);
		}
		const inJob = /if \{ exists\(job\.file\.fileName\) && job\.file\.fileName != null \}\s*\n\s+if \{ job\.file\.fileName != "" \}\s*\n\s+set var\.nxtInJob = true/;
		if (!inJob.test(text)) failures.push(`${rel}: must detect a job the way tpost.g does (job.file.fileName set and not "")`);
	}
}

// --- tpost.g: cancel branch unchanged, no T ---
{
	const rel = "macros/tooling/tpost.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		if (lines.some(isT)) failures.push(`${rel}: must not issue T`);
		const c = lines.findIndex((l) => l.code === "if { exists(global.nxtToolChangeCancelled) && global.nxtToolChangeCancelled }");
		const body = c < 0 ? [] : block(lines, c).map((l) => l.code);
		if (c < 0 || !body.includes("M25") || !body.includes("set global.nxtToolChangeCancelled = false") || body[body.length - 1] !== "M99") {
			failures.push(`${rel}: the cancel branch must request M25 in a job, else clear the flag, then M99`);
		}
	}
}

// --- M4000.g: Change cutter unloads with tfree only ---
let m4000T = null;
let m4000Stop = null; // what the "was not removed" branch clears before it stops
{
	const rel = "macros/utilities/M4000.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const unload = lines.filter((l) => isT(l) && parseT(l).target === "-1");
		if (unload.length !== 1) {
			failures.push(`${rel}: expected one T-1 (Change cutter unload)`);
		} else {
			m4000T = parseT(unload[0]);
			const i = lines.indexOf(unload[0]);
			const next = lines[i + 1]?.code ?? "";
			if (!/global\.nxtToolChangeCancelled[\s\S]*state\.currentTool == param\.P/.test(next)) {
				failures.push(`${rel}:${unload[0].n} the unload must be followed by the "was not removed" check`);
			} else {
				const body = [];
				for (let j = i + 2; j < lines.length && lines[j].indent > lines[i + 1].indent; j++) body.push(lines[j].code);
				m4000Stop = {
					flag: body.includes("set global.nxtToolChangeCancelled = false"),
					state: body.includes("set global.nxtToolChangeState = null"),
					aborts: /^abort\b/.test(body[body.length - 1] ?? ""),
				};
				if (!m4000Stop.state) {
					failures.push(`${rel}:${lines[i + 1].n} the "was not removed" branch must set nxtToolChangeState = null (with P1 no tpre/tpost clears tfree's 2)`);
				}
			}
		}
	}
}

// --- nxt-probe-tool-ready.g: stop when the probe wasn't selected ---
{
	const rel = "macros/system/nxt-probe-tool-ready.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const t = lines.findIndex((l) => l.code === "T{global.nxtProbeToolID}");
		const chk = lines.findIndex((l, i) => i > t && l.code === "if { state.currentTool != global.nxtProbeToolID }");
		if (t < 0 || chk < 0 || lines[chk].indent !== lines[t].indent || !/^abort\b/.test(lines[chk + 1]?.code ?? "")) {
			failures.push(`${rel}: after T{global.nxtProbeToolID}, abort when the probe isn't selected`);
		}
	}
}

// --- RRF 3.7.0 model, driven by the T commands found above ---
function model({ from, to, p = 7, cancelAt = null, inJob = false }) {
	const st = { current: from, next: from, flag: false, state: null, tpostRan: false, m25: false, measured: false };
	const evalTarget = (target) => {
		if (target === "state.currentTool") return st.current;
		if (/^-?\d+$/.test(target)) return Number(target);
		throw new Error(`unmodelled T target ${target}`);
	};
	/** HandleTcode while a change is running: retarget; select only if it's the current tool. */
	const nestedT = (cmd) => {
		const n = evalTarget(cmd.target);
		st.next = n;
		if (n !== st.current) throw new Error(`T${n} would start a second tool change (current T${st.current})`);
	};
	const tfree = () => {
		st.flag = false;
		st.state = 1;
		if (cancelAt === "remove") {
			st.flag = true;
			st.state = 2;
			nestedT(tfreeT);
			return;
		}
		st.state = 2;
	};
	const tpre = () => {
		if (!tpreOrderOk) throw new Error("tpre order");
		if (st.flag) {
			st.state = 3;
			return;
		}
		if (cancelAt === "install") {
			st.flag = true;
			if (!helperJobFirst) throw new Error("helper");
			if (inJob) {
				st.state = 3;
				return;
			}
			nestedT(helperT);
			st.state = null;
			st.flag = false;
			return;
		}
		st.state = 3;
	};
	const tpost = () => {
		st.tpostRan = true;
		if (st.flag) {
			st.state = null;
			if (inJob) st.m25 = true;
			else st.flag = false;
			return;
		}
		st.measured = true;
		st.state = null;
	};
	st.next = to;
	if (to === st.current) return st;
	if (st.current !== -1 && p & 1) tfree();
	st.current = -1;
	if (st.next !== -1 && p & 2) tpre();
	st.current = st.next;
	if (st.current !== -1 && p & 4) tpost();
	return st;
}

/** M4000 after its T-1 P1: the "was not removed" branch (P = the redefined tool). */
function m4000After(st, P) {
	if (st.flag || st.current === P) {
		if (m4000Stop.flag) st.flag = false;
		if (m4000Stop.state) st.state = null;
		st.stopped = m4000Stop.aborts;
	}
	return st;
}

if (tfreeT && helperT && m4000T && m4000Stop && tpreOrderOk) {
	const cases = [
		{ why: "console T49 over T5, Remove cancelled", run: { from: 5, to: 49, cancelAt: "remove" }, want: { current: 5, tpostRan: true, flag: false, m25: false, measured: false } },
		{ why: "job T49 over T5, Remove cancelled", run: { from: 5, to: 49, cancelAt: "remove", inJob: true }, want: { current: 5, tpostRan: true, flag: true, m25: true } },
		{ why: "console T5 over T3, Install cancelled", run: { from: 3, to: 5, cancelAt: "install" }, want: { current: -1, tpostRan: false, flag: false, state: null } },
		{ why: "console T5 from no tool, Install cancelled", run: { from: -1, to: 5, cancelAt: "install" }, want: { current: -1, tpostRan: false, flag: false, state: null } },
		{ why: "job T5 over T3, Install cancelled (unchanged; #43)", run: { from: 3, to: 5, cancelAt: "install", inJob: true }, want: { current: 5, tpostRan: true, m25: true } },
		{ why: "M4000 Change cutter, removal cancelled", run: { from: 5, to: -1, p: m4000T.p, cancelAt: "remove" }, after: "m4000", want: { current: 5, tpostRan: false, flag: false, state: null, stopped: true, m25: false } },
		{ why: "M4000 Change cutter in a job, removal cancelled (M4000 stops it)", run: { from: 5, to: -1, p: m4000T.p, cancelAt: "remove", inJob: true }, after: "m4000", want: { current: 5, tpostRan: false, state: null, stopped: true, m25: false } },
		{ why: "M4000 Change cutter, removal confirmed", run: { from: 5, to: -1, p: m4000T.p }, after: "m4000", want: { current: -1, tpostRan: false, flag: false, stopped: undefined } },
		{ why: "normal T49 over T5", run: { from: 5, to: 49 }, want: { current: 49, measured: true, flag: false } },
	];
	for (const c of cases) {
		let st;
		try {
			st = model(c.run);
			if (c.after === "m4000") st = m4000After(st, 5);
		} catch (e) {
			failures.push(`model: ${c.why}: ${e.message}`);
			continue;
		}
		for (const [k, v] of Object.entries(c.want)) {
			if (st[k] !== v) failures.push(`model: ${c.why}: ${k} = ${JSON.stringify(st[k])}, want ${JSON.stringify(v)}`);
		}
	}
} else if (!failures.length) {
	failures.push("model: macro T commands not found");
}

if (failures.length) {
	console.error("check-tool-change-cancel: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-tool-change-cancel: ok");
