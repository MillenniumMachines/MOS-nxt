#!/usr/bin/env node
/**
 * A probed skew (nxtWPDeg, read by M5011) must survive a restart the way the WCS origin
 * does (#122). nxt-user-wcs-sync.g writes 0:/sys/nxt-user-wcs.g, which nxt.g loads at boot.
 *
 * Checks that:
 * - nxt-user-wcs-sync.g writes a `set global.nxtWPDeg[n] = …` line per stored skew, skips
 *   empty entries, guards the block with exists(global.nxtWPDeg), indents the lines inside
 *   it, and writes them before the WCS select line;
 * - nxt.g declares nxtWPDeg (nxt-probe-wcs.g) before it loads nxt-user-wcs.g;
 * - every macro that changes a stored skew at runtime calls nxt-user-wcs-sync.g afterwards;
 * - nxt-wcs-clear.g zeroes the origins before M5010, so the file M5010 writes has them.
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MACROS = join(ROOT, "macros");
const failures = [];

function walk(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith(".g") ? [join(dir, e.name)] : [],
	);
}

/** Non-comment lines with their 1-based line numbers (a `;` inside a string is kept). */
function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		let inStr = false;
		let cut = raw.length;
		for (let j = 0; j < raw.length; j++) {
			if (raw[j] === '"') inStr = !inStr;
			else if (raw[j] === ";" && !inStr) {
				cut = j;
				break;
			}
		}
		const code = raw.slice(0, cut).replace(/\s+$/, "");
		if (code.trim()) out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

function read(rel) {
	try {
		return codeLines(readFileSync(join(ROOT, rel), "utf8"));
	} catch (e) {
		failures.push(`${rel}: ${e.message}`);
		return [];
	}
}

const firstLine = (lines, re) => lines.find((l) => re.test(l.code));
/** The block header (if/elif/else/while) directly enclosing `line`, or undefined. */
function header(lines, line) {
	const i = lines.indexOf(line);
	for (let j = i - 1; j >= 0; j--) if (lines[j].indent < line.indent) return lines[j];
	return undefined;
}
const lastLine = (lines, re) => [...lines].reverse().find((l) => re.test(l.code));

// 1) The sync writes the skews.
const SYNC = "macros/system/nxt-user-wcs-sync.g";
const sync = read(SYNC);
const writeDeg = firstLine(sync, /^echo >>\{var\.WP\}.*"\s{4}set global\.nxtWPDeg\[" \^ var\.\w+ \^ "\] = " \^ global\.nxtWPDeg\[var\.\w+\]/);
const writeGuard = firstLine(sync, /^echo >>\{var\.WP\} \{"if \{ exists\(global\.nxtWPDeg\) \}"\}$/);
const skipNull = writeDeg && header(sync, writeDeg);
const writeSelect = firstLine(sync, /^echo >>\{var\.WP\}.*nxt-select-wcs\.g/);
if (!writeDeg) failures.push(`${SYNC}: doesn't write an indented "set global.nxtWPDeg[n] = …" line per skew`);
if (!writeGuard) failures.push(`${SYNC}: doesn't guard the skew lines with "if { exists(global.nxtWPDeg) }"`);
if (writeDeg && !(skipNull && /^(if|elif) \{.*global\.nxtWPDeg\[var\.\w+\] != null.*\}$/.test(skipNull.code))) {
	failures.push(`${SYNC}:${writeDeg.n}: the skew line isn't inside a check that skips empty entries (nxtWPDeg[n] != null)`);
}
if (!writeSelect) failures.push(`${SYNC}: no longer writes the nxt-select-wcs.g line; update this check`);
if (writeGuard && writeDeg && writeGuard.n > writeDeg.n) failures.push(`${SYNC}:${writeGuard.n}: the exists() guard is written after the skew lines`);
if (writeDeg && writeSelect && writeDeg.n > writeSelect.n) {
	failures.push(`${SYNC}:${writeDeg.n}: skew lines are written after the WCS select line`);
}

// 2) Boot declares nxtWPDeg before loading the persisted file.
const NXT = "macros/system/nxt.g";
const nxt = read(NXT);
const declare = firstLine(nxt, /^M98 P"nxt-probe-wcs\.g"$/);
const mosAlign = firstLine(nxt, /^M98 P"nxt-mos-globals-align\.g"$/);
const loadWcs = firstLine(nxt, /^M98 P"nxt-user-wcs\.g"$/);
if (!declare || !loadWcs) failures.push(`${NXT}: can't find M98 P"nxt-probe-wcs.g" and M98 P"nxt-user-wcs.g"; update this check`);
else if (declare.n > loadWcs.n) failures.push(`${NXT}:${loadWcs.n}: nxt-user-wcs.g loads before nxtWPDeg is declared`);
if (mosAlign && loadWcs && mosAlign.n > loadWcs.n) {
	failures.push(`${NXT}:${mosAlign.n}: the MOS import overwrites nxtWPDeg after the persisted skews load`);
}
const probeWcs = read("macros/system/nxt-probe-wcs.g");
if (!firstLine(probeWcs, /^global nxtWPDeg = /)) failures.push("macros/system/nxt-probe-wcs.g: no longer declares nxtWPDeg; update this check");

// 3) Runtime changes to a stored skew are saved.
const BOOT_ONLY = new Set(["macros/system/nxt-probe-wcs.g", "macros/system/nxt-mos-globals-align.g"]);
const SETS_DEG = /^set global\.nxtWPDeg(\[|\s*=)/;
const CALLS_SYNC = /^M98 P"nxt-user-wcs-sync\.g"$/;
let setters = 0;
for (const path of walk(MACROS)) {
	const rel = relative(ROOT, path).split("\\").join("/");
	if (BOOT_ONLY.has(rel)) continue;
	const lines = codeLines(readFileSync(path, "utf8"));
	const lastSet = lastLine(lines, SETS_DEG);
	if (!lastSet) continue;
	setters++;
	const lastSync = lastLine(lines, CALLS_SYNC);
	if (!lastSync || lastSync.n < lastSet.n) {
		failures.push(`${rel}:${lastSet.n}: changes nxtWPDeg without calling nxt-user-wcs-sync.g afterwards`);
	}
}
if (setters < 3) failures.push(`only ${setters} macros change nxtWPDeg (expected M5010, M6520, nxt-wcs-apply.g); update this check`);

// 4) nxt-wcs-clear.g zeroes the origins before M5010 writes the file.
const CLEAR = "macros/utilities/nxt-wcs-clear.g";
const clear = read(CLEAR);
const lastZero = lastLine(clear, /^G10 L2 P\{var\.wcsNumber\}/);
const reset = firstLine(clear, /^M5010 W\{var\.workOffset\}$/);
if (!lastZero || !reset) failures.push(`${CLEAR}: can't find the G10 L2 zero and M5010; update this check`);
else if (lastZero.n > reset.n) failures.push(`${CLEAR}:${reset.n}: M5010 runs before the origins are zeroed`);

if (failures.length) {
	console.error("check-wcs-skew-persist: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log(`check-wcs-skew-persist: ok (${setters} macros change nxtWPDeg, all save it)`);
