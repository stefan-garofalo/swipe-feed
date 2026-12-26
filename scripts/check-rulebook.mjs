#!/usr/bin/env node
// Structural check for the swipe-feed rulebook. Run: node scripts/check-rulebook.mjs
// Fails when Stefan's raw feedback leaks into the rulebook, when a rule title repeats,
// when a feedback id repeats, or when a required section or hard rule is missing.
import { existsSync, readFileSync } from "node:fs";

const promptPath = "skills/proposal-prompt.md";
const playbookPath = "skills/stefan-x-playbook/SKILL.md";
const logPath = "skills/feedback-log.md";
/** @type {string[]} */
const errors = [];

for (const p of [promptPath, playbookPath, logPath]) {
  if (!existsSync(p)) {
    errors.push(`missing ${p}`);
  }
}
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const prompt = readFileSync(promptPath, "utf-8");
const playbook = readFileSync(playbookPath, "utf-8");
const log = readFileSync(logPath, "utf-8");

/** @param {string} s - Text to normalize. */
const norm = (s) => s.toLowerCase().replaceAll(/[’‘]/gu, "'").replaceAll(/\s+/gu, " ").trim();

// 1. Raw feedback quotes (column "Stefan's words") must not appear in the rulebook.
const rows = log
  .split("\n")
  .filter((l) => l.startsWith("| ") && !l.startsWith("| id ") && !l.startsWith("|---"));
const ids = new Set();
for (const row of rows) {
  const cells = row
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length < 7) {
    errors.push(`feedback-log row has ${cells.length} columns, expected 7: ${row.slice(0, 80)}`);
    continue;
  }
  const id = cells[0] ?? "";
  const words = cells[3] ?? "";
  if (ids.has(id)) {
    errors.push(`feedback-log duplicate id ${id}`);
  }
  ids.add(id);
  const w = norm(words);
  // Kept verbatim as the hard delegation rule.
  if (w === "no porcodio have neon dig through") {
    continue;
  }
  if (w.length < 25 || w.startsWith("(no verbatim")) {
    continue;
  }
  for (const part of w.split(" / ")) {
    if (part.length < 25) {
      continue;
    }
    for (const [name, text] of [
      [promptPath, prompt],
      [playbookPath, playbook],
    ]) {
      if (norm(text).includes(part)) {
        errors.push(`${name} quotes raw feedback ${id}: "${part.slice(0, 60)}"`);
      }
    }
  }
}

// 2. Rule titles are unique inside each file.
for (const [name, text] of [
  [promptPath, prompt],
  [playbookPath, playbook],
]) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const m of text.matchAll(/^(?:\d+\.|-)\s+\*\*(?<title>[^*]+)\*\*/gmu)) {
    const title = norm(m.groups?.title ?? "").replace(/[.:]$/u, "");
    seen.set(title, (seen.get(title) ?? 0) + 1);
  }
  for (const [title, n] of seen) {
    if (n > 1) {
      errors.push(`${name} repeats rule title "${title}" ${n} times`);
    }
  }
}

// 3. Required sections and hard rules.
const required = [
  [promptPath, prompt, "## 1. Conflict rule: latest steer wins"],
  [promptPath, prompt, "## 3. Topic and rejection gates"],
  [promptPath, prompt, "## 7. Story threads and beats (confirmed 25 Dec 2026)"],
  [promptPath, prompt, "Broad, high-signal takes only"],
  [promptPath, prompt, "Neon digs, not CMO"],
  [promptPath, prompt, "Rejected angles, do not re-propose"],
  [playbookPath, playbook, "## Feedback intake flow"],
  [playbookPath, playbook, "## Hard delegation rule: Neon digs, CMO does not"],
  [playbookPath, playbook, "NO PORCODIO HAVE NEON DIG THROUGH"],
  [playbookPath, playbook, "node scripts/check-rulebook.mjs"],
  [playbookPath, playbook, ".feedback-intake.lock"],
  [playbookPath, playbook, "/workspace/cmo/feedback-inbox/"],
];
for (const [name, text, needle] of required) {
  if (!text.includes(needle)) {
    errors.push(`${name} is missing "${needle}"`);
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`rulebook ok (${rows.length} feedback rows checked)`);
