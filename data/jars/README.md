# The jars this catalogue is read from

`shadows-framework-<version>.jar` is Robolectric's own published artifact, downloaded from Maven
Central by `node tools/fetch_jar.js <version>`, which refuses to write a jar whose published sha1
does not match the download. The version and its sha256 are recorded in the generated
`data/shadows-<version>.json`.

The jar is committed on purpose. It is what the page is checked against: `npm run drift` reads it,
rebuilds the page in memory and fails when the committed page differs, and that check is worth
having only if the input it reads is the same bytes the page was built from. A fetch at check time
would make a green commit depend on Maven Central being up, and would let a republished artifact
change the answer without a commit.

The jar is Robolectric's work, not ours: MIT licensed, with its own authorship. It sits here as an
input, and nothing in it is covered by this repository's licence.
