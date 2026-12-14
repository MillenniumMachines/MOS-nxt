#!/usr/bin/env node
/**
 * Probe pin polarity at boot (#69), and Configuration's M558 keeping the probe's
 * settings (#133).
 *
 * Configuration's "Invert pin (active low)" checkboxes send M558 at once and save
 * nxtTouchProbeInvert / nxtToolSetterInvert. At boot only the board pack's
 * touchprobe.g / toolsetter.g read them, and the pack's entry.g runs
 * 0:/sys/touchprobe.g / 0:/sys/toolsetter.g instead when that file exists.
 * The Scylla toolsetter.g used to hard-code C"PE_7", so the toolsetter setting
 * was lost at every restart.
 *
 * Checks:
 *   - ui/src/utils/nxtProbePolarity.ts self-test (where polarity comes from at boot).
 *   - Every board pack touchprobe.g / toolsetter.g: defaults to nxt-vars.g's value,
 *     reads the global when it exists, and has one M558 per polarity, identical
 *     apart from the "!", on the pinmap.json pin for that probe.
 *   - The pack entry.g runs 0:/sys/<file> when it exists, else the pack's file
 *     (the Configuration note relies on that order).
 *   - Configuration lists 0:/sys and shows the note for both probes.
 *   - ui/src/utils/nxtProbeM558.ts self-test: M558 with a pin builds a new probe
 *     with RRF's defaults, so Configuration's M558 carries the probe's other
 *     settings from the object model and a G31 follows (#133).
 *   - Configuration builds its pin commands with buildProbePinCommands and sends
 *     each one; no other UI code writes an M558 line.
 *
 * Usage (from repo root):
 *   node dist/check-probe-pin-polarity.mjs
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

/** The else at the same indent right after the block opened by lines[idx], or -1. */
function elseOf(lines, idx) {
	const j = idx + 1 + block(lines, idx).length;
	return j < lines.length && lines[j].indent === lines[idx].indent && lines[j].code === "else" ? j : -1;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** pinmap "E.7" → RRF "PE_7"; names already in RRF form are kept. */
function rrfPin(pin) {
	const m = /^([A-K])\.(\d+)$/i.exec(String(pin).trim());
	return m ? `P${m[1].toUpperCase()}_${m[2]}` : String(pin).trim();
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

// --- Boot-source logic, and the pin commands Configuration sends (TS self-tests) ---
runSelfTest("ui/src/utils/nxtProbePolarity.ts", "runNxtProbePolaritySelfTest");
runSelfTest("ui/src/utils/nxtProbeM558.ts", "runNxtProbeM558SelfTest");

// --- nxt-vars.g defaults ---
const ROLES = [
	{ file: "touchprobe.g", key: "nxtTouchProbeInvert", idKey: "nxtTouchProbeID" },
	{ file: "toolsetter.g", key: "nxtToolSetterInvert", idKey: "nxtToolSetterID" },
];
{
	const text = read("macros/system/nxt-vars.g") ?? "";
	for (const role of ROLES) {
		const inv = new RegExp(`^global\\s+${role.key}\\s*=\\s*(true|false)\\b`, "m").exec(text);
		const id = new RegExp(`^global\\s+${role.idKey}\\s*=\\s*(\\d+)\\b`, "m").exec(text);
		if (!inv || !id) {
			failures.push(`macros/system/nxt-vars.g: must declare ${role.key} (true/false) and ${role.idKey}`);
			continue;
		}
		role.dflt = inv[1];
		role.idx = Number(id[1]);
	}
}

// --- Board packs ---
const boardRoot = "macros/nxt-config/board";
let packFiles = 0;
for (const board of fs.readdirSync(path.join(ROOT, boardRoot))) {
	const boardDir = path.join(boardRoot, board);
	if (!fs.statSync(path.join(ROOT, boardDir)).isDirectory()) continue;
	let pinmap = null;
	if (fs.existsSync(path.join(ROOT, boardDir, "pinmap.json"))) {
		pinmap = JSON.parse(fs.readFileSync(path.join(ROOT, boardDir, "pinmap.json"), "utf8"));
	}
	const dirs = [boardDir, ...fs.readdirSync(path.join(ROOT, boardDir)).map((d) => path.join(boardDir, d))].filter(
		(d) => fs.statSync(path.join(ROOT, d)).isDirectory()
	);
	for (const dir of dirs) {
		const entryRel = path.join(dir, "entry.g");
		const entry = fs.existsSync(path.join(ROOT, entryRel)) ? codeLines(read(entryRel)) : null;
		for (const role of ROLES) {
			const rel = path.join(dir, role.file);
			if (!fs.existsSync(path.join(ROOT, rel)) || role.dflt == null) continue;
			packFiles++;
			const lines = codeLines(read(rel));

			// var <v> = <nxt-vars default>, then set from the global when it exists
			const decl = lines.find((l) => l.indent === 0 && /^var\s+\w+\s*=\s*(true|false)$/.test(l.code));
			const v = decl ? /^var\s+(\w+)/.exec(decl.code)[1] : null;
			if (!decl || !decl.code.endsWith(role.dflt)) {
				failures.push(`${rel}: must start from "var <name> = ${role.dflt}" (nxt-vars.g's ${role.key})`);
				continue;
			}
			const ex = lines.findIndex((l) => l.indent === 0 && l.code === `if { exists(global.${role.key}) }`);
			const setRe = new RegExp(`^set\\s+var\\.${v}\\s*=\\s*\\{\\s*global\\.${role.key}\\s*\\}$`);
			if (ex < 0 || !block(lines, ex).some((l) => setRe.test(l.code))) {
				failures.push(`${rel}: must set var.${v} from global.${role.key} when it exists`);
			}

			// if { var.<v> } → C"!PIN", else → C"PIN"; no other M558
			const m558 = lines.filter((l) => /^M558\b/.test(l.code));
			const br = lines.findIndex((l) => l.indent === 0 && l.code === `if { var.${v} }`);
			const el = br < 0 ? -1 : elseOf(lines, br);
			const inv = br < 0 ? [] : block(lines, br).filter((l) => /^M558\b/.test(l.code));
			const plain = el < 0 ? [] : block(lines, el).filter((l) => /^M558\b/.test(l.code));
			if (m558.length !== 2 || inv.length !== 1 || plain.length !== 1) {
				failures.push(`${rel}: must have one M558 under "if { var.${v} }" and one under its else, and no other`);
				continue;
			}
			const pinOf = (l) => /\bC"(!?)([^"]+)"/.exec(l.code);
			const pi = pinOf(inv[0]);
			const pp = pinOf(plain[0]);
			if (!pi || pi[1] !== "!" || !pp || pp[1] !== "") {
				failures.push(`${rel}:${inv[0].n} the "if { var.${v} }" M558 must use C"!<pin>" and the else C"<pin>"`);
				continue;
			}
			if (inv[0].code.replace('C"!', 'C"') !== plain[0].code) {
				failures.push(`${rel}:${inv[0].n} the two M558 lines must match apart from the "!"`);
			}
			if (!new RegExp(`^M558\\s+K${role.idx}\\b`).test(plain[0].code)) {
				failures.push(`${rel}:${plain[0].n} must configure K${role.idx} (nxt-vars.g's ${role.idKey})`);
			}
			if (pinmap) {
				const hit = [...(pinmap.assigned ?? []), ...(pinmap.free ?? [])].find(
					(p) => p.kind === "probe" && p.probeIndex === role.idx
				);
				if (!hit || rrfPin(hit.pin) !== pp[2]) {
					failures.push(
						`${rel}: pin ${pp[2]} must match pinmap.json's probeIndex ${role.idx} (${hit ? hit.pin : "none"}); Configuration sends M558 on that pin`
					);
				}
			}

			// entry.g: 0:/sys/<file> when it exists, else the pack's file
			if (entry) {
				const packPath = path.relative("macros", rel).split(path.sep).join("/");
				const i = entry.findIndex((l) => l.code === `if { fileexists("0:/sys/${role.file}") }`);
				const e = i < 0 ? -1 : elseOf(entry, i);
				if (
					i < 0 ||
					e < 0 ||
					!block(entry, i).some((l) => l.code === `M98 P"${role.file}"`) ||
					!block(entry, e).some((l) => l.code === `M98 P"${packPath}"`)
				) {
					failures.push(`${entryRel}: must run 0:/sys/${role.file} when it exists, else ${packPath}`);
				}
			}
		}
	}
}
if (packFiles === 0) failures.push(`${boardRoot}: no board pack touchprobe.g / toolsetter.g found`);

