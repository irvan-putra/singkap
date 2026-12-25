// Unit tests for the tools and the page script, no browser and no network.
// Run: npm run unit. Under `npm run coverage` (c8) every line, branch and function must be hit.
"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("node:child_process");
const { test: t } = require("node:test");

const jar = require("../tools/jar.js");
const catalogue = require("../tools/catalogue.js");
const generate = require("../tools/generate.js");
const drift = require("../tools/check_drift.js");
const fetchJar = require("../tools/fetch_jar.js");
const buildSite = require("../tools/build_site.js");
const links = require("../tools/check_links.js");
const sources = require("../tools/check_sources.js");
const bootstrap = require("../tools/bootstrap.js");
const http = require("../tools/http.js");
const groups = require("../tools/run_group.js");
const app = require("../site/app.js");

const ROOT = path.join(__dirname, "..");
const JAR = path.join(ROOT, "data", "jars", "shadows-framework-4.14.1.jar");

/** A throwaway directory with whatever a test puts in it. @param {Record<string, string>} files */
function temp(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "singkap-"));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  return dir;
}

/**
 * A class file built by hand, so the annotation shapes no jar here uses can be tested.
 * @param {{targets?: string[], inSdk?: boolean}} [options]
 * @returns {Buffer & {meta?: {enumTagAt: number}}}
 */
function craftClass(options) {
  const opts = options || {};
  const targets =
    opts.targets === undefined
      ? ["Landroid/view/View;", "Landroid/widget/TextView;"]
      : opts.targets;
  const inSdk = opts.inSdk !== false;
  /** @type {Buffer[]} */
  const pool = [];
  /** @type {Map<string, number>} */
  const index = new Map();
  let slots = 0;
  /**
   * @param {string} key
   * @param {Buffer} bytes
   * @param {number} [size] how many pool slots the entry takes
   */
  const add = (key, bytes, size) => {
    if (!index.has(key)) {
      pool.push(bytes);
      index.set(key, slots + 1);
      slots += size || 1;
    }
    return /** @type {number} */ (index.get(key));
  };
  /** @param {string} text */
  const utf8 = (text) => {
    const body = Buffer.from(text, "utf8");
    const head = Buffer.alloc(3);
    head[0] = 1;
    head.writeUInt16BE(body.length, 1);
    return add("u:" + text, Buffer.concat([head, body]));
  };
  /** @param {string} name */
  const cls = (name) => {
    const at = utf8(name);
    const bytes = Buffer.alloc(3);
    bytes[0] = 7;
    bytes.writeUInt16BE(at, 1);
    return add("c:" + name, bytes);
  };
  /** @param {number} value */
  const int = (value) => {
    const bytes = Buffer.alloc(5);
    bytes[0] = 3;
    bytes.writeInt32BE(value, 1);
    return add("i:" + value, bytes);
  };
  /** @param {number} value */
  const u2 = (value) => {
    const bytes = Buffer.alloc(2);
    bytes.writeUInt16BE(value, 0);
    return bytes;
  };

  // A Long constant, which takes two pool slots: the reader has to step over both.
  const longBytes = Buffer.alloc(9);
  longBytes[0] = 5;
  longBytes.writeBigInt64BE(1n, 1);
  add("l:1", longBytes, 2);
  const thisClass = cls("org/robolectric/shadows/ShadowSynthetic");
  const type = utf8("Lorg/robolectric/annotation/Implements;");
  const valueName = utf8("value");
  const sdkName = utf8("isInAndroidSdk");
  const modeName = utf8("mode");
  const enumType = utf8("Lorg/robolectric/annotation/LooperMode$Mode;");
  const enumName = utf8("LEGACY");
  const innerName = utf8("inner");
  const innerType = utf8("Lorg/robolectric/annotation/Inner;");
  const attributeName = utf8("RuntimeVisibleAnnotations");
  // An attribute that is not the annotation, so the reader has to skip one to reach it.
  const sourceFile = utf8("SourceFile");
  const sourceFileName = utf8("ShadowSynthetic.java");

  /** @type {Buffer[]} */
  const elements = [];
  const pairs = (targets.length ? 1 : 0) + 3;
  if (targets.length) {
    elements.push(u2(valueName), Buffer.from("["), u2(targets.length));
    for (const target of targets)
      elements.push(Buffer.from("c"), u2(cls(target)));
  }
  elements.push(u2(sdkName), Buffer.from("Z"), u2(int(inSdk ? 1 : 0)));
  elements.push(u2(modeName), Buffer.from("e"), u2(enumType), u2(enumName));
  elements.push(u2(innerName), Buffer.from("@"), u2(innerType), u2(0));

  const annotation = Buffer.concat([u2(type), u2(pairs), ...elements]);
  const body = Buffer.concat([u2(1), annotation]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length, 0);
  const skipped = Buffer.alloc(4);
  skipped.writeUInt32BE(2, 0);
  const attribute = Buffer.concat([
    u2(sourceFile),
    skipped,
    u2(sourceFileName),
    u2(attributeName),
    length,
    body,
  ]);
  const header = Buffer.alloc(10);
  header.writeUInt32BE(0xcafebabe, 0);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(52, 6);
  header.writeUInt16BE(slots + 1, 8);
  const tail = Buffer.alloc(8);
  tail.writeUInt16BE(0x21, 0);
  tail.writeUInt16BE(thisClass, 2);
  tail.writeUInt16BE(0, 4);
  tail.writeUInt16BE(0, 6);
  const counts = Buffer.concat([u2(0), u2(0), u2(2)]);
  const file = Buffer.concat([header, ...pool, tail, counts, attribute]);
  // The enum element's tag, so a test can break exactly that byte.
  const pattern = Buffer.from([
    0x65,
    enumType >> 8,
    enumType & 0xff,
    enumName >> 8,
    enumName & 0xff,
  ]);
  const out = /** @type {Buffer & {meta?: {enumTagAt: number}}} */ (file);
  out.meta = { enumTagAt: file.indexOf(pattern) };
  return out;
}

