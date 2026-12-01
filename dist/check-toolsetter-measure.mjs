#!/usr/bin/env node
/**
 * Regression check for measuring a tool on the toolsetter (issue #74).
 *
 * 1. Mirrors the tool length offset maths shared by tpost and G37 and checks it against fixed
 *    cases: G37 must give the same offset as a tool change, whatever offset the tool had before.
 * 2. Asserts on the text of tpost.g, G37.g and nxt-ts-measure.g so the macros keep to that maths,
 *    and so G37 only reaches the setter through nxt-ts-measure.g, which goes to Z max before XY.
 *
 * Usage (from repo root):
 *   node dist/check-toolsetter-measure.mjs [macro-root]
 *
 * The optional directory holds probing/, tooling/ … as in macros/ (default macros).
 *
 * Exit 0 = pass, 1 = failures.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "..", "macros");
const TAG = "check-toolsetter-measure";
const EPS = 1e-9;

/** G6512's Z result is the hit plus the tool's length offset (nxt-wcs-z-from-hit.g). */
function g6512Z(zHit, l1) {
	return zHit + l1;
}

/** Mirror of nxt-ts-measure.g: the machine Z where the tool triggers the setter. */
function tsMeasure(zHit, l1) {
	return g6512Z(zHit, l1) - l1;
}

/** Mirror of tpost.g: zero the incoming offset, measure, offset = 0 − (Z_act − datum). */
function tpostOffset(zHit, datum) {
	const l1 = 0;
	const newToolMeasurement = tsMeasure(zHit, l1);
	const lengthDiff = newToolMeasurement - datum;
	return 0 - lengthDiff;
}

/** Mirror of G37.g: keep the tool's offset while measuring, then set 0 − (Z_act − datum). */
function g37Offset(zHit, datum, l1Before) {
	const zAct = tsMeasure(zHit, l1Before);
	return 0 - (zAct - datum);
}

function assertClose(failures, label, actual, expected) {
	if (Math.abs(actual - expected) > EPS) failures.push(`${label}: got ${actual}, expected ${expected}`);
}

function checkMaths(failures) {
	// Bench Miley: the mill datum is -54.83. A longer tool triggers higher and gets a negative offset.
	const datum = -54.83;
	const tools = [
		{ name: "datum-length tool", zHit: -54.83, offset: 0 },
		{ name: "tool 13.98 mm longer", zHit: -40.85, offset: -13.98 },
		{ name: "tool 5.17 mm shorter", zHit: -60, offset: 5.17 },
	];
	for (const t of tools) {
		assertClose(failures, `${t.name}: tpost`, tpostOffset(t.zHit, datum), t.offset);
		for (const l1Before of [0, t.offset, 3.2, -7.5]) {
			assertClose(failures, `${t.name}: G37 with offset ${l1Before} before`, g37Offset(t.zHit, datum, l1Before), t.offset);
		}
		// Running G37 again changes nothing
		const once = g37Offset(t.zHit, datum, 0);
		assertClose(failures, `${t.name}: G37 twice`, g37Offset(t.zHit, datum, once), once);
	}
}

/** Exact (trimmed) lines and how often each must appear. Returns the file's trimmed lines. */
function checkPinned(failures, rel, pins) {
	const file = path.join(ROOT, rel);
	if (!fs.existsSync(file)) {
		failures.push(`${rel}: missing`);
		return [];
	}
	const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.trim());
	for (const [want, count] of pins) {
		const got = lines.filter((l) => l === want).length;
		if (got !== count) failures.push(`${rel}: expected ${count}× \`${want}\`, found ${got}`);
	}
	return lines;
}

const isMotion = (l) => /^(G53\s+)?(G0|G1|G38\.\d|G6512)\b/.test(l);

function checkMacros(failures) {
	const measure = checkPinned(failures, "tooling/nxt-ts-measure.g", [
		["set global.nxtLastProbeResult = null", 1],
		["var tsL1 = { tools[state.currentTool].offsets[2] }", 1],
		["var zAct = { global.nxtLastProbeResult - var.tsL1 }", 1],
		["set var.zAct = { global.nxtLastProbeResult - var.tsL1 }", 1],
		['M98 P"nxt-ts-large-tool.g" X{var.tsX} Y{var.tsY} Z{var.zAct} F{var.tsFineSpeed}', 1],
		["set global.nxtLastProbeResult = { var.zAct }", 1],
	]);
	// Z max first, then over the pad: the tool never moves sideways below Z max (#74)
	const motion = measure.filter(isMotion);
	if (motion[0] !== "G53 G0 Z{move.axes[2].max}" || motion[1] !== "G53 G0 X{var.tsX} Y{var.tsY}") {
		failures.push(`tooling/nxt-ts-measure.g: first moves must be Z max, then the pad XY; found ${JSON.stringify(motion.slice(0, 2))}`);
	}

	const g37 = checkPinned(failures, "probing/G37.g", [
		['M98 P"nxt-ts-measure.g"', 1],
		["var zAct = { global.nxtLastProbeResult }", 1],
		["var newOffset = { 0 - (var.zAct - var.datumZ) }", 1],
		["G10 L1 P{state.currentTool} Z{var.newOffset}", 1],
	]);
	// G37 moves only through G27 (spindle stop, Z max) and nxt-ts-measure.g
	const own = g37.filter((l) => !l.startsWith(";") && isMotion(l));
	if (own.length) failures.push(`probing/G37.g: moves of its own: ${JSON.stringify(own)}`);
	const park = g37.indexOf("G27 Z1");
	const call = g37.indexOf('M98 P"nxt-ts-measure.g"');
	if (park < 0 || park > call) failures.push("probing/G37.g: G27 Z1 (spindle stop, Z max) must come before nxt-ts-measure.g");
	if (!g37.some((l) => l.startsWith("if") && l.includes("state.currentTool == global.nxtProbeToolID"))) {
		failures.push("probing/G37.g: must refuse the touch probe (its datum comes from G6511)");
	}

	const tpost = checkPinned(failures, "tooling/tpost.g", [
		['M98 P"nxt-ts-measure.g"', 1],
		["var newToolMeasurement = { global.nxtLastProbeResult }", 1],
		["var lengthDiff = { var.newToolMeasurement - var.nxtVirt }", 1],
		["var newOffset = { 0 - var.lengthDiff }", 1],
	]);
	const touches = tpost.filter((l) => l.startsWith("G6512"));
	if (touches.length) failures.push(`tooling/tpost.g: toolsetter touches outside nxt-ts-measure.g: ${touches.length}`);
}

function main() {
	const failures = [];
	checkMaths(failures);
	checkMacros(failures);
	if (failures.length) {
		console.error(`${TAG}: ${failures.length} failure(s)\n  ${failures.join("\n  ")}`);
		process.exit(1);
	}
	console.log(`${TAG}: ok`);
}

main();
