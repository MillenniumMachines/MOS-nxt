#!/usr/bin/env node
/**
 * VFD run-input wiring (#29): enable + direction (M950 T0, RRF default) or
 * forward + reverse (M950 T1). With T0 on a FOR/REV-wired VFD, M4 turns both
 * run inputs on and the VFD shows REV but doesn't run, with no error.
 *
 * Configuration keeps the choice in global.nxtSpindleType (null = leave the
 * machine's spindle config alone), declared on use. nxt-spindle-type-apply.g
 * sends M950 R<nxtSpindleID> T<nxtSpindleType>; RRF 3.7.0 marks the spindle
 * stopped on M950 without switching its outputs, so the macro only sends it
 * while the spindle is stopped.
 *
 * Checks:
 *   - ui/src/utils/nxtSpindleType.ts self-test (value logic).
 *   - nxt-spindle-type-apply.g: M99 when unset, out of range, spindle not
 *     configured or not stopped, all before the one M950 R{var.sid} T{...}.
 *   - nxt.g runs it unconditionally after the board pack.
 *   - nxt-vars.g doesn't declare nxtSpindleType (declare on use; OM budget).
 *   - UI wiring: user-vars write/read, Configuration select runs the macro and
 *     is hidden when ArborCTL is live (an RS-485 VFD doesn't use the run inputs).
 *
 * Usage (from repo root):
 *   node dist/check-spindle-type.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { spawnSync } from "node:child_process";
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

/** The lines of the block opened by lines[idx] (deeper indent, until the indent drops back). */
function block(lines, idx) {
	const out = [];
	for (let j = idx + 1; j < lines.length && lines[j].indent > lines[idx].indent; j++) out.push(lines[j]);
	return out;
}

// --- Value logic (TS self-test) ---
{
	const ts = path.join(ROOT, "ui/src/utils/nxtSpindleType.ts");
	if (!fs.existsSync(ts)) {
		failures.push("ui/src/utils/nxtSpindleType.ts: file not found");
	} else {
		const code = `import { runNxtSpindleTypeSelfTest } from ${JSON.stringify(ts)};\nrunNxtSpindleTypeSelfTest();\n`;
		let r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], {
			cwd: ROOT,
			encoding: "utf8",
		});
		if (r.status !== 0 && /experimental-strip-types|Unknown|ERR_/.test(r.stderr || "")) {
			r = spawnSync("npx", ["--yes", "tsx", "--eval", code], { cwd: ROOT, encoding: "utf8" });
		}
		if (r.status !== 0) {
			const msg = (r.stderr || r.stdout || "unknown error").trim().split("\n").find((l) => /Error/.test(l));
			failures.push(`nxtSpindleType self-test: ${msg || "failed"}`);
		}
	}
}

// --- nxt-spindle-type-apply.g ---
{
	const rel = "macros/system/nxt-spindle-type-apply.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const m950 = lines.filter((l) => /^M950\b/.test(l.code));
		const sendRe = /^M950\s+R\{\s*var\.sid\s*\}\s+T\{\s*global\.nxtSpindleType\s*\}$/;
		if (m950.length !== 1 || !sendRe.test(m950[0].code) || m950[0].indent !== 0) {
			failures.push(`${rel}: must send exactly one top-level "M950 R{var.sid} T{global.nxtSpindleType}"`);
		}
		const sendIdx = m950.length ? lines.indexOf(m950[0]) : lines.length;
		/** A top-level if before the M950 whose condition matches re and whose block M99s. */
		const guard = (re, why) => {
			const k = lines.findIndex((l, j) => j < sendIdx && l.indent === 0 && /^if\b/.test(l.code) && re.test(l.code));
			if (k < 0 || !block(lines, k).some((l) => l.code === "M99")) {
				failures.push(`${rel}: before M950, ${why} must M99`);
			}
		};
		guard(/!exists\(\s*global\.nxtSpindleType\s*\)\s*\|\|\s*global\.nxtSpindleType\s*==\s*null/, "an unset nxtSpindleType");
		guard(/global\.nxtSpindleType\s*!=\s*0\s*&&\s*global\.nxtSpindleType\s*!=\s*1/, "a value other than 0 or 1");
		guard(
			/var\.sid\s*<\s*0\s*\|\|\s*var\.sid\s*>=\s*#spindles\s*\|\|\s*spindles\[var\.sid\]\s*==\s*null\s*\|\|\s*spindles\[var\.sid\]\.state\s*==\s*"unconfigured"/,
			"a spindle that isn't configured"
		);
		guard(/spindles\[var\.sid\]\.state\s*!=\s*"stopped"/, "a spindle that isn't stopped");
		const sidSet = lines.findIndex((l) => /^set\s+var\.sid\s*=\s*global\.nxtSpindleID$/.test(l.code));
		if (sidSet < 0 || sidSet > sendIdx) {
			failures.push(`${rel}: var.sid must come from global.nxtSpindleID (default 0)`);
		}
	}
}