// --- tools/jar.js: the zip and the class files in it ---
t("readZip finds the classes in a real jar", () => {
  const entries = jar.readZip(fs.readFileSync(JAR));
  assert.ok(entries.has("org/robolectric/shadows/ShadowView.class"));
  assert.ok(entries.size > 1000);
});
t("readZip refuses a central directory entry that is not one", () => {
  const bytes = storedZip("a.txt", Buffer.from("x"));
  const at = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bytes[at + 1] = 0x00;
  assert.throws(() => jar.readZip(bytes), /bad central directory entry/);
});
t("readZip refuses a compression method it cannot undo", () => {
  const bytes = storedZip("a.txt", Buffer.from("x"));
  // The central directory is what the reader trusts, so the method goes there.
  bytes.writeUInt16LE(
    12,
    bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10,
  );
  assert.throws(() => jar.readZip(bytes), /unsupported zip compression method/);
});
t("readZip refuses something that is not a zip", () =>
  assert.throws(() => jar.readZip(Buffer.alloc(10)), /not a zip file/),
);
t("readClass refuses something that is not a class", () =>
  assert.throws(() => jar.readClass(Buffer.alloc(8)), /not a class file/),
);
t("className reads a descriptor, an array and a primitive", () => {
  assert.strictEqual(
    jar.className("Landroid/os/SystemClock;"),
    "android.os.SystemClock",
  );
  assert.strictEqual(jar.className("[Landroid/os/File;"), "android.os.File[]");
  assert.strictEqual(jar.className("I"), "I");
});
t("readClass finds @Implements and its flag", () => {
  const entries = jar.readZip(fs.readFileSync(JAR));
  const view = jar.readClass(
    /** @type {Buffer} */ (
      entries.get("org/robolectric/shadows/ShadowView.class")
    ),
  );
  assert.strictEqual(view.name, "org/robolectric/shadows/ShadowView");
  assert.deepStrictEqual(view.implements, {
    targets: ["android.view.View"],
    isInAndroidSdk: true,
  });
  const camera = jar.readClass(
    /** @type {Buffer} */ (
      entries.get("org/robolectric/shadows/ShadowCameraDeviceImpl.class")
    ),
  );
  assert.deepStrictEqual(camera.implements, {
    targets: ["android.hardware.camera2.impl.CameraDeviceImpl"],
    isInAndroidSdk: false,
  });
});
t("readClass reads the array form, an enum and a nested annotation", () => {
  const parsed = jar.readClass(craftClass({ inSdk: false }));
  assert.deepStrictEqual(parsed.implements, {
    targets: ["android.view.View", "android.widget.TextView"],
    isInAndroidSdk: false,
  });
  assert.strictEqual(parsed.name, "org/robolectric/shadows/ShadowSynthetic");
});
t("readClass refuses an element tag it does not know", () => {
  const bytes = craftClass({});
  bytes[/** @type {any} */ (bytes).meta.enumTagAt] = "Q".charCodeAt(0);
  assert.throws(() => jar.readClass(bytes), /unknown annotation element tag/);
});
t("readClass refuses an annotation that runs past its attribute", () => {
  const bytes = craftClass({});
  // The attribute's length field is the four bytes before its body.
  bytes.writeUInt32BE(4, bytes.length - 36 - 4);
  assert.throws(() => jar.readClass(bytes), /runs past its attribute/);
});
t("readClass refuses an @Implements that names no class", () =>
  assert.throws(
    () => jar.readClass(craftClass({ targets: [] })),
    /names no class/,
  ),
);
t("readClass refuses a constant pool tag it does not know", () => {
  const bytes = craftClass({});
  bytes[10] = 99;
  assert.throws(() => jar.readClass(bytes), /unknown constant pool tag/);
});
t("readClass returns nothing for a class with no @Implements", () => {
  const entries = jar.readZip(fs.readFileSync(JAR));
  const plain = [...entries].find(
    ([name, bytes]) =>
      name.endsWith(".class") &&
      !bytes.includes("Lorg/robolectric/annotation/Implements;"),
  );
  assert.strictEqual(
    jar.readClass(/** @type {Buffer} */ (/** @type {any} */ (plain)[1]))
      .implements,
    null,
  );
});

/**
 * A one-entry zip whose member is stored, not deflated: the other half of the zip reader.
 * @param {string} name
 * @param {Buffer} data
 */
function storedZip(name, data) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  const directory = Buffer.concat([central, Buffer.from(name)]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, directory, end]);
}

t("readZip reads a stored member as well as a deflated one", () => {
  const entries = jar.readZip(storedZip("a/b.txt", Buffer.from("hello")));
  assert.strictEqual(String(entries.get("a/b.txt")), "hello");
});

