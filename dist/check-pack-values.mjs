#!/usr/bin/env node
/**
 * Board and machine packs match the RRF-Configs Scylla configs (#171).
 *
 * The Milo v1.5 (LDO kit), Milo V2.0 and Miley V2.0 machine packs, loaded on the
 * Scylla 24 V or 48 V board pack, should set the machine up as the RRF-Configs
 * zips for the same machine do, so the two install routes behave alike. The
 * values below are the RRF-Configs ones, with four choices made for #171:
 *   - Z standstill current 50% on V2.0 (RRF-Configs changes to match);
 *   - no idle-current drop on V2.0 (M906 I100), RRF's default 30% on v1.5;
 *   - run current 2800 mA everywhere, the 2.8 A rating of the BOM and LDO kit
 *     motors (RRF's M906 is the peak current); RRF-Configs' v1.5 3000 changes;
 *   - the touch probe keeps nxt's H2 F200:50 (RRF-Configs' example changes to match).
 *
 * Checks:
 *   - Following the load order (board motor-<v>/entry.g, then machine/<id>/entry.g;
 *     fourth axis off, no 0:/sys overrides), the last value each tracked setting
 *     gets: motor currents, standstill and idle (M906/M917/M84), segmentation
 *     (M669), travel (M208), steps (M92), directions (M569), speeds (M201/M203/M566).
 *   - Each homing file's fast first pass and slow second pass feeds.
 *   - No pack file sets an X, Y or Z run current above the BOM motors' 2.8 A
 *     (the board pack's default also covers v1.6 and custom).
 *   - The cabinet fan (board gpio.g) starts at 50%.
 *   - Board pack toolsetter.g / touchprobe.g M558 settings (pin aside).
 *   - Probe polarity defaults: nxt-vars.g and the Configuration draft
 *     (emptyConfigDraft, and snapshotConfigFromOm when the global is missing).
 *     check-probe-pin-polarity.mjs checks that the packs follow nxt-vars.g.
 *
 * Usage (from repo root):
 *   node dist/check-pack-values.mjs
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
const SYS = "macros"; // 0:/sys/<p> in the zip is macros/<p> here
const BOARD = "nxt-config/board/scylla1_0_h723";

const failures = [];

function read(rel) {
	const abs = path.join(ROOT, rel);
	if (!fs.existsSync(abs)) {
		failures.push(`${rel}: file not found`);
		return "";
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

// --- Expected values (RRF-Configs main, compared 2026-12-20) ---

const SPEEDS = {
	"24v": { M201: "X300 Y300 Z200", M203: "X4000 Y4000 Z2000", M566: "X500 Y500 Z200" },
	"48v": { M201: "X300 Y300 Z200", M203: "X8000 Y8000 Z2500", M566: "X500 Y500 Z200" },
};

const MACHINES = {
	"v1.5": {
		M906: "X2800 Y2800 Z2800 I30",
		M917: "X10 Y10 Z10",
		M84: "S30",
		M669: "K0 S10 T1",
		"M208 S1": "X0 Y0 Z-120",
		"M208 S0": "X335 Y208 Z0",
		M92: "X800 Y800 Z1600",
		M569: "P0 S1, P1 S1, P2 S0",
		homing: { "homex.g": 2500, "homey.g": 2500, "homez.g": 1800, "homeall.g": 2500 },
	},
	"v2.0-milo": {
		M906: "X2800 Y2800 Z2800 I100",
		M917: "X10 Y10 Z50",
		M84: "S30",
		M669: "K0 S10 T1",
		"M208 S1": "X0 Y0 Z-120",
		"M208 S0": "X348 Y210 Z0",
		M92: "X800 Y800 Z800",
		M569: "P0 S1, P1 S1, P2 S1",
		homing: { "homex.g": 1000, "homey.g": 1000, "homez.g": 1000, "homeall.g": 1000 },
	},
	"v2.0-miley": {
		M906: "X2800 Y2800 Z2800 I100",
		M917: "X10 Y10 Z50",
		M84: "S30",
		M669: "K0 S10 T1",
		"M208 S1": "X0 Y0 Z-120",
		"M208 S0": "X308 Y210 Z0",
		M92: "X800 Y800 Z800",
		M569: "P0 S1, P1 S1, P2 S1",
		homing: { "homex.g": 1000, "homey.g": 1000, "homez.g": 1000, "homeall.g": 1000 },
	},
};
const SLOW_PASS_FEED = 180;
const MAX_XYZ_CURRENT = 2800; // mA peak (RRF's M906): the 2.8 A NEMA 23 motors of the Milo BOMs and LDO kits
const FAN_START = "S0.5";
const PROBES = {
	// Toolsetter speeds stay nxt's F200:50, not RRF-Configs' F800:400, until tool
	// measurement has been checked at those (#171).
	"toolsetter.g": "K1 P8 H8 A3 S0.01 T2500 F200:50",
	"touchprobe.g": "K0 P5 H2 A10 S0.01 T1200 F200:50",
};
const POLARITY = { nxtToolSetterInvert: true, nxtTouchProbeInvert: false };

// --- Simulate the load order ---

/** Settings this check follows: code → key builder for one parameter. */
const TRACKED = {
	M906: (p) => `M906 ${p}`,
	M917: (p) => `M917 ${p}`,
	M84: (p) => `M84 ${p}`,
	M669: (p) => `M669 ${p}`,
	M92: (p) => `M92 ${p}`,
	M201: (p) => `M201 ${p}`,
	M203: (p) => `M203 ${p}`,
	M566: (p) => `M566 ${p}`,
};
/** RRF 3.7.1 start-up values for settings a pack may leave alone. */
const RRF_DEFAULTS = { "M906 I": "30", "M84 S": "30" };

