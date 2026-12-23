#!/usr/bin/env node
/**
 * MillenniumOS settings import from a fresh SD card (#173).
 *
 * MillenniumOS's configuration wizard (G8000) writes mos-user-vars.g as "set global.mos* = ..."
 * lines only; the globals are declared by the plugin's mos-vars.g. After a fresh SD card or a
 * MillenniumOS uninstall, mos-user-vars.g is the only file left, and in RRF 3.7.1 a set on an
 * undeclared global throws, which aborts every file on that input (nxt-mos-import.g, nxt.g and
 * config.g) at every boot.
 *
 * Pinned in macros/system/nxt-mos-import.g (comments stripped):
 *   - M98 P"mos-user-vars.g" comes after M98 P"mos-vars.g", inside if { fileexists(...mos-user-vars.g) }.
 *   - Between the two, each global any wizard version writes is declared with mos-vars.g's
 *     default, under if { !exists(global.<key>) } (mos-vars.g declares them with "global", which
 *     throws if they already exist, so the declarations must come after it).
 *   - Every # on one of those globals is under if { exists(global.<key>[0]) }: # throws on null
 *     and on a number, and mosTPD is null when no deflection was measured (a number in
 *     0.1.0-rc1 to rc3).
 *   - String values are written in quotes. Inside an RRF string "" is one quote character, so the
 *     writer needs {"set global.x = """ ^ global.x ^ """"}. The old {"set global.x = "" ^ global.x ^ """}
 *     wrote the text   set global.x = " ^ global.x ^ "   (bench, 2026-12-20: nxtPlatformProfile).
 *
 * The key list is every "set global.mos*" that G8000.g echoes to mos-user-vars.g in any
 * MillenniumOS tag from v0.1.0-rc1 to v0.5.1; the defaults are v0.5.1's mos-vars.g.
 *
 * Usage (from repo root): node dist/check-mos-import-fresh-card.mjs [path/to/nxt-mos-import.g]
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rel = process.argv[2] || "macros/system/nxt-mos-import.g";
const failures = [];

const WIZARD_KEYS = {
	mosFeatTouchProbe: "false",
	mosFeatToolSetter: "false",
	mosFeatSpindleFeedback: "false",
	mosFeatCoolantControl: "false",
	mosEM: "false",
	mosTM: "true",
	mosSID: "null",
	mosSAS: "null",
	mosSDS: "null",
	mosSFCID: "null",
	mosSFSID: "null",
	mosCAID: "null",
	mosCMID: "null",
	mosCFID: "null",
	mosDTR: "null",
	mosPMBO: "null",
	mosTPID: "null",
	mosTPR: "null",
	mosTPRP: "null",
	mosTPD: "null",
	mosTSID: "null",
	mosTSP: "null",
	mosTSR: "null",
};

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

/** The lines that open the blocks enclosing lines[i], innermost first. */
function ancestors(lines, i) {
	const out = [];
	let indent = lines[i].indent;
	for (let j = i - 1; j >= 0 && indent > 0; j--) {
		if (lines[j].indent >= indent) continue;
		indent = lines[j].indent;
		out.push(lines[j]);
	}
	return out;
}

const abs = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
if (!fs.existsSync(abs)) {
	failures.push(`${rel} not found`);
} else {
	const lines = codeLines(fs.readFileSync(abs, "utf8"));
	const at = (i) => `${rel}:${lines[i].n}`;

	// mos-vars.g declares with "global": none of its runs may come after the declarations
	const varsAt = lines.findLastIndex((l) => l.code === 'M98 P"mos-vars.g"');
	const userAt = lines.findIndex((l) => l.code === 'M98 P"mos-user-vars.g"');
	if (varsAt < 0) failures.push(`${rel}: must run mos-vars.g when it exists`);
	if (userAt < 0) failures.push(`${rel}: must run mos-user-vars.g when it exists`);

	if (varsAt >= 0 && userAt >= 0) {
		if (userAt < varsAt) failures.push(`${at(userAt)}: run mos-user-vars.g after mos-vars.g`);
		const userGuard = 'if { fileexists("0:/sys/mos-user-vars.g") }';
		if (!ancestors(lines, userAt).some((a) => a.code === userGuard)) {
			failures.push(`${at(userAt)}: run mos-user-vars.g only under ${userGuard}`);
		}

		for (const [key, dflt] of Object.entries(WIZARD_KEYS)) {
			const decl = new RegExp(`^global ${key}\\s*=\\s*(.+)$`);
			const found = [];
			lines.forEach((l, i) => {
				if (decl.test(l.code)) found.push(i);
			});
			const ok = found.filter((i) => i > varsAt && i < userAt);
			if (!ok.length) {
				failures.push(`${rel}: declare global ${key} after mos-vars.g and before mos-user-vars.g`);
				continue;
			}
			for (const i of ok) {
				const value = lines[i].code.match(decl)[1].trim();
				if (value !== dflt) failures.push(`${at(i)}: ${key} must default to ${dflt} (mos-vars.g), not ${value}`);
				if (!ancestors(lines, i).some((a) => a.code === `if { !exists(global.${key}) }`)) {
					failures.push(`${at(i)}: declare ${key} only under if { !exists(global.${key}) }`);
				}
			}
		}
	}

	lines.forEach((l, i) => {
		for (const m of l.code.matchAll(/#global\.(mos[A-Za-z0-9]+)/g)) {
			if (!(m[1] in WIZARD_KEYS)) continue;
			const guard = `if { exists(global.${m[1]}[0]) }`;
			if (!ancestors(lines, i).some((a) => a.code === guard)) {
				failures.push(`${at(i)}: #global.${m[1]} throws on null or a number; use it only under ${guard}`);
			}
		}
	});

	lines.forEach((l, i) => {
		if (/= "" \^ /.test(l.code)) {
			failures.push(`${at(i)}: "" inside a string is a quote, so this writes " ^ ... ^ " as text; use = """ ^ global.x ^ """"`);
		}
	});
}

if (failures.length) {
	console.error("check-mos-import-fresh-card: FAIL");
	for (const f of failures) console.error("  " + f);
	process.exit(1);
}
console.log("check-mos-import-fresh-card: OK");
