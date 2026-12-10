#!/usr/bin/env node
/**
 * Cancelled tool changes select the right tool (#77) and stop or hold a job safely
 * (#43, #44).
 *
 * tfree / tpre / tpost never abort (since 3.7.1 abort ends the tool change before
 * nxt's cancel handling runs), so RRF always finishes the T command. Before #77's fix it then selected the new
 * tool although nothing was swapped.
 *
 * RRF 3.7.0 and 3.7.1, the same in both (GCodes2.cpp HandleTcode, GCodes4.cpp
 * toolChange0-2):
 *   - T<n> first sets ms.newToolNumber = n. If n is already the current tool it
 *     only re-selects it (no tool change); otherwise it starts a tool change.
 *   - toolChange0 runs tfree (old tool still current); toolChange1 releases the
 *     old tool (no tool current) and runs tpre for newToolNumber; toolChange2
 *     selects newToolNumber and runs tpost if a tool is now selected.
 *   - P bits: 1 tfree, 2 tpre, 4 tpost.
 * So T<old> P0 in tfree, or T-1 P0 in tpre, changes the tool the running change
 * ends on without starting a second one.
 *
 * RRF 3.7.x pause / resume (GCodes2.cpp M0 M24 M25, GCodes4.cpp pausing / resuming;
 * 3.7.1 adds feed hold, which nxt doesn't use):
 *   - state.status is "processing" during a job's own T, "paused" while paused,
 *     "resuming" while resume.g runs (it runs on the input that sent M24).
 *   - M25 on the job's input pauses at once, inside the T stack, and that input
 *     stops reading until resume, so RRF stays "paused" with no job (#43). M0 on
 *     the job's input ends the job (stop.g runs) and the T stack finishes.
 *   - While "resuming", M25 and M0 are refused, and after resume.g RRF moves back
 *     to the pause point and carries on (#44). Only an emergency stop gets out.
 *
 * Wanted:
 *   - Removal cancelled (tfree): keep the old tool. tpost still runs.
 *   - Install cancelled (tpre): the old tool is out, so end with no tool, in a job
 *     too; tpost doesn't run, so nxt-tc-install-cancelled.g finishes the cancel.
 *   - Either way nxt-tc-cancelled.g decides by state.status: a running job stops
 *     with M0 (never M25), a resume keeps the flag for resume.g, anything else
 *     just clears it. pause.g no longer stops jobs.
 *   - resume.g clears a stale flag, runs T R1, and while that change was
 *     cancelled asks: change the tool again, or emergency stop.
 *   - M4000 "Change cutter" unloads with T-1 P1, so a cancelled removal keeps the
 *     cutter selected and M4000 still stops on its own (tpost doesn't run). Before it
 *     stops it clears the cancel flag and tfree's nxtToolChangeState 2, since with P1
 *     neither tpre nor tpost runs to clear them.
 *   - nxt-probe-tool-ready.g stops when T{probe} didn't select the probe.
 *
 * The check pins those macro lines, and runs the cancel macros and resume.g's
 * tool change through a small interpreter and a model of the RRF sequences above.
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
			if (/nxtToolChangeState != 2/.test(l.code)) return; // tfree didn't run: unreachable in 3.7.x (no tool is current in tpre)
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

// --- A small interpreter for the cancel macros ---
// Runs code lines as RRF would, but only the commands the caller models: anything
// else throws, so a macro edit that the model doesn't know about fails the check.
// Returns "ret" (M99), "halt" (M999, emergency stop and restart) or undefined (ran to the end).
function run(lines, ops, guard = { steps: 0 }) {
	const base = lines.length ? lines[0].indent : 0;
	let i = 0;
	while (i < lines.length) {
		if (++guard.steps > 2000) throw new Error("runaway loop");
		const l = lines[i];
		if (l.indent !== base) throw new Error(`line ${l.n}: unexpected indent`);
		const body = block(lines, i);
		const next = i + 1 + body.length;
		let m = /^(if|while) \{ (.*) \}$/.exec(l.code);
		if (m && m[1] === "while") {
			while (ops.cond(m[2], l)) {
				if (++guard.steps > 2000) throw new Error(`line ${l.n}: loop doesn't end`);
				const r = run(body, ops, guard);
				if (r) return r;
			}
			i = next;
			continue;
		}
		if (m) {
			// if / elif / else chain
			let j = i;
			let taken = false;
			while (j < lines.length) {
				const c = lines[j];
				const b = block(lines, j);
				const mm = /^(?:if|elif) \{ (.*) \}$/.exec(c.code);
				if (j !== i && !(c.indent === base && (/^elif\b/.test(c.code) || c.code === "else"))) break;
				if (!taken && (c.code === "else" || ops.cond(mm[1], c))) {
					taken = true;
					const r = run(b, ops, guard);
					if (r) return r;
				}
				j += 1 + b.length;
				if (c.code === "else") break;
			}
			i = j;
			continue;
		}
		if (body.length) throw new Error(`line ${l.n}: unexpected block under "${l.code}"`);
		const r = ops.stmt(l.code, l);
		if (r) return r;
		i = next;
	}
	return undefined;
}
const unmodelled = (rel, l, what) => {
	throw new Error(`${rel}:${l.n} unmodelled ${what} "${l.code}"`);
};
const POLICY = 'M98 P"nxt-tc-cancelled.g"';
const FLAG_CLEAR = "set global.nxtToolChangeCancelled = false";

// --- nxt-tc-cancelled.g: what a cancelled change does to the job, by state.status ---
let policyLines = null;
{
	const rel = "macros/tooling/nxt-tc-cancelled.g";
	const text = read(rel);
	if (text != null) policyLines = codeLines(text);
}
/** Run nxt-tc-cancelled.g against model state st (st.status, st.flag, st.stopped, st.m25). */
function runPolicy(st) {
	const rel = "macros/tooling/nxt-tc-cancelled.g";
	if (!policyLines) throw new Error(`${rel}: missing`);
	st.policyRuns++;
	run(policyLines, {
		cond(expr, l) {
			const m = /^state\.status (==|!=) "(\w+)"$/.exec(expr);
			if (!m) unmodelled(rel, l, "condition");
			return (st.status === m[2]) === (m[1] === "==");
		},
		stmt(code, l) {
			if (/^echo\b/.test(code)) return undefined;
			if (code === "M99") return "ret";
			if (code === FLAG_CLEAR) {
				st.flag = false;
				return undefined;
			}
			if (code === "M0") {
				// Ends the job only from the job's own input, which a running job's T is on.
				if (st.status === "processing") st.stopped = true;
				else st.m0Refused = true;
				return undefined;
			}
			if (code === "M25") {
				st.m25 = true; // #43: pauses inside the T stack (or is refused while paused / resuming)
				return undefined;
			}
			return unmodelled(rel, l, "command");
		},
	});
}