/** M98 P"nxt-config/…" targets of an entry.g, in order (the A axis is skipped: fourth axis off). */
function packTargets(entryRel) {
	return codeLines(read(entryRel))
		.map((l) => /^M98\s+P"(nxt-config\/[^"]+)"$/.exec(l.code))
		.filter((m) => m && !m[1].endsWith("/axis-a.g"))
		.map((m) => path.join(SYS, m[1]));
}

function params(code) {
	return code
		.split(/\s+/)
		.slice(1)
		.map((t) => /^([A-Z])(-?[\d.]+)$/.exec(t))
		.filter(Boolean)
		.map((m) => ({ letter: m[1], value: m[2] }));
}

function simulate(files) {
	const state = { ...RRF_DEFAULTS };
	for (const rel of files) {
		for (const l of codeLines(read(rel))) {
			const code = l.code.split(/\s+/)[0];
			const isTracked = code in TRACKED || code === "M208" || code === "M569";
			if (!isTracked) continue;
			if (l.indent > 0) {
				failures.push(`${rel}:${l.n} ${code} inside a condition; this check can't follow it`);
				continue;
			}
			const ps = params(l.code);
			if (code === "M208") {
				const s = ps.find((p) => p.letter === "S")?.value ?? "0";
				for (const p of ps) if (p.letter !== "S") state[`M208 S${s} ${p.letter}`] = p.value;
			} else if (code === "M569") {
				const drive = ps.find((p) => p.letter === "P")?.value;
				const s = ps.find((p) => p.letter === "S")?.value;
				if (drive != null && s != null) state[`M569 P${drive} S`] = s;
			} else {
				for (const p of ps) state[TRACKED[code](p.letter)] = p.value;
			}
		}
	}
	return state;
}

/** "X300 Y300" → [["M201 X","300"], …]; M569's "P0 S1, P1 S1" → [["M569 P0 S","1"], …]. */
function expectedPairs(key, spec) {
	if (key === "M569") {
		return spec.split(",").map((s) => {
			const [p, v] = s.trim().split(/\s+/);
			return [`M569 ${p} S`, v.slice(1)];
		});
	}
	return spec.split(/\s+/).map((t) => [`${key} ${t[0]}`, t.slice(1)]);
}

for (const [machine, want] of Object.entries(MACHINES)) {
	for (const motor of Object.keys(SPEEDS)) {
		const files = [
			...packTargets(path.join(SYS, BOARD, `motor-${motor}`, "entry.g")),
			...packTargets(path.join(SYS, "nxt-config/machine", machine, "entry.g")),
		];
		const state = simulate(files);
		const specs = { ...SPEEDS[motor], ...want };
		delete specs.homing;
		for (const [key, spec] of Object.entries(specs)) {
			for (const [k, v] of expectedPairs(key, spec)) {
				if (state[k] == null || Number(state[k]) !== Number(v)) {
					failures.push(`${machine} on Scylla ${motor}: ${k}${v} expected, packs end with ${state[k] == null ? "none" : k + state[k]}`);
				}
			}
		}
	}

	// Homing: first G53 G1 H1 move is the fast pass, the last one the slow pass.
	for (const [file, feed] of Object.entries(want.homing)) {
		const rel = path.join(SYS, "nxt-config/machine", machine, file);
		const h1 = codeLines(read(rel)).filter((l) => /^G53\s+G1\s+H1\b/.test(l.code));
		const f = (l) => /\bF\{?\s*([\d.]+)\s*\}?/.exec(l.code)?.[1];
		if (h1.length < 2) {
			failures.push(`${rel}: expected a fast and a slow G53 G1 H1 pass`);
			continue;
		}
		if (Number(f(h1[0])) !== feed) failures.push(`${rel}:${h1[0].n} first pass F${feed} expected, found F${f(h1[0])}`);
		const last = h1[h1.length - 1];
		if (Number(f(last)) !== SLOW_PASS_FEED) failures.push(`${rel}:${last.n} slow pass F${SLOW_PASS_FEED} expected, found F${f(last)}`);
	}
}

