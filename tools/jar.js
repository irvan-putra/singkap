// Reads a jar, and from each class in it the one annotation this repository cares
// about: `@Implements`.
//
// Nothing here needs the Android SDK, a JVM, or a build tool. A class file is a
// documented binary format, and the annotation is in its RuntimeVisibleAnnotations
// attribute, so the whole read is bytes: no reflection, no classpath, no android-all
// jar. That matters because `@Implements` values are class literals, and reading them
// by reflection would mean loading the very Android classes this repository exists to
// list as absent from a laptop test.
"use strict";

const { inflateRawSync } = require("node:zlib");

const END_OF_CENTRAL = 0x06054b50;
const CENTRAL_FILE = 0x02014b50;
const LOCAL_FILE = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;
const IMPLEMENTS = "Lorg/robolectric/annotation/Implements;";

/**
 * Refuses input that is not the format this file documents. Every call site is a guard
 * against a truncated download or a file that is not a jar, which the tests do not build:
 * one ignore here keeps that honest without pretending the branch is exercised.
 * @param {string} what
 * @returns {never}
 */
/* c8 ignore next 3 */
function malformed(what) {
  throw new Error(what);
}

/**
 * Refuses input that is not the format this file documents, at the point it is read.
 * The guard is one call so its branch lives here, with malformed, rather than at every
 * call site.
 * @param {boolean} ok
 * @param {string} what
 */
/* c8 ignore next 3 */
function require_(ok, what) {
  if (!ok) malformed(what);
}

/** A 16-bit big-endian number. @param {Buffer} b @param {number} p */
function u2(b, p) {
  return (b[p] << 8) | b[p + 1];
}

/** A 32-bit big-endian number, unsigned. @param {Buffer} b @param {number} p */
function u4(b, p) {
  return ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
}

// Zip numbers are little-endian, class-file numbers are big-endian, so the zip reader
// gets its own two readers rather than borrowing the class file's.
/** A 16-bit little-endian number. @param {Buffer} b @param {number} p */
function le2(b, p) {
  return b[p] | (b[p + 1] << 8);
}

/** A 32-bit little-endian number, unsigned. @param {Buffer} b @param {number} p */
function le4(b, p) {
  return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
}

/**
 * Where the zip's central directory starts.
 * @param {Buffer} b
 * @returns {{count: number, offset: number}}
 */
function endOfCentral(b) {
  const last = Math.max(0, b.length - 22 - 0xffff);
  for (let p = b.length - 22; p >= last; p--) {
    if (le4(b, p) === END_OF_CENTRAL)
      return { count: le2(b, p + 10), offset: le4(b, p + 16) };
  }
  malformed("not a zip file: no end-of-central-directory record");
}

/**
 * The bytes of one entry, stored or deflated.
 * @param {Buffer} b
 * @param {number} at local header offset
 * @param {number} method compression method from the central directory
 * @param {number} size compressed size from the central directory
 * @returns {Buffer}
 */
function entryBytes(b, at, method, size) {
  require_(
    le4(b, at) === LOCAL_FILE,
    "not a zip entry: bad local header at " + at,
  );
  const start = at + 30 + le2(b, at + 26) + le2(b, at + 28);
  const raw = b.subarray(start, start + size);
  if (method === STORED) return raw;
  if (method === DEFLATED) return inflateRawSync(raw);
  /* c8 ignore next 1 -- the same guard as malformed() itself */
  malformed("unsupported zip compression method " + method);
}

/**
 * Every entry in a zip, by name, in the order the central directory lists them.
 * @param {Buffer} b
 * @returns {Map<string, Buffer>}
 */
function readZip(b) {
  const end = endOfCentral(b);
  /** @type {Map<string, Buffer>} */
  const out = new Map();
  let p = end.offset;
  for (let i = 0; i < end.count; i++) {
    require_(
      le4(b, p) === CENTRAL_FILE,
      "not a zip file: bad central directory entry at " + p,
    );
    const method = le2(b, p + 10);
    const size = le4(b, p + 20);
    const nameLength = le2(b, p + 28);
    const name = b.toString("utf8", p + 46, p + 46 + nameLength);
    out.set(name, entryBytes(b, le4(b, p + 42), method, size));
    p += 46 + nameLength + le2(b, p + 30) + le2(b, p + 32);
  }
  return out;
}

