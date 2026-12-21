#!/usr/bin/env node
// Verifies the onramper-ios release this package resolves. The podspec pins
// onramper-ios through Swift Package Manager to the commit recorded in
// package.json `onramperIOS.revision`, which must be the commit of tag
// v<onramperIOS.version>, the Core SDK version this package embeds.
//
// Checks:
//   - the Wrapper version (package.json `version`) has the Core SDK version's
//     major.minor; its patch is its own, so Wrapper 1.6.2 may embed Core SDK
//     1.6.1, and a Release candidate 1.7.0-rc.1 embeds a 1.7 Core SDK;
//   - the tag exists and still points at the recorded commit (a moved or
//     re-created tag fails here instead of silently changing what apps build);
//   - that commit's Package.swift declares every product the podspec can link
//     (onramper_spm.rb).
//
// `--record` writes the tag's current commit into package.json first (the
// release workflow does this once, when the version is cut). Runs from
// `prepack` and in CI. SDK development: ONRAMPER_IOS_PACKAGE_URL=file:///path
// checks that local copy's Package.swift instead.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { fileURLToPath } = require('node:url');

const REPO = 'onramper/onramper-ios';
const REPO_URL = `https://github.com/${REPO}`;
// Keep in sync with OnramperSPM.products in onramper_spm.rb.
const PRODUCTS = ['OnramperSDK', 'OnramperStripe'];
const PKG_PATH = path.join(__dirname, '..', 'package.json');

// A Wrapper or Core SDK version: X.Y.Z, or a Release candidate X.Y.Z-rc.N.
const VERSION = /^(\d+)\.(\d+)\.(\d+)(-rc\.\d+)?$/;

// Throws unless the Wrapper version and the embedded Core SDK version are well
// formed and share major.minor. A stable Wrapper never embeds a Core SDK
// Release candidate.
function checkVersions(wrapperVersion, coreVersion) {
  const wrapper = VERSION.exec(String(wrapperVersion));
  if (!wrapper) throw new Error(`Wrapper version ${wrapperVersion} is not X.Y.Z or X.Y.Z-rc.N.`);
  const core = VERSION.exec(String(coreVersion ?? ''));
  if (!core) {
    throw new Error(`package.json onramperIOS.version (${coreVersion ?? 'missing'}) is not a Core SDK version X.Y.Z.`);
  }
  if (wrapper[1] !== core[1] || wrapper[2] !== core[2]) {
    throw new Error(
      `Wrapper version ${wrapperVersion} must have the major.minor of the Core SDK it embeds (${coreVersion}): ` +
        `${core[1]}.${core[2]}.x.`,
    );
  }
  if (Number(wrapper[3]) < Number(core[3])) {
    throw new Error(
      `Wrapper version ${wrapperVersion} has a lower patch than the Core SDK it embeds (${coreVersion}).`,
    );
  }
  if (core[4] && !wrapper[4]) {
    throw new Error(
      `Wrapper version ${wrapperVersion} is stable but embeds Core SDK Release candidate ${coreVersion}.`,
    );
  }
}

// The exact Stripe iOS SDK version a Core SDK manifest pins, if any.
function stripePin(manifest) {
  return /stripe-ios-spm"\s*,\s*exact:\s*"([^"]+)"/.exec(manifest)?.[1] ?? null;
}

function missingProducts(manifest) {
  return PRODUCTS.filter((name) => !new RegExp(`\\.library\\(\\s*name:\\s*"${name}"`).test(manifest));
}

// The commit a tag points at; for an annotated tag, the peeled `^{}` entry.
function tagCommit(lsRemoteOutput, tag) {
  const refs = new Map(
    lsRemoteOutput
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ref] = line.split('\t');
        return [ref, sha];
      }),
  );
  return refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`);
}

async function fetchManifest(revision) {
  const url = `https://raw.githubusercontent.com/${REPO}/${revision}/Package.swift`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  return response.text();
}

async function main() {
  const record = process.argv.includes('--record');
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
  const coreVersion = pkg.onramperIOS?.version;
  checkVersions(pkg.version, coreVersion);

  const override = process.env.ONRAMPER_IOS_PACKAGE_URL;
  if (override?.startsWith('file://')) {
    const file = path.join(fileURLToPath(override), 'Package.swift');
    const missing = missingProducts(fs.readFileSync(file, 'utf8'));
    if (missing.length > 0) throw new Error(`${file} doesn't declare product(s) ${missing.join(', ')}.`);
    console.log(`OK (local override): ${file} declares ${PRODUCTS.join(', ')}.`);
    return;
  }

  const tag = `v${coreVersion}`;
  const output = execFileSync('git', ['ls-remote', REPO_URL, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], {
    encoding: 'utf8',
  });
  const commit = tagCommit(output, tag);
  if (!commit) throw new Error(`${REPO} has no tag ${tag}. Release the iOS SDK first.`);

  if (record && pkg.onramperIOS?.revision !== commit) {
    pkg.onramperIOS = { ...pkg.onramperIOS, revision: commit };
    fs.writeFileSync(PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`);
    console.log(`Recorded onramperIOS.revision = ${commit} (${tag}).`);
  }

  const recorded = pkg.onramperIOS?.revision;
  if (recorded !== commit) {
    throw new Error(
      `package.json onramperIOS.revision (${recorded ?? 'missing'}) is not the commit of ${REPO} ${tag} (${commit}). ` +
        'If the tag was moved on purpose, run `node scripts/verify-version.js --record` and review the change.',
    );
  }

  const missing = missingProducts(await fetchManifest(commit));
  if (missing.length > 0) {
    throw new Error(`${REPO} ${tag} (${commit}) Package.swift doesn't declare product(s) ${missing.join(', ')}.`);
  }
  console.log(`OK: ${REPO} ${tag} is ${commit.slice(0, 12)} and declares ${PRODUCTS.join(', ')}.`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { checkVersions, fetchManifest, missingProducts, stripePin, tagCommit, PRODUCTS };
