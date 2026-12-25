// Checks the links this repository owns: the relative ones between its own files, and the
// fragments they point at. External addresses are not contacted, so this runs in CI without
// a network and cannot turn red because somebody else's site is down.
//
// A relative link that names a file this repository does not have is the failure this
// exists for: a page that links to a moved file still renders, and nobody clicks every link.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./cli.js");

const ROOT = path.join(__dirname, "..");

/**
 * Links written in an HTML file: href and src, in document order.
 * @param {string} text
 * @returns {string[]}
 */
function htmlLinks(text) {
  /** @type {string[]} */
  const out = [];
  for (const match of text.matchAll(/(?:href|src)="([^"]*)"/g))
    out.push(match[1]);
  return out;
}

/**
 * Links written in Markdown: [text](target) and <https://...>.
 * @param {string} text
 * @returns {string[]}
 */
function markdownLinks(text) {
  /** @type {string[]} */
  const out = [];
  for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) out.push(match[1]);
  for (const match of text.matchAll(/<([a-z][a-z0-9+.-]*:\/\/[^>\s]+)>/gi))
    out.push(match[1]);
  return out;
}

/**
 * Whether a link is this repository's business. A scheme is somebody else's, and an empty
 * target is a link written in an example.
 * @param {string} target
 * @returns {boolean}
 */
function local(target) {
  return (
    target !== "" &&
    !/^[a-z][a-z0-9+.-]*:/i.test(target) &&
    !target.startsWith("//")
  );
}

/**
 * The ids a page defines, for checking a fragment.
 * @param {string} text
 * @returns {Set<string>}
 */
function ids(text) {
  /** @type {Set<string>} */
  const out = new Set();
  for (const match of text.matchAll(/\sid="([^"]+)"/g)) out.add(match[1]);
  return out;
}

/**
 * Every link in one file, resolved against the repository, with what is wrong with it.
 * @param {string} root
 * @param {string} file path relative to root
 * @param {(file: string) => string} read
 * @returns {{file: string, target: string, why: string}[]}
 */
function checkFile(root, file, read) {
  const text = read(file);
  const targets = file.endsWith(".html")
    ? htmlLinks(text)
    : markdownLinks(text);
  /** @type {{file: string, target: string, why: string}[]} */
  const out = [];
  for (const target of targets) {
    if (!local(target)) continue;
    const [where, fragment] = target.split("#");
    const resolved =
      where === ""
        ? file
        : path.relative(root, path.resolve(root, path.dirname(file), where));
    const full = path.join(root, resolved);
    if (!fs.existsSync(full)) {
      out.push({ file, target, why: "no such file: " + resolved });
      continue;
    }
    if (
      fragment &&
      resolved.endsWith(".html") &&
      !ids(read(resolved)).has(fragment)
    )
      out.push({ file, target, why: "no id=" + fragment + " in " + resolved });
  }
  return out;
}

/**
 * Every file this check reads: the site, and the Markdown at the root.
 * @param {string} root
 * @returns {string[]}
 */
function files(root) {
  /** @type {string[]} */
  const out = [];
  for (const name of fs.readdirSync(path.join(root, "site")).sort())
    if (name.endsWith(".html")) out.push(path.join("site", name));
  for (const name of fs.readdirSync(root).sort())
    if (name.endsWith(".md")) out.push(name);
  return out;
}

/** @param {string} root */
function check(root) {
  const read = (/** @type {string} */ file) =>
    fs.readFileSync(path.join(root, file), "utf8");
  return files(root).flatMap((file) => checkFile(root, file, read));
}

module.exports = {
  check,
  checkFile,
  files,
  htmlLinks,
  ids,
  local,
  markdownLinks,
  main,
};

/**
 * The command: prints every bad link, and returns the exit code.
 * @param {string} [root]
 * @returns {number}
 */
function main(root) {
  const found = check(root || ROOT);
  if (found.length === 0) {
    console.log("links: every local link and fragment resolves");
    return 0;
  }
  for (const bad of found)
    console.error(bad.file + ": " + bad.target + ": " + bad.why);
  return 1;
}

start(require.main === module, () => {
  process.exitCode = main();
});
