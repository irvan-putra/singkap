// Adds a Robolectric version to data/jars.
//
//     node tools/fetch_jar.js 4.14.1
//
// The jar comes from Maven Central and its published .sha1 has to match before anything is
// written, so a truncated download or a different file at that address stops here instead of
// becoming a page. Adding a version is the only manual step in this repository: everything
// after it is generated from the bytes.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const { MAVEN } = require("./generate.js");

const JARS = path.join(__dirname, "..", "data", "jars");

/* c8 ignore start -- the real transport. The tests inject a fake, and the check runs
   exercise this path against the pinned release. */
/**
 * One GET, following redirects, as a Buffer.
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
function get(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "user-agent": "singkap" } }, (res) => {
        const code = Number(res.statusCode);
        if (code >= 300 && code < 400 && res.headers.location)
          return resolve(get(new URL(res.headers.location, url).href));
        /* c8 ignore next -- a server that answers badly is not something the tests stand up */
        if (code !== 200) return reject(new Error(url + " answered " + code));
        /** @type {Buffer[]} */
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve(Buffer.concat(chunks)));
      })
      /* c8 ignore next -- a dead connection is not something the tests stand up */
      .on("error", reject);
  });
}

/* c8 ignore stop */
/**
 * Downloads one version, checks its published sha1, writes it, and returns the path.
 * @param {string} version
 * @param {{get?: (url: string) => Promise<Buffer>, dir?: string}} [options]
 * @returns {Promise<{file: string, sha256: string, bytes: number}>}
 */
async function fetchVersion(version, options) {
  const opts = options || {};
  const download = opts.get || get;
  const dir = opts.dir || JARS;
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("not a version: " + version + " (expected 1.2.3)");
  const base = MAVEN + "/" + version + "/shadows-framework-" + version;
  const jar = await download(base + ".jar");
  const published = (await download(base + ".jar.sha1"))
    .toString("utf8")
    .trim();
  const actual = crypto.createHash("sha1").update(jar).digest("hex");
  if (published !== actual)
    throw new Error(
      "sha1 mismatch for " +
        version +
        ": Maven Central publishes " +
        published +
        ", the download is " +
        actual,
    );
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "shadows-framework-" + version + ".jar");
  fs.writeFileSync(file, jar);
  return {
    file,
    sha256: crypto.createHash("sha256").update(jar).digest("hex"),
    bytes: jar.length,
  };
}

module.exports = { fetchVersion };

/* c8 ignore next 15 -- the CLI entry point is run by hand to add a version, not by a unit test */
if (require.main === module) {
  const version = process.argv[2];
  if (!version) {
    console.error("usage: node tools/fetch_jar.js <version>");
    process.exitCode = 2;
  } else
    fetchVersion(version).then(
      (result) =>
        console.log(
          "wrote " +
            result.file +
            " (" +
            result.bytes +
            " bytes, sha256 " +
            result.sha256 +
            ")",
        ),
      (error) => {
        console.error(error.message);
        process.exitCode = 1;
      },
    );
}
