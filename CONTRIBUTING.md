# Contributing

For maintainers of `@onramper/onramper-react-native`. Partner-facing docs are the [README](README.md) and [docs/](docs/).

## Checks

```bash
npm ci
npm run lint
npm run typecheck
npm test
npm run api:check   # after a build: the Public API snapshot is current
```

CI also runs `npm run verify-version` and the native tests on macOS (`.github/workflows/ci.yml`).

## Public API

The package's public TypeScript API is recorded in [`etc/onramper-react-native.api.md`](etc/onramper-react-native.api.md), an [API Extractor](https://api-extractor.com/) report generated from the published typings (`types` in `package.json`, built by `bob build`). The report at a release tag is that version's API contract. Nobody edits it by hand.

**When you change the API** (anything exported from `src/index.ts`, or a type it reaches), regenerate the report and commit it with the change:

```bash
npm run api:report
```

The **Public API** workflow (`.github/workflows/public-api.yml`) fails when:

- **the report is stale**: the committed file differs from what the typings produce;
- **a pull request may break the API of the last release.** The baseline is the highest stable release tag at or below `package.json`'s version (for a Backport on `release/1.5`, the latest 1.5.x; for `1.7.0-rc.1`, the release before it), not the base branch: API added and removed between releases never shipped. A tag from before the report existed has none committed; the gate generates its report from the tag's source. Run it locally with `npm run api:gate` (after `npm run api:report`).

The rule is deliberately simple: **any removed or changed line in the report is possibly breaking; pure additions pass.** Comments don't count, and string-literal unions are compared one member per line, so a new case (a new `OnramperErrorCode`, say) is an addition, allowed in a minor. Partners are told to handle unknown values, and the CHANGELOG lists new cases. Removing a case still fails.

The rule over-reports on purpose: an added optional parameter or a widened parameter type also fails, though neither breaks partners. A possibly breaking change passes when:

- the version is a **major bump** over the baseline, or
- the pull request carries the **`sdk-api-break-approved`** label. Egor, Panos or Shayne add it after checking that partners' code still compiles; adding or removing the label re-runs the check.

Deprecate before removing: mark the API `@deprecated` in a minor, with a CHANGELOG "Deprecated" entry, and remove it in the next major.

The report, its config and the gate are code-owned by Egor, Panos and Shayne (`.github/CODEOWNERS`).

## Versions