// --- nxt.g: after the board pack, unconditionally ---
{
	const rel = "macros/system/nxt.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const apply = lines.findIndex((l) => l.code === 'M98 P"nxt-spindle-type-apply.g"');
		const pack = lines.findIndex((l) => l.code === 'M98 P"nxt-board-pack-loader.g"');
		if (apply < 0) failures.push(`${rel}: must M98 P"nxt-spindle-type-apply.g"`);
		else {
			if (lines[apply].indent !== 0) failures.push(`${rel}:${lines[apply].n} nxt-spindle-type-apply.g must run unconditionally`);
			if (pack < 0 || pack > apply) failures.push(`${rel}:${lines[apply].n} nxt-spindle-type-apply.g must run after the board pack`);
		}
	}
}

// --- nxt-vars.g: declare on use only ---
{
	const text = read("macros/system/nxt-vars.g");
	if (text != null && /^\s*global\s+nxtSpindleType\b/m.test(text)) {
		failures.push("macros/system/nxt-vars.g: must not declare nxtSpindleType (declare on use; OM budget)");
	}
}

// --- UI wiring ---
{
	const want = (rel, re, why) => {
		const text = read(rel);
		if (text != null && !re.test(text)) failures.push(`${rel}: ${why}`);
	};
	const persist = "ui/src/utils/nxtUserVarsPersistence.ts";
	want(
		persist,
		/normalizeSpindleType\(config\.nxtSpindleType\) != null[\s\S]{0,160}gcodeEnsureSetGlobal\('nxtSpindleType', String\(normalizeSpindleType\(config\.nxtSpindleType\)\)\)/,
		"buildNxtUserVarsGcode must ensure-set nxtSpindleType only when it is 0 or 1"
	);
	want(
		persist,
		/draft\.nxtSpindleType = normalizeSpindleType\(readFirmwareGlobal\(globalVal, 'nxtSpindleType'\)\)/,
		"snapshotConfigFromOm must read nxtSpindleType with normalizeSpindleType"
	);
	const cfg = "ui/src/components/panels/ConfigurationPanel.vue";
	const cfgText = read(cfg);
	if (cfgText != null) {
		const m = cfgText.match(/async onSpindleType\([^)]*\)[^{]*\{([\s\S]*?)\n    \},/);
		const body = m ? m[1] : "";
		const setAt = body.indexOf("await this.updateVariable('nxtSpindleType'");
		const runAt = body.indexOf(`await this.sendCode('M98 P"nxt-spindle-type-apply.g"')`);
		if (setAt < 0 || runAt < 0 || runAt < setAt) {
			failures.push(`${cfg}: onSpindleType must set nxtSpindleType live, then run nxt-spindle-type-apply.g`);
		}
		if (!/showSpindleType\(\): boolean \{\s*return spindleTypeSelectShown\(this\.selectedSpindleOm, isArborCtlFirmwareLive\(this\.\$store\.state\.machine\.model\.global\)\)\s*\}/.test(cfgText)) {
			failures.push(`${cfg}: showSpindleType must use spindleTypeSelectShown with isArborCtlFirmwareLive (hidden when ArborCTL is live)`);
		}
		if (!/@update:model-value="onSpindleType\(\$event\)"/.test(cfgText)) {
			failures.push(`${cfg}: the VFD run inputs select must call onSpindleType`);
		}
	}
}

if (failures.length) {
	console.error("check-spindle-type: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-spindle-type: ok");
