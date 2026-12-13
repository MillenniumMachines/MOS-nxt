#!/usr/bin/env node
/**
 * vue-i18n message syntax in ui/src/locales/*.json.
 *
 * DWC renders the plugin's strings with vue-i18n, which gives some characters
 * a meaning:
 *   |      separates plural forms. $t() without a count shows only the last
 *          form, so "span = |right − left|" showed as "right − left".
 *   @      starts a linked message (@:key).
 *   { }    wrap a placeholder ({0}, {name}) or a literal ({'|'}).
 * Used as plain text they break the message, often without an error.
 *
 * Checks every string: no | or @ outside a {'…'} literal, and every { … }
 * is a placeholder or a literal.
 *
 * Usage (from repo root):
 *   node dist/check-i18n-messages.mjs
 *
 * Exit 0 = pass, 1 = violations.
 */
"use strict";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const LOCALES = path.join(ROOT, "ui", "src", "locales");

const failures = [];

function checkMessage(file, key, msg) {
	// Remove placeholders ({0}, {name}) and literals ({'…'}); what is left is plain text.
	const braces = /\{\s*(?:[A-Za-z_][\w]*|\d+|'(?:[^'\\]|\\.)*')\s*\}/g;
	const text = msg.replace(braces, "");
	if (/[{}]/.test(text)) {
		failures.push(`${file} ${key}: { or } that is not a placeholder ({0}, {name}) or literal ({'x'})`);
	}
	if (text.includes("|")) {
		failures.push(`${file} ${key}: | is vue-i18n's plural separator; reword, or write {'|'}`);
	}
	if (text.includes("@")) {
		failures.push(`${file} ${key}: @ starts a vue-i18n linked message; reword, or write {'@'}`);
	}
}

function walk(file, node, prefix) {
	for (const [k, v] of Object.entries(node)) {
		const key = prefix ? `${prefix}.${k}` : k;
		if (typeof v === "string") {
			checkMessage(file, key, v);
		} else if (v && typeof v === "object") {
			walk(file, v, key);
		}
	}
}

const files = fs.readdirSync(LOCALES).filter((f) => f.endsWith(".json"));
if (files.length === 0) {
	failures.push(`no locale files in ${path.relative(ROOT, LOCALES)}`);
}
for (const f of files) {
	const rel = path.join("ui", "src", "locales", f);
	let data;
	try {
		data = JSON.parse(fs.readFileSync(path.join(LOCALES, f), "utf8"));
	} catch (e) {
		failures.push(`${rel}: invalid JSON (${e.message})`);
		continue;
	}
	walk(rel, data, "");
}

if (failures.length) {
	console.error("check-i18n-messages: FAIL");
	for (const f of failures) console.error(`  - ${f}`);
	process.exit(1);
}
console.log(`check-i18n-messages: OK (${files.join(", ")})`);
