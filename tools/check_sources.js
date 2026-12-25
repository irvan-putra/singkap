// SOURCES.md is the list of links this repository's subject came with, and a list nobody can
// read as a list is not one. Each entry is a list item with four parts, in this order: the
// date, the link in angle brackets, what it is, and where this repository uses it. A missing
// part fails here with the line number, and a "used in" file that does not exist fails too.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { start } = require("./cli.js");

const FILE = "SOURCES.md";
const DATE = /^(\d{1,2}) ([A-Z][a-z]+) (\d{4}):/;
const LINK = /^<([a-z][a-z0-9+.-]*:\/\/[^>\s]+)>/i;
const USED = /Used in (.+)\.$/;
const NOT_USED = /Not used in this repo\.$/;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * The canonical form of a link: no scheme, no leading www., no query, no trailing slash, so
 * the same address written two ways is one address rather than a duplicate.
 * @param {string} link
 */
function canonical(link) {
  return link
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .split("?")[0]
    .replace(/\/+$/, "")
    .toLowerCase();
}

/**
 * The entries in SOURCES.md, with what is wrong with each. Fenced code blocks are skipped:
 * an example inside a fence is documentation, not an entry.
 * @param {string} text
 * @param {(file: string) => boolean} exists
 * @returns {{line: number, why: string}[]}
 */
function check(text, exists) {
  /** @type {{line: number, why: string}[]} */
  const out = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  let fence = false;
  text.split("\n").forEach((line, index) => {
    const at = index + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      return;
    }
    if (fence || !line.startsWith("- ")) return;
    const rest = line.slice(2).trim();
    const date = rest.match(DATE);
    if (!date) {
      out.push({ line: at, why: "no date at the start, as 9 December 2026:" });
      return;
    }
    if (!MONTHS.includes(date[2])) {
      out.push({ line: at, why: "not a month: " + date[2] });
      return;
    }
    const afterDate = rest.slice(date[0].length).trim();
    const link = afterDate.match(LINK);
    if (!link) {
      out.push({ line: at, why: "no link in angle brackets after the date" });
      return;
    }
    const key = canonical(link[1]);
    if (seen.has(key)) {
      out.push({ line: at, why: "the same link as line " + seen.get(key) });
      return;
    }
    seen.set(key, at);
    const afterLink = afterDate.slice(link[0].length).trim();
    const used = afterLink.match(USED);
    if (!used) {
      if (!NOT_USED.test(afterLink))
        out.push({
          line: at,
          why: 'no "Used in `file`." or "Not used in this repo." at the end',
        });
      return;
    }
    for (const name of used[1].matchAll(/`([^`]+)`/g))
      if (!exists(name[1]))
        out.push({
          line: at,
          why: "used in a file that is not here: " + name[1],
        });
  });
  return out;
}

/** @param {string} root */
function checkRepo(root) {
  const text = fs.readFileSync(path.join(root, FILE), "utf8");
  return check(text, (file) => fs.existsSync(path.join(root, file)));
}

module.exports = { FILE, canonical, check, checkRepo, main };

/**
 * The command: prints every unreadable entry, and returns the exit code.
 * @param {string} [root]
 * @returns {number}
 */
function main(root) {
  const at = root || path.join(__dirname, "..");
  if (!fs.existsSync(path.join(at, FILE))) {
    console.error(FILE + " is missing, so there is no list to read");
    return 1;
  }
  const found = checkRepo(at);
  if (found.length === 0) {
    console.log("sources: every entry has its four parts");
    return 0;
  }
  for (const bad of found)
    console.error(FILE + ":" + bad.line + ": " + bad.why);
  return 1;
}

start(require.main === module, () => {
  process.exitCode = main();
});