// --- Run current never above the BOM motors' rating ---
{
	const walk = (rel) =>
		fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }).flatMap((e) =>
			e.isDirectory() ? walk(path.join(rel, e.name)) : e.name.endsWith(".g") ? [path.join(rel, e.name)] : []
		);
	for (const rel of walk(path.join(SYS, "nxt-config"))) {
		for (const l of codeLines(read(rel)).filter((x) => /^M906\b/.test(x.code))) {
			for (const p of params(l.code).filter((x) => "XYZ".includes(x.letter))) {
				if (Number(p.value) > MAX_XYZ_CURRENT) {
					failures.push(`${rel}:${l.n} M906 ${p.letter}${p.value} is above the BOM motors' ${MAX_XYZ_CURRENT} mA`);
				}
			}
		}
	}
}

// --- Cabinet fan ---
{
	const rel = path.join(SYS, BOARD, "gpio.g");
	const fans = codeLines(read(rel)).filter((l) => /^M106\b/.test(l.code));
	if (fans.length === 0) failures.push(`${rel}: no M106`);
	for (const l of fans) {
		if (!new RegExp(`\\s${FAN_START.replace(".", "\\.")}(\\s|$)`).test(l.code)) {
			failures.push(`${rel}:${l.n} fan must start at ${FAN_START} (50%, as RRF-Configs)`);
		}
	}
}

// --- Probe settings ---
for (const motor of Object.keys(SPEEDS)) {
	for (const [file, want] of Object.entries(PROBES)) {
		const rel = path.join(SYS, BOARD, `motor-${motor}`, file);
		const m558 = codeLines(read(rel)).filter((l) => /^M558\b/.test(l.code));
		if (m558.length === 0) failures.push(`${rel}: no M558`);
		for (const l of m558) {
			const got = l.code
				.split(/\s+/)
				.slice(1)
				.filter((t) => !/^C"/.test(t))
				.join(" ");
			if (got !== want) failures.push(`${rel}:${l.n} M558 ${want} expected (pin aside), found M558 ${got}`);
		}
	}
}

// --- Probe polarity defaults ---
{
	const rel = "macros/system/nxt-vars.g";
	const text = read(rel);
	for (const [key, want] of Object.entries(POLARITY)) {
		const m = new RegExp(`^global\\s+${key}\\s*=\\s*(true|false)\\b`, "m").exec(text);
		if (!m || m[1] !== String(want)) failures.push(`${rel}: global ${key} = ${want} expected, found ${m ? m[1] : "none"}`);
	}

	// Configuration's draft defaults, run under Node (type stripping, else tsx).
	const ts = path.join(ROOT, "ui/src/utils/nxtUserVarsPersistence.ts");
	const code = [
		`import { emptyConfigDraft, snapshotConfigFromOm } from ${JSON.stringify(ts)};`,
		`const want = ${JSON.stringify(POLARITY)};`,
		`const bad = [];`,
		`const e = emptyConfigDraft(); const s = snapshotConfigFromOm({ });`,
		`for (const [k, v] of Object.entries(want)) {`,
		`  if (e[k] !== v) bad.push("emptyConfigDraft()." + k + " = " + e[k]);`,
		`  if (s[k] !== v) bad.push("snapshotConfigFromOm() without the global: " + k + " = " + s[k]);`,
		`}`,
		`if (bad.length) { console.error("Error: " + bad.join("; ")); process.exit(1); }`,
	].join("\n");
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
		failures.push(`ui/src/utils/nxtUserVarsPersistence.ts: ${msg || "failed"} (expected ${JSON.stringify(POLARITY)})`);
	}
}

if (failures.length) {
	console.error("check-pack-values: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log(`check-pack-values: ok (${Object.keys(MACHINES).length} machines x ${Object.keys(SPEEDS).length} motor packs)`);
