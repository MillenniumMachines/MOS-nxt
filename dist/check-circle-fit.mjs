#!/usr/bin/env node
/**
 * G6500 / G6501 circle fit: the centre must not depend on the start position (#75).
 *
 * G6513 compensates each touch for the effective tip radius (tip radius minus
 * deflection, per axis) along its approach line. G6500/G6501 approach along
 * rays from the jog start, so unless the start is the centre the approach isn't
 * along the radius, the compensated points miss the circle, and the centre and
 * diameter shift with the start position.
 *
 * Now G6500/G6501 ask G6513 for the raw touches (C0) and run
 * nxt-probe-circle-fit.g: circumcentre of the raw touches (the ball centres lie
 * on a circle concentric with the feature), then the effective radius along
 * each touch's radius from that centre (outward for a bore, inward for a boss),
 * and the circumcentre again; three passes, because the centre only moves when
 * X and Y deflection differ.
 *
 * The check models touches on a bore / boss (nxt's effective-radius model:
 * sqrt((trX nx)^2 + (trY ny)^2) along the surface normal), runs a JS copy of the
 * old and new maths from off-centre starts, and pins the macro lines the copy
 * relies on.
 *
 * Three touches always lie on one circle, so their radii from its centre can't
 * disagree. G6500/G6501 used to abort when they did (never); now they compare the
 * fitted diameter with D, which catches a wrong D or a touch on something else.
 *
 * The fit and G6513 read the deflection from the probe's tool-table row, every other cycle (G6512)
 * from nxtProbeDeflection. A deflection calibrated with the probe loaded never reached the row: a
 * 10 mm pin read 0.13 mm small until a restart (bench, 2026-12-17). So G6513 refreshes the row
 * before using it, and M4000 K1 has to update the loaded probe's row instead of leaving it alone.
 *
 * Usage (from repo root):
 *   node dist/check-circle-fit.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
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

/** Code lines without comments, whitespace collapsed. */
function codeLines(text) {
	return text
		.split(/\r?\n/)
		.map((raw) => raw.split(";")[0].trim().replace(/\s+/g, " "))
		.filter((c) => c.length > 0);
}

function pin(rel, lines, want) {
	for (const w of want) {
		if (!lines.includes(w)) failures.push(`${rel}: missing "${w}"`);
	}
}

// --- Maths (copies of the macros) ---

const rEff = (trX, trY, nx, ny) => Math.sqrt(trX * nx * trX * nx + trY * ny * trY * ny);

function circumcentre(x, y) {
	const ax = x[1] - x[0];
	const ay = y[1] - y[0];
	const bx = x[2] - x[0];
	const by = y[2] - y[0];
	const d = 2 * (ax * by - ay * bx);
	if (Math.abs(d) < 1e-7) throw new Error("degenerate");
	const ma = ax * ax + ay * ay;
	const mb = bx * bx + by * by;
	return [x[0] + (by * ma - ay * mb) / d, y[0] + (ax * mb - bx * ma) / d];
}

/** nxt-probe-circle-fit.g. s = 1 bore, -1 boss. */
function fitNew(px, py, s, trX, trY) {
	const qx = [...px];
	const qy = [...py];
	let c = [0, 0];
	for (let pass = 0; pass < 3; pass++) {
		c = circumcentre(qx, qy);
		if (pass < 2) {
			for (let i = 0; i < 3; i++) {
				let nx = px[i] - c[0];
				let ny = py[i] - c[1];
				const len = Math.sqrt(nx * nx + ny * ny);
				nx /= len;
				ny /= len;
				const r = rEff(trX, trY, nx, ny);
				qx[i] = px[i] + s * r * nx;
				qy[i] = py[i] + s * r * ny;
			}
		}
	}
	return { cx: c[0], cy: c[1], dia: 2 * Math.hypot(qx[0] - c[0], qy[0] - c[1]) };
}

/** G6500 / G6501: the fitted diameter has to be within 25% of D. */
const diameterOk = (dia, D) => !(Math.abs(dia - D) > D * 0.25);

