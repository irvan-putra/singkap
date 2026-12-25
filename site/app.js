// The page's only script. Every row is already in the HTML, so the page works without
// this file: search and the two filters narrow a table that is complete, rather than
// building one from data the browser would have to fetch.
"use strict";

/**
 * Whether a row survives the current search and filter.
 * @param {{dataset: {sdk?: string, search?: string}}} row
 * @param {string} query lower case, already trimmed
 * @param {string} mode "all", "sdk" or "hidden"
 * @returns {boolean}
 */
function shows(row, query, mode) {
  const inSdk = row.dataset.sdk === "true";
  if (mode === "sdk" && !inSdk) return false;
  if (mode === "hidden" && inSdk) return false;
  return query === "" || String(row.dataset.search || "").indexOf(query) >= 0;
}

/**
 * Shows the rows that match and says how many did. Returns the number shown.
 * @param {Document} doc
 * @param {string} query what the reader typed
 * @param {string} mode "all", "sdk" or "hidden"
 * @returns {number}
 */
function apply(doc, query, mode) {
  const rows = doc.querySelectorAll("tbody tr");
  const needle = query.trim().toLowerCase();
  let shown = 0;
  for (const row of rows) {
    const match = shows(/** @type {HTMLTableRowElement} */ (row), needle, mode);
    /** @type {HTMLElement} */ (row).hidden = !match;
    if (match) shown++;
  }
  const status = doc.getElementById("shown");
  if (status)
    status.textContent =
      shown === rows.length
        ? "All " + rows.length + " shown."
        : shown + " of " + rows.length + " shown.";
  return shown;
}

/**
 * Wires the search field and the filter buttons to the table. Returns null when the page
 * has no search field, which is how a page that only wants the table loads this script
 * without error.
 * @param {Document} doc
 * @returns {{update: () => number} | null}
 */
function init(doc) {
  const input = /** @type {HTMLInputElement | null} */ (
    doc.getElementById("q")
  );
  const status = doc.getElementById("shown");
  if (!input || !status) return null;
  const buttons = Array.from(doc.querySelectorAll("button[data-mode]"));
  let mode = "all";
  const update = () => apply(doc, input.value, mode);
  input.addEventListener("input", () => {
    update();
  });
  for (const button of buttons)
    button.addEventListener("click", () => {
      mode = String(/** @type {HTMLElement} */ (button).dataset.mode);
      for (const each of buttons)
        each.setAttribute("aria-pressed", String(each === button));
      update();
    });
  return { update };
}

if (typeof module !== "undefined") module.exports = { apply, init, shows };

// The page starts itself. Under node there is no document, which is not a failure: the tests
// call init with a document of their own.
try {
  init(document);
} catch {
  /* no document here, so there is no page to start */
}
