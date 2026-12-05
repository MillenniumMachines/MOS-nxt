#!/usr/bin/env node
/**
 * ArborCTL runs when nxt was built without it (#27).
 *
 * generate-plugin-dispatchers.sh only adds a catalog plugin's init / daemon hooks
 * when the plugin's repo sits next to nxt's at build time (ArborCTL: ../ArborCTL).
 * Release builds check out nxt only, so installing the ArborCTL ZIP put its macros
 * on the card but nothing ever called them: no init, no VFD polling.
 *
 * When the dispatcher does include ArborCTL, its init declares
 * global.nxtPluginLoaded_<id> (id lower-cased by sanitize_id), and its daemon hook
 * runs while that is true. So nxt.g and nxt-daemon.g fall back to ArborCTL's own
 * entrypoints only while that global doesn't exist: one init at boot and one poll
 * per daemon tick either way, never two. The daemon fallback also waits for
 * arborctlLdd, because arborctl-daemon.g reads ArborCTL's globals directly and an
 * error there would stop nxt's daemon.
 *
 * The check runs the real generator for a build with an ArborCTL fixture and for
 * one without, then runs boot and one daemon tick (generated dispatchers plus the
 * fallback blocks from nxt.g and nxt-daemon.g) through a small interpreter.
 *
 * Usage (from repo root):
 *   node dist/check-arborctl-fallback.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import os from "os";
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

/** The lines of the block opened by lines[idx]. */
function block(lines, idx) {
	const out = [];
	for (let j = idx + 1; j < lines.length && lines[j].indent > lines[idx].indent; j++) out.push(lines[j]);
	return out;
}

