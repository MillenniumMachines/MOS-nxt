#!/usr/bin/env node
/**
 * DWC can list 0:/sys with nxt installed (#189).
 * RRF refuses a full page of a folder list (503) when it ends on a file with a short name. With
 * nxt, 0:/sys is longer than one full page, so it often didn't open in DWC (Files → Explorer).
 *
 * Checks that:
 *   - ui/src/utils/nxtFileListPage.ts passes its self-test, with the names of the files nxt puts
 *     in 0:/sys: RRF's page loop overflows on full pages and never on nxt's page size;
 *   - the plugin installs the patch at load, before its routes.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function walk(dir, out = []) {
	for (const e of readdirSync(dir)) {
		const p = join(dir, e);
		if (statSync(p).isDirectory()) {
			if (e !== "nxt-config") walk(p, out);
		} else if (/\.(g|example|install)$/.test(e)) out.push(basename(p));
	}
	return out;
}
const names = [...new Set(walk(join(ROOT, "macros")))].sort();
if (names.length < 100) failures.push(`only ${names.length} macro files found: the list isn't nxt's 0:/sys any more`);

const util = JSON.stringify(join(ROOT, "ui/src/utils/nxtFileListPage.ts"));
const code = `import { runNxtFileListPageSelfTest as t } from ${util};\nt(${JSON.stringify(names)});\n`;
let r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8" });
if (r.status !== 0 && /experimental-strip-types|Unknown|ERR_/.test(r.stderr || "")) {
	r = spawnSync("npx", ["--yes", "tsx", "--eval", code], { cwd: ROOT, encoding: "utf8" });
}
if (r.status !== 0) {
	const lines = (r.stderr || r.stdout || "unknown error").trim().split("\n");
	failures.push(`nxtFileListPage.ts: ${lines.find((l) => /^\s*\w*Error: /.test(l)) ?? lines.find((l) => /Error/.test(l)) ?? "failed"}`);
}

const index = readFileSync(join(ROOT, "ui/src/index.ts"), "utf8");
const at = index.indexOf("installNxtFileListPatch()");
if (at < 0) failures.push("ui/src/index.ts: doesn't call installNxtFileListPatch()");
else if (at > index.indexOf("registerRoute(nxt")) failures.push("ui/src/index.ts: call installNxtFileListPatch() before registering routes");
if (!/withFileListPage\(path, params\)/.test(readFileSync(join(ROOT, "ui/src/utils/nxtPatchFileList.ts"), "utf8"))) {
	failures.push("nxtPatchFileList.ts: doesn't use withFileListPage");
}

if (failures.length) {
	console.error(`check-file-list-pages: ${failures.length} problem(s)`);
	for (const f of failures) console.error("  - " + f);
	process.exit(1);
}
console.log(`check-file-list-pages: OK (${names.length} files)`);
