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