The **Wrapper version** (this package's `version`) has the major.minor of the **Core SDK** (`OnramperSDK`, from onramper-ios) it embeds, and numbers its own patch:

| Event | Core SDK | This package |
| -- | -- | -- |
| Core SDK feature release | 1.6.0 | 1.6.0 |
| Core SDK fix | 1.6.1 | 1.6.1 |
| Fix in this package only | 1.6.1 | 1.6.2, embedding Core SDK 1.6.1 |
| Next Core SDK fix | 1.6.2 | 1.6.3, embedding Core SDK 1.6.2 |

A fix in this package alone is a normal patch, published to `latest`, so partners on `^1.6.1` get it. The old `X.Y.Z-N` prereleases (last one: 1.2.2-1) are gone: they sorted below `X.Y.Z`, so `^` ranges never picked them up. A minor bump for a Wrapper fix is not an option either: the minors would drift apart for good.

Because the Wrapper version no longer names its Core SDK:

- `package.json` records it explicitly: `onramperIOS.version` (the Core SDK version) and `onramperIOS.revision` (the commit of onramper-ios tag `v<onramperIOS.version>`, which the podspec pins). `scripts/verify-version.js` refuses a Wrapper version on another major.minor, or with a lower patch, and checks that the tag still points at the recorded commit;
- each CHANGELOG entry names it (``Wraps `OnramperSDK@1.6.1` ``); the release workflow refuses an entry that doesn't;
- the README **Compatibility matrix** lists it for every release, with the iOS minimum, the Headless API majors and the Stripe pin. The release workflow adds the row.

At runtime the iOS SDK reports this package as `X-Onramper-Wrapper: rn-<version>`. Until the iOS SDK and headless-service compare Wrapper versions by major.minor (ONR-2585, ONR-2588), a Wrapper whose patch differs from its Core SDK's is reported as a version mismatch, so hold the first Wrapper-only release until both have shipped.

## Releasing

Run the **Release** workflow (`.github/workflows/release.yml`), always from `master`; its `source_ref` input picks what is released:

| Release | `source_ref` | `version` | npm dist-tag | Release commit on | GitHub release |
| -- | -- | -- | -- | -- | -- |
| Normal | `master` | `X.Y.Z` | `latest` | `master` | latest |
| Release candidate | `master` | `X.Y.Z-rc.N` | `next` | `master` | prerelease, not latest |
| Backport | `release/X.Y` | `X.Y.Z` | `release-X.Y` | `release/X.Y` | not latest |

1. Merge the CHANGELOG entry `## [<version>]` into `source_ref` first. It starts by naming the Core SDK: ``Wraps `OnramperSDK@<core version>` …``.
2. Inputs: **source_ref**; **ios-version**, the Core SDK version to embed (its onramper-ios release must exist); **version**, the Wrapper version. **headless-api** fills the matrix's "Headless API" cell; leave it blank to copy the previous release's.
3. The workflow refuses a version already on npm, on another major.minor, from `master` at or below npm's `latest`, or from a `release/X.Y` that isn't an older line. It sets `version` and `onramperIOS.version`, records `onramperIOS.revision`, adds the Compatibility matrix row (not for a Release candidate), runs the checks, commits `chore(release): v<version>` (package.json, README.md) to the branch in the table, tags `v<version>`, stages the npm publish with the dist-tag in the table and creates the GitHub release.
4. Approve the staged publish with 2FA (npmjs.com → Staged Packages, or `npm stage approve <id>`). Review the recorded `onramperIOS.revision` in the release commit.

The version checks, release notes and Compatibility matrix come from the workflow's own commit on `master`; the code, its tests, build and packaging from `source_ref`, since that's what ships.

### Release candidates

`X.Y.Z-rc.N`, cut on demand: for a major, a risky minor, or a partner's early access, to test the published package, the example apps and partners' builds before the stable release. Run the workflow from `master` with `source_ref: master` and `version: 1.7.0-rc.1`, embedding a Core SDK of the same major.minor (a Core SDK Release candidate, or a release). The CHANGELOG entry `## [1.7.0-rc.1]` is required like any other. npm's `next` dist-tag points at it; `latest` is untouched, so partners get it only by asking for it: `npm install @onramper/onramper-react-native@1.7.0-rc.1`. The stable `1.7.0` follows from `master` as usual.

### Backports

The latest Release line gets every fix. An older line gets a Backport only by exception: a security or payment-blocking bug, for a named partner who can't upgrade in time, approved by two of Egor, Panos and Shayne on the Linear ticket. Only lines from 1.4 on.

1. Fix on `master` first, then `git cherry-pick -x` into `release/X.Y` through a pull request. A bug that exists only in the old line is fixed on `release/X.Y` directly; the pull request says why `master` is unaffected.
2. `release/X.Y` is created from the line's latest tag the first time it's needed, never ahead of time: `git push origin v1.6.1:refs/heads/release/1.6`.
3. The CHANGELOG entry `## [<version>]` goes into the same pull request.
4. Run the workflow from `master` with `source_ref: release/X.Y`. The package is published with dist-tag `release-X.Y` (npm refuses dist-tags that parse as a version range, like `1.5`), never `latest`; the release commit goes to `release/X.Y`, never `master`; the GitHub release is not marked latest. Partners install it with `npm install @onramper/onramper-react-native@release-1.6` or the exact version.
5. Open a pull request to `master` that copies the CHANGELOG entry and adds the Compatibility matrix row (the job summary reminds you).

How each line embeds the Core SDK decides what a Backport can be:

- **1.6 on** pin onramper-ios over Swift Package Manager. Any Backport works, Wrapper-only ones included. A branch cut from a tag before this release tooling (1.6.0, 1.6.1) has an older `scripts/verify-version.js`; the workflow uses its own for the release, but the branch's CI keeps the old one, which finds the Core SDK by the package's version. Cherry-pick the "Wrapper version with its own patch" commit into the first Backport pull request so the branch's own checks agree.
- **1.4 and 1.5** vendor the xcframework and fetch it with their own scripts, by the package's version: a Backport there embeds a new Core SDK release with the same version (Core SDK 1.5.1 → RN 1.5.1); the workflow refuses a Wrapper-only one.
