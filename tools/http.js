// One GET, following redirects, as a Buffer: the only network code in the repository.
//
// It is here rather than twice in the two tools that fetch something, because the two copies
// were identical and jscpd was right to call that duplication. Both callers inject their own
// `get` in the tests, so nothing here runs without a network on purpose.
"use strict";

const https = require("node:https");

/**
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
/* c8 ignore start -- the real transport. The tests inject a fake, and the checks exercise
   this path against the pinned release. */
function get(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { "user-agent": "singkap" } }, (res) => {
        const code = Number(res.statusCode);
        if (code >= 300 && code < 400 && res.headers.location)
          return resolve(get(new URL(res.headers.location, url).href));
        if (code !== 200) return reject(new Error(url + " answered " + code));
        /** @type {Buffer[]} */
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve(Buffer.concat(chunks)));
      })
      .on("error", reject);
  });
}
/* c8 ignore stop */

module.exports = { get };