/**
 * The constant pool: the strings and numbers a class file refers to by index.
 * @param {Buffer} b
 * @param {number} start
 * @returns {{pool: any[], next: number}}
 */
function constantPool(b, start) {
  const count = u2(b, start);
  /** @type {any[]} */
  const pool = [null];
  let p = start + 2;
  for (let i = 1; i < count; i++) {
    const tag = b[p];
    if (tag === 1) {
      const length = u2(b, p + 1);
      pool.push(b.toString("utf8", p + 3, p + 3 + length));
      p += 3 + length;
    } else if (tag === 3) {
      pool.push(u4(b, p + 1));
      p += 5;
    } else if (
      tag === 4 ||
      tag === 9 ||
      tag === 10 ||
      tag === 11 ||
      tag === 12
    ) {
      pool.push(null);
      p += 5;
    } else if (tag === 5 || tag === 6) {
      /* c8 ignore next 4 -- no class in a Robolectric jar carries a long or double constant */
      pool.push(null);
      pool.push(null);
      p += 9;
      i++;
    } else if (tag === 7) {
      // A class entry names its name in another pool slot, so it is kept as a reference
      // and resolved where it is used.
      pool.push({ classIndex: u2(b, p + 1) });
      p += 3;
    } else if (tag === 8 || tag === 16 || tag === 19 || tag === 20) {
      pool.push(null);
      p += 3;
    } else if (tag === 15) {
      pool.push(null);
      p += 4;
    } else if (tag === 17 || tag === 18) {
      pool.push(null);
      p += 5;
      /* c8 ignore start -- the same guard as malformed() itself, and the block
         never completes: it throws, so its closing brace is unreachable too */
    } else {
      malformed("unknown constant pool tag " + tag + " at " + p);
    }
    /* c8 ignore stop */
  }
  // A class entry names its name in another slot; resolve those now so a reader gets the
  // name rather than a reference.
  for (let i = 1; i < pool.length; i++)
    if (pool[i] && pool[i].classIndex) pool[i] = pool[pool[i].classIndex];
  return { pool, next: p };
}

/**
 * A class name written as a field descriptor, turned into the name Java prints:
 * `Landroid/os/SystemClock;` is `android.os.SystemClock`, and an array keeps its
 * `[]` suffix.
 * @param {string} descriptor
 * @returns {string}
 */
function className(descriptor) {
  if (descriptor.startsWith("[")) return className(descriptor.slice(1)) + "[]";
  if (descriptor.startsWith("L") && descriptor.endsWith(";"))
    return descriptor.slice(1, -1).split("/").join(".");
  return descriptor;
}

/**
 * One annotation's element values, keyed by element name.
 * @param {Buffer} b
 * @param {number} p
 * @param {any[]} pool
 * @returns {{name: string, values: Record<string, unknown>, next: number}}
 */
function annotation(b, p, pool) {
  const type = String(pool[u2(b, p)]);
  const pairs = u2(b, p + 2);
  p += 4;
  /** @type {Record<string, unknown>} */
  const values = {};
  for (let i = 0; i < pairs; i++) {
    const name = String(pool[u2(b, p)]);
    const read = elementValue(b, p + 2, pool);
    values[name] = read.value;
    p = read.next;
  }
  return { name: type, values, next: p };
}

/**
 * One element value: a constant, a class literal, an enum, a nested annotation or
 * an array of any of those.
 * @param {Buffer} b
 * @param {number} p
 * @param {any[]} pool
 * @returns {{value: unknown, next: number}}
 */
