#!/usr/bin/env node
/**
 * Machine Power switches the relay the machine's config set up (#170):
 *   - RRF's ATX power port when there is one, as the RRF-Configs Safety Net estop.g sets up
 *     with M81 C"relayctr": M80 / M81;
 *   - otherwise gpOut nxtRelayID, as nxt's board pack sets up on a Scylla
 *     (M950 P5 C"PD_5"), when that port exists: M42.
 * Before, nxtRelayID won whenever it was set, and Configuration's Save set it to 5 on every
 * Scylla, so on an RRF-Configs config M80.9, M81.9 and Status switched a gpOut that
 * doesn't exist: the power couldn't be turned on or off from nxt.
 *
 * Checks that:
 *   - ui/src/utils/nxtMachinePower.ts passes its self-test, and the Status and
 *     Configuration panels don't send M80 / M81 themselves;
 *   - M80.9, M81.9 and nxt-relay.g, run through a small evaluator, switch the right relay
 *     with an ATX relay, a board pack relay and none, and refuse when they should;
 *   - the board pack creates gpOut 5 and defaults nxtRelayID to 5 only when there's no
 *     ATX power port (estop.g runs before gpio.g);
 *   - nxt ships its E-stop examples under names that don't replace the RRF-Configs files.
 *
 * The E-stop input is a setting (#180): gpIn nxtEstopInput reads nxtEstopPressed while the
 * E-stop is pressed (defaults gpIn 0 and 1, nxt's example; an estop.g with M950 J1, as in RRF-Configs,
 * uses gpIn 1), -1 for none. M80.9, nxt-relay.g and the Status panel refuse to arm while it reads
 * pressed, and say so when the input isn't set up. Checks that:
 *   - M80.9 and nxt-relay.g follow the setting, the "reads 0 when pressed" polarity, -1, an
 *     input that isn't set up (arm, with a warning) and an nxt-vars.g without the settings;
 *   - nothing in macros/ or ui/src reads gpIn 0 for the E-stop itself (the examples aside), and
 *     the Status panel uses estopState (nxtMachinePower.ts);
 *   - nxt-vars.g declares both settings, Configuration edits them and Save writes them.
 *
 * Power starts off (#188): on TeamGloomy builds RRF's ATX state starts as on whatever the relay
 * does, so M80.9 said "already on" after a start. Checks that:
 *   - nxt-power-boot.g sets it to off with Machine Power on, on STM32 boards only, and never
 *     turns power on;
 *   - after it, M80.9 asks and turns the power on;
 *   - nxt.g runs it once, on its first run after a start, after user-vars; Configuration runs it
 *     when Machine Power is turned on.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

// --- TS self-test ------------------------------------------------------------------------

/** Run a ui/src/utils self-test function under Node (type stripping, else tsx). */
function runSelfTest(rel, fn) {
	const ts = join(ROOT, rel);
	const code = `import { ${fn} } from ${JSON.stringify(ts)};\n${fn}();\n`;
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
		failures.push(`${fn}: ${msg || "failed"}`);
	}
}
runSelfTest("ui/src/utils/nxtMachinePower.ts", "runNxtMachinePowerSelfTest");

