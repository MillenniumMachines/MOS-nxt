#!/usr/bin/env node
/**
 * nxt-corner-intersect.g: the corner must be right on a nearly square part (#199).
 *
 * The X face of a square part is vertical. Written as y = m * x + c its slope is huge, and
 * m * x + c subtracts two numbers around 1e6. RRF's expressions are 32-bit floats, so the
 * corner's Y came out up to tenths of a mm off, and worse the squarer the part was.
 *
 * Now each face is a line from its first touch, with a slope that is close to 0 on a square
 * part: X face x = x1 + kX * (y - y1), Y face y = y3 + kY * (x - x3).
 *
 * The check runs a JS copy of the old and new maths, rounded to 32 bits after every operation
 * as RRF does, on exact touches all over the table, and pins the macro lines it copies.
 *
 * Usage (from repo root): node dist/check-corner-intersect.mjs
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/utilities/nxt-corner-intersect.g";
const LIMIT = 0.0005; // mm; one 32-bit step at X 300 is 0.00003
const failures = [];

const f = Math.fround;
const add = (a, b) => f(a + b);
const sub = (a, b) => f(a - b);
const mul = (a, b) => f(a * b);
const div = (a, b) => f(a / b);

/** The macro's maths. p = nxtProbeHitXY; p0 == p1 on a face means one touch. */
function corner(p) {
	const [x1, y1, x2, y2, x3, y3, x4, y4] = p.map(f);
	const one = (a, b, c, d) => Math.abs(sub(c, a)) < 0.0005 && Math.abs(sub(d, b)) < 0.0005;
	const kX = one(x1, y1, x2, y2) ? 0 : div(sub(x2, x1), sub(y2, y1));
	const kY = one(x3, y3, x4, y4) ? 0 : div(sub(y4, y3), sub(x4, x3));
	const cornerDY = div(add(sub(y3, y1), mul(kY, sub(x1, x3))), sub(1, mul(kX, kY)));
	return [add(x1, mul(kX, cornerDY)), add(y1, cornerDY)];
}

/** Before #199: y = m * x + c for both faces (its general case). */
function oldCorner(p) {
	const [x1, y1, x2, y2, x3, y3, x4, y4] = p.map(f);
	const m1 = div(sub(y2, y1), sub(x2, x1));
	const m2 = div(sub(y4, y3), sub(x4, x3));
	const c1 = sub(y1, mul(m1, x1));
	const c2 = sub(y3, mul(m2, x3));
	const x = div(sub(c2, c1), sub(m1, m2));
	return [x, add(mul(m1, x), c1)];
}

/** Exact touches on a corner at cx, cy turned by deg: sx, sy = where the part lies from it. */
function touches(cx, cy, deg, sx, sy, onePtX, onePtY) {
	const t = Math.tan((deg * Math.PI) / 180);
	const onX = (d) => [cx - sy * d * t, cy + sy * d]; // X face: runs along Y
	const onY = (d) => [cx + sx * d, cy + sx * d * t]; // Y face: runs along X
	return [...onX(10), ...onX(onePtX ? 10 : 50), ...onY(10), ...onY(onePtY ? 10 : 90)];
}

// --- Maths ---
let worst = 0;
let worstAt = "";
let oldWorst = 0;
for (const deg of [0, 0.0005, 0.002, 0.01, 0.03, 0.1, 0.5, 2, 5]) {
	for (const sign of deg ? [1, -1] : [1]) {
		for (let cx = 21.137; cx < 300; cx += 17.391) {
			for (let cy = 13.719; cy < 200; cy += 23.173) {
				for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
					const p = touches(cx, cy, sign * deg, sx, sy);
					const [x, y] = corner(p);
					const err = Math.max(Math.abs(x - cx), Math.abs(y - cy));
					if (!(err <= worst)) {
						worst = err;
						worstAt = `${sign * deg}° at X${cx.toFixed(3)} Y${cy.toFixed(3)}`;
					}
					if (deg === 0.01) oldWorst = Math.max(oldWorst, Math.abs(oldCorner(p)[1] - cy));
				}
			}
		}
	}
}
if (!(worst < LIMIT)) failures.push(`maths: corner ${(worst * 1000).toFixed(2)} µm off (${worstAt}), limit ${LIMIT * 1000} µm`);
// The model has to show the bug, or it proves nothing about the fix.
if (!(oldWorst > 0.05)) failures.push(`model: the old maths should be > 50 µm off at 0.01° (got ${(oldWorst * 1000).toFixed(1)} µm)`);

// A face with one touch is taken as square to its axis
for (const [onePtX, onePtY] of [[true, false], [false, true]]) {
	const deg = 0.5;
	const p = touches(100, 80, deg, 1, 1, onePtX, onePtY);
	const t = Math.tan((deg * Math.PI) / 180);
	// 1-pt X face: its X everywhere, Y from the Y face there. 1-pt Y face: its Y everywhere, X from the X face there.
	const want = onePtX ? [p[0], 80 + (p[0] - 100) * t] : [100 - (p[5] - 80) * t, p[5]];
	const got = corner(p);
	if (Math.hypot(got[0] - want[0], got[1] - want[1]) > LIMIT) {
		failures.push(`maths: 1-pt ${onePtX ? "X" : "Y"} face gives ${got}, expected ${want}`);
	}
}

// --- Macro pins ---
const abs = path.join(ROOT, REL);
if (!fs.existsSync(abs)) {
	failures.push(`${REL}: file not found`);
} else {
	const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/).map((l) => l.split(";")[0].trim().replace(/\s+/g, " ")).filter(Boolean);
	const pins = [
		...["x1", "y1", "x2", "y2", "x3", "y3", "x4", "y4"].map((n, i) => `var ${n} = { global.nxtProbeHitXY[${i}] }`),
		"var xFace1pt = { abs(var.x2 - var.x1) < 0.0005 && abs(var.y2 - var.y1) < 0.0005 }",
		"var yFace1pt = { abs(var.x4 - var.x3) < 0.0005 && abs(var.y4 - var.y3) < 0.0005 }",
		"var kX = 0",
		"var kY = 0",
		"if { !var.xFace1pt }",
		"set var.kX = { (var.x2 - var.x1) / (var.y2 - var.y1) }",
		"if { !var.yFace1pt }",
		"set var.kY = { (var.y4 - var.y3) / (var.x4 - var.x3) }",
		"var cornerDY = { ((var.y3 - var.y1) + var.kY * (var.x1 - var.x3)) / (1 - var.kX * var.kY) }",
		"var xIntersect = { var.x1 + var.kX * var.cornerDY }",
		"var yIntersect = { var.y1 + var.cornerDY }",
		"set global.nxtFaceCornerX = { var.xIntersect }",
		"set global.nxtFaceCornerY = { var.yIntersect }",
	];
	for (const want of pins) if (!lines.includes(want)) failures.push(`${REL}: missing "${want}"`);
	for (const l of lines) {
		if (/^set var\.[xy]Intersect\b/.test(l)) failures.push(`${REL}: "${l}" changes the corner after it's worked out`);
	}
}

if (failures.length) {
	console.error("check-corner-intersect: FAIL");
	for (const m of failures) console.error(`  ${m}`);
	process.exit(1);
}
if (process.env.NXT_CHECK_VERBOSE) console.log(`worst ${(worst * 1e6).toFixed(0)} nm (${worstAt}); old maths at 0.01°: ${(oldWorst * 1000).toFixed(0)} µm`);
console.log("check-corner-intersect: ok");
