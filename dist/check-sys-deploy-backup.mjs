#!/usr/bin/env node
/**
 * Apply platform sys files backs up what it replaces, and warns while pack
 * loading is Off (#172).
 *
 * Apply platform sys files, the prompt after a platform change, and Custom Save
 * write the pack's home*.g (and board.txt) to 0:/sys/. With pack loading Off the
 * machine's own config sets up the board, so those are the machine's own files.
 *
 * Checks:
 *   - ui/src/utils/nxtSysBackup.ts self-test (backup folder and paths, which
 *     files need a backup, the confirm text while pack loading is Off).
 *   - nxtSysBackup.ts write self-test: writeWithBackups against an in-memory SD
 *     card reads every file first, copies the changed ones, then writes; a
 *     failed read (not a missing file) or a failed backup writes no new file.
 *   - nxtBoardSysDeploy.ts writes to 0:/sys/ only through writeSysFilesWithBackup
 *     (writeWithBackups reading each file with readDwcTextFileIfExists), never
 *     lists 0:/sys/ (that reply can fail with 503 on a standalone board), and
 *     writes board.txt in the same pass as the homing files. The Custom overlays
 *     under nxt-user-custom/ are nxt's own and are the only other upload, after
 *     the 0:/sys/ files.
 *   - readDwcTextFileIfExists returns null only for a missing file.
 *   - Configuration builds both confirms with composeSysDeployConfirm from the
 *     pack load setting, gives one backup folder and the board to the deploy
 *     (also through persistNxtUserConfig for Custom), and shows the result
 *     under the Apply button.
 *
 * Usage (from repo root):
 *   node dist/check-sys-deploy-backup.mjs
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
	// A self-test may return a promise; tsx --eval has no top-level await.
	const code = `import { ${fn} } from ${JSON.stringify(ts)};\nPromise.resolve().then(() => ${fn}()).catch((e) => { console.error(String((e && e.stack) || e)); process.exit(1); });\n`;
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

/** Body of `[export ][async ]function name(` or a Vue method `async name(`, up to the next top-level one. */
function fnBody(text, startRe, endRe) {
	const m = startRe.exec(text);
	if (!m) return null;
	const rest = text.slice(m.index + m[0].length);
	const e = endRe.exec(rest);
	return rest.slice(0, e ? e.index : undefined);
}

runSelfTest("ui/src/utils/nxtSysBackup.ts", "runNxtSysBackupSelfTest");
runSelfTest("ui/src/utils/nxtSysBackup.ts", "runNxtSysBackupWriteSelfTest");