// --- nxt-tc-install-cancelled.g: no tool, then the policy ---
let helperLines = null;
{
	const rel = "macros/tooling/nxt-tc-install-cancelled.g";
	const text = read(rel);
	if (text != null) {
		helperLines = codeLines(text);
		const ts = helperLines.filter(isT);
		if (ts.length !== 1 || ts[0].code !== "T-1 P0" || ts[0].indent !== 0) {
			failures.push(`${rel}: must issue one top-level "T-1 P0" (no tool, no macros), in a job too`);
		}
		if (helperLines.some((l) => l.code === FLAG_CLEAR)) {
			failures.push(`${rel}: must leave the flag to nxt-tc-cancelled.g (a resume needs it kept)`);
		}
		const last = helperLines[helperLines.length - 1];
		if (!last || last.code !== POLICY || last.indent !== 0) failures.push(`${rel}: must end with ${POLICY}`);
	}
}

// --- tpre.g: a first select (tfree skipped) drops a leftover flag ---
{
	const rel = "macros/tooling/tpre.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const fresh = lines.findIndex((l) => l.indent === 0 && l.code === "if { global.nxtToolChangeState != 2 }");
		const pass = lines.findIndex((l) => l.code === "if { var.nxtTcCancel }");
		const body = fresh < 0 ? [] : block(lines, fresh).map((l) => l.code);
		if (fresh < 0 || !body.includes(FLAG_CLEAR) || (pass >= 0 && fresh > pass)) {
			failures.push(`${rel}: when tfree didn't run, clear a leftover flag before the tfree-cancel passthrough`);
		}
	}
}

