// Fetches the two binaries the checks need into .tools/bin (gitignored). Pinned versions and
// sha256, checked before anything is unpacked, and safe to run every time: what is already
// there is skipped.
//
// Everything else comes from package-lock.json, so there is one pin per tool and no
// unpinned "whatever is installed" in the run.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const BINARIES = [
  {
    name: "gitleaks",
    version: "8.30.1",
    url: "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz",
    sha256: "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
    member: "gitleaks",
  },
  {
    name: "actionlint",
    version: "1.7.12",
    url: "https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz",
    sha256: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    member: "actionlint",
  },
];

/* c8 ignore start -- the real transport. The tests inject a fake, and the check runs
   exercise this path against the pinned release. */
/** @param {string} url @returns {Promise<Buffer>} */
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
 * Unpacks one member of a tar.gz into `dir`.
 * @param {Buffer} archive
 * @param {string} dir
 * @param {string} member
 */
function untar(archive, dir, member) {
  const tmp = path.join(dir, ".download.tar.gz");
  fs.writeFileSync(tmp, archive);
  execFileSync("tar", ["-xzf", tmp, "-C", dir, member], { stdio: "inherit" });
  fs.rmSync(tmp);
}

/**
 * Installs every binary that is not already installed.
 * @param {{dir?: string, get?: (url: string) => Promise<Buffer>, untar?: (archive: Buffer, dir: string, member: string) => void, say?: (line: string) => void, binaries?: typeof BINARIES}} [options]
 * @returns {Promise<string[]>} the binaries that are now in place
 */
async function install(options) {
  const opts = options || {};
  const dir = opts.dir || path.join(__dirname, "..", ".tools", "bin");
  const download = opts.get || get;
  const unpack = opts.untar || untar;
  const say = opts.say || ((line) => console.log(line));
  const binaries = opts.binaries || BINARIES;
  fs.mkdirSync(dir, { recursive: true });
  /** @type {string[]} */
  const have = [];
  for (const binary of binaries) {
    const target = path.join(dir, binary.name);
    if (!fs.existsSync(target)) {
      const archive = await download(binary.url);
      const digest = crypto.createHash("sha256").update(archive).digest("hex");
      if (digest !== binary.sha256)
        throw new Error(
          binary.name + ": sha256 is " + digest + ", expected " + binary.sha256,
        );
      unpack(archive, dir, binary.member);
      fs.chmodSync(target, 0o755);
      say("installed " + binary.name + " " + binary.version);
    } else say(binary.name + " " + binary.version + " is already here");
    have.push(target);
  }
  return have;
}

module.exports = { BINARIES, get, install, untar };

/* c8 ignore next 9 -- the CLI entry point is run by the checks, not by a unit test */
if (require.main === module) {
  install().then(
    (have) =>
      console.log(
        "tools: " + have.map((file) => path.basename(file)).join(", "),
      ),
    (error) => {
      console.error(error.message);
      process.exitCode = 1;
    },
  );
}