/** Before: G6513 single-point surfaces, compensation along the approach, then the circumcentre. */
function fitOld(px, py, approach, trX, trY) {
	const qx = [];
	const qy = [];
	for (let i = 0; i < 3; i++) {
		const [ax, ay] = approach[i];
		const r = rEff(trX, trY, ax, ay); // normal = −approach for a single-point surface; |dot| = 1
		qx.push(px[i] + r * ax);
		qy.push(py[i] + r * ay);
	}
	const c = circumcentre(qx, qy);
	const radii = [0, 1, 2].map((i) => Math.hypot(qx[i] - c[0], qy[i] - c[1]));
	return { cx: c[0], cy: c[1], dia: (2 * (radii[0] + radii[1] + radii[2])) / 3 };
}

/**
 * Ball-centre positions at trigger, as G6500 (bore, from the start outward) or G6501
 * (boss, from outside the jogged centre inward) would record them.
 */
function touches({ bore, C, R, start, trX, trY, clearance = 5 }) {
	const px = [];
	const py = [];
	const approach = [];
	for (let i = 0; i < 3; i++) {
		const th = (i * 2 * Math.PI) / 3;
		const dir = bore ? [Math.cos(th), Math.sin(th)] : [-Math.cos(th), -Math.sin(th)];
		const from = bore ? start : [start[0] + (R + clearance) * Math.cos(th), start[1] + (R + clearance) * Math.sin(th)];
		/** Signed gap between the ball and the wall along the ray. */
		const gap = (t) => {
			const x = from[0] + t * dir[0];
			const y = from[1] + t * dir[1];
			const dx = x - C[0];
			const dy = y - C[1];
			const d = Math.hypot(dx, dy);
			const r = rEff(trX, trY, dx / d, dy / d);
			return bore ? R - r - d : d - (R + r);
		};
		let lo = 0.001; // not 0: a start at the centre has no radius direction
		let hi = bore ? R + 5 : clearance + R / 2; // bore: past the wall; boss: inside it
		if (!(gap(lo) > 0 && gap(hi) < 0)) throw new Error("model: no touch on the ray");
		for (let k = 0; k < 200; k++) {
			const mid = (lo + hi) / 2;
			if (gap(mid) > 0) lo = mid;
			else hi = mid;
		}
		px.push(from[0] + lo * dir[0]);
		py.push(from[1] + lo * dir[1]);
		approach.push(dir);
	}
	return { px, py, approach };
}

// --- Model runs ---
{
	const C = [150.123, 80.456];
	const deflections = [
		{ name: "isotropic", trX: 0.469, trY: 0.469 },
		{ name: "#75 bench (X 0.031, Y 0.221)", trX: 0.5 - 0.031, trY: 0.5 - 0.221 },
	];
	let worstNew = 0;
	let worstNewDia = 0;
	let oldAt1mm = 0;
	for (const bore of [true, false]) {
		const R = bore ? 8.76 / 2 : 25;
		for (const { name, trX, trY } of deflections) {
			for (const off of [0, 0.5, 1, 2]) {
				for (let k = 0; k < 8; k++) {
					const a = (k * Math.PI) / 4 + 0.3;
					const start = [C[0] + off * Math.cos(a), C[1] + off * Math.sin(a)];
					const t = touches({ bore, C, R, start, trX, trY });
					const n = fitNew(t.px, t.py, bore ? 1 : -1, trX, trY);
					const e = Math.hypot(n.cx - C[0], n.cy - C[1]);
					const ed = Math.abs(n.dia - 2 * R);
					worstNew = Math.max(worstNew, e);
					worstNewDia = Math.max(worstNewDia, ed);
					// The diameter check passes with the right D, aborts on one 50% off, allows 20%.
					const D = 2 * R;
					if (!diameterOk(n.dia, D)) failures.push(`model: ${bore ? "bore" : "boss"} aborts with the right D`);
					if (!diameterOk(n.dia, D * 1.2)) failures.push(`model: ${bore ? "bore" : "boss"} aborts with D 20% over`);
					if (diameterOk(n.dia, D * 1.5) || diameterOk(n.dia, D / 1.5)) failures.push(`model: ${bore ? "bore" : "boss"} doesn't abort with D 50% off`);
					if (e > 0.0005 || ed > 0.001) {
						failures.push(
							`model: ${bore ? "bore" : "boss"}, ${name}, start ${off} mm off: centre ${(e * 1000).toFixed(2)} µm, diameter ${(ed * 1000).toFixed(2)} µm off`
						);
					}
					if (bore && off === 1 && trX !== trY) {
						const o = fitOld(t.px, t.py, t.approach, trX, trY);
						oldAt1mm = Math.max(oldAt1mm, Math.hypot(o.cx - C[0], o.cy - C[1]));
					}
				}
			}
		}
	}
	// The model has to show the bug, or it proves nothing about the fix.
	if (oldAt1mm < 0.005) failures.push(`model: the old maths should be > 5 µm off from 1 mm (got ${(oldAt1mm * 1000).toFixed(2)} µm)`);
	if (process.env.NXT_CHECK_VERBOSE) {
		console.log(`old centre error from 1 mm off: ${(oldAt1mm * 1000).toFixed(1)} µm; new worst: centre ${(worstNew * 1e6).toFixed(1)} nm, diameter ${(worstNewDia * 1e6).toFixed(1)} nm`);
	}
}

