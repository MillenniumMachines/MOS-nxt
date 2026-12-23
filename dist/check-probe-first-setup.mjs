#!/usr/bin/env node
/**
 * The touch probe and toolsetter can be set up on a new install (#190).
 * Before, their switches in Configuration needed the probe's deflection and the toolsetter's
 * position. Calibration measures both, but only with the switches on (M5016 needs both), and
 * "Save datum" waited for the deflection too, so a new install couldn't get past Configuration
 * without typing made-up values.
 *
 * Checks that:
 *   - ui/src/utils/nxtProbeFeatureSetup.ts passes its self-test;
 *   - with both switches on and nothing measured, Calibration's step 0 lets datum setup run,
 *     and after datum setup it lets Enable Probe run (nxtProbeSetupReadiness.ts);
 *   - Configuration's switches and Save, and Calibration's Save datum, don't wait for the
 *     deflection;
 *   - jobs do: M4006 stops one while the deflection is null or the factory zero, and a tool
 *     change without a toolsetter position goes to G37.1.
 */
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const fail = (m) => failures.push(m);

/** Run TypeScript that imports from ui/src/utils (type stripping, else tsx). */
function runTs(name, code) {
	let r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { cwd: ROOT, encoding: "utf8" });
	if (r.status !== 0 && /experimental-strip-types|Unknown|ERR_/.test(r.stderr || "")) {
		r = spawnSync("npx", ["--yes", "tsx", "--eval", code], { cwd: ROOT, encoding: "utf8" });
	}
	if (r.status !== 0) {
		const lines = (r.stderr || r.stdout || "unknown error").trim().split("\n");
		fail(`${name}: ${lines.find((l) => /^\s*\w*Error: /.test(l)) ?? lines.find((l) => /Error/.test(l)) ?? "failed"}`);
	}
}
const util = (f) => JSON.stringify(join(ROOT, "ui/src/utils", f));

runTs("nxtProbeFeatureSetup.ts", `import { runNxtProbeFeatureSetupSelfTest as t } from ${util("nxtProbeFeatureSetup.ts")};\nt();\n`);

runTs(
	"nxtProbeSetupReadiness.ts",
	`import { assessNxtProbeSetupReadiness as assess } from ${util("nxtProbeSetupReadiness.ts")};
const probes = [{ type: 5 }, { type: 8 }], axes = [{ homed: true }, { homed: true }, { homed: true }];
const fresh = { nxtFeatureTouchProbe: true, nxtFeatureToolSetter: true, nxtTouchProbeID: 0, nxtToolSetterID: 1,
  nxtProbeToolID: 49, nxtToolSetterPos: null, nxtTouchProbeRefPos: null, nxtDeltaMachine: null, nxtProbeDeflection: null };
const a = assess({ globalOm: fresh, probes, axes, tools: [] });
if (a.blockM5016) throw new Error("both on, nothing measured: datum setup is blocked");
if (!a.blockEnableProbe) throw new Error("Enable Probe should wait for datum setup");
const b = assess({ globalOm: { ...fresh, nxtToolSetterPos: [10, 20, -50], nxtTouchProbeRefPos: [30, 40, -56], nxtDeltaMachine: -6,
  nxtProbeVirtualTsZ: -50 }, probes, axes, tools: [] });
if (b.blockEnableProbe) throw new Error("after datum setup, without a deflection: Enable Probe is blocked by " + b.blockEnableProbeReasons.join(", "));
`,
);

/** The body of a method or computed in a panel's options object. */
function method(src, name) {
	const m = src.match(new RegExp(`^    (?:async )?${name}\\([^\\n]*\\{\\n([\\s\\S]*?)^    \\},?$`, "m"));
	return m ? m[1] : null;
}

const conf = read("ui/src/components/panels/ConfigurationPanel.vue");
for (const [name, fn] of [["touchProbeRequirementsMet", "touchProbeSetup"], ["toolSetterRequirementsMet", "toolSetterSetup"]]) {
	const b = method(conf, name);
	if (b == null || !b.includes(`${fn}(this.configDraft).canTurnOn`)) {
		fail(`ConfigurationPanel.vue: ${name} must be ${fn}(...).canTurnOn: what Calibration measures can't be needed to turn the switch on`);
	}
}
const save = method(conf, "saveConfiguration");
if (save == null) fail("ConfigurationPanel.vue: saveConfiguration not found");
else {
	const before = save.slice(0, save.indexOf("persistNxtUserConfig("));
	if (/deflectionConfigured|DeflectionIsSet|\.measured/i.test(before)) {
		fail("ConfigurationPanel.vue: Save must not wait for the probe deflection (it's measured later, in Calibration)");
	}
}

const cal = read("ui/src/components/panels/CalibrationPanel.vue");
const datumButton = cal.match(/<v-btn[^>]*@click="([^"]+)"[^>]*>\s*\{\{ t\('saveDatum'\) \}\}/);
if (!datumButton) fail("CalibrationPanel.vue: the Save datum button wasn't found");
else if (datumButton[1] !== "saveDatum") fail(`CalibrationPanel.vue: Save datum runs ${datumButton[1]}, which waits for the probe deflection`);
const saveDatum = method(cal, "saveDatum");
if (saveDatum != null && /deflectionSet|canSaveCalibration/.test(saveDatum)) fail("CalibrationPanel.vue: saveDatum waits for the probe deflection");

const m4006 = read("macros/utilities/M4006.g");
if (!/global\.nxtProbeDeflection == null \}\s*\n\s*abort/.test(m4006) || !/dx == 0 && var\.dy == 0[^\n]*\}\s*\n\s*abort/.test(m4006)) {
	fail("M4006.g: must stop a job while the probe deflection is null or the factory zero");
}
if (!/^M4006$/m.test(read("macros/utilities/M4005.g"))) fail("M4005.g: must run M4006 at job start");
const tpost = read("macros/tooling/tpost.g");
if ((tpost.match(/global\.nxtFeatureToolSetter && global\.nxtToolSetterPos != null/g) || []).length < 2 || !/^    G37\.1$/m.test(tpost)) {
	fail("tpost.g: a tool change with the toolsetter on but no position must go to G37.1");
}

if (failures.length) {
	console.error(`check-probe-first-setup: ${failures.length} problem(s)`);
	for (const f of failures) console.error("  - " + f);
	process.exit(1);
}
console.log("check-probe-first-setup: OK");
