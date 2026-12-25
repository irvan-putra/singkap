// Turns one Robolectric jar into the catalogue the page shows: every shadow, the
// classes its `@Implements` names, and whether Robolectric says those classes are part
// of the Android SDK.
//
// The distinction is the reason the page exists. A shadow of a public class is reachable
// from app code, so a test can name it. A shadow of a hidden class, `isInAndroidSdk=false`
// such as `android.hardware.camera2.impl.CameraDeviceImpl`, is reachable only through
// whatever public call leads there, and that is a different kind of test to write.
"use strict";

const { readClass } = require("./jar.js");

/**
 * The two halves of a fully qualified name, split on the last dot.
 *
 * Never on a fixed position: an earlier tool took the third segment of an import as the
 * class name, which is only right for two-segment packages, and reported every deep name
 * (`android.hardware.camera2.CameraDevice`) as its package. A name with no dot is its own
 * simple name and has no package.
 * @param {string} qualified
 * @returns {{packageName: string, simpleName: string}}
 */
function splitName(qualified) {
  const dot = qualified.lastIndexOf(".");
  if (dot < 0) return { packageName: "", simpleName: qualified };
  return {
    packageName: qualified.slice(0, dot),
    simpleName: qualified.slice(dot + 1),
  };
}

/**
 * Every shadow in one jar, sorted, with its targets.
 * @param {Map<string, Buffer>} entries
 * @returns {{shadows: {name: string, targets: {name: string, inAndroidSdk: boolean}[]}[], classCount: number}}
 */
function shadows(entries) {
  /** @type {{name: string, targets: {name: string, inAndroidSdk: boolean}[]}[]} */
  const shadows = [];
  let classCount = 0;
  for (const [path, bytes] of entries) {
    if (!path.endsWith(".class") || path.startsWith("META-INF/")) continue;
    classCount++;
    const parsed = readClass(bytes);
    if (!parsed.implements) continue;
    const { targets, isInAndroidSdk } = parsed.implements;
    shadows.push({
      name: path.slice(0, -".class".length).split("/").join("."),
      targets: targets.map((name) => ({ name, inAndroidSdk: isInAndroidSdk })),
    });
  }
  shadows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const shadow of shadows)
    shadow.targets.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
  return { shadows, classCount };
}

/**
 * The catalogue for one jar, ready to write as JSON. Everything in it comes from the
 * jar's own bytes: nothing is typed by hand, and the same jar always gives the same
 * file, byte for byte, so a regeneration diffs cleanly.
 * @param {Map<string, Buffer>} entries
 * @param {{version: string, artifact: string, jarFile: string, jarSha256: string, jarBytes: number}} meta
 */
function catalogue(entries, meta) {
  const found = shadows(entries);
  const rows = found.shadows.reduce(
    (n, shadow) => n + shadow.targets.length,
    0,
  );
  const hidden = found.shadows.reduce(
    (n, shadow) => n + shadow.targets.filter((t) => !t.inAndroidSdk).length,
    0,
  );
  return {
    artifact: meta.artifact,
    version: meta.version,
    jarFile: meta.jarFile,
    jarSha256: meta.jarSha256,
    jarBytes: meta.jarBytes,
    classCount: found.classCount,
    shadowCount: found.shadows.length,
    targetCount: rows,
    hiddenCount: hidden,
    shadows: found.shadows,
  };
}

module.exports = { splitName, shadows, catalogue };
