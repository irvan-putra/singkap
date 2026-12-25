// Writes the catalogue and the page from the jars in data/jars.
//
// The page is generated, never edited: everything on it is a count or a name that came out
// of a jar, and tools/check_drift.js rebuilds both from the jar and fails when what is
// committed differs. The same jar always gives the same bytes, so a regeneration diffs
// cleanly and a real change is the only thing that shows up in review.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { readZip } = require("./jar.js");
const { catalogue } = require("./catalogue.js");
const { start } = require("./cli.js");

const JARS = path.join("data", "jars");
const ARTIFACT = "org.robolectric:shadows-framework";
const MAVEN =
  "https://repo1.maven.org/maven2/org/robolectric/shadows-framework";

/** The jar file name for a version. @param {string} version */
function jarName(version) {
  return "shadows-framework-" + version + ".jar";
}

/** HTML-escapes text that goes into the page. @param {string} text */
function esc(text) {
  return text
    .split("&")
    .join("&amp;")
    .split("<")
    .join("&lt;")
    .split(">")
    .join("&gt;")
    .split('"')
    .join("&quot;");
}

/** The data file name for a version. @param {string} version */
function dataName(version) {
  return "shadows-" + version + ".json";
}

/** Version strings compared as numbers, newest first. @param {string} a @param {string} b */
function newestFirst(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (right[i] || 0) - (left[i] || 0);
    if (diff !== 0) return diff;
  }
  // Every segment compared equal, so the versions are the same version.
  return 0;
}

/**
 * Every jar in data/jars, read into a catalogue, newest version first.
 * @param {string} root
 * @returns {ReturnType<typeof catalogue>[]}
 */
function readJars(root) {
  const dir = path.join(root, JARS);
  if (!fs.existsSync(dir)) return [];
  const versions = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".jar"))
    .map((name) => name.slice("shadows-framework-".length, -".jar".length))
    .sort(newestFirst);
  return versions.map((version) => {
    const bytes = fs.readFileSync(path.join(dir, jarName(version)));
    return catalogue(readZip(bytes), {
      version,
      artifact: ARTIFACT + ":" + version,
      jarFile: jarName(version),
      jarSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      jarBytes: bytes.length,
    });
  });
}

/**
 * The address of one version's page, from any other page in the same directory.
 * @param {string} version
 * @param {string} newest
 */
function pageHref(version, newest) {
  return version === newest ? "./" : "./v-" + version + ".html";
}