// ArborCTL's catalog entry and the entrypoints its ZIP ships (dwc-plugin/plugin.json,
// data.nxt.entrypoints, checked against the v0.7.0-rc4 release).
const catalog = JSON.parse(read("dist/plugins.catalog.json") ?? '{"plugins":[]}');
const arborEntry = catalog.plugins.find((p) => p.id === "ArborCTL");
if (!arborEntry) failures.push("dist/plugins.catalog.json: ArborCTL entry not found");
const INIT_HOOK = "plugins/arborctl/arborctl-init.g";
const DAEMON_HOOK = "plugins/arborctl/arborctl-daemon-hook.g";
// sanitize_id in generate-plugin-dispatchers.sh: lower-case, non-alphanumerics to "_".
const LOADED = `nxtPluginLoaded_${"ArborCTL".toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;

// --- Run the generator: with and without an ArborCTL repo next to nxt ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nxt-arborctl-"));
function generate(withArbor) {
	const sys = path.join(tmp, withArbor ? "with" : "without", "sys");
	const repo = path.join(tmp, withArbor ? "with" : "without", "ArborCTL");
	if (withArbor) {
		fs.mkdirSync(path.join(repo, "dwc-plugin"), { recursive: true });
		fs.writeFileSync(
			path.join(repo, "dwc-plugin", "plugin.json"),
			JSON.stringify({
				id: "ArborCTL",
				data: { nxt: { tag: "nxt-plugin", enabled: true, failureMode: "soft", entrypoints: { init: INIT_HOOK, daemon: DAEMON_HOOK } } },
			}),
		);
		for (const hook of [INIT_HOOK, DAEMON_HOOK]) {
			const f = path.join(repo, "sd", "sys", hook);
			fs.mkdirSync(path.dirname(f), { recursive: true });
			fs.writeFileSync(f, "; fixture\n");
		}
	}
	const cat = path.join(tmp, withArbor ? "with.json" : "without.json");
	fs.writeFileSync(cat, JSON.stringify({ plugins: [{ ...arborEntry, repoPath: path.relative(ROOT, repo) }] }));
	const r = spawnSync("bash", [path.join(ROOT, "dist/generate-plugin-dispatchers.sh"), cat, sys], { cwd: ROOT, encoding: "utf8" });
	if (r.status !== 0) throw new Error(`generator failed: ${(r.stderr || r.stdout).trim().split("\n").pop()}`);
	const dir = path.join(sys, "nxt", "plugins");
	return {
		init: codeLines(fs.readFileSync(path.join(dir, "nxt-plugin-init-dispatch.g"), "utf8")),
		daemon: codeLines(fs.readFileSync(path.join(dir, "nxt-plugin-daemon-dispatch.g"), "utf8")),
	};
}
let builds = null;
if (arborEntry) {
	try {
		builds = { with: generate(true), without: generate(false) };
		const calls = (lines) => lines.filter((l) => /arborctl/.test(l.code)).length;
		if (!calls(builds.with.daemon) || !calls(builds.with.init)) failures.push("generator: a build with ArborCTL must dispatch its init and daemon hooks");
		if (calls(builds.without.daemon) || calls(builds.without.init)) failures.push("generator: a build without ArborCTL must not mention it");
	} catch (e) {
		failures.push(e.message);
	}
}
fs.rmSync(tmp, { recursive: true, force: true });

// --- The fallback blocks in nxt.g (boot) and nxt-daemon.g (each tick) ---
function fallback(rel, hook) {
	const text = read(rel);
	if (text == null) return null;
	const lines = codeLines(text);
	const i = lines.findIndex((l) => l.indent === 0 && /^if\b/.test(l.code) && l.code.includes(`!exists(global.${LOADED})`));
	if (i < 0) {
		failures.push(`${rel}: no fallback guarded by !exists(global.${LOADED})`);
		return null;
	}
	const region = [lines[i], ...block(lines, i)];
	if (!region.some((l) => l.code === `M98 P"${hook}"`)) failures.push(`${rel}: the fallback must run M98 P"${hook}"`);
	return { lines, at: i, region };
}
const boot = fallback("macros/system/nxt.g", INIT_HOOK);
const tick = fallback("macros/daemon/nxt-daemon.g", DAEMON_HOOK);
if (boot) {
	const dispatch = boot.lines.findIndex((l) => l.code === 'M98 P"nxt/plugins/nxt-plugin-init-dispatch.g"');
	if (dispatch < 0 || dispatch > boot.at) failures.push("macros/system/nxt.g: the fallback must come after the init dispatcher (which declares the global)");
}
if (tick) {
	const dispatch = tick.lines.findIndex((l) => l.code === 'M98 P"nxt/plugins/nxt-plugin-daemon-dispatch.g"');
	if (dispatch < 0 || dispatch > tick.at) failures.push("macros/daemon/nxt-daemon.g: the fallback must come after the daemon dispatcher");
}

// --- A small interpreter for these few lines ---
function run(lines, env) {
	const base = lines.length ? lines[0].indent : 0;
	for (let i = 0; i < lines.length; ) {
		const l = lines[i];
		const body = block(lines, i);
		const m = /^if \{ (.*) \}$/.exec(l.code);
		if (m) {
			if (evalCond(m[1], env, l)) run(body, env);
			i += 1 + body.length;
			continue;
		}
		if (l.indent !== base || body.length) throw new Error(`line ${l.n}: unexpected block`);
		let s;
		if ((s = /^global (\w+) = (true|false)$/.exec(l.code))) env.globals[s[1]] = s[2] === "true";
		else if ((s = /^set global\.(\w+) = (true|false)$/.exec(l.code))) {
			if (!(s[1] in env.globals)) throw new Error(`line ${l.n}: set of undeclared global.${s[1]}`);
			env.globals[s[1]] = s[2] === "true";
		} else if ((s = /^M98 P"([^"]+)"$/.exec(l.code))) env.m98(s[1], l);
		else if (!/^echo\b/.test(l.code)) throw new Error(`line ${l.n}: unmodelled "${l.code}"`);
		i += 1 + body.length;
	}
}
function evalCond(expr, env, l) {
	return expr.split(" && ").every((term) => {
		let t;
		if ((t = /^(!?)exists\(global\.(\w+)\)$/.exec(term))) return (t[2] in env.globals) !== (t[1] === "!");
		if ((t = /^(!?)global\.(\w+)$/.exec(term))) {
			if (!(t[2] in env.globals)) throw new Error(`line ${l.n}: global.${t[2]} read before it exists`);
			return Boolean(env.globals[t[2]]) !== (t[1] === "!");
		}
		if ((t = /^fileexists\("0:\/sys\/([^"]+)"\)$/.exec(term))) return env.files.has(t[1]);
		throw new Error(`line ${l.n}: unmodelled condition "${term}"`);
	});
}

/**
 * Boot, then one daemon tick. installed: ArborCTL ZIP (with its nxt hooks) on the card;
 * configured: arborctl.g gets to arborctlLdd = true; legacy: an older ArborCTL without the
 * hooks, loaded from config.g; bootOk: nxt's boot checks passed.
 */
function scenario(build, { installed, configured = true, legacy = false, bootOk = true }) {
	const files = new Set(installed ? [INIT_HOOK, DAEMON_HOOK, "arborctl/arborctl-daemon.g"] : []);
	const env = { globals: { nxtBootOk: bootOk }, files, inits: 0, polls: 0 };
	if (legacy) env.globals.arborctlLdd = true;
	env.m98 = (p, l) => {
		if (p === INIT_HOOK) {
			if (!files.has(p)) throw new Error(`line ${l.n}: M98 of missing ${p}`);
			env.inits++;
			env.globals.arborctlLdd = configured;
		} else if (p === DAEMON_HOOK) {
			if (!files.has(p)) throw new Error(`line ${l.n}: M98 of missing ${p}`);
			if (!env.globals.arborctlLdd) throw new Error(`line ${l.n}: ArborCTL polled before it loaded (its daemon reads arborctl globals)`);
			env.polls++;
		} else throw new Error(`line ${l.n}: unmodelled M98 ${p}`);
	};
	run(build.init, env);
	run(boot.region, env);
	run(build.daemon, env);
	run(tick.region, env);
	return env;
}

if (builds && boot && tick) {
	const cases = [
		{ why: "release build (no ArborCTL hooks), ArborCTL installed", build: "without", run: { installed: true }, want: { inits: 1, polls: 1 } },
		{ why: "release build, ArborCTL installed but not configured yet", build: "without", run: { installed: true, configured: false }, want: { inits: 1, polls: 0 } },
		{ why: "release build, no ArborCTL", build: "without", run: { installed: false }, want: { inits: 0, polls: 0 } },
		{ why: "release build, older ArborCTL without hooks loaded from config.g", build: "without", run: { installed: false, legacy: true }, want: { inits: 0, polls: 0 } },
		{ why: "release build, nxt boot checks failed: no plugin init at boot", build: "without", run: { installed: true, bootOk: false }, want: { inits: 0, polls: 0 } },
		{ why: "build with ArborCTL hooks: no second init or poll", build: "with", run: { installed: true }, want: { inits: 1, polls: 1 } },
	];
	for (const c of cases) {
		let env;
		try {
			env = scenario(builds[c.build], c.run);
		} catch (e) {
			failures.push(`${c.why}: ${e.message}`);
			continue;
		}
		for (const [k, v] of Object.entries(c.want)) {
			if (env[k] !== v) failures.push(`${c.why}: ${k} = ${env[k]}, want ${v}`);
		}
	}
}

if (failures.length) {
	console.error("check-arborctl-fallback: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-arborctl-fallback: ok");
