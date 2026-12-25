// Fetches the two binaries the checks need into .tools/bin (gitignored). Pinned versions and
// sha256, checked before anything is unpacked, and safe to run every time: what is already
// there is skipped.
//
// Everything else comes from package-lock.json, so there is one pin per tool and no
// unpinned "whatever is installed" in the run.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { get } = require("./http.js");
const { start } = require("./cli.js");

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
/**
 * The options, with every default filled: the directory the binaries live in, the real
 * transport, the real unpacker, a logger, and the pinned list.
 * @param {{dir?: string, get?: (url: string) => Promise<Buffer>, untar?: (archive: Buffer, dir: string, member: string) => void, say?: (line: string) => void, binaries?: typeof BINARIES}} [options]
 * @returns {{dir: string, download: (url: string) => Promise<Buffer>, unpack: (archive: Buffer, dir: string, member: string) => void, say: (line: string) => void, binaries: typeof BINARIES}}
 */
function settings(options) {
  const opts = options || {};
  return {
    dir: opts.dir || path.join(__dirname, "..", ".tools", "bin"),
    download: opts.get || get,
    unpack: opts.untar || untar,
    say: opts.say || ((line) => console.log(line)),
    binaries: opts.binaries || BINARIES,
  };
}

/**
 * Installs every binary that is not already installed.
 * @param {{dir?: string, get?: (url: string) => Promise<Buffer>, untar?: (archive: Buffer, dir: string, member: string) => void, say?: (line: string) => void, binaries?: typeof BINARIES}} [options]
 * @returns {Promise<string[]>} the binaries that are now in place
 */
async function install(options) {
  const { dir, download, unpack, say, binaries } = settings(options);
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

/**
 * The command: installs into the directory given, or the default one, and returns the code.
 * @param {string[]} argv
 * @param {{dir?: string, get?: (url: string) => Promise<Buffer>, untar?: (archive: Buffer, dir: string, member: string) => void, say?: (line: string) => void, binaries?: typeof BINARIES}} [options]
 * @returns {Promise<number>}
 */
async function main(argv, options) {
  const dir = argv[0];
  const opts = { ...options };
  if (dir) opts.dir = dir;
  try {
    const have = await install(opts);
    console.log("tools: " + have.map((file) => path.basename(file)).join(", "));
    return 0;
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    return 1;
  }
}

module.exports = { BINARIES, install, main, settings, untar };

start(require.main === module, () => {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
});
