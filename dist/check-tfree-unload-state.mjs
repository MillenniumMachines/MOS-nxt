#!/usr/bin/env node
/**
 * tfree.g leaves nxtToolChangeState at 2 for tpre/tpost to carry on. When the change has
 * no new tool (T-1), RRF runs neither, so tfree must end with null instead; a leftover 2
 * makes DWC treat the machine as mid-change (Enable Probe and M5016 blocked).
 *
 * Runs tfree's code after the operator's Remove prompt (the Cancel branch and the end)
 * through a small evaluator, with the change's target read from the object model as
 * RRF 3.7 (move.motionSystems[0].nextTool) or older RRF (state.nextTool) exposes it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REL = "macros/tooling/tfree.g";
const failures = [];

function codeLines(text) {
	const out = [];
	text.split(/\r?\n/).forEach((raw, i) => {
		const code = raw.split(";")[0].replace(/\s+$/, "");
		if (!code.trim()) return;
		out.push({ n: i + 1, indent: code.length - code.trimStart().length, code: code.trim() });
	});
	return out;
}

/** RRF expression → JS, for the few object-model names tfree's tail uses. */
function toJs(expr, om) {
	const js = expr
		.replace(/exists\(move\.motionSystems\)/g, om.motionSystems ? "true" : "false")
		.replace(/#move\.motionSystems/g, om.motionSystems ? "1" : "0")
		.replace(/move\.motionSystems\[0\]\.nextTool/g, "om.nextTool")
		.replace(/exists\(state\.nextTool\)/g, "true")
		.replace(/state\.nextTool/g, "om.nextTool")
		.replace(/state\.currentTool/g, "om.currentTool")
		.replace(/\bvar\.(\w+)/g, "v.$1")
		.replace(/\bglobal\.(\w+)/g, "g.$1");
	if (/[a-z]+\.[a-z]/i.test(js.replace(/\b(om|v|g)\.\w+/g, ""))) throw new Error(`unmodelled expression: ${expr}`);
	return js;
}

function evaluate(expr, ctx) {
	const js = toJs(expr.replace(/^\{\s*|\s*\}$/g, ""), ctx.om);
	return Function("om", "v", "g", `return (${js});`)(ctx.om, ctx.v, ctx.g);
}

/** Run lines[from..] at the given indent; returns "M99" if the macro returned. */
function run(lines, from, to, indent, ctx) {
	let i = from;
	let taken = false; // an if/elif in this chain already ran
	while (i < to) {
		const l = lines[i];
		if (l.indent < indent) break;
		let end = i + 1;
		while (end < to && lines[end].indent > l.indent) end++;
		const m = l.code.match(/^(if|elif)\s+(\{.*\})$/);
		if (m || l.code === "else") {
			if (m && m[1] === "if") taken = false;
			const go = !taken && (l.code === "else" || evaluate(m[2], ctx));
			if (go) {
				taken = true;
				if (run(lines, i + 1, end, lines[i + 1]?.indent ?? l.indent + 1, ctx) === "M99") return "M99";
			}
		} else if (l.code === "M99") {
			return "M99";
		} else {
			taken = false;
			let a;
			if ((a = l.code.match(/^var\s+(\w+)\s*=\s*(.+)$/))) ctx.v[a[1]] = evaluate(a[2], ctx);
			else if ((a = l.code.match(/^set\s+var\.(\w+)\s*=\s*(.+)$/))) ctx.v[a[1]] = evaluate(a[2], ctx);
			else if ((a = l.code.match(/^set\s+global\.(\w+)\s*=\s*(.+)$/))) ctx.g[a[1]] = evaluate(a[2], ctx);
			else if (!/^(echo|T)\b/.test(l.code)) throw new Error(`line ${l.n}: unmodelled command: ${l.code}`);
		}
		i = end;
	}
	return null;
}

let text = null;
try {
	text = readFileSync(join(ROOT, REL), "utf8");
} catch (e) {
	failures.push(`${REL}: ${e.message}`);
}

if (text != null) {
	const lines = codeLines(text);
	// Start at the top-level Cancel check that follows the Remove prompts.
	const start = lines.findIndex((l) => l.indent === 0 && l.code === "if { input != 0 }");
	if (start < 0) {
		failures.push(`${REL}: no top-level "if { input != 0 }" after the Remove prompt`);
	} else {
		const cases = [
			{ why: "T-1, removal confirmed (RRF 3.7)", om: { motionSystems: true, nextTool: -1, currentTool: 5 }, input: 0, want: { nxtToolChangeState: null } },
			{ why: "T-1, removal confirmed (older RRF, state.nextTool)", om: { motionSystems: false, nextTool: -1, currentTool: 5 }, input: 0, want: { nxtToolChangeState: null } },
			{ why: "T49 over T5, removal confirmed", om: { motionSystems: true, nextTool: 49, currentTool: 5 }, input: 0, want: { nxtToolChangeState: 2 } },
			{ why: "T5 over T49, removal confirmed", om: { motionSystems: true, nextTool: 5, currentTool: 49 }, input: 0, want: { nxtToolChangeState: 2 } },
			{ why: "T49 over T5, removal cancelled", om: { motionSystems: true, nextTool: 49, currentTool: 5 }, input: 1, want: { nxtToolChangeState: 2, nxtToolChangeCancelled: true } },
		];
		for (const c of cases) {
			const tail = lines.slice(start).map((l) => (l.code === "if { input != 0 }" ? { ...l, code: `if { ${c.input} != 0 }` } : l));
			const ctx = { om: c.om, v: {}, g: { nxtToolChangeState: 1, nxtToolChangeCancelled: false } };
			try {
				run(tail, 0, tail.length, 0, ctx);
			} catch (e) {
				failures.push(`${REL}: ${c.why}: ${e.message}`);
				continue;
			}
			for (const [k, want] of Object.entries(c.want)) {
				if (ctx.g[k] !== want) failures.push(`${REL}: ${c.why}: ${k} = ${JSON.stringify(ctx.g[k])}, want ${JSON.stringify(want)}`);
			}
		}
	}
}

if (failures.length) {
	console.error("check-tfree-unload-state: FAIL");
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
console.log("check-tfree-unload-state: ok");
