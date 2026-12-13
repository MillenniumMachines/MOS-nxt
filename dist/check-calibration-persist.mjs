#!/usr/bin/env node
/**
 * Calibrated steps/mm and backlash survive a restart on every platform (#70).
 *
 * The Calibration panel's Save keeps steps/mm (M92) and backlash (M425) in
 * nxt-user-vars.g as global.nxtCalSteps / global.nxtCalBacklash: {X, Y, Z, A},
 * null where an axis wasn't calibrated. nxt.g runs nxt-cal-apply.g near the
 * end of boot, after config.g, the board/machine pack and plugin init, so the
 * saved values win over M92/M425 set there. Custom keeps its own store
 * (nxtCustom*Steps / *Backlash in the generated pack overlays).
 *
 * Checks:
 *   - nxt-cal-apply.g: skips on Custom before any M92/M425; per axis, a null
 *     guard on the matching index followed by M92/M425 with the matching
 *     letter, inside an exists() + length gate; A also refreshes MosFourthAxis'
 *     rotaryAStepsPerMm mirror.
 *   - nxt.g: runs nxt-cal-apply.g unconditionally, after the board pack, plugin
 *     init and the last nxt-user-vars.g load, and before nxt-user-overrides.g.
 *   - nxt-vars.g doesn't declare the keys (declare on use; OM budget).
 *   - UI wiring: user-vars write/read, Calibration Save merge + live set,
 *     Configuration Save carrying the live values. The value logic itself is
 *     covered by check-calibration-math.mjs.
 *
 * Usage (from repo root):
 *   node dist/check-calibration-persist.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const AXES = ["X", "Y", "Z", "A"];
const KINDS = [
	{ global: "nxtCalSteps", code: "M92" },
	{ global: "nxtCalBacklash", code: "M425" },
];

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

/** Lines that enclose lines[idx] by indentation (innermost first). */
function parents(lines, idx) {
	const out = [];
	let indent = lines[idx].indent;
	for (let j = idx - 1; j >= 0 && indent > 0; j--) {
		if (lines[j].indent < indent) {
			out.push(lines[j]);
			indent = lines[j].indent;
		}
	}
	return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// --- nxt-cal-apply.g ---
{
	const rel = "macros/system/nxt-cal-apply.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const firstMotion = lines.findIndex((l) => /^M(92|425)\b/.test(l.code));
		const customIdx = lines.findIndex((l) =>
			/global\.nxtPlatformProfile\s*==\s*"custom"/.test(l.code)
		);
		if (customIdx < 0) {
			failures.push(`${rel}: must skip on the Custom platform (nxtPlatformProfile == "custom")`);
		} else {
			const body = lines.slice(customIdx + 1).filter((l, k, arr) => {
				const end = arr.findIndex((m) => m.indent <= lines[customIdx].indent);
				return end < 0 || k < end;
			});
			if (!body.some((l) => l.code === "M99")) {
				failures.push(`${rel}:${lines[customIdx].n} Custom check must M99 out`);
			}
			if (firstMotion >= 0 && customIdx > firstMotion) {
				failures.push(`${rel}: Custom check must come before the first M92/M425`);
			}
		}

		for (const kind of KINDS) {
			AXES.forEach((letter, i) => {
				const guardRe = new RegExp(
					`^if\\s*\\{\\s*global\\.${kind.global}\\[${i}\\]\\s*!=\\s*null\\s*\\}$`
				);
				const cmdRe = new RegExp(
					`^${kind.code}\\s+${letter}\\{\\s*global\\.${kind.global}\\[${i}\\]\\s*\\}$`
				);
				const cmdIdx = lines.findIndex((l) => cmdRe.test(l.code));
				if (cmdIdx < 0) {
					failures.push(`${rel}: missing "${kind.code} ${letter}{global.${kind.global}[${i}]}"`);
					return;
				}
				const up = parents(lines, cmdIdx);
				const at = `${rel}:${lines[cmdIdx].n}`;
				if (!up.length || !guardRe.test(up[0].code)) {
					failures.push(`${at} ${kind.code} ${letter} must sit directly under "if { global.${kind.global}[${i}] != null }"`);
				}
				if (!up.some((p) => new RegExp(`exists\\(\\s*global\\.${kind.global}\\s*\\)`).test(p.code))) {
					failures.push(`${at} ${kind.code} ${letter} must be inside an exists(global.${kind.global}) gate`);
				}
				if (!up.some((p) => new RegExp(`#global\\.${kind.global}\\s*>=\\s*4`).test(p.code))) {
					failures.push(`${at} ${kind.code} ${letter} must be inside a #global.${kind.global} >= 4 gate`);
				}
			});
		}

		const aSteps = lines.findIndex((l) => /^M92\s+A\{/.test(l.code));
		const mirror = lines.findIndex((l) =>
			/^set\s+global\.rotaryAStepsPerMm\s*=\s*\{?\s*move\.axes\[3\]\.stepsPerMm\s*\}?$/.test(l.code)
		);
		if (mirror < 0 || (aSteps >= 0 && mirror < aSteps)) {
			failures.push(`${rel}: after M92 A, refresh global.rotaryAStepsPerMm from move.axes[3].stepsPerMm`);
		} else if (!parents(lines, mirror).some((p) => /exists\(\s*global\.rotaryAStepsPerMm\s*\)/.test(p.code))) {
			failures.push(`${rel}:${lines[mirror].n} rotaryAStepsPerMm refresh must be gated on exists()`);
		}
	}
}

// --- nxt.g: apply after everything that sets M92/M425, before user overrides ---
{
	const rel = "macros/system/nxt.g";
	const text = read(rel);
	if (text != null) {
		const lines = codeLines(text);
		const find = (needle) => lines.findIndex((l) => l.code.includes(needle));
		const findLast = (needle) => {
			for (let j = lines.length - 1; j >= 0; j--) if (lines[j].code.includes(needle)) return j;
			return -1;
		};
		const apply = find('M98 P"nxt-cal-apply.g"');
		if (apply < 0) {
			failures.push(`${rel}: must M98 P"nxt-cal-apply.g"`);
		} else {
			const at = `${rel}:${lines[apply].n}`;
			if (lines[apply].indent !== 0) {
				failures.push(`${at} nxt-cal-apply.g must run unconditionally (top level)`);
			}
			for (const [needle, what] of [
				['M98 P"nxt-board-pack-loader.g"', "the board/machine pack"],
				["nxt-plugin-init-dispatch.g", "plugin init (MosFourthAxis)"],
				["mos-atc-init.g", "MosAtc init"],
			]) {
				const k = findLast(needle);
				if (k < 0) failures.push(`${rel}: expected ${needle} (${what})`);
				else if (k > apply) failures.push(`${at} nxt-cal-apply.g must run after ${what}`);
			}
			const userVars = findLast('M98 P"nxt-user-vars.g"');
			if (userVars > apply) {
				failures.push(`${at} nxt-cal-apply.g must run after the last nxt-user-vars.g load`);
			}
			const overrides = find('M98 P"nxt-user-overrides.g"');
			if (overrides < 0 || overrides < apply) {
				failures.push(`${at} nxt-cal-apply.g must run before nxt-user-overrides.g`);
			}
			// What the machine started with, after the overrides, so the panel can tell an M92 or
			// M425 sent by hand since (it counts as applied and Save keeps it).
			const START =
				"{ move.axes[0].stepsPerMm, move.axes[1].stepsPerMm, move.axes[2].stepsPerMm, move.axes[0].backlash, move.axes[1].backlash, move.axes[2].backlash }";
			const decl = lines.findIndex((l) => l.code === "if { !exists(global.nxtCalAtStart) }");
			if (
				decl < 0 ||
				lines[decl].indent !== 0 ||
				lines[decl + 1]?.code !== `global nxtCalAtStart = ${START}` ||
				lines[decl + 2]?.code !== "else" ||
				lines[decl + 3]?.code !== `set global.nxtCalAtStart = ${START}`
			) {
				failures.push(`${rel}: must declare-or-set nxtCalAtStart = ${START} at top level`);
			} else if (overrides >= 0 && decl < findLast('M98 P"nxt-user-overrides.g"')) {
				failures.push(`${rel}:${lines[decl].n} nxtCalAtStart must be recorded after nxt-user-overrides.g`);
			}
		}
	}
}

// --- nxt-vars.g: declare on use only ---
{
	const rel = "macros/system/nxt-vars.g";
	const text = read(rel);
	if (text != null) {
		for (const kind of KINDS) {
			if (new RegExp(`^\\s*global\\s+${kind.global}\\b`, "m").test(text)) {
				failures.push(`${rel}: must not declare ${kind.global} (declare on use; OM budget)`);
			}
		}
	}
}

// --- UI wiring ---
{
	const want = (rel, re, why) => {
		const text = read(rel);
		if (text != null && !re.test(text)) failures.push(`${rel}: ${why}`);
	};
	const persist = "ui/src/utils/nxtUserVarsPersistence.ts";
	for (const kind of KINDS) {
		want(
			persist,
			new RegExp(`if \\(config\\.${kind.global} != null\\)[\\s\\S]{0,200}gcodeEnsureSetGlobal\\('${kind.global}', formatCalAxisVector\\(config\\.${kind.global}\\)\\)`),
			`buildNxtUserVarsGcode must write ${kind.global} with gcodeEnsureSetGlobal + formatCalAxisVector, only when set`
		);
		want(
			persist,
			new RegExp(`draft\\.${kind.global} = readCalAxisVector\\(readFirmwareGlobal\\(globalVal, '${kind.global}'\\)\\)`),
			`snapshotConfigFromOm must read ${kind.global} with readCalAxisVector`
		);
	}
	want(
		persist,
		/export function carryCalibrationFromOm\(/,
		"carryCalibrationFromOm (Configuration Save keeps the live nxtCal* values) is missing"
	);

	const calPanel = "ui/src/components/panels/CalibrationPanel.vue";
	const calText = read(calPanel);
	if (calText != null) {
		const m = calText.match(/mergePendingIntoDraft\(draft[^)]*\)[^{]*\{([\s\S]*?)\n    \},/);
		const body = m ? m[1] : "";
		const elseAt = body.search(/\}\s*else\s*\{/);
		const tail = elseAt >= 0 ? body.slice(elseAt) : "";
		// applied* = this session's pending values plus any M92 / M425 sent by hand since the start.
		for (const [key, pending] of [
			["nxtCalSteps", "appliedSteps"],
			["nxtCalBacklash", "appliedBacklash"],
		]) {
			if (!new RegExp(`draft\\.${key} = mergeCalAxisVector\\(draft\\.${key}, this\\.${pending}\\)`).test(tail)) {
				failures.push(`${calPanel}: mergePendingIntoDraft must merge ${pending} into draft.${key} when not Custom`);
			}
			if (!new RegExp(`ensureSetFirmwareGlobal\\(\\s*'${key}'`).test(calText)) {
				failures.push(`${calPanel}: Save must set ${key} live, so a later Save from the OM keeps it`);
			}
		}
		const customPending = "customCalPendingKeys(this.appliedSteps, this.appliedBacklash)";
		const head = elseAt >= 0 ? body.slice(0, elseAt) : body;
		if (!/if \(this\.isCustomPlatform\)/.test(head) || !head.includes(customPending)) {
			failures.push(`${calPanel}: mergePendingIntoDraft must take Custom keys from ${customPending}`);
		}
		// Custom too: the live nxtCustom* values are what Configuration's form and Save follow.
		const live = calText.match(/async setSavedCalibrationLive\(draft[^)]*\)[^{]*\{([\s\S]*?)\n    \},/);
		if (
			!live ||
			!new RegExp(`for \\(const \\[key, value\\] of ${esc(customPending)}\\)[\\s\\S]{0,120}ensureSetFirmwareGlobal\\(key,`).test(live[1])
		) {
			failures.push(`${calPanel}: setSavedCalibrationLive must set each ${customPending} key live on Custom`);
		}
		const save = calText.match(/async saveCalibration\(\) \{([\s\S]*?)\n    \}\n/);
		const saveBody = save ? save[1] : "";
		const liveAt = saveBody.indexOf("await this.setSavedCalibrationLive(draft)");
		const clearAt = saveBody.indexOf("clearSessionAfterSave(this.session)");
		if (liveAt < 0 || clearAt < 0 || liveAt > clearAt) {
			failures.push(`${calPanel}: saveCalibration must await setSavedCalibrationLive(draft) before the pending values are cleared`);
		}
	}

	const cfgPanel = "ui/src/components/panels/ConfigurationPanel.vue";
	const cfgText = read(cfgPanel);
	if (cfgText != null) {
		const m = cfgText.match(/async saveConfiguration\(\) \{([\s\S]*?)persistNxtUserConfig\(this\.configDraft/);
		if (!m || !/carryCalibrationFromOm\(this\.configDraft,/.test(m[1])) {
			failures.push(`${cfgPanel}: saveConfiguration must carryCalibrationFromOm before persistNxtUserConfig`);
		}
		// The tab stays mounted, so its Custom steps/backlash must follow a Calibration Save.
		if (!/customCalLive\(\)[^{]*\{[\s\S]{0,300}NXT_CUSTOM_CAL_KEYS/.test(cfgText)) {
			failures.push(`${cfgPanel}: computed customCalLive must read the NXT_CUSTOM_CAL_KEYS values from the OM`);
		}
		if (!/customCalLive\(after[^)]*\)\s*\{\s*syncUneditedFromLive\(this\.configDraft, before, after, NXT_CUSTOM_CAL_KEYS\)/.test(cfgText)) {
			failures.push(`${cfgPanel}: watch customCalLive must syncUneditedFromLive into configDraft`);
		}
	}
}

if (failures.length) {
	console.error("check-calibration-persist: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-calibration-persist: ok");
