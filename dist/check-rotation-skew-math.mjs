#!/usr/bin/env node
/**
 * Offline regression for workpiece XY skew / G68 rotation maths.
 * Mirrors G6506 / G6510 atan2 → deg, wrap to (−90, 90]; the G6502 / G6503 side-line fit,
 * whose macro lines are pinned below so the copy can't drift from the macros.
 *
 * Usage: node dist/check-rotation-skew-math.mjs [macro-dir]
 *
 * The optional directory holds the G6502.g / G6503.g to check (default macros/probing).
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MACRO_DIR = process.argv[2]
	? path.resolve(process.argv[2])
	: path.join(__dirname, "..", "macros", "probing");

function atan2Deg(dy, dx) {
	return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/** Fold edge/chord angle into (−90, 90] so reversed hit order does not yield ~±180°. */
function wrapSkewDeg(theta) {
	let t = theta;
	while (t > 90) t -= 180;
	while (t <= -90) t += 180;
	return t;
}

/**
 * Mirror of the G6502 (pocket) / G6503 (block) maths. A W×H rectangle centred on RECT_CENTRE and
 * rotated by deg is probed with n points per side, each touch moving along one machine axis.
 * A pocket's walls and a block's faces are the same four lines, so one model covers both.
 * Probe points sit symmetrically about the jog point (jx, jy), E in from the assumed corners.
 */
const RECT_CENTRE = { x: 12.5, y: -7.25 };
function rectFit(deg, n, jx, jy) {
	const t = (deg * Math.PI) / 180;
	const c = Math.cos(t);
	const s = Math.sin(t);
	const W = 100, H = 60, E = 10;
	const { x: px, y: py } = RECT_CENTRE;
	// X sides: (x − px)·c + (y − py)·s = ±W/2. Y sides: −(x − px)·s + (y − py)·c = ±H/2.
	const hitX = (y, side) => px + (side * W / 2 - (y - py) * s) / c;
	const hitY = (x, side) => py + (side * H / 2 + (x - px) * s) / c;
	// a = probe point along the side, from the jog point (xLow..xHigh, yLow..yHigh)
	const along = (half) => Array.from({ length: n }, (_, i) => -(half - E) + (i * 2 * (half - E)) / (n - 1));
	let sumAdX = 0, sumAaX = 0, sumAdY = 0, sumAaY = 0;
	let sumXp = 0, sumXn = 0, sumYp = 0, sumYm = 0, sumAlongY = 0, sumAlongX = 0;
	for (const a of along(H / 2)) {
		const xp = hitX(jy + a, 1), xn = hitX(jy + a, -1);
		sumAdX += a * (xp - jx) + a * (xn - jx);
		sumAaX += 2 * a * a;
		sumXp += xp;
		sumXn += xn;
		sumAlongY += jy + a;
	}
	for (const a of along(W / 2)) {
		const yp = hitY(jx + a, 1), ym = hitY(jx + a, -1);
		sumAdY += a * (yp - jy) + a * (ym - jy);
		sumAaY += 2 * a * a;
		sumYp += yp;
		sumYm += ym;
		sumAlongX += jx + a;
	}
	const theta = atan2Deg(sumAdY - sumAdX, sumAaX + sumAaY);
	const ct = Math.cos((theta * Math.PI) / 180);
	const st = Math.sin((theta * Math.PI) / 180);
	// Side means, as packed into nxtProbeHitXY H0..H3
	const xPx = sumXp / n, xPy = sumAlongY / n, xMx = sumXn / n, xMy = sumAlongY / n;
	const yPx = sumAlongX / n, yPy = sumYp / n, yMx = sumAlongX / n, yMy = sumYm / n;
	const vx = xPx - xMx, vy = xPy - xMy, wx = yPx - yMx, wy = yPy - yMy;
	const m1x = (xPx + xMx) / 2, m1y = (xPy + xMy) / 2, m2x = (yPx + yMx) / 2, m2y = (yPy + yMy) / 2;
	const midU = m1x * ct + m1y * st;
	const midN = m2y * ct - m2x * st;
	return {
		theta,
		chord: atan2Deg(vy, vx),
		cx: midU * ct - midN * st,
		cy: midU * st + midN * ct,
		width: vx * ct + vy * st,
		height: wy * ct - wx * st,
	};
}

/**
 * Macro lines rectFit relies on, each with how often it must appear (trimmed, exact).
 * Both G6502.g and G6503.g must carry every one.
 */
