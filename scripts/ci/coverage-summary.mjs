#!/usr/bin/env node
// Prints a Markdown coverage table for the CI job summary. Coverage is reported, never enforced.
//
//   node scripts/ci/coverage-summary.mjs [--rust <cargo llvm-cov --json --summary-only file>]
//                                        [--frontend <Vitest coverage-summary.json>]
//
// A missing file is reported as a row saying so, rather than failing the job.
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: { rust: { type: "string" }, frontend: { type: "string" } },
});

const pct = (covered, total) => (total === 0 ? "n/a" : `${((covered / total) * 100).toFixed(1)}%`);
const cell = (covered, total) => `${pct(covered, total)} (${covered}/${total})`;

function rustRow(file) {
  const totals = JSON.parse(readFileSync(file, "utf8")).data[0].totals;
  const { lines, functions, regions } = totals;
  return `| Rust | ${cell(lines.covered, lines.count)} | ${cell(functions.covered, functions.count)} | ${cell(regions.covered, regions.count)} |`;
}

function frontendRow(file) {
  const { lines, functions, branches } = JSON.parse(readFileSync(file, "utf8")).total;
  return `| Frontend | ${cell(lines.covered, lines.total)} | ${cell(functions.covered, functions.total)} | ${cell(branches.covered, branches.total)} |`;
}

const rows = [];
for (const [name, file, row] of [
  ["Rust", values.rust, rustRow],
  ["Frontend", values.frontend, frontendRow],
]) {
  if (!file) continue;
  rows.push(existsSync(file) ? row(file) : `| ${name} | no report at \`${file}\` | | |`);
}

console.log(
  [
    "### Coverage",
    "",
    "| Suite | Lines | Functions | Branches (Rust: regions) |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n"),
);
