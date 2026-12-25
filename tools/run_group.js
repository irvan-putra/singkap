#!/usr/bin/env node
// Runs one group of checks, or every group, in the order tools/check_groups.json lists them.
// Each step is an npm script, so the command lives in package.json and the order lives in
// one file that the local command and the CI jobs both read.
//   node tools/run_group.js all     every group, in order (what npm run check runs)
//   node tools/run_group.js web     one group
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const CONFIG = path.join(__dirname, "check_groups.json");

/** @returns {{groups: Record<string, string[]>}} */
function config() {
  return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
}

/**
 * The steps to run for a group name, or every step for "all".
 * @param {{groups: Record<string, string[]>}} cfg
 * @param {string} name
 * @returns {string[]}
 */
function stepsFor(cfg, name) {
  if (name === "all") return Object.values(cfg.groups).flat();
  const steps = cfg.groups[name];
  if (!steps)
    throw new Error(
      "run_group: no group named " +
        name +
        ". Groups: all, " +
        Object.keys(cfg.groups).join(", "),
    );
  return steps;
}

/**
 * @param {string} name
 * @param {{cfg?: {groups: Record<string, string[]>}, run?: (step: string) => number}} [opts]
 * @returns {number} 0 when every step passed, the failing step's exit code otherwise
 */
function main(name, opts) {
  const o = Object.assign(
    {
      cfg: config(),
      /* c8 ignore next 6 -- the default runner shells out to npm; the tests inject one */
      run: (/** @type {string} */ step) => {
        const done = spawnSync("npm", ["run", step], {
          stdio: "inherit",
        }).status;
        // `status || 1` was the bug that made every passing step read as a failure: 0 is falsy.
        return done === null ? 1 : done;
      },
    },
    opts,
  );
  for (const step of stepsFor(o.cfg, name)) {
    console.log("== " + step);
    const code = o.run(step);
    if (code !== 0) return code;
  }
  console.log("all checks passed");
  return 0;
}

module.exports = { CONFIG, config, main, stepsFor };

/* c8 ignore next 1 -- the CLI entry point is run by npm, not by a unit test */
if (require.main === module) process.exitCode = main(process.argv[2] || "all");