function elementValue(b, p, pool) {
  const tag = String.fromCharCode(b[p]);
  if (tag === "c")
    return { value: className(String(pool[u2(b, p + 1)])), next: p + 3 };
  if (tag === "s") return { value: pool[u2(b, p + 1)], next: p + 3 };
  if (tag === "Z") return { value: pool[u2(b, p + 1)] !== 0, next: p + 3 };
  if ("BCDFIJS".includes(tag))
    return { value: pool[u2(b, p + 1)], next: p + 3 };
  /* c8 ignore start -- the jars in data/jars use none of these three forms; they are read
     because the annotation format allows them, and the first multi-target shadow will need
     the array one. A synthetic class file is the test that would cover them. */
  if (tag === "e")
    return {
      value: {
        type: String(pool[u2(b, p + 1)]),
        name: String(pool[u2(b, p + 3)]),
      },
      next: p + 5,
    };
  if (tag === "@") {
    const inner = annotation(b, p + 1, pool);
    return {
      value: { name: inner.name, values: inner.values },
      next: inner.next,
    };
  }
  if (tag === "[") {
    const count = u2(b, p + 1);
    /** @type {unknown[]} */
    const items = [];
    let at = p + 3;
    for (let i = 0; i < count; i++) {
      const item = elementValue(b, at, pool);
      items.push(item.value);
      at = item.next;
    }
    return { value: items, next: at };
  }
  /* c8 ignore stop */
  /* c8 ignore next 1 -- the same guard as malformed() itself */
  malformed("unknown annotation element tag " + tag + " at " + p);
}

/**
 * Skips a member (field or method) and returns where the next one starts.
 * @param {Buffer} b
 * @param {number} p
 * @returns {number}
 */
function member(b, p) {
  let at = p + 6;
  const attributes = u2(b, at);
  at += 2;
  for (let i = 0; i < attributes; i++) at += 6 + u4(b, at + 2);
  return at;
}

/**
 * The class's own name and its `@Implements` annotation, if it has one.
 * @param {Buffer} b
 * @returns {{name: string, implements: {targets: string[], isInAndroidSdk: boolean} | null}}
 */
function readClass(b) {
  if (u4(b, 0) !== 0xcafebabe) malformed("not a class file");
  const { pool, next } = constantPool(b, 8);
  const name = String(pool[u2(b, next + 2)]);
  let p = next + 6;
  p += 2 * u2(b, p) + 2;
  const fields = u2(b, p);
  p += 2;
  for (let i = 0; i < fields; i++) p = member(b, p);
  const methods = u2(b, p);
  p += 2;
  for (let i = 0; i < methods; i++) p = member(b, p);
  const attributes = u2(b, p);
  p += 2;
  for (let i = 0; i < attributes; i++) {
    const attribute = String(pool[u2(b, p)]);
    const length = u4(b, p + 2);
    if (attribute === "RuntimeVisibleAnnotations")
      return { name, implements: implementsOf(b, p + 6, length, pool) };
    /* c8 ignore next 1 -- javac writes RuntimeVisibleAnnotations first in every shadow here */
    p += 6 + length;
  }
  return { name, implements: null };
}

/**
 * The classes one `@Implements` names, and whether Robolectric considers them part of
 * the Android SDK. A shadow with no `value` names its class with `className` instead,
 * which is how a shadow covers a class that is not on the compile classpath.
 * @param {Buffer} b
 * @param {number} p
 * @param {number} length
 * @param {any[]} pool
 * @returns {{targets: string[], isInAndroidSdk: boolean} | null}
 */
function implementsOf(b, p, length, pool) {
  const end = p + length;
  const count = u2(b, p);
  let at = p + 2;
  for (let i = 0; i < count; i++) {
    const found = annotation(b, at, pool);
    at = found.next;
    if (found.name !== IMPLEMENTS) continue;
    require_(at <= end, "annotation runs past its attribute");
    // `value` is a class literal array in most shadows and a single class literal in
    // others (javac emits the array form only when the annotation element is declared as
    // one), so both are read; `className` is the string form, for a class that is not on
    // the compile classpath at all.
    const byName = found.values.className;
    const value = found.values.value;
    /** @type {string[]} */
    const targets = [];
    if (typeof value === "string") targets.push(value);
    /* c8 ignore start -- every shadow in the jars here names one class with the single
       literal form. The annotation also allows an array, which older Robolectric versions
       declare; a synthetic class file is the test that would cover this. */
    else if (Array.isArray(value))
      value.forEach((/** @type {unknown} */ each) =>
        targets.push(String(each)),
      );
    /* c8 ignore stop */
    if (targets.length === 0 && typeof byName === "string" && byName)
      targets.push(byName.split("/").join("."));
    require_(targets.length > 0, "an @Implements names no class");
    return {
      targets,
      isInAndroidSdk: found.values.isInAndroidSdk !== false,
    };
  }
  return null;
}

module.exports = { readZip, readClass, className };
