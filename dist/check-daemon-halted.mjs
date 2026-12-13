#!/usr/bin/env node
/**
 * daemon.g's loop must end while the board is halted (#116). After M112 RRF refuses every
 * G/M code except status requests, M112 and M999, so a loop that keeps going floods the
 * board with "Machine is halted" errors and DWC can't connect to send M999. When daemon.g
 * ends, RRF runs it again 10 s later, so the condition is only checked every 10 s then.
 *
 * Evaluates the condition of daemon.g's top-level while against each state.status RRF 3.7
 * reports: false when halted, and when nxtDaemonEnabled is false or not declared; true in
 * every other status, "off" (motor power off) included, so the daemon still runs then.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/system/daemon.g";
const failures = [];

/** RRF expression → JS, for the names daemon.g's loop condition uses. */
function toJs(expr) {
	const js = expr
		.replace(/\bstate\.status\b/g, "om.status")
		.replace(/\bexists\(global\.(\w+)\)/g, '("$1" in g)')
		.replace(/\bglobal\.(\w+)/g, "g.$1");
	const rest = js.replace(/"[^"]*"/g, '""').replace(/\b(om|g)\.\w+/g, "");
	if (/[a-z_]+\s*[.(]/i.test(rest.replace(/\bin\b/g, ""))) throw new Error(`unmodelled expression: ${expr}`);
	return js;
}

function evaluate(expr, om, g) {
	// As in RRF, reading a global that isn't declared is an error; exists() is not.
	const globals = new Proxy(g, {
		get(t, k) {
			if (!(k in t)) throw new Error(`global.${String(k)} read but not declared`);
			return t[k];
		},
	});
	return Function("om", "g", `return (${toJs(expr)});`)(om, globals);
}

let text = null;
try {
	text = readFileSync(join(ROOT, REL), "utf8");
} catch (e) {
	failures.push(`${REL}: ${e.message}`);
}

if (text != null) {
	const loops = text
		.split(/\r?\n/)
		.map((raw) => raw.split(";")[0].replace(/\s+$/, ""))
		.filter((code) => /^while\b/.test(code));
	if (loops.length !== 1) {
		failures.push(`${REL}: want one top-level while, found ${loops.length}`);
	} else {
		const m = loops[0].match(/^while\s+\{(.*)\}$/);
		if (!m) {
			failures.push(`${REL}: while condition not in braces: ${loops[0]}`);
		} else {
			const on = { nxtDaemonEnabled: true };
			const running = ["idle", "busy", "processing", "pausing", "paused", "resuming", "cancelling",
				"changingTool", "simulating", "off"];
			const cases = [
				{ why: "halted, daemon enabled", om: { status: "halted" }, g: on, want: false },
				...running.map((status) => ({ why: `${status}, daemon enabled`, om: { status }, g: on, want: true })),
				{ why: "idle, daemon paused (M6525)", om: { status: "idle" }, g: { nxtDaemonEnabled: false }, want: false },
				{ why: "idle, nxtDaemonEnabled not declared", om: { status: "idle" }, g: {}, want: false },
				{ why: "halted, daemon paused", om: { status: "halted" }, g: { nxtDaemonEnabled: false }, want: false },
			];
			for (const c of cases) {
				let got;
				try {
					got = evaluate(m[1], c.om, c.g);
				} catch (e) {
					failures.push(`${REL}: ${c.why}: ${e.message}`);
					continue;
				}
				if (Boolean(got) !== c.want) failures.push(`${REL}: ${c.why}: loop ${got ? "runs" : "ends"}, want it to ${c.want ? "run" : "end"}`);
			}
		}
	}
}

if (failures.length) {
	console.error("check-daemon-halted: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-daemon-halted: ok");