// --- Configuration panel ---
{
	const cfg = "ui/src/components/panels/ConfigurationPanel.vue";
	const text = read(cfg);
	if (text != null) {
		if (!/listDwcDirectory\('0:\/sys'\)/.test(text)) {
			failures.push(`${cfg}: runBoardStateChecks must list 0:/sys for the probe override files`);
		}
		for (const role of ["touch", "toolsetter"]) {
			if (!new RegExp(`probePolarityBootSource\\(\\{\\s*role: '${role}'`).test(text)) {
				failures.push(`${cfg}: must work out the ${role} probe's boot polarity source with probePolarityBootSource`);
			}
		}
		for (const ref of ["touchProbePolarityNote", "toolSetterPolarityNote"]) {
			if (!new RegExp(`v-if="${ref}"`).test(text)) {
				failures.push(`${cfg}: must show ${ref} under its Invert pin checkbox`);
			}
		}

		// #133: the pin change sends every command buildProbePinCommands returns.
		const start = text.indexOf("async applyProbePinPolarity(");
		const end = start < 0 ? -1 : text.indexOf("\n    async ", start + 1);
		const body = start < 0 ? "" : text.slice(start, end < 0 ? undefined : end);
		if (!/buildProbePinCommands\(\{[\s\S]*probe: getProbeByIndex\(/.test(body)) {
			failures.push(`${cfg}: applyProbePinPolarity must build its commands with buildProbePinCommands from the probe's object-model entry`);
		}
		if (!/for \(const cmd of built\.commands\)[\s\S]*await this\.sendCode\(cmd\)/.test(body)) {
			failures.push(`${cfg}: applyProbePinPolarity must send each of built.commands`);
		}
	}
}

// #133: only nxtProbeM558.ts writes M558 lines in the UI (a bare one resets the probe's settings).
{
	const uiRoot = path.join(ROOT, "ui/src");
	const walk = (dir) =>
		fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(ts|vue)$/.test(e.name) ? [path.join(dir, e.name)] : []
		);
	for (const abs of walk(uiRoot)) {
		const rel = path.relative(ROOT, abs).split(path.sep).join("/");
		if (rel === "ui/src/utils/nxtProbeM558.ts") continue;
		fs.readFileSync(abs, "utf8")
			.split(/\r?\n/)
			.forEach((line, i) => {
				if (/[`'"]M558 K/.test(line)) {
					failures.push(`${rel}:${i + 1}: writes an M558 line; build it with buildProbePinCommands (nxtProbeM558.ts)`);
				}
			});
	}
}

if (failures.length) {
	console.error("check-probe-pin-polarity: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log(`check-probe-pin-polarity: ok (${packFiles} pack files)`);
