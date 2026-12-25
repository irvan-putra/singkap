// The one line every tool ends with: run its command when node was asked to run this file,
// and stay quiet when the file was required by a test.
//
// It is a function rather than an `if` in each file so the branch can be exercised both
// ways: a test calls start(true, ...) and start(false, ...) instead of spawning a process
// and hoping the child's coverage comes back.
"use strict";

/**
 * @param {boolean} isMain whether this file is the one node was asked to run
 * @param {() => void} run the tool's command
 * @returns {void}
 */
function start(isMain, run) {
  if (isMain) run();
}

module.exports = { start };