// --- tools/catalogue.js: names and the catalogue ---
t("splitName takes the last dot, not a fixed position", () => {
  assert.deepStrictEqual(
    catalogue.splitName("android.hardware.camera2.CameraDevice"),
    {
      packageName: "android.hardware.camera2",
      simpleName: "CameraDevice",
    },
  );
  assert.deepStrictEqual(catalogue.splitName("android.view.View"), {
    packageName: "android.view",
    simpleName: "View",
  });
  assert.deepStrictEqual(catalogue.splitName("View"), {
    packageName: "",
    simpleName: "View",
  });
});
t("catalogue counts shadows, targets and hidden classes", () => {
  const data = catalogue.catalogue(jar.readZip(fs.readFileSync(JAR)), {
    version: "4.14.1",
    artifact: "org.robolectric:shadows-framework:4.14.1",
    jarFile: "shadows-framework-4.14.1.jar",
    jarSha256: "x",
    jarBytes: 1,
  });
  assert.strictEqual(data.shadowCount, data.shadows.length);
  assert.strictEqual(data.classCount, 1560);
  assert.strictEqual(data.targetCount, 607);
  assert.strictEqual(data.hiddenCount, 231);
  assert.strictEqual(data.shadows[0].name < data.shadows[1].name, true);
  assert.ok(
    data.shadows.some(
      (shadow) =>
        shadow.name === "org.robolectric.shadows.ShadowCameraDeviceImpl",
    ),
  );
});

// --- tools/generate.js: the page ---
t("count groups thousands", () => {
  assert.strictEqual(generate.count(7), "7");
  assert.strictEqual(generate.count(1560), "1,560");
  assert.strictEqual(generate.count(1234567), "1,234,567");
});
t("esc escapes what would break the page", () =>
  assert.strictEqual(
    generate.esc('<a href="x">&'),
    "&lt;a href=&quot;x&quot;&gt;&amp;",
  ),
);
t("names and versions", () => {
  assert.strictEqual(
    generate.jarName("4.14.1"),
    "shadows-framework-4.14.1.jar",
  );
  assert.strictEqual(generate.dataName("4.14.1"), "shadows-4.14.1.json");
  assert.deepStrictEqual(["4.13", "4.14.1", "4.9"].sort(generate.newestFirst), [
    "4.14.1",
    "4.13",
    "4.9",
  ]);
  assert.strictEqual(generate.newestFirst("4.14.1", "4.14.1"), 0);
  assert.strictEqual(generate.newestFirst("4.14.1", "4.14.2"), 1);
  assert.strictEqual(generate.newestFirst("4.14.2", "4.14.1"), -1);
  assert.strictEqual(generate.newestFirst("4.14", "4.14.1"), 1);
  assert.strictEqual(generate.newestFirst("4.14.1", "4.14"), -1);
});
t("pageHref points at the newest page from anywhere", () => {
  assert.strictEqual(generate.pageHref("4.14.1", "4.14.1"), "./");
  assert.strictEqual(generate.pageHref("4.13", "4.14.1"), "./v-4.13.html");
});
t("picker is left out for a single version", () =>
  assert.strictEqual(generate.picker("4.14.1", ["4.14.1"]), ""),
);
t("picker links the other versions and marks the current one", () => {
  const html = generate.picker("4.13", ["4.14.1", "4.13"]);
  assert.ok(html.includes('<a href="./">4.14.1</a>'));
  assert.ok(html.includes('<span aria-current="page">4.13</span>'));
});
t("rows mark the SDK flag and carry the search text", () => {
  const html = generate.rows({
    name: "org.robolectric.shadows.ShadowCameraDeviceImpl",
    targets: [
      {
        name: "android.hardware.camera2.impl.CameraDeviceImpl",
        inAndroidSdk: false,
      },
    ],
  });
  assert.ok(html.includes('data-sdk="false"'));
  assert.ok(html.includes("camera2.impl.cameradeviceimpl"));
  assert.ok(html.includes('<span class="badge hidden">no</span>'));
});
t("the page says what the flag decides and names the camera case", () => {
  const data = generate.readJars(ROOT)[0];
  const html = generate.page(data, ["4.14.1"]);
  assert.ok(html.includes("607 shadows among 1,560 classes"));
  assert.ok(html.includes("android.hardware.camera2.impl.CameraDeviceImpl"));
  assert.ok(html.includes("AGPL-3.0"));
  assert.ok(
    html.includes("facts about Robolectric&#39;s own classes") ||
      html.includes("facts about Robolectric's own classes"),
  );
  assert.ok(html.includes("Feist v Rural Telephone"));
  assert.strictEqual(html.includes('<nav class="versions"'), false);
});
t("readJars answers nothing for a root with no jars directory", () =>
  assert.deepStrictEqual(generate.readJars(temp({})), []),
);

t("build writes the data file and the newest page", () => {
  const files = generate.build(ROOT);
  assert.ok(files.has(path.join("data", "shadows-4.14.1.json")));
  assert.ok(files.has(path.join("site", "index.html")));
});
t("build writes an older version as its own page", () => {
  const root = temp({});
  fs.mkdirSync(path.join(root, "data", "jars"), { recursive: true });
  for (const version of ["4.14.1", "4.13"])
    fs.copyFileSync(
      JAR,
      path.join(root, "data", "jars", "shadows-framework-" + version + ".jar"),
    );
  const files = generate.build(root);
  assert.ok(files.has(path.join("site", "v-4.13.html")));
  assert.ok(
    String(files.get(path.join("site", "index.html"))).includes(
      "what Robolectric 4.14.1 shadows",
    ),
  );
  assert.ok(
    String(files.get(path.join("site", "v-4.13.html"))).includes(
      '<a href="./">4.14.1</a>',
    ),
  );
  assert.throws(
    () => generate.build(temp({ "data/jars/keep.txt": "" })),
    /no jars/,
  );
});
t("write puts the generated files on disk", () => {
  const root = temp({});
  fs.mkdirSync(path.join(root, "data", "jars"), { recursive: true });
  fs.copyFileSync(
    JAR,
    path.join(root, "data", "jars", "shadows-framework-4.14.1.jar"),
  );
  generate.write(root);
  assert.ok(fs.existsSync(path.join(root, "site", "index.html")));
  assert.ok(fs.existsSync(path.join(root, "data", "shadows-4.14.1.json")));
});

