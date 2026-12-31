# singkap

_Singkap_ is Indonesian for lifting a veil: menyingkap is to draw the curtain back and show what
was underneath. This repository is the catalogue of what [Robolectric](https://robolectric.org/)
shadows, and of whether the class behind each shadow is one an app can name.

Live page: [vanipy.com/singkap](https://vanipy.com/singkap/)

## The question it answers

Robolectric publishes no list of the classes it shadows. Its documentation explains shadows well,
and its javadoc gives you class names package by package, so the way to find out whether
`ShadowTextureView` exists is to scroll the whole index and notice an absence. On the night of
25 December 2026 that cost hours: a camera test was written around the belief that no
`CameraDevice` could exist in a laptop test, and the answer was in the jar all along.

This repository reads the jar and writes the list down.

The column that matters is not the shadow's name but the flag on its `@Implements` annotation,
`isInAndroidSdk`. A shadow of a public class is reachable from app code: a test can name that
class. A shadow of a hidden class, such as `android.hardware.camera2.impl.CameraDeviceImpl`, is
reachable only through whatever public call leads there. `android.hardware.camera2.CameraDevice`
itself is not shadowed at all, which is exactly the sort of thing a list makes obvious and a
javadoc index does not.

## What the page is

One generated page per Robolectric version, with every shadow, the class its `@Implements` names,
and whether that class is in the Android SDK. Search filters by any part of either name; two
buttons narrow the table to public classes or to hidden ones. The table is in the HTML, so the
page is complete without its script and every row is real text to a reader, a search engine or a
screen reader.

## How it is built

1. `data/jars/shadows-framework-<version>.jar` is the input: Robolectric's own artifact, fetched
   from Maven Central with `node tools/fetch_jar.js <version>`, which checks the published sha1
   before writing anything.
2. `tools/jar.js` reads the zip and the class files in it directly, with no JVM and no Android
   SDK. The `@Implements` values are class literals, so reading them by reflection would mean
   loading the Android classes this catalogue exists to describe as unavailable.
3. `tools/catalogue.js` turns those annotations into the catalogue: shadow, target, flag.
4. `tools/generate.js` writes `data/shadows-<version>.json` and the page.

Nothing on the page is typed by hand, and the same jar always produces the same bytes, so a
regeneration diffs cleanly and review only sees a real change.

`npm run drift` rebuilds everything from the jar and fails when what is committed differs. That is
the check that keeps the page honest: a hand-edited page, a jar swapped without a regeneration, or
a page left behind after a version was removed all fail it.

### Adding a version

```sh
node tools/fetch_jar.js 4.15
npm run generate
```

The version is a parameter everywhere, not a constant. The newest version's page is `site/index.html`
and older ones are `site/v-<version>.html`, with a picker that appears once there is more than one.

## Two things this repository learned the hard way

**Split a fully qualified name on its last dot, never on a fixed position.** The sweep that led to
this repository compared the third segment of an import against the shadow list, which is the class
name only for two-segment packages. Every deep name, `android.hardware.camera2.CameraDevice` among
them, was read as its package and reported unshadowed, so the counts were wrong in the direction of
"nothing is shadowed". `tools/catalogue.js` derives a name's package and simple name from the last
dot, and the tests name the deep case.

**A generated page needs a check, not a habit.** A page nobody regenerates is a page that lies
after the next version. `npm run drift` is the check; the page says on its own footer that it
fails when the page and the jar disagree.

## Checks

`npm run check` runs all of them, in the order `tools/check_groups.json` lists; CI runs the same
groups, one job each, so the local verdict and CI cannot disagree.

| Step          | What it does                                                                    |
| ------------- | ------------------------------------------------------------------------------- |
| `lint`        | ESLint over the tools and the page script                                       |
| `format`      | Prettier, check only                                                            |
| `types`       | TypeScript over the JavaScript, strict, no emit                                 |
| `duplication` | jscpd: a clone of 70 tokens fails                                               |
| `coverage`    | the tests under c8, 100% lines, branches, functions and statements              |
| `html`        | html-validate on the generated page                                             |
| `css`         | stylelint on the stylesheet and the page                                        |
| `markdown`    | markdownlint on the Markdown                                                    |
| `sources`     | SOURCES.md: every entry has its date, link, description and use                 |
| `links`       | every relative link and fragment resolves; external addresses are not contacted |
| `drift`       | the page and the data still match the jar                                       |
| `build`       | copies `site/` to `_site/`, which is what Pages publishes                       |
| `actionlint`  | the workflows                                                                   |
| `gitleaks`    | the whole history                                                               |

The coverage gate is 100% on every file, tests included in neither the count nor the gate. That is
the [cetakan](https://github.com/irvan-putra/cetakan) check set, minus the Python and Android
parts this repository has no use for.

Three rules from that set are worth naming, because they are decisions rather than defaults:

- **No line-length limit.** Line-length limits are bikeshedding; the Markdown and YAML linters
  have the rule switched off, and there is no `max-len` in ESLint.
- **No external-site checks in CI.** The link check reads this repository's own files only, so a
  third-party site being down cannot turn a commit red. Contacting other hosts stays a manual
  choice.
- **Pinned tools.** npm tools come from `package-lock.json`; gitleaks and actionlint are fetched by
  `tools/bootstrap.js` at a pinned version with a pinned sha256. Nothing resolves to "whatever is
  installed".

## Roadmap

One line per open item, and the line points at the issue that carries it.

- [#1 Measure what the page's script runs in a browser](https://github.com/irvan-putra/singkap/issues/1)

## Licence

The generator is [AGPL-3.0](LICENSE). AGPL rather than GPL because this is served over the
network, and that is the case AGPL covers.

The catalogue is not our code. It is facts about Robolectric's own classes, published by the
Robolectric project under the MIT licence: shadow names, the classes they implement, and a boolean
that is already in the compiled jar. Reuse the data freely; nothing about it makes your project
inherit this licence.

## Layout

```text
data/jars/          the Robolectric jars this catalogue was built from
data/shadows-*.json the catalogue, generated
site/index.html     the page, generated
site/app.js         the page's search and filters
site/style.css      the page's styles
tools/              the jar reader, the generator, the checks and their tests
ci/                 the commit identity and push guards, copied from patuh
```

## AI disclosure

## Roadmap

Nothing open. The page's script is measured in a real browser (tools/coverage.mjs), the coverage gate reads that figure, and the two tooling fixes that were open are in. The issue list is empty; the next thing worth doing gets an issue before it gets code.


Built with AI assistance at Irvan Putra's direction; he has not reviewed everything here. See
[AI-DECLARATION.md](AI-DECLARATION.md).