// --- nxtBoardSysDeploy.ts ---
{
	const rel = "ui/src/utils/nxtBoardSysDeploy.ts";
	const text = read(rel);
	const nextTop = /\n(?:export )?(?:async )?function |\nexport (?:const|type) /;
	// A listing of 0:/sys/ needs most of RRF's reply buffers on a standalone board
	// and fails with 503 while DWC is busy, so each file is read on its own.
	if (/listDwcDirectory\(/.test(text)) {
		failures.push(`${rel}: must not list 0:/sys/ (503 on a standalone board); read each file with readDwcTextFileIfExists`);
	}
	const writer = fnBody(text, /export async function writeSysFilesWithBackup\(/, nextTop);
	if (writer == null) {
		failures.push(`${rel}: must define writeSysFilesWithBackup`);
	} else if (!/writeWithBackups\([\s\S]*?read:\s*readDwcTextFileIfExists\b[\s\S]*?write:[\s\S]*?uploadDwcFile\(/.test(writer)) {
		failures.push(`${rel}: writeSysFilesWithBackup must call writeWithBackups with read: readDwcTextFileIfExists and write: uploadDwcFile`);
	}
	// Every other upload in the file: only the Custom overlays (nxt's own files).
	const outside = writer == null ? text : text.replace(writer, "");
	for (const m of outside.matchAll(/uploadDwcFile\(([^,]+),/g)) {
		if (!/CUSTOM_PACK_SD_DIR|^dest$/.test(m[1].trim())) {
			failures.push(`${rel}: uploadDwcFile(${m[1].trim()}, …) outside writeSysFilesWithBackup`);
		}
	}
	const overlay = /const dest = `\$\{CUSTOM_PACK_SD_DIR\}\/\$\{name\}`\s*\n\s*await uploadDwcFile\(dest,/.test(text);
	const bareDest = [...outside.matchAll(/uploadDwcFile\(dest,/g)].length;
	if (bareDest !== (overlay ? 1 : 0)) {
		failures.push(`${rel}: the only uploadDwcFile(dest, …) outside writeSysFilesWithBackup must be the Custom overlay under CUSTOM_PACK_SD_DIR`);
	}
	// One deploy, one pass: board.txt goes with the homing files, so a failed read writes nothing.
	const calls = [...outside.matchAll(/(?<!function )writeSysFilesWithBackup\(/g)].length;
	if (calls !== 1) {
		failures.push(`${rel}: writeSysFilesWithBackup must be called once, in deployPlatformSysFiles with board.txt included (found ${calls})`);
	}
	const deploy = fnBody(text, /export async function deployPlatformSysFiles\(/, nextTop);
	if (deploy == null || !/writeSysFilesWithBackup\(\s*\w+\s*,\s*options\.backupDir\s*\)/.test(deploy)) {
		failures.push(`${rel}: deployPlatformSysFiles must write through writeSysFilesWithBackup with options.backupDir`);
	} else {
		const board = deploy.search(/boardTxtSysFile\(\s*options\.boardShortName\s*\)/);
		const write = deploy.search(/writeSysFilesWithBackup\(/);
		const overlayUp = deploy.search(/uploadDwcFile\(dest,/);
		if (board < 0 || board > write) {
			failures.push(`${rel}: deployPlatformSysFiles must add board.txt (boardTxtSysFile(options.boardShortName)) before writeSysFilesWithBackup`);
		}
		if (overlayUp >= 0 && overlayUp < write) {
			failures.push(`${rel}: deployPlatformSysFiles must upload the Custom overlays after the 0:/sys/ files, so a failed read writes nothing`);
		}
		if (/sysBackupDir\(/.test(deploy)) {
			failures.push(`${rel}: deployPlatformSysFiles must not make its own backup folder`);
		}
	}
}

// --- nxtFileUpload.ts: a missing file is not an error, anything else is ---
{
	const rel = "ui/src/utils/nxtFileUpload.ts";
	const text = read(rel);
	const body = fnBody(text, /export async function readDwcTextFileIfExists\(/, /\n(?:export )?(?:async )?function |\nexport (?:const|type) |\ntype /);
	if (body == null) {
		failures.push(`${rel}: must define readDwcTextFileIfExists`);
	} else {
		if (!/showError:\s*false/.test(body)) {
			failures.push(`${rel}: readDwcTextFileIfExists must not show DWC's error popup (showError: false)`);
		}
		if (!/\.name\s*===\s*['"]FileNotFoundError['"]\s*\)\s*\{?\s*return null/.test(body) || !/\bthrow\b/.test(body)) {
			failures.push(`${rel}: readDwcTextFileIfExists must return null only for FileNotFoundError and rethrow anything else`);
		}
	}
}

// --- Configuration panel ---
{
	const rel = "ui/src/components/panels/ConfigurationPanel.vue";
	const text = read(rel);
	const nextMethod = /\n    (?:async )?[a-zA-Z]+\([^)]*\)(?:: [^{]+)? \{\n/;
	for (const [method, key] of [
		["onPlatformProfileChange", "boardDeployOnPlatformChange"],
		["applyPlatformSysFiles", "boardDeployConfirm"],
	]) {
		const body = fnBody(text, new RegExp(`\\n    async ${method}\\(`), nextMethod);
		if (body == null) {
			failures.push(`${rel}: ${method} not found`);
			continue;
		}
		if (!new RegExp(`composeSysDeployConfirm\\([\\s\\S]*?${key}[\\s\\S]*?boardDeployPackLoadOff[\\s\\S]*?configDraft\\.nxtBoardBootstrapMode`).test(body)) {
			failures.push(`${rel}: ${method} must build its confirm with composeSysDeployConfirm(${key}, boardDeployPackLoadOff, configDraft.nxtBoardBootstrapMode)`);
		}
	}
	const run = fnBody(text, /\n    async runDeployPlatformSysFiles\(/, nextMethod);
	if (run == null) {
		failures.push(`${rel}: runDeployPlatformSysFiles not found`);
	} else {
		const dirVar = /const (\w+) = sysBackupDir\(new Date\(\)\)/.exec(run)?.[1];
		if (!dirVar) {
			failures.push(`${rel}: runDeployPlatformSysFiles must make one backup folder with sysBackupDir(new Date())`);
		} else {
			for (const [what, re] of [
				["deployPlatformSysFiles", new RegExp(`deployPlatformSysFiles\\([^)]*\\b${dirVar}\\b`)],
				["persistNxtUserConfig (Custom)", new RegExp(`sysBackupDir: ${dirVar}\\b`)],
			]) {
				if (!re.test(run)) failures.push(`${rel}: runDeployPlatformSysFiles must give ${dirVar} to ${what}`);
			}
		}
		// board.txt goes in the same pass as the homing files, Custom included.
		if (/deployBoardTxt\(/.test(run)) {
			failures.push(`${rel}: runDeployPlatformSysFiles must not write board.txt on its own (deployBoardTxt); pass boardShortName so it goes in the same pass`);
		}
		if ([...run.matchAll(/boardShortName: this\.resolvedBoardShortNameForPack\b/g)].length !== 2) {
			failures.push(`${rel}: runDeployPlatformSysFiles must pass boardShortName: this.resolvedBoardShortNameForPack to deployPlatformSysFiles and persistNxtUserConfig`);
		}
		if (!/boardDeployBackedUp/.test(run)) {
			failures.push(`${rel}: runDeployPlatformSysFiles must say where the backups went (boardDeployBackedUp)`);
		}
		// The result shows next to the button, not in the alert at the bottom of the panel.
		if (/this\.showStatus\(/.test(run)) {
			failures.push(`${rel}: runDeployPlatformSysFiles must report with showSysDeployStatus (next to the button), not showStatus (bottom of the panel)`);
		}
		if (!/this\.showSysDeployStatus\([^;]*'success'\)/.test(run) || !/this\.showSysDeployStatus\([^;]*'error'\)/.test(run)) {
			failures.push(`${rel}: runDeployPlatformSysFiles must report success and failure with showSysDeployStatus`);
		}
	}
	const btn = text.indexOf('@click="applyPlatformSysFiles"');
	const end = btn < 0 ? -1 : text.indexOf("<v-expansion-panels", btn);
	if (btn < 0 || end < 0 || !/<v-alert\s[^>]*v-if="sysDeployStatus"/.test(text.slice(btn, end))) {
		failures.push(`${rel}: the Apply result (v-alert v-if="sysDeployStatus") must sit right under the Apply platform sys files button`);
	}
}

// --- Custom Save passes the folder and the board on ---
{
	const rel = "ui/src/utils/nxtUserConfigPersist.ts";
	const text = read(rel);
	if (!/deployPlatformSysFiles\('custom', \{[\s\S]*?backupDir:/.test(text)) {
		failures.push(`${rel}: the Custom deploy must pass a backup folder (opts.sysBackupDir, else a new one)`);
	}
	if (!/deployPlatformSysFiles\('custom', \{[^}]*boardShortName:\s*opts\.boardShortName\b/.test(text)) {
		failures.push(`${rel}: the Custom deploy must pass opts.boardShortName on, so board.txt goes in the same pass`);
	}
}

// --- Strings ---
{
	const rel = "ui/src/locales/en.json";
	let cfg = {};
	try {
		cfg = JSON.parse(read(rel)).panels.configuration; // merged under plugins.nxt by ui/src/index.ts
	} catch {
		failures.push(`${rel}: can't read plugins.nxt.panels.configuration`);
	}
	for (const key of ["boardDeployPackLoadOff", "boardDeployBackedUp"]) {
		if (typeof cfg[key] !== "string" || !cfg[key].trim()) failures.push(`${rel}: ${key} missing`);
	}
	if (typeof cfg.boardDeployBackedUp === "string" && !cfg.boardDeployBackedUp.includes("{dir}")) {
		failures.push(`${rel}: boardDeployBackedUp must name the folder ({dir})`);
	}
}

if (failures.length) {
	console.error("check-sys-deploy-backup: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-sys-deploy-backup: ok");
