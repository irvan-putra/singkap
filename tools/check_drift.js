// Fails when a committed file is not what the jar says it should be.
//
// The page and the JSON beside it are generated, so the question worth checking is not "is
// the HTML valid" but "does this HTML still describe this jar". Everything is rebuilt from
// the jar in data/jars and compared byte for byte; a page edited by hand, a jar swapped
// without a regeneration, or a page left behind after a version was removed all fail here.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { build } = require("./generate.js");
const { start } = require("./cli.js");

/**
 * Files this build owns that are on disk but no longer generated: a removed version's page
 * or data file. Only files matching the two generated shapes are reported, so the rest of
 * data/ and site/ is left alone.
 * @param {string} root
 * @param {Set<string>} expected
 * @returns {string[]}
 */
function stale(root, expected) {
  /** @type {string[]} */
  const out = [];
  const generated = [
    { dir: path.join(root, "data"), pattern: /^shadows-.+\.json$/ },
    { dir: path.join(root, "site"), pattern: /^(index|v-.+)\.html$/ },
  ];
  for (const { dir, pattern } of generated) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (pattern.test(name) && !expected.has(file)) out.push(file);
    }
  }
  return out;
}

/**
 * Compares every generated file with what is on disk.
 * @param {string} root
 * @returns {{missing: string[], differing: string[], stale: string[]}}
 */
function drift(root) {
  const expected = build(root);
  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const differing = [];
  for (const [file, content] of expected) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) missing.push(file);
    else if (fs.readFileSync(full, "utf8") !== content) differing.push(file);
  }
  return {
    missing,
    differing,
    stale: stale(
      root,
      new Set([...expected.keys()].map((f) => path.join(root, f))),
    ),
  };
}

/** One line per problem, or null when there is none. @param {ReturnType<typeof drift>} found */
function report(found) {
  const lines = [];
  for (const file of found.missing) lines.push("missing: " + file);
  for (const file of found.differing)
    lines.push("differs from the jar: " + file);
  for (const file of found.stale)
    lines.push(
      "generated but no longer produced: " +
        path.relative(path.join(__dirname, ".."), file),
    );
  if (lines.length === 0) return null;
  return lines.join("\n") + "\nrun `npm run generate` and commit the result";
}

/**
 * The command: prints what drifted, and returns the exit code.
 * @param {string} [root]
 * @returns {number}
 */
function main(root) {
  let found;
  try {
    found = report(drift(root || path.join(__dirname, "..")));
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    return 1;
  }
  if (found) {
    console.error(found);
    return 1;
  }
  console.log("drift: the page and the data match the jar");
  return 0;
}

module.exports = { drift, main, report, stale };

start(require.main === module, () => {
  process.exitCode = main();
});