t(
  "the page leaves out the camera note when the camera class is not in the catalogue",
  () => {
    const data = {
      artifact: "org.robolectric:shadows-framework:1.0.0",
      version: "1.0.0",
      jarFile: "shadows-framework-1.0.0.jar",
      jarSha256: "x",
      jarBytes: 10,
      classCount: 2,
      shadowCount: 1,
      targetCount: 1,
      hiddenCount: 0,
      shadows: [
        {
          name: "org.robolectric.shadows.ShadowView",
          targets: [{ name: "android.view.View", inAndroidSdk: true }],
        },
      ],
    };
    const html = generate.page(data, ["1.0.0"]);
    assert.strictEqual(html.includes("Tonight's example"), false);
    assert.strictEqual(html.includes("The list below marks every one"), false);
    assert.ok(html.includes("ShadowView"));
  },
);

// --- tools/check_drift.js: the page still matches the jar ---
t("drift is clean in this repository", () =>
  assert.deepStrictEqual(drift.drift(ROOT), {
    missing: [],
    differing: [],
    stale: [],
  }),
);
t("drift reports a page that no longer matches", () => {
  const root = temp({});
  fs.mkdirSync(path.join(root, "data", "jars"), { recursive: true });
  fs.copyFileSync(
    JAR,
    path.join(root, "data", "jars", "shadows-framework-4.14.1.jar"),
  );
  generate.write(root);
  assert.deepStrictEqual(drift.drift(root), {
    missing: [],
    differing: [],
    stale: [],
  });
  fs.writeFileSync(path.join(root, "site", "index.html"), "hand edited");
  fs.rmSync(path.join(root, "data", "shadows-4.14.1.json"));
  fs.writeFileSync(path.join(root, "site", "v-4.12.html"), "left behind");
  const found = drift.drift(root);
  assert.deepStrictEqual(found.missing, [
    path.join("data", "shadows-4.14.1.json"),
  ]);
  assert.deepStrictEqual(found.differing, [path.join("site", "index.html")]);
  assert.strictEqual(found.stale.length, 1);
  const said = String(drift.report(found));
  assert.ok(said.includes("npm run generate"));
  assert.strictEqual(
    drift.report({ missing: [], differing: [], stale: [] }),
    null,
  );
});
t("stale only reports the generated shapes", () => {
  const root = temp({
    "site/app.js": "x",
    "site/v-1.0.0.html": "x",
    "data/notes.json": "x",
  });
  assert.deepStrictEqual(drift.stale(root, new Set()), [
    path.join(root, "site", "v-1.0.0.html"),
  ]);
});

// --- tools/fetch_jar.js: adding a version ---
t("fetchVersion checks the published sha1 and writes the jar", async () => {
  const body = Buffer.from("jar bytes");
  const sha1 = require("crypto").createHash("sha1").update(body).digest("hex");
  const dir = temp({});
  const result = await fetchJar.fetchVersion("4.15.0", {
    dir,
    get: async (url) =>
      url.endsWith(".sha1") ? Buffer.from(sha1 + "\n") : body,
  });
  assert.strictEqual(result.bytes, body.length);
  assert.ok(fs.existsSync(path.join(dir, "shadows-framework-4.15.0.jar")));
});
t("fetchVersion refuses a version that is not one", async () =>
  assert.rejects(fetchJar.fetchVersion("latest", {}), /not a version/),
);
t("fetchVersion refuses a jar that does not match its sha1", async () =>
  assert.rejects(
    fetchJar.fetchVersion("4.15.0", {
      dir: temp({}),
      get: async (url) =>
        url.endsWith(".sha1") ? Buffer.from("deadbeef") : Buffer.from("jar"),
    }),
    /sha1 mismatch/,
  ),
);

// --- tools/build_site.js: what Pages publishes ---
t("copy takes every file and empties the target first", () => {
  const from = temp({ "index.html": "page", "nested/app.js": "script" });
  const to = temp({ "old.html": "stale" });
  const copied = buildSite.copy(from, to);
  assert.deepStrictEqual(copied, ["index.html", path.join("nested", "app.js")]);
  assert.strictEqual(fs.existsSync(path.join(to, "old.html")), false);
  assert.strictEqual(
    fs.readFileSync(path.join(to, "index.html"), "utf8"),
    "page",
  );
});

// --- tools/check_links.js: this repository's own links ---
t("htmlLinks and markdownLinks read both shapes", () => {
  assert.deepStrictEqual(
    links.htmlLinks('<a href="a.html">x</a><img src="./b.png">'),
    ["a.html", "./b.png"],
  );
  assert.deepStrictEqual(
    links.markdownLinks("[x](a.md) and <https://example.com>"),
    ["a.md", "https://example.com"],
  );
});
t(
  "local is false for a scheme, a protocol-relative address and an empty target",
  () => {
    assert.strictEqual(links.local("https://example.com"), false);
    assert.strictEqual(links.local("mailto:someone@example.com"), false);
    assert.strictEqual(links.local("//example.com"), false);
    assert.strictEqual(links.local(""), false);
    assert.strictEqual(links.local("./app.js"), true);
  },
);
t("ids reads what a page defines", () =>
  assert.deepStrictEqual(
    [...links.ids('<p id="a"></p><p id="b">')],
    ["a", "b"],
  ),
);
t("checkFile accepts a link and a fragment that resolve", () => {
  const root = temp({
    "site/index.html":
      '<a href="./app.js">x</a><a href="#why">y</a><p id="why">',
    "site/app.js": "",
  });
  const read = (/** @type {string} */ file) =>
    fs.readFileSync(path.join(root, file), "utf8");
  assert.deepStrictEqual(links.checkFile(root, "site/index.html", read), []);
});
t("checkFile reports a missing file and a missing fragment", () => {
  const root = temp({
    "site/index.html":
      '<a href="./gone.html">x</a><a href="./other.html#nope">y</a>',
    "site/other.html": "<p>",
  });
  const read = (/** @type {string} */ file) =>
    fs.readFileSync(path.join(root, file), "utf8");
  const found = links.checkFile(root, "site/index.html", read);
  assert.strictEqual(found.length, 2);
  assert.ok(found[0].why.includes("no such file"));
  assert.ok(found[1].why.includes("no id=nope"));
});
t("files lists the site pages and the root Markdown", () => {
  const root = temp({
    "site/index.html": "x",
    "site/app.js": "x",
    "README.md": "x",
  });
  assert.deepStrictEqual(links.files(root), [
    path.join("site", "index.html"),
    "README.md",
  ]);
});
t("check passes on this repository", () =>
  assert.deepStrictEqual(links.check(ROOT), []),
);