// --- tpost.g: the cancel branch hands over to nxt-tc-cancelled.g ---
let tpostCancel = null;
{
	const rel = "macros/tooling/tpost.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		if (lines.some(isT)) failures.push(`${rel}: must not issue T`);
		if (lines.some((l) => /^M25\b/.test(l.code))) failures.push(`${rel}: must not send M25 (#43)`);
		const c = lines.findIndex((l) => l.code === "if { exists(global.nxtToolChangeCancelled) && global.nxtToolChangeCancelled }");
		if (c < 0) {
			failures.push(`${rel}: cancel branch not found`);
		} else {
			tpostCancel = block(lines, c);
			const codes = tpostCancel.map((l) => l.code);
			if (!codes.includes(POLICY) || codes[codes.length - 1] !== "M99") {
				failures.push(`${rel}: the cancel branch must run ${POLICY}, then M99`);
			}
		}
	}
}

// --- pause.g: no longer stops jobs ---
{
	const rel = "macros/system/pause.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		if (/nxtToolChangeCancelled/.test(text)) failures.push(`${rel}: must not read nxtToolChangeCancelled (a stale flag stopped the next pause: #44)`);
		const stop = lines.find((l) => /^M[012]\b/.test(l.code));
		if (stop) failures.push(`${rel}:${stop.n} must not end the job from inside the pause (#43)`);
	}
}