/** A number with thousands separators, so the counts read at a glance. @param {number} n */
function count(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * The version picker. One version has nothing to pick, so it is left out rather than shown
 * as a one-item list.
 * @param {string} version
 * @param {string[]} versions
 */
function picker(version, versions) {
  if (versions.length < 2) return "";
  const links = versions.map((each) => {
    const label = esc(each);
    return each === version
      ? '<li><span aria-current="page">' + label + "</span></li>"
      : '<li><a href="' +
          pageHref(each, versions[0]) +
          '">' +
          label +
          "</a></li>";
  });
  return (
    '<nav class="versions" aria-label="Robolectric version">\n' +
    "<h2>Version</h2>\n<ul>" +
    links.join("") +
    "</ul>\n</nav>\n"
  );
}

/**
 * One table row per shadow and target. `data-sdk` and `data-search` are what the page's
 * script reads, so the browser never has to parse a class name.
 * @param {{name: string, targets: {name: string, inAndroidSdk: boolean}[]}} shadow
 */
function rows(shadow) {
  const shadowName = esc(shadow.name);
  return shadow.targets
    .map((target) => {
      const badge = target.inAndroidSdk
        ? '<span class="badge sdk">yes</span>'
        : '<span class="badge hidden">no</span>';
      return (
        '<tr data-sdk="' +
        target.inAndroidSdk +
        '" data-search="' +
        esc((shadow.name + " " + target.name).toLowerCase()) +
        '"><td><code>' +
        shadowName +
        "</code></td><td><code>" +
        esc(target.name) +
        "</code></td><td>" +
        badge +
        "</td></tr>"
      );
    })
    .join("\n");
}

/**
 * The whole page for one version.
 * @param {ReturnType<typeof catalogue>} data
 * @param {string[]} versions every version this build knows, newest first
 */
function page(data, versions) {
  const hidden = data.hiddenCount;
  const inSdk = data.targetCount - hidden;
  const example = data.shadows.find(
    (shadow) =>
      shadow.targets[0].name ===
      "android.hardware.camera2.impl.CameraDeviceImpl",
  );
  const exampleLine = example
    ? "<p>Tonight's example: <code>android.hardware.camera2.CameraDevice</code> is not in this " +
      "list at all. What is here is <code>" +
      esc(example.targets[0].name) +
      "</code>, a hidden class, which is why a test that wants a camera device has to reach it " +
      "through <code>CameraManager</code> rather than by naming it.</p>"
    : "";
  const hiddenExample = data.shadows.find((shadow) =>
    shadow.targets.some((target) => !target.inAndroidSdk),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>singkap: what Robolectric ${esc(data.version)} shadows</title>
<meta name="description" content="Every class Robolectric ${esc(data.version)} shadows, the class its @Implements names, and whether that class is part of the Android SDK.">
<link rel="stylesheet" href="./style.css">
</head>
<body>
<header>
<p class="name">singkap</p>
<h1>What Robolectric ${esc(data.version)} shadows</h1>
<p class="lede">${count(data.shadowCount)} shadows among ${count(data.classCount)} classes in
<code>${esc(data.artifact)}</code>. ${count(hidden)} of them stand in for a class that is not in
the Android SDK, so no app code can name it.</p>
${picker(data.version, versions)}
</header>
<main>
<section id="why">
<h2>What the Android SDK flag decides</h2>
<p>Robolectric's <code>@Implements</code> annotation carries <code>isInAndroidSdk</code>. When it
is true the shadow covers a public Android class, and a test can name that class, mock it, or
assert against it. When it is false the shadow covers a hidden class, one that exists in the
platform's runtime but not in the SDK an app compiles against: the only way in is through a
public call that leads there.</p>
${exampleLine}
<p>The flag is a property of the annotation, not a judgement about the shadow. A shadow that
works perfectly is still marked false if the class it stands in for is hidden.</p>
${hiddenExample ? '<p>The list below marks every one: <span class="badge hidden">no</span> is a hidden class, <span class="badge sdk">yes</span> is a public one.</p>' : ""}
<dl class="counts">
<div><dt>Shadows</dt><dd>${count(data.shadowCount)}</dd></div>
<div><dt>In the Android SDK</dt><dd>${count(inSdk)}</dd></div>
<div><dt>Not in the Android SDK</dt><dd>${count(hidden)}</dd></div>
<div><dt>Classes in the jar</dt><dd>${count(data.classCount)}</dd></div>
</dl>
</section>
<section id="find">
<h2>Find one</h2>
<label for="q">Shadow class or the class it implements</label>
<p class="hint">Part of a name is enough. Names are matched as they are written, so
<code>CameraDeviceImpl</code> finds <code>android.hardware.camera2.impl.CameraDeviceImpl</code>
and <code>camera2</code> finds the whole package.</p>
<input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="CameraDevice">
<div class="modes" role="group" aria-label="Which shadows">
<button type="button" data-mode="all" aria-pressed="true">All ${count(data.targetCount)}</button>
<button type="button" data-mode="sdk" aria-pressed="false">In the SDK ${count(inSdk)}</button>
<button type="button" data-mode="hidden" aria-pressed="false">Not in the SDK ${count(hidden)}</button>
</div>
<p id="shown" role="status">All ${count(data.targetCount)} shown.</p>
<table>
<caption>Every shadow in ${esc(data.artifact)}, with the class it implements.</caption>
<thead>
<tr><th scope="col">Shadow</th><th scope="col">Implements</th><th scope="col">In the Android SDK</th></tr>
</thead>
<tbody>
${data.shadows.map(rows).join("\n")}
</tbody>
</table>
</section>
</main>
<footer>
<h2>Where this comes from</h2>
<p>Generated from <a href="${MAVEN}/${esc(data.version)}/${esc(data.jarFile)}">${esc(data.jarFile)}</a>,
Robolectric's own work under the MIT licence (Maven Central, ${count(data.jarBytes)} bytes, sha256
<code>${esc(data.jarSha256)}</code>) by
<code>npm run generate</code>. Nothing here is typed by hand, and <code>npm run check</code>
fails if this page and the jar disagree.</p>
<h2>Licence</h2>
<p>The generator is <a href="https://github.com/irvan-putra/singkap/blob/main/LICENSE">AGPL-3.0</a>.
The catalogue's data is facts about Robolectric's own classes. <i>Feist v Rural Telephone</i> (1991)
holds that facts are not copyrightable, and a compilation is protected only through the originality
of its selection and arrangement, which a complete list of class names does not have. The AGPL-3.0
licence covers the generator, not the data, so a reader can reuse the catalogue without inheriting
anything.</p>
<h2>How honest this is</h2>
<p>Built with AI assistance at Irvan Putra's direction, and he has not reviewed everything here.
See <a href="https://github.com/irvan-putra/singkap/blob/main/AI-DECLARATION.md">AI-DECLARATION.md</a>.</p>
</footer>
<script src="./app.js"></script>
</body>
</html>
`;
}

/**
 * Every file this build owns, as path to content. The caller writes them or compares them;
 * nothing in here touches the disk.
 * @param {string} root
 * @returns {Map<string, string>}
 */
function build(root) {
  const all = readJars(root);
  if (all.length === 0) throw new Error("no jars in " + JARS);
  const versions = all.map((data) => data.version);
  /** @type {Map<string, string>} */
  const files = new Map();
  for (const data of all) {
    files.set(
      path.join("data", dataName(data.version)),
      JSON.stringify(data, null, 2) + "\n",
    );
    const file =
      data.version === versions[0]
        ? path.join("site", "index.html")
        : path.join("site", "v-" + data.version + ".html");
    files.set(file, page(data, versions));
  }
  return files;
}

/** Writes every generated file under the repository root. @param {string} root */
function write(root) {
  for (const [file, content] of build(root)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
}

module.exports = {
  ARTIFACT,
  MAVEN,
  build,
  count,
  dataName,
  esc,
  jarName,
  newestFirst,
  page,
  pageHref,
  picker,
  main,
  readJars,
  rows,
  write,
};

/**
 * The command: writes every generated file and says which.
 * @param {string} [at]
 * @returns {number}
 */
function main(at) {
  const root = at || path.join(__dirname, "..");
  write(root);
  for (const file of build(root).keys()) console.log("wrote " + file);
  return 0;
}

start(require.main === module, () => {
  process.exitCode = main();
});