// --- tools/check_sources.js: SOURCES.md ---
t("canonical drops the scheme, www, query and trailing slash", () =>
  assert.strictEqual(
    sources.canonical("https://www.Example.com/page/?utm=1"),
    "example.com/page",
  ),
);
t("check accepts an entry with its four parts", () =>
  assert.deepStrictEqual(
    sources.check(
      "- 26 December 2026: <https://example.com> - A thing. Used in `README.md`.\n",
      () => true,
    ),
    [],
  ),
);
t("check accepts an entry nothing uses", () =>
  assert.deepStrictEqual(
    sources.check(
      "- 26 December 2026: <https://example.com> - A thing. Not used in this repo.\n",
      () => true,
    ),
    [],
  ),
);
t("check reports every way an entry can be unreadable", () => {
  const text = [
    "- no date here",
    "- 26 Desember 2026: <https://a.example> - Not a month. Not used in this repo.",
    "- 26 December 2026: no link. Not used in this repo.",
    "- 26 December 2026: <https://a.example> - One. Not used in this repo.",
    "- 26 December 2026: <https://www.a.example/> - The same one. Not used in this repo.",
    "- 26 December 2026: <https://b.example> - No ending",
    "- 26 December 2026: <https://c.example> - Uses a missing file. Used in `gone.md`.",
  ].join("\n");
  const found = sources.check(text, (file) => file !== "gone.md");
  assert.strictEqual(found.length, 6);
  assert.ok(found[0].why.includes("no date"));
  assert.ok(found[1].why.includes("not a month"));
  assert.ok(found[2].why.includes("no link"));
  assert.ok(found[3].why.includes("the same link as line 4"));
  assert.ok(found[4].why.includes('no "Used in'));
  assert.ok(found[5].why.includes("not here"));
});
t("check skips a fenced example and prose", () =>
  assert.deepStrictEqual(
    sources.check(
      "```\n- not an entry\n```\nProse.\n- 26 December 2026: <https://a.example> - Fine. Not used in this repo.\n",
      () => true,
    ),
    [],
  ),
);
t("checkRepo passes on this repository", () =>
  assert.deepStrictEqual(sources.checkRepo(ROOT), []),
);

// --- tools/bootstrap.js: the pinned binaries ---
t("install downloads what is missing and skips what is there", async () => {
  const dir = temp({});
  const archive = Buffer.from("tar");
  /** @type {string[]} */
  const say = [];
  const get = async () => archive;
  const untar = (
    /** @type {Buffer} */ bytes,
    /** @type {string} */ to,
    /** @type {string} */ member,
  ) => fs.writeFileSync(path.join(to, member), bytes);
  const sha = require("crypto")
    .createHash("sha256")
    .update(archive)
    .digest("hex");
  const binaries = [
    {
      name: "fake",
      version: "1.0.0",
      url: "https://example.com/fake.tar.gz",
      sha256: sha,
      member: "fake",
    },
  ];
  const first = await bootstrap.install({
    dir,
    get,
    untar,
    binaries,
    say: (line) => say.push(line),
  });
  assert.strictEqual(first.length, 1);
  assert.ok(say[0].startsWith("installed fake"));
  const second = await bootstrap.install({
    dir,
    get,
    untar,
    binaries,
    say: (line) => say.push(line),
  });
  assert.strictEqual(second.length, 1);
  assert.ok(say[say.length - 1].includes("already here"));
});
t("settings fills every default and keeps every given value", () => {
  const quiet = () => "quiet";
  const fake = async () => Buffer.alloc(0);
  const unpack = () => "unpacked";
  const given = bootstrap.settings({
    dir: "/tmp/x",
    get: fake,
    untar: unpack,
    say: quiet,
    binaries: [],
  });
  assert.strictEqual(given.dir, "/tmp/x");
  assert.strictEqual(given.download, fake);
  assert.strictEqual(given.unpack, unpack);
  assert.strictEqual(given.say, quiet);
  assert.deepStrictEqual(given.binaries, []);
  const byDefault = bootstrap.settings();
  assert.ok(byDefault.dir.endsWith(path.join(".tools", "bin")));
  assert.deepStrictEqual(byDefault.binaries, bootstrap.BINARIES);
  assert.strictEqual(typeof byDefault.download, "function");
  assert.strictEqual(typeof byDefault.unpack, "function");
  assert.strictEqual(byDefault.say("said"), undefined);
  assert.strictEqual(bootstrap.settings({}).dir, byDefault.dir);
});
t(
  "fetchVersion settings fall back to the real transport and the jars directory",
  () => {
    const byDefault = fetchJar.settings();
    assert.ok(byDefault.dir.endsWith(path.join("data", "jars")));
    assert.strictEqual(typeof byDefault.download, "function");
    const fake = async () => Buffer.alloc(0);
    assert.strictEqual(fetchJar.settings({ get: fake }).download, fake);
    assert.strictEqual(fetchJar.settings({ dir: "/tmp/y" }).dir, "/tmp/y");
  },
);

