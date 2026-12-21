#!/usr/bin/env node
/**
 * The VFD tab never sends 0 Hz to the VFD (#174, ArborCTL #26).
 *
 * Apply turns the RRF spindle's RPM range (spindles[].min / max) into the VFD's
 * min / max frequency. RRF reports min and max only to verbose object model
 * queries, and DWC asks for those at connect and while the Object Model page is
 * open, so its copy can be missing them (null) or out of date. The tab turned
 * null into 0 and Apply wrote 0 Hz as the VFD's maximum frequency.
 *
 * Checks:
 *   - ui/src/utils/arborctlApply.ts self-test: spindleRpmRange (null while min or
 *     max is missing), spindleHzLimits (RPM × poles / 120, capped at the rated Hz,
 *     null when unknown), hzLimitsProblem (refuses unknown limits, a 0 Hz maximum
 *     and a minimum above the maximum), usesHzLimits (not the TH servo).
 *   - The compat store passes machine/request on to DWC's machine store.
 *   - VfdPanel.vue reads the range with a verbose query of the spindles key on a
 *     standalone board (DWC's copy with an SBC, where DSF has every field) when it
 *     opens and again just before Apply, takes the limits only from that range,
 *     won't enable Apply while hzLimitsProblem has a reason, says why, and stops
 *     Apply before it writes anything when the fresh limits have a problem.
 *
 * Usage (from repo root):
 *   node dist/check-vfd-spindle-limits.mjs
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
		return "";
	}
	return fs.readFileSync(abs, "utf8");
}

/** Run a ui/src/utils self-test function under Node (type stripping, else tsx). */
function runSelfTest(rel, fn) {
	const ts = path.join(ROOT, rel);
	if (!fs.existsSync(ts)) {
		failures.push(`${rel}: file not found`);
		return;
	}
	const code = `import { ${fn} } from ${JSON.stringify(ts)};\n${fn}();\n`;
	let r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], {
		cwd: ROOT,
		encoding: "utf8",
	});
	if (r.status !== 0 && /experimental-strip-types|Unknown|ERR_/.test(r.stderr || "")) {
		r = spawnSync("npx", ["--yes", "tsx", "--eval", code], { cwd: ROOT, encoding: "utf8" });
	}
	if (r.status !== 0) {
		const lines = (r.stderr || r.stdout || "unknown error").trim().split("\n");
		const msg = lines.find((l) => /^\s*\w*Error: /.test(l)) ?? lines.find((l) => /Error/.test(l));
		failures.push(`${fn}: ${msg || "failed"}`);
	}
}

/** Text from a match of startRe up to the next match of endRe. */
function fnBody(text, startRe, endRe) {
	const m = startRe.exec(text);
	if (!m) return null;
	const rest = text.slice(m.index + m[0].length);
	const e = endRe.exec(rest);
	return rest.slice(0, e ? e.index : undefined);
}

runSelfTest("ui/src/utils/arborctlApply.ts", "runArborCtlHzLimitsSelfTest");

// --- compat store ---
{
	const rel = "ui/src/compat/dwcStore.ts";
	const text = read(rel);
	if (!/case "machine\/request":[\s\S]{0,400}?machineStore\(\)\.request\(/.test(text)) {
		failures.push(`${rel}: dispatch must pass "machine/request" on to machineStore().request`);
	}
}

// --- VFD tab ---
{
	const rel = "ui/src/components/panels/VfdPanel.vue";
	const text = read(rel);
	const next = /\n    (?:async )?[a-zA-Z]+\([^)]*\)(?:: [^{]+)? \{\n|\n  [a-z]+(?:\(\))?[:(]/;
	const body = (name) => fnBody(text, new RegExp(`\\n    (?:async )?${name}\\([^)]*\\)(?:: [^{]+)? \\{\\n`), next);

	const refresh = body("refreshSpindleRanges");
	if (refresh == null) {
		failures.push(`${rel}: must define refreshSpindleRanges`);
	} else {
		if (!/'machine\/request'/.test(refresh) || !/key: 'spindles'/.test(refresh) || !/flags: 'd99v'/.test(refresh)) {
			failures.push(`${rel}: refreshSpindleRanges must read the spindles key with a verbose query (machine/request, key: 'spindles', flags: 'd99v')`);
		}
		if (!/\.sbc\b/.test(refresh)) {
			failures.push(`${rel}: refreshSpindleRanges must use DWC's copy with an SBC (model.sbc), where there is no rr_model`);
		}
		if (!/spindleRpmRange\b/.test(refresh)) {
			failures.push(`${rel}: refreshSpindleRanges must keep each spindle's range through spindleRpmRange`);
		}
	}
	const range = body("spindleRange");
	if (range == null || !/this\.spindleRanges\b/.test(range) || !/spindleRpmRange\(/.test(range)) {
		failures.push(`${rel}: spindleRange must use the ranges read by refreshSpindleRanges, else DWC's copy through spindleRpmRange`);
	}
	const hz = body("hzLimits");
	if (hz == null || !/spindleHzLimits\(\s*this\.spindleRange\b/.test(hz)) {
		failures.push(`${rel}: hzLimits must come from spindleHzLimits(this.spindleRange, …)`);
	}
	if (/\bs\.(?:min|max)\b/.test(text)) {
		failures.push(`${rel}: read the spindle's min / max only through spindleRange, not from DWC's copy directly`);
	}
	const problem = body("limitsProblem");
	if (problem == null || !/usesHzLimits\(this\.form\.typeIndex\)/.test(problem) || !/hzLimitsProblem\(this\.hzLimits\)/.test(problem)) {
		failures.push(`${rel}: limitsProblem must be hzLimitsProblem(this.hzLimits) for drivers that use Hz limits (usesHzLimits)`);
	}
	const can = body("canApply");
	if (can == null || !/this\.limitsProblem == null/.test(can)) {
		failures.push(`${rel}: canApply must require this.limitsProblem == null`);
	}
	if (!/<v-alert\s[^>]*v-if="limitsProblem"[\s\S]{0,300}?\{\{ limitsProblem \}\}/.test(text)) {
		failures.push(`${rel}: the tab must show limitsProblem when Apply is off because of it`);
	}
	const mounted = fnBody(text, /\n  mounted\(\) \{\n/, /\n  \},?\n/);
	if (mounted == null || !/this\.refreshSpindleRanges\(\)/.test(mounted)) {
		failures.push(`${rel}: mounted must read the spindle ranges (refreshSpindleRanges)`);
	}
	const apply = body("applyVfd");
	if (apply == null) {
		failures.push(`${rel}: applyVfd not found`);
	} else {
		const fresh = apply.search(/await this\.refreshSpindleRanges\(\)/);
		const stop = apply.search(/if \(this\.limitsProblem\) \{?\s*throw new Error\(this\.limitsProblem\)/);
		const write = apply.search(/uploadDwcFile\(|sendCode\(/);
		if (fresh < 0 || stop < 0 || write < 0 || !(fresh < stop && stop < write)) {
			failures.push(`${rel}: applyVfd must read the ranges again, then throw this.limitsProblem, before it writes or sends anything`);
		}
	}
}

if (failures.length) {
	console.error("check-vfd-spindle-limits: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-vfd-spindle-limits: ok");