const RECT_FIT_LINES = [
	// Probe points symmetric about the jog point
	["var xLow = { var.centerX - var.halfW + var.edgeInset }", 1],
	["var xHigh = { var.centerX + var.halfW - var.edgeInset }", 1],
	["var yLow = { var.centerY - var.halfH + var.edgeInset }", 1],
	["var yHigh = { var.centerY + var.halfH - var.edgeInset }", 1],
	["var spanX = { var.xHigh - var.xLow }", 1],
	["var spanY = { var.yHigh - var.yLow }", 1],
	["var denom = { var.nPts - 1 }", 1],
	["set var.along = { var.xLow + var.fi * var.spanX / var.denom }", 1],
	["set var.along = { var.yLow + var.fi * var.spanY / var.denom }", 1],
	["set var.along = { var.xHigh - var.fi * var.spanX / var.denom }", 1],
	["set var.along = { var.yHigh - var.fi * var.spanY / var.denom }", 1],
	// Side sums
	["set var.sumXp = { var.sumXp + global.nxtLastProbeResult }", 1],
	["set var.sumXn = { var.sumXn + global.nxtLastProbeResult }", 1],
	["set var.sumYp = { var.sumYp + global.nxtLastProbeResult }", 1],
	["set var.sumYm = { var.sumYm + global.nxtLastProbeResult }", 1],
	["set var.sumXpAlongY = { var.sumXpAlongY + var.along }", 1],
	["set var.sumXnAlongY = { var.sumXnAlongY + var.along }", 1],
	["set var.sumYpAlongX = { var.sumYpAlongX + var.along }", 1],
	["set var.sumYmAlongX = { var.sumYmAlongX + var.along }", 1],
	// Skew fit: two X sides, two Y sides
	["set var.sumAdX = { var.sumAdX + (var.along - var.centerY) * (global.nxtLastProbeResult - var.centerX) }", 2],
	["set var.sumAaX = { var.sumAaX + (var.along - var.centerY) * (var.along - var.centerY) }", 2],
	["set var.sumAdY = { var.sumAdY + (var.along - var.centerX) * (global.nxtLastProbeResult - var.centerY) }", 2],
	["set var.sumAaY = { var.sumAaY + (var.along - var.centerX) * (var.along - var.centerX) }", 2],
	["var thetaDeg = { degrees(atan2(var.sumAdY - var.sumAdX, var.sumAaX + var.sumAaY)) }", 1],
	// Side means → nxtProbeHitXY H0..H3 → chords
	["var faceXp = { var.sumXp / var.nPts }", 1],
	["var faceXn = { var.sumXn / var.nPts }", 1],
	["var faceYp = { var.sumYp / var.nPts }", 1],
	["var faceYm = { var.sumYm / var.nPts }", 1],
	["var alongYp = { var.sumXpAlongY / var.nPts }", 1],
	["var alongYn = { var.sumXnAlongY / var.nPts }", 1],
	["var alongXp = { var.sumYpAlongX / var.nPts }", 1],
	["var alongXm = { var.sumYmAlongX / var.nPts }", 1],
	["set global.nxtProbeHitXY[0] = { var.faceXp }", 1],
	["set global.nxtProbeHitXY[1] = { var.alongYp }", 1],
	["set global.nxtProbeHitXY[2] = { var.faceXn }", 1],
	["set global.nxtProbeHitXY[3] = { var.alongYn }", 1],
	["set global.nxtProbeHitXY[4] = { var.alongXp }", 1],
	["set global.nxtProbeHitXY[5] = { var.faceYp }", 1],
	["set global.nxtProbeHitXY[6] = { var.alongXm }", 1],
	["set global.nxtProbeHitXY[7] = { var.faceYm }", 1],
	["var xPx = { global.nxtProbeHitXY[0] }", 1],
	["var xPy = { global.nxtProbeHitXY[1] }", 1],
	["var xMx = { global.nxtProbeHitXY[2] }", 1],
	["var xMy = { global.nxtProbeHitXY[3] }", 1],
	["var yPx = { global.nxtProbeHitXY[4] }", 1],
	["var yPy = { global.nxtProbeHitXY[5] }", 1],
	["var yMx = { global.nxtProbeHitXY[6] }", 1],
	["var yMy = { global.nxtProbeHitXY[7] }", 1],
	["var vx = { var.xPx - var.xMx }", 1],
	["var vy = { var.xPy - var.xMy }", 1],
	["var wx = { var.yPx - var.yMx }", 1],
	["var wy = { var.yPy - var.yMy }", 1],
	// Centre: where the X mid-line meets the Y mid-line
	["var m1x = { (var.xPx + var.xMx) / 2 }", 1],
	["var m1y = { (var.xPy + var.xMy) / 2 }", 1],
	["var m2x = { (var.yPx + var.yMx) / 2 }", 1],
	["var m2y = { (var.yPy + var.yMy) / 2 }", 1],
	["var cosT = { cos(var.thetaDeg * pi / 180) }", 1],
	["var sinT = { sin(var.thetaDeg * pi / 180) }", 1],
	["var midU = { var.m1x * var.cosT + var.m1y * var.sinT }", 1],
	["var midN = { var.m2y * var.cosT - var.m2x * var.sinT }", 1],
	["var solvedCx = { var.midU * var.cosT - var.midN * var.sinT }", 1],
	["var solvedCy = { var.midU * var.sinT + var.midN * var.cosT }", 1],
	["set global.nxtProbeResults[var.pSlot][0] = { var.solvedCx }", 1],
	["set global.nxtProbeResults[var.pSlot][1] = { var.solvedCy }", 1],
	["set global.nxtProbeResults[var.pSlot][#move.axes] = { var.thetaDeg }", 1],
	// Size square to the sides
	["var actualWidth = { var.vx * var.cosT + var.vy * var.sinT }", 1],
	["var actualHeight = { var.wy * var.cosT - var.wx * var.sinT }", 1],
];

