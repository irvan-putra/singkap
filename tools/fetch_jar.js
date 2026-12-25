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
const path = require("node:path");
const { MAVEN } = require("./generate.js");
const { get } = require("./http.js");
const { start } = require("./cli.js");

const JARS = path.join(__dirname, "..", "data", "jars");

/**
 * The options, with every default filled.
 * @param {{get?: (url: string) => Promise<Buffer>, dir?: string}} [options]
 * @returns {{download: (url: string) => Promise<Buffer>, dir: string}}
 */
function settings(options) {
  const opts = options || {};
  return { download: opts.get || get, dir: opts.dir || JARS };
}

/**
 * Downloads one version, checks its published sha1, writes it, and returns the path.
 * @param {string} version
 * @param {{get?: (url: string) => Promise<Buffer>, dir?: string}} [options]
 * @returns {Promise<{file: string, sha256: string, bytes: number}>}
 */
async function fetchVersion(version, options) {
  const { download, dir } = settings(options);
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

/**
 * The command: adds one version, and returns the exit code. An async command, so the caller
 * waits for it before the process exits.
 * @param {string[]} argv
 * @param {{get?: (url: string) => Promise<Buffer>, dir?: string}} [options]
 * @returns {Promise<number>}
 */
async function main(argv, options) {
  const version = argv[0];
  if (!version) {
    console.error("usage: node tools/fetch_jar.js <version>");
    return 2;
  }
  try {
    const result = await fetchVersion(version, options);
    console.log(
      "wrote " +
        result.file +
        " (" +
        result.bytes +
        " bytes, sha256 " +
        result.sha256 +
        ")",
    );
    return 0;
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    return 1;
  }
}

module.exports = { fetchVersion, main, settings };

start(require.main === module, () => {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
});