t("install refuses an archive whose sha256 is not the pinned one", async () => {
  const dir = temp({});
  const get = async () => Buffer.from("not the pinned bytes");
  const untar = () => assert.fail("nothing should be unpacked");
  const binaries = [
    {
      name: "fake",
      version: "1.0.0",
      url: "https://example.com/fake.tar.gz",
      sha256: "00",
      member: "fake",
    },
  ];
  await assert.rejects(
    bootstrap.install({ dir, get, untar, binaries, say: () => "quiet" }),
    /sha256 is/,
  );
});

t("untar unpacks one member of a real archive", () => {
  const dir = temp({ "member.txt": "hello" });
  require("child_process").execFileSync("tar", [
    "-czf",
    path.join(dir, "one.tar.gz"),
    "-C",
    dir,
    "member.txt",
  ]);
  const archive = fs.readFileSync(path.join(dir, "one.tar.gz"));
  fs.rmSync(path.join(dir, "member.txt"));
  bootstrap.untar(archive, dir, "member.txt");
  assert.strictEqual(
    fs.readFileSync(path.join(dir, "member.txt"), "utf8"),
    "hello",
  );
  assert.strictEqual(fs.existsSync(path.join(dir, ".download.tar.gz")), false);
});

// --- tools/http.js: the one network function ---
/** A stand-in for node:https that answers whatever the test says. @param {any} answer */
function transport(answer) {
  /** @type {any} */
  const fake = {
    get(
      /** @type {string} */ url,
      /** @type {any} */ _options,
      /** @type {any} */ handler,
    ) {
      /** @type {Record<string, any>} */
      const handlers = {};
      const request = {
        on(/** @type {string} */ kind, /** @type {any} */ fn) {
          handlers[kind] = fn;
          return request;
        },
      };
      handler(answer(url, handlers));
      return request;
    },
  };
  return fake;
}
/** @param {Buffer | string} body @param {number} status @param {string} [location] */
function response(body, status, location) {
  /** @type {any} */
  const res = { statusCode: status, headers: { location }, on: null };
  res.on = (/** @type {string} */ kind, /** @type {any} */ fn) => {
    if (kind === "data") fn(Buffer.from(body));
    if (kind === "end") fn();
    return res;
  };
  return res;
}
t("get returns the body", async () => {
  const body = await http.get(
    "https://example.com/a",
    transport(() => response("hello", 200)),
  );
  assert.strictEqual(body.toString("utf8"), "hello");
});
t("get follows a redirect", async () => {
  /** @type {string[]} */
  const seen = [];
  const body = await http.get(
    "https://example.com/a",
    transport((/** @type {string} */ url) => {
      seen.push(url);
      return url.endsWith("/a")
        ? response("", 302, "/b")
        : response("moved", 200);
    }),
  );
  assert.deepStrictEqual(seen, [
    "https://example.com/a",
    "https://example.com/b",
  ]);
  assert.strictEqual(body.toString("utf8"), "moved");
});
t("get refuses a status that is not a success", async () => {
  await assert.rejects(
    http.get(
      "https://example.com/a",
      transport(() => response("", 500)),
    ),
    /answered 500/,
  );
});
t("get passes a connection error on", async () => {
  const failing = {
    get() {
      const request = {
        on(/** @type {string} */ kind, /** @type {any} */ fn) {
          if (kind === "error") fn(new Error("connection refused"));
          return request;
        },
      };
      return request;
    },
  };
  await assert.rejects(
    http.get("https://example.com/a", /** @type {any} */ (failing)),
    /connection refused/,
  );
});
t("get uses the real transport when none is given", async () => {
  await assert.rejects(http.get("https://127.0.0.1:1/nothing"));
});