/** Problems with one macro's copy of the rectFit lines; empty when it matches. */
function checkRectFitLines(file) {
	const lines = fs.readFileSync(path.join(MACRO_DIR, file), "utf8").split(/\r?\n/).map((l) => l.trim());
	const problems = [];
	for (const [want, count] of RECT_FIT_LINES) {
		const got = lines.filter((l) => l === want).length;
		if (got !== count) problems.push(`${file}: expected ${count}× \`${want}\`, found ${got}`);
	}
	// Both X sides are probed at the same Y, so the chord between them can't give the skew (#60, #88)
	if (lines.some((l) => !l.startsWith(";") && l.includes("atan2(var.vy, var.vx)"))) {
		problems.push(`${file}: skew still taken from the ±X chord, atan2(var.vy, var.vx)`);
	}
	return problems;
}

function assertClose(label, actual, expected, eps = 1e-9) {
	if (Math.abs(actual - expected) > eps) {
		throw new Error(`${label}: got ${actual}, expected ${expected}`);
	}
}

function main() {
	// G6506: edge A→B with small +dy, large +dx → small +θ (CCW from +X).
	// RRF ≥3.6.1 G68 R is anticlockwise — pass θ through unchanged.
	const edgeDx = 40;
	const edgeDy = 40 * Math.tan((2 * Math.PI) / 180); // ~2°
	const edgeTheta = atan2Deg(edgeDy, edgeDx);
	assertClose("G6506 ~+2°", edgeTheta, 2, 1e-6);

	// Reversed hit order → ~±178° before wrap → same line orientation (+2°) after wrap.
	const rev = atan2Deg(-edgeDy, -edgeDx);
	assertClose("reversed raw near ±180", Math.abs(Math.abs(rev) - 178) < 3 ? 1 : 0, 1, 0);
	assertClose("reversed wrapped", wrapSkewDeg(rev), 2, 1e-6);

	const alpha = 3; // deg, part rotation for the G6510 cases
	const aRad = (alpha * Math.PI) / 180;

	// G6510 X face (A0): line runs along +Y, so skew is measured from +Y (−90°).
	// Issue #33: hits X 125.2750 → 125.3490 over 15 mm of Y reported 89.717° without it.
	const g6510X = (x0, y0, x1, y1) => wrapSkewDeg(atan2Deg(y1 - y0, x1 - x0) - 90);
	assertClose("G6510 X face #33", g6510X(125.275, 0, 125.349, 15), -atan2Deg(0.074, 15), 1e-9);
	// Part rotated +α CCW: X face direction (−sinα, cosα) → +α, same sign as Y face / G68 R.
	assertClose("G6510 X face +α", g6510X(0, 0, -20 * Math.sin(aRad), 20 * Math.cos(aRad)), alpha, 1e-6);
	assertClose("G6510 Y face +α", wrapSkewDeg(atan2Deg(20 * Math.sin(aRad), 20 * Math.cos(aRad))), alpha, 1e-6);

	// G6502 (#88) / G6503 (#60): both X sides are probed at the same Y, so the chord between the
	// side means is always level. Skew is the least-squares slope shared by the four sides' hits.
	for (const [deg, n, dx, dy] of [[3, 2, 0.7, -0.4], [-2, 3, -4, 2.5], [0.05, 5, 0, 0], [-5, 4, 3, 3]]) {
		const r = rectFit(deg, n, RECT_CENTRE.x + dx, RECT_CENTRE.y + dy);
		const label = `rect ${deg}° N=${n} jog off by (${dx}, ${dy})`;
		assertClose(`${label} skew`, r.theta, deg, 1e-9);
		assertClose(`${label} centre X`, r.cx, RECT_CENTRE.x, 1e-9);
		assertClose(`${label} centre Y`, r.cy, RECT_CENTRE.y, 1e-9);
		assertClose(`${label} width`, r.width, 100, 1e-9);
		assertClose(`${label} height`, r.height, 60, 1e-9);
		assertClose(`${label} side-mean chord stays level`, r.chord, 0, 0);
	}

	// Circular mean (M6522): 179° and −179° → ~±180, not ~0.
	const r1 = (179 * Math.PI) / 180;
	const r2 = (-179 * Math.PI) / 180;
	const mean = (Math.atan2((Math.sin(r1) + Math.sin(r2)) / 2, (Math.cos(r1) + Math.cos(r2)) / 2) * 180) / Math.PI;
	assertClose("circular mean near ±180", Math.abs(Math.abs(mean) - 180) < 1e-6 ? 180 : mean, 180, 1e-6);

	// Last: the macros must carry the lines rectFit mirrors.
	const problems = ["G6502.g", "G6503.g"].flatMap(checkRectFitLines);
	if (problems.length) throw new Error(`macro lines differ from the model:\n  ${problems.join("\n  ")}`);

	console.log("check-rotation-skew-math: ok");
}

try {
	main();
} catch (e) {
	console.error("check-rotation-skew-math:", e.message || e);
	process.exit(1);
}