// --- resume.g: T R1, and don't resume after a cancelled change ---
let resumeRegion = null;
{
	const rel = "macros/system/resume.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const t = lines.findIndex((l) => l.code === "T R1");
		const w = lines.findIndex((l, i) => i > t && /^while\b/.test(l.code));
		const s = lines.findIndex((l) => /nxtToolChangeCancelled|^T R1$/.test(l.code));
		const spindle = lines.findIndex((l) => /^M3\.9\b/.test(l.code));
		const move = lines.findIndex((l) => /^G53 G0 R1\b/.test(l.code));
		if (t < 0 || w < 0 || lines[w].indent !== lines[t].indent) {
			failures.push(`${rel}: T R1 must be followed by a while loop at the same level`);
		} else if (s > t || lines[s].indent !== lines[t].indent) {
			failures.push(`${rel}: clear the flag at top level before T R1`);
		} else {
			const end = w + 1 + block(lines, w).length;
			if (spindle >= 0 && spindle < end) failures.push(`${rel}: restart the spindle only after the tool change loop`);
			if (move < 0 || move < end) failures.push(`${rel}: move back only after the tool change loop`);
			resumeRegion = lines.slice(s, end);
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

// --- RRF 3.7.x model, driven by the macros found above ---
function newState({ from, status = "idle", flag = false }) {
	return { current: from, next: from, status, flag, state: null, tpostRan: false, m25: false, m0Refused: false, stopped: false, measured: false, policyRuns: 0, dialogs: 0, estop: false };
}
/** One T command: RRF's tool change sequence with tfree / tpre / tpost as modelled. */
function toolChange(st, { to, p = 7, cancelAt = null }) {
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
	const helper = () => {
		const rel = "macros/tooling/nxt-tc-install-cancelled.g";
		if (!helperLines) throw new Error(`${rel}: missing`);
		run(helperLines, {
			cond: (expr, l) => unmodelled(rel, l, "condition"),
			stmt(code, l) {
				if (/^echo\b/.test(code)) return undefined;
				if (code === "M99") return "ret";
				if (isT(l)) return void nestedT(parseT(l));
				if (code === "set global.nxtToolChangeState = null") return void (st.state = null);
				if (code === POLICY) return void runPolicy(st);
				return unmodelled(rel, l, "command");
			},
		});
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
		if (st.state !== 2) st.flag = false; // first select: tfree didn't run
		if (st.flag) {
			st.state = 3;
			return;
		}
		if (cancelAt === "install") {
			st.flag = true;
			helper();
			return;
		}
		st.state = 3;
	};
	const tpost = () => {
		st.tpostRan = true;
		if (st.flag) {
			const rel = "macros/tooling/tpost.g";
			run(tpostCancel, {
				cond: (expr, l) => unmodelled(rel, l, "condition"),
				stmt(code, l) {
					if (/^echo\b/.test(code)) return undefined;
					if (code === "M99") return "ret";
					if (code === "set global.nxtToolChangeState = null") return void (st.state = null);
					if (code === POLICY) return void runPolicy(st);
					return unmodelled(rel, l, "command");
				},
			});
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
function model(r) {
	return toolChange(newState(r), r);
}
/** Resume a paused job: resume.g's T R1 section, with scripted cancels and dialog choices. */
function resume({ from, restore, staleFlag = false, cancels = [], choices = [] }) {
	const rel = "macros/system/resume.g";
	const st = newState({ from, status: "resuming", flag: staleFlag });
	cancels = [...cancels];
	choices = [...choices];
	let input = 0;
	run(resumeRegion, {
		cond(expr, l) {
			if (expr === "exists(global.nxtToolChangeCancelled)") return true;
			if (expr === "global.nxtToolChangeCancelled" || expr === "exists(global.nxtToolChangeCancelled) && global.nxtToolChangeCancelled") return st.flag;
			if (expr === "input != 0") return input !== 0;
			return unmodelled(rel, l, "condition");
		},
		stmt(code, l) {
			if (/^echo\b/.test(code) || /^(var nxtRs\w* =|set var\.nxtRs\w* =)/.test(code)) return undefined;
			if (code === FLAG_CLEAR) return void (st.flag = false);
			if (code === "T R1") {
				st.measured = false;
				return void toolChange(st, { to: restore, cancelAt: cancels.length ? cancels.shift() : null });
			}
			if (/^M291\b/.test(code)) {
				if (!/\bS4\b/.test(code) || !/K\{"[^"]+","[^"]+"\}/.test(code)) unmodelled(rel, l, "dialog (want S4 with two choices)");
				st.dialogs++;
				if (!choices.length) throw new Error(`${rel}:${l.n} unexpected dialog`);
				input = choices.shift();
				return undefined;
			}
			if (code === "M999") {
				st.estop = true;
				return "halt";
			}
			return unmodelled(rel, l, "command");
		},
	});
	if (cancels.length) throw new Error(`${rel}: tool change attempts left over (${cancels.length})`);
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

if (tfreeT && m4000T && m4000Stop && tpreOrderOk && policyLines && helperLines && tpostCancel && resumeRegion) {
	const cases = [
		// T commands, by RRF status
		{ why: "console T49 over T5, Remove cancelled", run: { from: 5, to: 49, cancelAt: "remove" }, want: { current: 5, tpostRan: true, flag: false, stopped: false, measured: false } },
		{ why: "job T49 over T5, Remove cancelled: job stops", run: { from: 5, to: 49, cancelAt: "remove", status: "processing" }, want: { current: 5, tpostRan: true, flag: false, stopped: true, m25: false } },
		{ why: "paused job, console T49 over T5, Remove cancelled: stays paused", run: { from: 5, to: 49, cancelAt: "remove", status: "paused" }, want: { current: 5, flag: false, stopped: false, m25: false, m0Refused: false } },
		{ why: "console T5 over T3, Install cancelled", run: { from: 3, to: 5, cancelAt: "install" }, want: { current: -1, tpostRan: false, flag: false, state: null } },
		{ why: "console T5 from no tool, Install cancelled", run: { from: -1, to: 5, cancelAt: "install" }, want: { current: -1, tpostRan: false, flag: false, state: null } },
		{ why: "job T5 over T3, Install cancelled: no tool, job stops", run: { from: 3, to: 5, cancelAt: "install", status: "processing" }, want: { current: -1, tpostRan: false, flag: false, stopped: true, m25: false } },
		{ why: "resuming, T5 over T3, Install cancelled: flag kept for resume.g", run: { from: 3, to: 5, cancelAt: "install", status: "resuming" }, want: { current: -1, flag: true, stopped: false, m25: false, m0Refused: false } },
		{ why: "resuming, T5 over T49, Remove cancelled: flag kept for resume.g", run: { from: 49, to: 5, cancelAt: "remove", status: "resuming" }, want: { current: 49, flag: true, stopped: false, m25: false, m0Refused: false } },
		{ why: "M4000 Change cutter, removal cancelled", run: { from: 5, to: -1, p: m4000T.p, cancelAt: "remove" }, after: "m4000", want: { current: 5, tpostRan: false, flag: false, state: null, stopped: true, m25: false } },
		{ why: "M4000 Change cutter in a job, removal cancelled (M4000 stops it)", run: { from: 5, to: -1, p: m4000T.p, cancelAt: "remove", status: "processing" }, after: "m4000", want: { current: 5, tpostRan: false, state: null, stopped: true, m25: false } },
		{ why: "M4000 Change cutter, removal confirmed", run: { from: 5, to: -1, p: m4000T.p }, after: "m4000", want: { current: -1, tpostRan: false, flag: false, stopped: false } },
		{ why: "normal T49 over T5", run: { from: 5, to: 49 }, want: { current: 49, measured: true, flag: false } },
		{ why: "job T49 over T5, no cancel", run: { from: 5, to: 49, status: "processing" }, want: { current: 49, measured: true, stopped: false, policyRuns: 0 } },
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
	// resume.g: choices are dialog inputs (0 = change the tool again, 1 = emergency stop)
	const resumes = [
		{ why: "same tool, stale flag: no change, no dialog", run: { from: 5, restore: 5, staleFlag: true }, want: { current: 5, dialogs: 0, estop: false, flag: false } },
		{ why: "tool changed during the pause, change OK", run: { from: 49, restore: 5 }, want: { current: 5, measured: true, dialogs: 0, estop: false } },
		{ why: "stale flag, change OK", run: { from: 49, restore: 5, staleFlag: true }, want: { current: 5, measured: true, dialogs: 0, estop: false } },
		{ why: "Remove cancelled, change again, OK", run: { from: 49, restore: 5, cancels: ["remove", null], choices: [0] }, want: { current: 5, measured: true, dialogs: 1, estop: false, flag: false } },
		{ why: "Install cancelled, change again, OK", run: { from: 49, restore: 5, cancels: ["install", null], choices: [0] }, want: { current: 5, measured: true, dialogs: 1, estop: false, flag: false } },
		{ why: "Install cancelled, emergency stop", run: { from: 49, restore: 5, cancels: ["install"], choices: [1] }, want: { current: -1, dialogs: 1, estop: true } },
		{ why: "Remove cancelled twice, then emergency stop", run: { from: 49, restore: 5, cancels: ["remove", "remove"], choices: [0, 1] }, want: { current: 49, dialogs: 2, estop: true } },
	];
	for (const c of resumes) {
		let st;
		try {
			st = resume(c.run);
		} catch (e) {
			failures.push(`resume: ${c.why}: ${e.message}`);
			continue;
		}
		if (st.m25 || st.m0Refused) failures.push(`resume: ${c.why}: sent M25 / M0, which RRF refuses while resuming`);
		for (const [k, v] of Object.entries(c.want)) {
			if (st[k] !== v) failures.push(`resume: ${c.why}: ${k} = ${JSON.stringify(st[k])}, want ${JSON.stringify(v)}`);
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