// --- the tools as commands: the entry point each check runs ---
t(
  "start runs the command only when the file is the one node was asked to run",
  () => {
    const cli = require("../tools/cli.js");
    /** @type {string[]} */
    const ran = [];
    cli.start(true, () => ran.push("ran"));
    cli.start(false, () => ran.push("not this one"));
    assert.deepStrictEqual(ran, ["ran"]);
  },
);
t(
  "each command returns zero on this repository and one on a broken one",
  () => {
    const quiet = console.log;
    const loud = console.error;
    console.log = () => "quiet";
    console.error = () => "quiet";
    try {
      assert.strictEqual(drift.main(ROOT), 0);
      assert.strictEqual(links.main(ROOT), 0);
      assert.strictEqual(sources.main(ROOT), 0);
      assert.strictEqual(generate.main(ROOT), 0);
      assert.strictEqual(buildSite.main(ROOT), 0);

      const broken = temp({ "site/index.html": '<a href="./gone.html">x</a>' });
      assert.strictEqual(links.main(broken), 1);
      assert.strictEqual(sources.main(broken), 1);
      fs.writeFileSync(path.join(broken, "SOURCES.md"), "- no date\n");
      assert.strictEqual(sources.main(broken), 1);
      assert.throws(() => generate.main(broken), /no jars/);
    } finally {
      console.log = quiet;
      console.error = loud;
    }
    assert.strictEqual(drift.main(temp({})), 1);
  },
);
t("drift says what differs rather than throwing", () => {
  const quiet = console.log;
  const loud = console.error;
  console.log = () => "quiet";
  console.error = () => "quiet";
  try {
    const root = temp({});
    fs.mkdirSync(path.join(root, "data", "jars"), { recursive: true });
    fs.copyFileSync(
      JAR,
      path.join(root, "data", "jars", "shadows-framework-4.14.1.jar"),
    );
    generate.write(root);
    fs.writeFileSync(path.join(root, "site", "index.html"), "hand edited");
    assert.strictEqual(drift.main(root), 1);
  } finally {
    console.log = quiet;
    console.error = loud;
  }
});
t("run_group runs a step through npm and names the group", () => {
  /** @param {any} status */
  /** @param {any} status */
  const spawn = (status) => /** @type {any} */ (() => ({ status }));
  assert.strictEqual(groups.runStep("x", spawn(0)), 0);
  assert.strictEqual(groups.runStep("x", spawn(3)), 3);
  assert.strictEqual(groups.runStep("x", spawn(null)), 1);
  assert.strictEqual(groups.groupName([]), "all");
  assert.strictEqual(groups.groupName(["web"]), "web");
});
t("fetch_jar and bootstrap return a code rather than exiting", async () => {
  const quiet = console.log;
  const loud = console.error;
  console.log = () => "quiet";
  console.error = () => "quiet";
  try {
    assert.strictEqual(await fetchJar.main([]), 2);
    assert.strictEqual(await fetchJar.main(["latest"]), 1);
    const body = Buffer.from("jar bytes");
    const sha1 = require("node:crypto")
      .createHash("sha1")
      .update(body)
      .digest("hex");
    const jars = temp({});
    const options = {
      dir: jars,
      get: async (/** @type {string} */ url) =>
        url.endsWith(".sha1") ? Buffer.from(sha1) : body,
    };
    assert.strictEqual(await fetchJar.main(["4.15.0"], options), 0);
    assert.strictEqual(
      await fetchJar.main(["4.15.0"], {
        ...options,
        get: async (/** @type {string} */ url) =>
          url.endsWith(".sha1") ? Buffer.from("deadbeef") : body,
      }),
      1,
    );
    const dir = temp({ gitleaks: "here", actionlint: "here" });
    assert.strictEqual(await bootstrap.main([dir]), 0);
    assert.strictEqual(
      await bootstrap.main([], { binaries: [], say: () => "quiet" }),
      0,
    );
    const notADirectory = temp({ "a-file": "x" });
    assert.strictEqual(
      await bootstrap.main([path.join(notADirectory, "a-file", "bin")]),
      1,
    );
    const broken = temp({});
    fs.mkdirSync(path.join(broken, "data", "jars"), { recursive: true });
    fs.writeFileSync(
      path.join(broken, "data", "jars", "shadows-framework-1.0.0.jar"),
      "not a zip",
    );
    assert.throws(() => generate.main(broken), /not a zip/);
  } finally {
    console.log = quiet;
    console.error = loud;
  }
});

t("every tool runs as a command and says what it found", () => {
  /** @type {Array<[string, string[], RegExp]>} */
  const quiet = [
    ["check_drift.js", [], /drift: the page and the data match the jar/],
    ["check_links.js", [], /links: every local link and fragment resolves/],
    ["check_sources.js", [], /sources: every entry has its four parts/],
    ["generate.js", [], /wrote data/],
    ["build_site.js", [], /published index.html/],
  ];
  for (const [tool, args, said] of quiet) {
    const run = spawnSync(
      "node",
      [path.join(__dirname, "..", "tools", tool), ...args],
      { encoding: "utf8" },
    );
    assert.strictEqual(run.status, 0, tool + ": " + run.stderr);
    assert.match(run.stdout, said);
  }
});
t("the tools refuse what they cannot do, and say why", () => {
  const fetch = spawnSync(
    "node",
    [path.join(__dirname, "..", "tools", "fetch_jar.js")],
    { encoding: "utf8" },
  );
  assert.strictEqual(fetch.status, 2);
  assert.match(fetch.stderr, /usage: node tools\/fetch_jar.js/);

  const badVersion = spawnSync(
    "node",
    [path.join(__dirname, "..", "tools", "fetch_jar.js"), "latest"],
    { encoding: "utf8" },
  );
  assert.strictEqual(badVersion.status, 1);
  assert.match(badVersion.stderr, /not a version/);

  const group = spawnSync(
    "node",
    [path.join(__dirname, "..", "tools", "run_group.js"), "nope"],
    { encoding: "utf8" },
  );
  assert.notStrictEqual(group.status, 0);
  assert.match(group.stderr, /no group named nope/);
});
t("bootstrap installs into the directory it is given", () => {
  const dir = temp({ gitleaks: "already here", actionlint: "already here" });
  const run = spawnSync(
    "node",
    [path.join(__dirname, "..", "tools", "bootstrap.js"), dir],
    { encoding: "utf8" },
  );
  assert.strictEqual(run.status, 0, run.stderr);
  assert.match(run.stdout, /already here/);
});