// --- Macro pins ---
{
	const rel = "macros/probing/nxt-probe-circle-fit.g";
	const text = read(rel);
	if (text != null) {
		pin(rel, codeLines(text), [
			"var trX = { global.nxtTT[state.currentTool][0] - global.nxtTT[state.currentTool][1][0] }",
			"var trY = { global.nxtTT[state.currentTool][0] - global.nxtTT[state.currentTool][1][1] }",
			"set var.qx[iterations] = { param.X[iterations] }",
			"set var.qy[iterations] = { param.Y[iterations] }",
			"while { iterations < 3 }",
			"var ax = { var.qx[1] - var.qx[0] }",
			"var ay = { var.qy[1] - var.qy[0] }",
			"var bx = { var.qx[2] - var.qx[0] }",
			"var by = { var.qy[2] - var.qy[0] }",
			"var d = { 2 * (var.ax * var.by - var.ay * var.bx) }",
			"var ma = { var.ax * var.ax + var.ay * var.ay }",
			"var mb = { var.bx * var.bx + var.by * var.by }",
			"set var.cx = { var.qx[0] + (var.by * var.ma - var.ay * var.mb) / var.d }",
			"set var.cy = { var.qy[0] + (var.ax * var.mb - var.bx * var.ma) / var.d }",
			"if { var.pass < 2 }",
			"var nx = { param.X[iterations] - var.cx }",
			"var ny = { param.Y[iterations] - var.cy }",
			"var len = { sqrt(var.nx * var.nx + var.ny * var.ny) }",
			"var rEff = { sqrt(var.trX * var.nx * var.trX * var.nx + var.trY * var.ny * var.trY * var.ny) / var.len }",
			"set var.qx[iterations] = { param.X[iterations] + param.S * var.rEff * var.nx / var.len }",
			"set var.qy[iterations] = { param.Y[iterations] + param.S * var.rEff * var.ny / var.len }",
			"var dia = { 2 * sqrt((var.qx[0] - var.cx) * (var.qx[0] - var.cx) + (var.qy[0] - var.cy) * (var.qy[0] - var.cy)) }",
			"set global.nxtCircleFit = { var.cx, var.cy, var.dia }",
		]);
		if (/rMax|rMin|rSpread/.test(codeLines(text).join("\n"))) failures.push(`${rel}: no radius spread: three touches are always equidistant from their circumcentre`);
		if (!/var pass = \{ iterations \}/.test(text)) failures.push(`${rel}: the pass loop must keep its index in var.pass`);
	}
}
{
	const rel = "macros/probing/G6513.g";
	const text = read(rel);
	if (text != null) {
		pin(rel, codeLines(text), [
			"var compensate = { !exists(param.C) || param.C != 0 }",
			"while { var.compensate && iterations < #var.pSfc }",
		]);
	}
}

/** Code lines with their indent; comments and blank lines dropped. */
function indentedLines(text) {
	return text
		.split(/\r?\n/)
		.map((raw) => raw.split(";")[0].replace(/\s+$/, ""))
		.filter((c) => c.trim().length > 0)
		.map((c) => ({ indent: c.length - c.trimStart().length, code: c.trim().replace(/\s+/g, " ") }));
}

/** The lines inside the block that lines[i] opens. */
function bodyOf(lines, i) {
	const out = [];
	for (let j = i + 1; j < lines.length && lines[j].indent > lines[i].indent; j++) out.push(lines[j]);
	return out;
}

