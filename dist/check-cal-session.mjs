#!/usr/bin/env node
/**
 * Regression gate for ui/src/utils/nxtCalSessionModel.ts
 * (the Calibration panel session: v1 → v2 migration, round trip, parsing the macro results)
 * Runs runNxtCalSessionSelfTest() from the source module.
 *
 * Usage: node dist/check-cal-session.mjs
 */
"use strict";

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modelTs = path.join(ROOT, "ui/src/utils/nxtCalSessionModel.ts");

function runWithStripTypes() {
	return spawnSync(
		process.execPath,
		[
			"--experimental-strip-types",
			"--input-type=module",
			"-e",
			`import { runNxtCalSessionSelfTest } from ${JSON.stringify(modelTs)};\nrunNxtCalSessionSelfTest();\nconsole.log("check-cal-session: ok");\n`,
		],
		{ cwd: ROOT, encoding: "utf8" }
	);
}

function runWithTsx() {
	return spawnSync(
		"npx",
		[
			"--yes",
			"tsx",
			"--eval",
			`import { runNxtCalSessionSelfTest } from ${JSON.stringify(modelTs)}; runNxtCalSessionSelfTest(); console.log("check-cal-session: ok");`,
		],
		{ cwd: ROOT, encoding: "utf8", env: process.env }
	);
}

function main() {
	let result = runWithStripTypes();
	if (result.status !== 0) {
		const stripErr = (result.stderr || result.stdout || "").trim();
		if (/experimental-strip-types|Unknown|Cannot find module|ERR/.test(stripErr)) {
			result = runWithTsx();
		}
	}
	if (result.status !== 0) {
		const msg = (result.stderr || result.stdout || "unknown error").trim();
		console.error("check-cal-session:", msg);
		process.exit(1);
	}
	console.log("check-cal-session: ok");
}

main();
