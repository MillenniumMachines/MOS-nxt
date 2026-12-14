#!/usr/bin/env node
/**
 * Idle auto-actions (nxt-run-maintenance.g) lower fan 0 to nxtIdleFanLow after nxtIdleAfter
 * of inactivity. Waking used to set it to 100 % (M106 P0 S1) whatever it ran at before, and
 * going idle raised a fan that a config runs slower than nxtIdleFanLow.
 *
 * Checks that:
 *   - going idle lowers fan 0 only when it runs faster than nxtIdleFanLow, after storing its
 *     speed in nxtIdleFanWas;
 *   - waking puts back nxtIdleFanWas (when set) and clears it, and never sets a fixed speed;
 *   - both only touch fan 0 when it exists;
 *   - nxtIdleFanWas is declared in nxt-vars.g and self-declared in nxt-run-maintenance.g.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MAINT = "macros/daemon/nxt-run-maintenance.g";
const VARS = "macros/system/nxt-vars.g";
const failures = [];

function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const code = raw.split(";")[0].replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

/** The lines inside the block that starts at lines[i] (more indented, up to the next line that isn't). */
function blockAfter(lines, i) {
	const out = [];
	for (let j = i + 1; j < lines.length && lines[j].indent > lines[i].indent; j++) out.push(lines[j]);
	return out;
}

const maint = codeLines(readFileSync(join(ROOT, MAINT), "utf8"));
const vars = codeLines(readFileSync(join(ROOT, VARS), "utf8"));
const codes = (ls) => ls.map((l) => l.code);

if (!vars.some((l) => l.code === "global nxtIdleFanWas = null")) {
	failures.push(`${VARS}: must declare global nxtIdleFanWas = null`);
}
const selfDecl = maint.findIndex((l) => l.code === "if { !exists(global.nxtIdleFanWas) }");
if (selfDecl < 0 || maint[selfDecl + 1]?.code !== "global nxtIdleFanWas = null") {
	failures.push(`${MAINT}: must self-declare nxtIdleFanWas like the other idle globals`);
}

// No fixed fan speed anywhere in the idle actions.
for (const l of maint) {
	if (/^M106\b/.test(l.code) && !/^M106 P0 S\{global\.nxtIdle(FanLow|FanWas)\}$/.test(l.code)) {
		failures.push(`${MAINT}:${l.n}: idle actions may only set fan 0 to nxtIdleFanLow or back to nxtIdleFanWas (found "${l.code}")`);
	}
}

const FAN0 = "var fan0 = { #fans > 0 && fans[0] != null }";
const wakeIdx = maint.findIndex((l) => l.code === "if { global.nxtIdleActive }");
const wake = wakeIdx >= 0 ? codes(blockAfter(maint, wakeIdx)) : [];
const wakeWant = [
	"set global.nxtIdleActive = false",
	"if { var.fan0 && global.nxtIdleFanWas != null }",
	"M106 P0 S{global.nxtIdleFanWas}",
	"set global.nxtIdleFanWas = null",
];
if (!maint.some((l) => l.code === FAN0) || wake.join("\n") !== wakeWant.join("\n")) {
	failures.push(`${MAINT}: waking must put fan 0 back to nxtIdleFanWas (when fan 0 exists and it was lowered), then clear it`);
}

const idleIdx = maint.findIndex((l) => /^elif \{ !global\.nxtIdleActive && .*nxtIdleAfter \}$/.test(l.code));
const idle = idleIdx >= 0 ? codes(blockAfter(maint, idleIdx)) : [];
const idleWant = [
	"set global.nxtIdleActive = true",
	"if { var.fan0 && fans[0].requestedValue > global.nxtIdleFanLow }",
	"set global.nxtIdleFanWas = { fans[0].requestedValue }",
	"M106 P0 S{global.nxtIdleFanLow}",
];
if (idle.join("\n") !== idleWant.join("\n")) {
	failures.push(`${MAINT}: going idle must store fan 0's speed and lower it only when it runs faster than nxtIdleFanLow`);
}

if (failures.length) {
	console.error("check-idle-fan: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-idle-fan: ok");