// --- The probe's tool-table deflection is the calibrated one ---
{
	const rel = "macros/probing/G6513.g";
	const text = read(rel);
	if (text != null) {
		const lines = indentedLines(text);
		const g = lines.findIndex((l) => l.indent === 0 && l.code === "if { state.currentTool == global.nxtProbeToolID }");
		const use = lines.findIndex((l) => /nxtTT\[state\.currentTool\]\[1\]/.test(l.code));
		if (g < 0 || g > use || !bodyOf(lines, g).some((l) => l.code === 'M98 P"nxt-probe-tool-sync.g"')) {
			failures.push(`${rel}: must run nxt-probe-tool-sync.g for the probe before it reads the tool table's deflection`);
		}
	}
}
{
	const rel = "macros/system/nxt-probe-tool-sync.g";
	const text = read(rel);
	if (text != null) {
		pin(rel, codeLines(text), [
			"set var.deflX = global.nxtProbeDeflection[0]",
			"set var.deflY = global.nxtProbeDeflection[1]",
			'M4000 P{var.probeIdx} R{global.nxtProbeTipRadius} S"Touch Probe" X{var.deflX} Y{var.deflY} K1',
		]);
	}
}
{
	const rel = "macros/utilities/M4000.g";
	const text = read(rel);
	if (text != null) {
		const lines = indentedLines(text);
		const g = lines.findIndex((l) => l.code === "if { var.nxtActiveRedef && var.nxtNoPrompt }");
		const body = g < 0 ? [] : bodyOf(lines, g);
		const own = body.findIndex((l) => l.code === "if { var.nxtSameProbe }");
		const set = own < 0 ? [] : bodyOf(body, own).map((l) => l.code);
		const want = [
			"set global.nxtTT[param.P][0] = { param.R }",
			"set global.nxtTT[param.P][1][0] = { param.X }",
			"set global.nxtTT[param.P][1][1] = { param.Y }",
		];
		if (want.some((w) => !set.includes(w))) failures.push(`${rel}: K1 must update the loaded probe's radius and deflection`);
		if (set.some((c) => /^(M563|G10|T|M98)\b/.test(c))) failures.push(`${rel}: updating the loaded probe's row must not touch the RRF tool`);
		const last = body[body.length - 1];
		if (last?.code !== "M99" || last.indent !== body[0].indent) failures.push(`${rel}: a K1 or library write for the loaded tool must still end there`);
		pin(rel, codeLines(text), [
			"var nxtSameProbe = { var.nxtActiveRedef && exists(param.K) && param.K == 1 && global.nxtTT[param.P] != null }",
		]);
		const name = lines.findIndex((l) => l.indent === 0 && l.code === "if { var.nxtSameProbe }");
		if (name < 0 || name > g || bodyOf(lines, name)[0]?.code !== "set var.nxtSameProbe = { tools[param.P].name == param.S }") {
			failures.push(`${rel}: only a K1 write with the loaded probe's own name may update its row`);
		}
	}
}
for (const [rel, s, who] of [
	["macros/probing/G6500.g", "S1", "bore"],
	["macros/probing/G6501.g", "S-1", "boss"],
]) {
	const text = read(rel);
	if (text == null) continue;
	const lines = codeLines(text);
	const g6513 = lines.filter((l) => /^G6513\b/.test(l));
	if (g6513.length !== 1 || !/\sC0(\s|$)/.test(g6513[0])) failures.push(`${rel}: G6513 must be called with C0 (raw touches)`);
	pin(rel, lines, [
		`M98 P"nxt-probe-circle-fit.g" X{var.tx} Y{var.ty} ${s}`,
		"var calculatedCenterX = { global.nxtCircleFit[0] }",
		"var calculatedCenterY = { global.nxtCircleFit[1] }",
		"var avgDiameter = { global.nxtCircleFit[2] }",
		"var diaLimit = { param.D * 0.25 }",
		"if { abs(var.avgDiameter - param.D) > var.diaLimit }",
	]);
	const gate = lines.indexOf("if { abs(var.avgDiameter - param.D) > var.diaLimit }");
	if (gate >= 0 && !/^abort \{/.test(lines[gate + 1] ?? "")) failures.push(`${rel}: the diameter check must abort`);
	if (lines.some((l) => /nxtCircleFit\[3\]|rSpread/.test(l))) failures.push(`${rel}: the radius spread is always 0; compare the diameter with D instead`);
	if (lines.some((l) => /^var d = \{ 2 \* \(/.test(l))) failures.push(`${rel}: the ${who} centre must come from nxt-probe-circle-fit.g, not its own circumcentre`);
}

if (failures.length) {
	console.error("check-circle-fit: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-circle-fit: ok");
