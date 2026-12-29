#!/usr/bin/env node
// Measures what the site's own script executes in a real browser.
//
//     node tools/coverage.mjs
//
// Serves site/ over http, loads the page in headless Chrome, searches the
// table, switches both filters on and off, and prints the ranges V8 executed in
// site/app.js. Exits non-zero when a check fails, so a run that breaks the page
// is red.
//
// Needs Node 22 or newer (the CDP client is the global WebSocket) and a
// Chrome/Chromium binary (CHROME_PATH overrides the search).

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { collect } = require("./v8-coverage.cjs");

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  const path = normalize(
    decodeURIComponent(new URL(request.url, "http://x").pathname),
  );
  const file = join(SITE, path === "/" ? "index.html" : path);
  try {
    const body = await readFile(file);
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] || "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}/`;

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text,
    );
  }
  return result.result.value;
}

let result;
try {
  result = await collect({
    url: base,
    settleMs: 200,
    setup: async ({ cdp, sessionId, sleep }) => {
      const start = await evaluate(
        cdp,
        sessionId,
        'JSON.stringify([document.getElementById("shown").textContent, document.querySelectorAll("tbody tr").length, document.querySelectorAll("tbody tr:not([hidden])").length])',
      );
      const [status, rows, visible] = JSON.parse(start);
      check(
        "the table starts with every row shown",
        /^All \d+ shown\.$/.test(status) && rows === visible,
        start,
      );

      const searched = await evaluate(
        cdp,
        sessionId,
        '(function () { var q = document.getElementById("q"); q.value = "zzz-no-such-row"; q.dispatchEvent(new Event("input", {bubbles: true})); return JSON.stringify([document.getElementById("shown").textContent, document.querySelectorAll("tbody tr:not([hidden])").length]); })()',
      );
      const [searchStatus, searchVisible] = JSON.parse(searched);
      check(
        "a search with no match hides every row and says so",
        searchVisible === 0 && /^0 of \d+ shown\.$/.test(searchStatus),
        searched,
      );

      const sdk = await evaluate(
        cdp,
        sessionId,
        '(function () { var q = document.getElementById("q"); q.value = ""; q.dispatchEvent(new Event("input", {bubbles: true})); var b = document.querySelector(\'button[data-mode="sdk"]\'); b.click(); return JSON.stringify([b.getAttribute("aria-pressed"), document.getElementById("shown").textContent, document.querySelectorAll("tbody tr:not([hidden])").length]); })()',
      );
      const [sdkPressed, sdkStatus, sdkVisible] = JSON.parse(sdk);
      check(
        "the sdk filter narrows the table and marks itself pressed",
        sdkPressed === "true" && sdkVisible > 0 && sdkVisible < rows,
        sdk,
      );

      const hidden = await evaluate(
        cdp,
        sessionId,
        '(function () { var b = document.querySelector(\'button[data-mode="hidden"]\'); b.click(); return JSON.stringify([b.getAttribute("aria-pressed"), document.querySelectorAll("tbody tr:not([hidden])").length]); })()',
      );
      const [hiddenPressed, hiddenVisible] = JSON.parse(hidden);
      check(
        "the other filter takes over and marks itself pressed",
        hiddenPressed === "true" && hiddenVisible > 0,
        hidden,
      );

      const all = await evaluate(
        cdp,
        sessionId,
        '(function () { var b = document.querySelector(\'button[data-mode="all"]\'); b.click(); return JSON.stringify([b.getAttribute("aria-pressed"), document.getElementById("shown").textContent, document.querySelectorAll("tbody tr:not([hidden])").length]); })()',
      );
      const [allPressed, allStatus, allVisible] = JSON.parse(all);
      check(
        "clearing the filters shows every row again",
        allPressed === "true" &&
          allVisible === rows &&
          /^All \d+ shown\.$/.test(allStatus),
        all,
      );
    },
  });
} finally {
  server.close();
}

for (const { name, ok, detail } of checks) {
  console.log(
    `${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: got " + detail}`,
  );
}

const totals = new Map();
for (const entry of result.scripts) {
  if (!entry.url) continue;
  let covered = 0;
  let total = 0;
  for (const fn of entry.functions) {
    for (const range of fn.ranges) {
      total += 1;
      if (range.count > 0) covered += 1;
    }
  }
  const previous = totals.get(entry.url) || { covered: 0, total: 0 };
  totals.set(entry.url, {
    covered: previous.covered + covered,
    total: previous.total + total,
  });
}
const files = [...totals.entries()]
  .map(([url, counts]) => ({ url, ...counts }))
  .sort((a, b) => a.url.localeCompare(b.url));
const covered = files.reduce((n, f) => n + f.covered, 0);
const total = files.reduce((n, f) => n + f.total, 0);
console.log(
  `browser coverage (singkap): ${files.length} scripts, ranges ${covered}/${total}`,
);
for (const f of files)
  console.log(`  ${new URL(f.url).pathname} ${f.covered}/${f.total}`);
for (const error of result.consoleErrors) console.error(`page error: ${error}`);

process.exit(checks.every((c) => c.ok) ? 0 : 1);