// --- tools/run_group.js: the check list ---
t("stepsFor reads a group and flattens all", () => {
  const cfg = { groups: { a: ["one"], b: ["two", "three"] } };
  assert.deepStrictEqual(groups.stepsFor(cfg, "a"), ["one"]);
  assert.deepStrictEqual(groups.stepsFor(cfg, "all"), ["one", "two", "three"]);
  assert.throws(() => groups.stepsFor(cfg, "nope"), /no group named/);
});
t("main stops at the first failing step", () => {
  const cfg = { groups: { a: ["one", "two"] } };
  /** @type {string[]} */
  const ran = [];
  /** @type {string[]} */
  const said = [];
  const quiet = console.log;
  console.log = (line) => said.push(line);
  try {
    const code = groups.main("a", {
      cfg,
      run: (step) => {
        ran.push(step);
        return step === "one" ? 0 : 3;
      },
    });
    assert.strictEqual(code, 3);
    assert.deepStrictEqual(ran, ["one", "two"]);
    const ok = groups.main("a", { cfg, run: () => 0 });
    assert.strictEqual(ok, 0);
  } finally {
    console.log = quiet;
  }
  assert.ok(said.includes("all checks passed"));
});
t("the default runner runs a step through npm", () => {
  // A script that does not exist: npm exits non-zero, which is the code main returns.
  const code = groups.main("x", {
    cfg: { groups: { x: ["definitely-not-a-script"] } },
  });
  assert.notStrictEqual(code, 0);
});
t("the check list names every group the workflows run", () => {
  const cfg = groups.config();
  assert.deepStrictEqual(Object.keys(cfg.groups), [
    "js",
    "web",
    "yaml",
    "secrets",
  ]);
});

// --- site/app.js: search and filters ---
t("shows filters by mode and by text", () => {
  const sdk = { dataset: { sdk: "true", search: "android.view.view" } };
  const hidden = {
    dataset: {
      sdk: "false",
      search: "android.hardware.camera2.impl.cameradeviceimpl",
    },
  };
  assert.strictEqual(app.shows(sdk, "", "all"), true);
  assert.strictEqual(app.shows(hidden, "", "all"), true);
  assert.strictEqual(app.shows(hidden, "", "sdk"), false);
  assert.strictEqual(app.shows(sdk, "", "hidden"), false);
  assert.strictEqual(app.shows(sdk, "view", "sdk"), true);
  assert.strictEqual(app.shows(sdk, "camera", "all"), false);
  assert.strictEqual(app.shows({ dataset: {} }, "", "all"), true);
  assert.strictEqual(app.shows({ dataset: {} }, "camera", "all"), false);
});

/** A document just real enough for the page script. */
function page() {
  const status = { textContent: "" };
  /** @type {any} */
  const input = { value: "", on: null };
  input.addEventListener = (
    /** @type {string} */ kind,
    /** @type {() => void} */ fn,
  ) => {
    input.on = fn;
  };
  const buttons = ["all", "sdk", "hidden"].map((mode) => {
    /** @type {any} */
    const button = { dataset: { mode }, attrs: {}, on: null };
    button.addEventListener = (
      /** @type {string} */ kind,
      /** @type {() => void} */ fn,
    ) => {
      button.on = fn;
    };
    button.setAttribute = (
      /** @type {string} */ key,
      /** @type {string} */ value,
    ) => {
      button.attrs[key] = value;
    };
    return button;
  });
  const rows = [
    { dataset: { sdk: "true", search: "android.view.view" }, hidden: false },
    {
      dataset: {
        sdk: "false",
        search: "android.hardware.camera2.impl.cameradeviceimpl",
      },
      hidden: false,
    },
  ];
  return {
    rows,
    status,
    input,
    buttons,
    doc: {
      getElementById: (/** @type {string} */ id) =>
        id === "q" ? input : id === "shown" ? status : null,
      querySelectorAll: (/** @type {string} */ selector) =>
        selector === "tbody tr" ? rows : buttons,
    },
  };
}
t("apply hides what does not match and counts what is left", () => {
  const pageOne = page();
  const doc = /** @type {any} */ (pageOne.doc);
  assert.strictEqual(app.apply(doc, "", "all"), 2);
  assert.strictEqual(pageOne.status.textContent, "All 2 shown.");
  assert.strictEqual(app.apply(doc, "camera", "all"), 1);
  assert.strictEqual(pageOne.status.textContent, "1 of 2 shown.");
  assert.strictEqual(pageOne.rows[0].hidden, true);
  assert.strictEqual(app.apply(doc, "", "hidden"), 1);
});
t("apply leaves the count alone on a page without one", () => {
  const pageOne = page();
  const doc = /** @type {any} */ ({
    ...pageOne.doc,
    getElementById: () => null,
  });
  assert.strictEqual(app.apply(doc, "", "all"), 2);
});
t("init wires the search field and the buttons", () => {
  const pageOne = page();
  const doc = /** @type {any} */ (pageOne.doc);
  const wired = app.init(doc);
  assert.ok(wired);
  pageOne.input.value = "camera";
  pageOne.input.on();
  assert.strictEqual(pageOne.status.textContent, "1 of 2 shown.");
  pageOne.buttons[2].on();
  assert.strictEqual(pageOne.buttons[2].attrs["aria-pressed"], "true");
  assert.strictEqual(pageOne.buttons[0].attrs["aria-pressed"], "false");
  assert.strictEqual(pageOne.status.textContent, "1 of 2 shown.");
  assert.strictEqual(wired.update(), 1);
});
t("the page script starts itself when there is a document", () => {
  const pageOne = page();
  const globals = /** @type {any} */ (global);
  const before = globals.document;
  globals.document = pageOne.doc;
  const file = require.resolve("../site/app.js");
  delete require.cache[file];
  require(file);
  assert.strictEqual(typeof pageOne.input.on, "function");
  if (before === undefined) delete globals.document;
  else globals.document = before;
  delete require.cache[file];
});

t("the page script does nothing when there is no document", () => {
  const file = require.resolve("../site/app.js");
  delete require.cache[file];
  assert.doesNotThrow(() => require(file));
  delete require.cache[file];
});

t("init does nothing on a page with no search field", () => {
  const doc = /** @type {any} */ ({ getElementById: () => null });
  assert.strictEqual(app.init(doc), null);
});