for (const rel of ["ui/src/components/panels/MachineStatusPanel.vue", "ui/src/components/panels/ConfigurationPanel.vue"]) {
	const src = readFileSync(join(ROOT, rel), "utf8");
	if (!/from '\.\.\/\.\.\/utils\/nxtMachinePower'/.test(src)) {
		failures.push(`${rel}: doesn't use nxtMachinePower.ts to pick the relay`);
	}
	src.split("\n").forEach((line, i) => {
		if (/(['"`])M8[01]\1/.test(line)) {
			failures.push(`${rel}:${i + 1}: sends M80 / M81 itself; use machinePowerCode (nxtMachinePower.ts)`);
		}
	});
}

// --- Macro evaluator -----------------------------------------------------------------------

const RETURN = Symbol("M99");

function stripComment(raw) {
	let inStr = false;
	for (let i = 0; i < raw.length; i++) {
		if (raw[i] === '"') inStr = !inStr;
		else if (raw[i] === ";" && !inStr) return raw.slice(0, i);
	}
	return raw;
}

function codeLines(rel) {
	const out = [];
	readFileSync(join(ROOT, rel), "utf8")
		.split(/\r?\n/)
		.forEach((raw, i) => {
			const code = stripComment(raw).replace(/\s+$/, "");
			if (!code.trim()) return;
			out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
		});
	return out;
}

/**
 * RRF expression → value. exists(global.x) is about the declaration, as in RRF. exists() of
 * an object-model array element is false for an empty slot and past the end, as RRF 3.7.1
 * reports it (checked on a Scylla: sensors.gpIn[0] and state.gpOut[5] with neither there).
 */
function evaluate(expr, w, v) {
	const js = expr
		.trim()
		.replace(/^\{(.*)\}$/, "$1")
		.replace(/exists\(global\.(\w+)\)/g, '("$1" in g)')
		.replace(/exists\(((?:state|sensors)\.[^()]*?)\)\s*(?=&&|\|\||\)|$)/g, "ex(() => $1)")
		.replace(/#((?:state|sensors)\.\w+)/g, "$1.length")
		.replace(/\bvar\./g, "v.")
		.replace(/\bglobal\./g, "g.")
		.replace(/\binput\b/g, "w.input")
		.replace(/\^/g, "+");
	if (/\bexists\(/.test(js)) throw new Error(`unmodelled exists(): ${expr}`);
	const g = new Proxy(w.g, {
		get(t, k) {
			if (!(k in t)) throw new Error(`global.${String(k)} read but not declared`);
			return t[k];
		},
	});
	const ex = (f) => {
		const x = f();
		return x !== undefined && x !== null;
	};
	return Function("state", "sensors", "boards", "g", "v", "w", "ex", `return (${js});`)(w.om.state, w.om.sensors, w.om.boards, g, v, w, ex);
}

function command(code, w, v) {
	const word = code.split(/\s/)[0];
	const arg = (letter) => {
		const m = code.match(new RegExp(`\\s${letter}(\\{[^}]*\\}|"[^"]*"|-?[\\d.]+)`));
		return m ? evaluate(m[1], w, v) : undefined;
	};
	w.sent.push(code);
	if (word === "M99") throw RETURN;
	// Count the Activate / Deactivate confirms (S4), not OK-only messages (S2).
	if (word === "M291") w.prompts += /\sS4\b/.test(code) ? 1 : 0;
	else if (word === "M80") w.om.state.atxPower = true;
	else if (word === "M81") w.om.state.atxPower = false;
	else if (word === "M42") {
		const port = w.om.state.gpOut[arg("P")];
		// RRF writes to a port that isn't there and replies OK: it switches nothing.
		if (port != null) port.pwm = arg("S");
	} else if (!/^(echo|M950|M150|M117)$/.test(word)) throw new Error(`unmodelled command: ${code}`);
}

function run(lines, from, to, w, v) {
	let taken = false; // an if/elif in this chain ran
	for (let i = from, end; i < to; i = end) {
		const { indent, code } = lines[i];
		for (end = i + 1; end < to && lines[end].indent > indent; ) end++;
		let m;
		if ((m = code.match(/^(if|elif) (.*)$/))) {
			const go = (m[1] === "if" || !taken) && !!evaluate(m[2], w, v);
			taken = go || (m[1] === "elif" && taken);
			if (go) run(lines, i + 1, end, w, v);
		} else if (code === "else") {
			if (!taken) run(lines, i + 1, end, w, v);
		} else if ((m = code.match(/^(?:set )?(var|global)[ .](\w+)\s*=\s*(.*)$/))) {
			(m[1] === "var" ? v : w.g)[m[2]] = evaluate(m[3], w, v);
		} else command(code, w, v);
	}
}

function macro(rel, w) {
	const lines = codeLines(rel);
	try {
		run(lines, 0, lines.length, w, {});
	} catch (e) {
		if (e !== RETURN) throw e;
	}
	return w;
}

/**
 * A machine. relay: "atx" (RRF-Configs Safety Net on relayctr, no gpOut 5), "pack"
 * (board pack gpOut 5) or "none" (no ATX, no gpOut 5).
 */
function machine({ firmware = "RepRapFirmware for STM32H7 based Boards", relay, on = false, relayId = 5, feature = true, estop = 0, input = 0, gpIn, estopCfg = { input: 0, pressed: 1 } }) {
	const gpOut = [null, { pwm: 0 }, null, null, { pwm: 0 }];
	if (relay === "pack") gpOut[5] = { pwm: on ? 1 : 0 };
	const g = { nxtFeatureMachinePower: feature };
	if (relayId !== "undeclared") g.nxtRelayID = relayId;
	if (estopCfg !== "undeclared") Object.assign(g, { nxtEstopInput: estopCfg.input, nxtEstopPressed: estopCfg.pressed });
	return {
		om: {
			state: {
				atxPowerPort: relay === "atx" ? "(relayctr,relay)" : null,
				atxPower: relay === "atx" ? on : null,
				gpOut,
			},
			// gpIn 0 (J0) is the default E-stop input, as nxt-estop.g.example. Cases for an
			// estop.g with M950 J1 pass gpIn.
			sensors: { gpIn: gpIn ?? [{ value: estop }] },
			boards: [{ firmwareName: firmware }],
		},
		g,
		input,
		prompts: 0,
		sent: [],
	};
}

const powerOn = (w) => (w.om.state.atxPowerPort != null ? w.om.state.atxPower === true : w.om.state.gpOut[5]?.pwm > 0);

const ARM = ["macros/utilities/M80.9.g", "macros/system/nxt-relay.g"];
const DISARM = "macros/utilities/M81.9.g";
const cases = [];
for (const rel of ARM) {
	cases.push(
		[rel, "ATX off, Activate", { relay: "atx" }, { prompts: 1, on: true, sends: "M80" }],
		[rel, "ATX off, Cancel", { relay: "atx", input: 1 }, { prompts: 1, on: false }],
		[rel, "ATX, nxtRelayID null", { relay: "atx", relayId: null }, { prompts: 1, on: true, sends: "M80" }],
		[rel, "board pack gpOut 5 off, Activate", { relay: "pack" }, { prompts: 1, on: true, sends: "M42 P{global.nxtRelayID} S1" }],
		[rel, "no ATX, no gpOut 5", { relay: "none" }, { prompts: 0, on: false }],
		[rel, "gpOut 5 there, nxtRelayID null", { relay: "pack", relayId: null }, { prompts: 0, on: false }],
		[rel, "gpOut 5 there, nxtRelayID not declared", { relay: "pack", relayId: "undeclared" }, { prompts: 0, on: false }],
		[rel, "Machine Power off in Configuration", { relay: "atx", feature: false }, { prompts: 0, on: false }],
		[rel, "board pack, E-stop pressed", { relay: "pack", estop: 1 }, { prompts: 0, on: false }],
		// #180: the E-stop input and what it reads while pressed are settings.
		[rel, "ATX, E-stop input gpIn 1, pressed", { relay: "atx", gpIn: [null, { value: 1 }], estopCfg: { input: 1, pressed: 1 } }, { prompts: 0, on: false }],
		[rel, "ATX, E-stop input gpIn 1, released", { relay: "atx", gpIn: [null, { value: 0 }], estopCfg: { input: 1, pressed: 1 } }, { prompts: 1, on: true, sends: "M80" }],
		[rel, "E-stop reads 0 when pressed, pressed", { relay: "pack", gpIn: [{ value: 0 }], estopCfg: { input: 0, pressed: 0 } }, { prompts: 0, on: false }],
		[rel, "E-stop reads 0 when pressed, released", { relay: "pack", gpIn: [{ value: 1 }], estopCfg: { input: 0, pressed: 0 } }, { prompts: 1, on: true, sends: "M42 P{global.nxtRelayID} S1" }],
		[rel, "no E-stop input (-1), gpIn 0 reads 1", { relay: "pack", gpIn: [{ value: 1 }], estopCfg: { input: -1, pressed: 1 } }, { prompts: 1, on: true, sends: "M42 P{global.nxtRelayID} S1" }],
		[rel, "E-stop input gpIn 1 not set up", { relay: "pack", gpIn: [{ value: 1 }], estopCfg: { input: 1, pressed: 1 } }, { prompts: 1, on: true, sends: "M42 P{global.nxtRelayID} S1", warns: true }],
		[rel, "ATX, default E-stop input gpIn 0 not set up (estop.g with M950 J1)", { relay: "atx", gpIn: [null, { value: 0 }] }, { prompts: 1, on: true, sends: "M80", warns: true }],
		[rel, "nxt-vars.g without the E-stop settings, gpIn 0 pressed", { relay: "pack", estop: 1, estopCfg: "undeclared" }, { prompts: 0, on: false }],
	);
}
cases.push(
	["macros/utilities/M80.9.g", "ATX already on", { relay: "atx", on: true }, { prompts: 0, on: true }],
	["macros/utilities/M80.9.g", "gpOut 5 already on", { relay: "pack", on: true }, { prompts: 0, on: true }],
	[DISARM, "ATX on, Deactivate", { relay: "atx", on: true }, { prompts: 1, on: false, sends: "M81" }],
	[DISARM, "ATX on, Cancel", { relay: "atx", on: true, input: 1 }, { prompts: 1, on: true }],
	[DISARM, "ATX already off", { relay: "atx" }, { prompts: 0, on: false }],
	[DISARM, "board pack gpOut 5 on, Deactivate", { relay: "pack", on: true }, { prompts: 1, on: false, sends: "M42 P{global.nxtRelayID} S0" }],
	[DISARM, "gpOut 5 already off", { relay: "pack" }, { prompts: 0, on: false }],
	[DISARM, "no ATX, no gpOut 5", { relay: "none" }, { prompts: 0, on: false }],
	// Power off in Configuration doesn't stop M81.9 dropping the relay.
	[DISARM, "ATX on, Machine Power off in Configuration", { relay: "atx", on: true, feature: false }, { prompts: 1, on: false, sends: "M81" }],
);

const BOOT = "macros/system/nxt-power-boot.g";
cases.push(
	[BOOT, "ATX state on after a start", { relay: "atx", on: true }, { prompts: 0, on: false, sends: "M81" }],
	[BOOT, "STM32F4 board", { relay: "atx", on: true, firmware: "RepRapFirmware for STM32F4 based Boards" }, { prompts: 0, on: false, sends: "M81" }],
	[BOOT, "ATX state already off (estop.g with a plain M81)", { relay: "atx" }, { prompts: 0, on: false }],
	[BOOT, "Machine Power off in Configuration", { relay: "atx", on: true, feature: false }, { prompts: 0, on: true }],
	[BOOT, "Duet board: the state is the pin's", { relay: "atx", on: true, firmware: "RepRapFirmware for Duet 3 MB6HC" }, { prompts: 0, on: true }],
	[BOOT, "board pack relay", { relay: "pack", on: true }, { prompts: 0, on: true }],
	[BOOT, "no relay", { relay: "none" }, { prompts: 0, on: false }],
);

for (const [rel, name, setup, want] of cases) {
	const tag = `${rel.split("/").pop()}: ${name}`;
	try {
		const w = macro(rel, machine(setup));
		if (w.prompts !== want.prompts) failures.push(`${tag}: ${w.prompts} prompt(s), should be ${want.prompts}`);
		if (powerOn(w) !== want.on) failures.push(`${tag}: power ${powerOn(w) ? "on" : "off"} after, should be ${want.on ? "on" : "off"}`);
		if (want.sends && !w.sent.includes(want.sends)) failures.push(`${tag}: didn't send ${want.sends} (sent: ${w.sent.join(" | ")})`);
		const warned = w.sent.some((c) => /^echo\b/.test(c) && /E-stop input/.test(c));
		if (want.warns && !warned) failures.push(`${tag}: should say the E-stop input isn't set up (sent: ${w.sent.join(" | ")})`);
		if (!want.warns && warned) failures.push(`${tag}: says the E-stop input isn't set up, but it is (or there's none)`);
		const relayCodes = w.sent.filter((c) => /^(M80|M81|M42)\b/.test(c));
		if (relayCodes.length > (want.sends ? 1 : 0)) failures.push(`${tag}: switched more than once: ${relayCodes.join(" | ")}`);
	} catch (e) {
		failures.push(`${tag}: ${e.message}`);
	}
}

// --- Power starts off (#188) ---------------------------------------------------------------------

{
	// A start with an older estop.g: the state says on. M80.9 has to ask, and turn it on.
	const w = macro(BOOT, machine({ relay: "atx", on: true }));
	macro("macros/utilities/M80.9.g", w);
	if (w.prompts !== 1 || !powerOn(w)) failures.push(`after a start, M80.9 should ask and turn the power on (${w.prompts} prompt(s), power ${powerOn(w) ? "on" : "off"})`);

	const src = readFileSync(join(ROOT, "macros/system/nxt.g"), "utf8");
	const call = src.indexOf('M98 P"nxt-power-boot.g"');
	if (call < 0) failures.push("nxt.g: doesn't run nxt-power-boot.g");
	else {
		if (!/if \{ var\.nxtFirstRun \}\n    M98 P"nxt-power-boot\.g"/.test(src)) failures.push("nxt.g: must run nxt-power-boot.g only on its first run after a start");
		if (src.indexOf("var nxtFirstRun = { !exists(global.nxtVarsLoaded) }") > src.indexOf("global nxtVarsLoaded=true")) failures.push("nxt.g: nxtFirstRun must be set before nxtVarsLoaded");
		if (call < src.lastIndexOf('M98 P"nxt-user-vars.g"')) failures.push("nxt.g: nxt-power-boot.g must run after nxt-user-vars.g, which has the Machine Power setting");
	}
	const conf = readFileSync(join(ROOT, "ui/src/components/panels/ConfigurationPanel.vue"), "utf8");
	if (!conf.includes(`'M98 P"nxt-power-boot.g"'`)) failures.push("ConfigurationPanel.vue: must run nxt-power-boot.g when Machine Power is turned on");
}

// --- Board pack: leave an ATX relay alone ------------------------------------------------------

/** The if-conditions a line sits under. */
function conditionsOver(lines, idx) {
	const out = [];
	let indent = lines[idx].indent;
	for (let i = idx - 1; i >= 0 && indent > 0; i--) {
		if (lines[i].indent < indent) {
			out.push(lines[i].code);
			indent = lines[i].indent;
		}
	}
	return out;
}

const NO_ATX = /^if \{\s*state\.atxPowerPort == null\s*\}$/;
const BOARD = "macros/nxt-config/board/scylla1_0_h723";
for (const [rel, what, re] of [
	[`${BOARD}/gpio.g`, "creates gpOut 5", /^M950 P5\b/],
	[`${BOARD}/gpio-role-defaults.g`, "sets nxtRelayID", /^(?:set )?global[ .]nxtRelayID\s*=/],
]) {
	const lines = codeLines(rel);
	const hits = lines.map((l, i) => (re.test(l.code) ? i : -1)).filter((i) => i >= 0);
	if (hits.length === 0) failures.push(`${rel}: no line that ${what}`);
	for (const i of hits) {
		if (!conditionsOver(lines, i).some((c) => NO_ATX.test(c))) {
			failures.push(`${rel}:${lines[i].n}: ${what} without checking state.atxPowerPort == null`);
		}
	}
}
for (const v of ["motor-24v", "motor-48v"]) {
	const lines = codeLines(`${BOARD}/${v}/entry.g`).map((l) => l.code);
	const estop = lines.findIndex((c) => /^M98 P"estop\.g"/.test(c));
	const gpio = lines.findIndex((c) => /gpio\.g"/.test(c));
	if (estop < 0 || gpio < 0 || estop > gpio) failures.push(`${BOARD}/${v}/entry.g: estop.g must run before gpio.g`);
}

// --- E-stop examples: don't replace the machine's own files ---------------------------------------

const RRF_CONFIGS_NAMES = ["estop.g", "estop.g.example", "trigger2.g", "trigger2.g.example"];
function walk(dir) {
	return readdirSync(dir).flatMap((f) => {
		const p = join(dir, f);
		return statSync(p).isDirectory() ? walk(p) : [p];
	});
}
for (const p of walk(join(ROOT, "macros"))) {
	if (RRF_CONFIGS_NAMES.includes(p.split("/").pop().toLowerCase())) {
		failures.push(`${relative(ROOT, p)}: installs over the machine's own E-stop file; name it nxt-*`);
	}
}
for (const rel of ["macros/system/nxt-estop.g.example", "macros/system/nxt-trigger2.g.example"]) {
	if (!existsSync(join(ROOT, rel))) failures.push(`${rel}: missing`);
}

// --- E-stop input setting (#180) ------------------------------------------------------------------

/** Files under dir whose path matches re. */
const filesUnder = (dir, re) => walk(join(ROOT, dir)).filter((p) => re.test(p));
for (const p of [...filesUnder("macros", /\.g$/), ...filesUnder("ui/src", /\.(ts|vue)$/)]) {
	const comment = p.endsWith(".g") ? /;.*$/ : /\/\/.*$/;
	readFileSync(p, "utf8").split("\n").forEach((line, i) => {
		if (/gpIn\s*(\?\.)?\s*\[\s*0\s*\]/.test(line.replace(comment, ""))) {
			failures.push(`${relative(ROOT, p)}:${i + 1}: reads gpIn 0 for the E-stop; use nxtEstopInput / nxtEstopPressed (estopState in the UI)`);
		}
	});
}
const want = (rel, re, why) => {
	if (!re.test(readFileSync(join(ROOT, rel), "utf8"))) failures.push(`${rel}: ${why}`);
};
want("ui/src/components/panels/MachineStatusPanel.vue", /estopState\(/, "the E-stop indicator must use estopState (nxtMachinePower.ts) with nxtEstopInput / nxtEstopPressed");
want("macros/system/nxt-vars.g", /^global nxtEstopInput = 0\b/m, "must declare nxtEstopInput = 0 (nxt's example input)");
want("macros/system/nxt-vars.g", /^global nxtEstopPressed = 1\b/m, "must declare nxtEstopPressed = 1");
const PERSIST = "ui/src/utils/nxtUserVarsPersistence.ts";
for (const key of ["nxtEstopInput", "nxtEstopPressed"]) {
	want(PERSIST, new RegExp(`^  '${key}',$`, "m"), `${key} must be in the persisted keys`);
	want(PERSIST, new RegExp(`draft\\.${key} = .*readFirmwareGlobal\\(globalVal, '${key}'\\)`), `snapshotConfigFromOm must read ${key}`);
	want(PERSIST, new RegExp(`set global\\.${key} = \\$\\{`), `buildNxtUserVarsGcode must write ${key}`);
	want("ui/src/components/panels/ConfigurationPanel.vue", new RegExp(`:model-value="configDraft\\.${key}"`), `Configuration must have a field for ${key}`);
}

if (failures.length) {
	console.error("check-machine-power: FAIL");
	for (const f of failures) console.error("  -", f);
	process.exit(1);
}
console.log(`check-machine-power: OK (${cases.length} macro runs)`);
