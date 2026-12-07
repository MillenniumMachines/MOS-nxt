#!/usr/bin/env node
/**
 * nxtSkipJobPark asks stop.g to skip its end-of-job G27 after a probe cycle. Only stop.g
 * clears it, so a macro may set it only inside a job (job.file.fileName set, the same
 * test stop.g uses). Set from the Console, it stayed set and the next job skipped its
 * park (#117).
 *
 * Checks that every macro setting the flag to true does so inside an if/elif that tests
 * job.file.fileName, and that stop.g still clears it.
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

function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const code = raw.split(";")[0].replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

/** The block headers (if/elif/else/while) that enclose lines[i], innermost first. */
function enclosing(lines, i) {
	const out = [];
	let indent = lines[i].indent;
	for (let j = i - 1; j >= 0 && indent > 0; j--) {
		if (lines[j].indent < indent) {
			out.push(lines[j]);
			indent = lines[j].indent;
		}
	}
	return out;
}

const SETS_TRUE = /^(global\s+nxtSkipJobPark|set\s+global\.nxtSkipJobPark)\s*=\s*true$/;
const IN_JOB = /^(if|elif)\s+\{.*job\.file\.fileName\s*!=\s*null.*job\.file\.fileName\s*!=\s*"".*\}$/;

let setters = 0;
for (const path of walk(MACROS)) {
	const rel = relative(ROOT, path);
	const lines = codeLines(readFileSync(path, "utf8"));
	lines.forEach((l, i) => {
		if (!SETS_TRUE.test(l.code)) return;
		setters++;
		if (!enclosing(lines, i).some((h) => IN_JOB.test(h.code))) {
			failures.push(`${rel}:${l.n}: sets nxtSkipJobPark outside a job (wrap it in an if on job.file.fileName, #117)`);
		}
	});
}
if (setters === 0) failures.push("no macro sets nxtSkipJobPark to true: did the flag move? Update this check");

const STOP = "macros/system/stop.g";
try {
	const stop = codeLines(readFileSync(join(ROOT, STOP), "utf8"));
	if (!stop.some((l) => l.code === "set global.nxtSkipJobPark = false")) {
		failures.push(`${STOP}: no longer clears nxtSkipJobPark`);
	}
} catch (e) {
	failures.push(`${STOP}: ${e.message}`);
}

if (failures.length) {
	console.error("check-skip-job-park: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log(`check-skip-job-park: ok (${setters} setters, all inside a job)`);
