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

Run the **Release** workflow (`.github/workflows/release.yml`) from `master`:

1. Merge the CHANGELOG entry `## [<version>]` first. It starts by naming the Core SDK: ``Wraps `OnramperSDK@<core version>` …``.
2. Inputs: **ios-version**, the Core SDK version to embed (its onramper-ios release must exist), and **version**, the Wrapper version. **headless-api** fills the matrix's "Headless API" cell; leave it blank to copy the previous release's.
3. The workflow refuses a version already on npm or on another major.minor, sets `version` and `onramperIOS.version`, records `onramperIOS.revision`, adds the Compatibility matrix row, runs the checks, commits `chore(release): v<version>` (package.json, README.md), tags `v<version>`, stages the npm publish (`latest`) and creates the GitHub release.
4. Approve the staged publish with 2FA (npmjs.com → Staged Packages, or `npm stage approve <id>`). Review the recorded `onramperIOS.revision` in the release commit.
