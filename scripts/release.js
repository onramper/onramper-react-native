#!/usr/bin/env node
// Release tooling for .github/workflows/release.yml. See CONTRIBUTING.md
// "Releasing".
//
//   node scripts/release.js prepare --version 1.6.2 --core 1.6.1 \
//       [--source-ref master] [--npm-latest 1.6.1] [--notes <file>]
//     Decides how the release is published (planRelease), sets package.json
//     `version` and `onramperIOS.version`, and writes the CHANGELOG entry's
//     notes (which must name the embedded Core SDK). Writes the plan to
//     $GITHUB_OUTPUT when set.
//
//   node scripts/release.js matrix [--headless-api "v1"]
//     Adds this release's row to the README Compatibility matrix, after
//     `verify-version.js --record` has pinned onramperIOS.revision. The Stripe
//     pin comes from that commit's Package.swift, the iOS minimum from the
//     podspec; the Headless API column defaults to the previous row's.
//
// Wrapper version: the Core SDK's major.minor with its own patch, so a
// Wrapper-only fix on Core SDK 1.6.1 ships as 1.6.2 and reaches partners on a
// normal `^` range.
//
// The workflow runs this file from its own commit on master against the
// checkout of `source_ref` (the current directory): a release branch cut from
// an old tag has old release tooling, or none.

const fs = require('node:fs');
const path = require('node:path');
const { compareVersions, parseVersion } = require('./semver.js');
const { checkVersions, fetchManifest, stripePin } = require('./verify-version.js');

const ROOT = process.cwd();
const MATRIX_START = '<!-- compatibility-matrix:start -->';
const MATRIX_END = '<!-- compatibility-matrix:end -->';
const MATRIX_COLUMNS = ['Wrapper version', 'Core SDK version', 'iOS minimum', 'Headless API', 'Stripe iOS SDK'];

// How the source embeds the Core SDK: `spm`, an onramper-ios commit pinned
// through Swift Package Manager (1.6.0 on), or `xcframework`, a vendored,
// checksum-verified binary (the 1.4 and 1.5 lines), whose own scripts fetch
// the Core SDK release with the package's version.
function packaging(pkg) {
  if (pkg.onramperIOS) return 'spm';
  if (pkg.onramperSDK) return 'xcframework';
  throw new Error('package.json has neither onramperIOS (SPM pin) nor onramperSDK (vendored xcframework).');
}

// How a release is published, from what is released and where from:
// - from master, X.Y.Z: npm `latest`, release commit on master, GitHub
//   release marked latest;
// - from master, X.Y.Z-rc.N (Release candidate): npm `next`, release commit
//   on master, GitHub prerelease not marked latest;
// - from release/X.Y, X.Y.Z (Backport): npm `release-X.Y` (npm refuses a
//   dist-tag that parses as a version range, like `1.5`), release commit on
//   release/X.Y, GitHub release not marked latest. Never `latest`.
// `npmLatest` (npm's current `latest`) keeps master from publishing below it
// and release/X.Y from being the latest line.
function planRelease({ version, coreVersion, sourceRef = 'master', npmLatest, kind = 'spm' }) {
  checkVersions(version, coreVersion);
  if (kind === 'xcframework' && version !== coreVersion) {
    throw new Error(
      `This line vendors the Core SDK and fetches it by the package's version: the Wrapper version must be the Core SDK version (${coreVersion}), not ${version}.`,
    );
  }
  const v = parseVersion(version);
  const latest = npmLatest ? parseVersion(npmLatest) : null;
  if (npmLatest && !latest) throw new Error(`npm latest ${npmLatest} is not semver.`);
  const isCandidate = v.prerelease.length > 0;

  if (sourceRef === 'master') {
    if (latest && compareVersions(v, latest) <= 0) {
      throw new Error(
        `${version} is not above npm latest (${npmLatest}). A fix for an older line is a Backport: release it from ` +
          `release/${v.major}.${v.minor}.`,
      );
    }
    return isCandidate
      ? { distTag: 'next', branch: 'master', prerelease: true, latest: false }
      : { distTag: 'latest', branch: 'master', prerelease: false, latest: true };
  }

  const line = /^release\/(\d+)\.(\d+)$/.exec(sourceRef);
  if (!line) throw new Error(`source_ref must be master or release/X.Y, not ${sourceRef}.`);
  const [major, minor] = [Number(line[1]), Number(line[2])];
  if (v.major !== major || v.minor !== minor) {
    throw new Error(`${version} is not on the ${major}.${minor} Release line of ${sourceRef}.`);
  }
  if (isCandidate) throw new Error('Release candidates are released from master, not from a release branch.');
  if (latest && (major > latest.major || (major === latest.major && minor >= latest.minor))) {
    throw new Error(
      `${major}.${minor} is the latest Release line (npm latest ${npmLatest}): release it from master. release/X.Y is for Backports to older lines.`,
    );
  }
  return { distTag: `release-${major}.${minor}`, branch: sourceRef, prerelease: false, latest: false };
}

// The CHANGELOG entry `## [version]`, which must name the embedded Core SDK
// (`OnramperSDK@<coreVersion>`): the Wrapper version alone no longer says.
function releaseNotes(changelog, version, coreVersion) {
  const section = changelog
    .split(/^## /m)
    .slice(1)
    .find((value) => value.split('\n')[0].trim() === `[${version}]`);
  if (!section) throw new Error(`CHANGELOG.md has no "## [${version}]" entry.`);
  const notes = section.slice(section.indexOf('\n') + 1).trim();
  if (!notes) throw new Error(`CHANGELOG.md entry for ${version} is empty.`);
  if (!notes.includes(`OnramperSDK@${coreVersion}`)) {
    throw new Error(
      `CHANGELOG.md entry for ${version} must name the Core SDK it embeds, e.g. "Wraps \`OnramperSDK@${coreVersion}\`".`,
    );
  }
  return `${notes}\n`;
}

function podspecIOSMinimum(podspec) {
  const match = /s\.platforms\s*=\s*\{\s*:ios\s*=>\s*'([^']+)'/.exec(podspec);
  if (!match) throw new Error('OnramperReactNative.podspec has no `s.platforms = { :ios => ... }`.');
  return match[1];
}

function matrixTable(readme) {
  const start = readme.indexOf(MATRIX_START);
  const end = readme.indexOf(MATRIX_END);
  if (start < 0 || end < start) throw new Error(`README.md has no ${MATRIX_START} … ${MATRIX_END} block.`);
  return { start: start + MATRIX_START.length, end };
}

function cells(line) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

// The matrix rows, newest first, as objects keyed by column.
function matrixRows(readme) {
  const { start, end } = matrixTable(readme);
  return readme
    .slice(start, end)
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .slice(2)
    .map((line) => Object.fromEntries(cells(line).map((cell, i) => [MATRIX_COLUMNS[i], cell])));
}

// Puts `row` at the top of the matrix, replacing a row for the same Wrapper
// version (a re-run of a failed release).
function addMatrixRow(readme, row) {
  const missing = MATRIX_COLUMNS.filter((column) => !row[column]);
  if (missing.length > 0) throw new Error(`Matrix row is missing ${missing.join(', ')}.`);
  const { start, end } = matrixTable(readme);
  const wrapperCell = (r) => r['Wrapper version'].replace(/`/g, '');
  const rows = [row, ...matrixRows(readme).filter((r) => wrapperCell(r) !== wrapperCell(row))];
  const table = [
    `| ${MATRIX_COLUMNS.join(' | ')} |`,
    `| ${MATRIX_COLUMNS.map(() => '--').join(' | ')} |`,
    ...rows.map((r) => `| ${MATRIX_COLUMNS.map((column) => r[column]).join(' | ')} |`),
  ];
  return `${readme.slice(0, start)}\n${table.join('\n')}\n${readme.slice(end)}`;
}

// --- CLI --------------------------------------------------------------------

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? process.argv[index + 1] : undefined;
}

function readJSON(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
}

function writeOutputs(outputs) {
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
  console.log(lines.join('\n'));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
}

function prepare() {
  const version = option('version');
  const coreVersion = option('core');
  const pkg = readJSON('package.json');
  const kind = packaging(pkg);
  const plan = planRelease({
    version,
    coreVersion,
    sourceRef: option('source-ref') || 'master',
    npmLatest: option('npm-latest') || undefined,
    kind,
  });
  const notes = releaseNotes(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), version, coreVersion);

  pkg.version = version;
  if (kind === 'spm') pkg.onramperIOS = { ...pkg.onramperIOS, version: coreVersion };
  fs.writeFileSync(path.join(ROOT, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);

  const notesFile = option('notes');
  if (notesFile) fs.writeFileSync(notesFile, notes);
  writeOutputs({
    dist_tag: plan.distTag,
    branch: plan.branch,
    prerelease: plan.prerelease,
    latest: plan.latest,
    packaging: kind,
  });
}

async function matrix() {
  const pkg = readJSON('package.json');
  const { version: coreVersion, revision } = pkg.onramperIOS ?? {};
  checkVersions(pkg.version, coreVersion);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const previous = matrixRows(readme)[0];
  const headlessApi = option('headless-api') || previous?.['Headless API'];
  if (!headlessApi) throw new Error('No previous matrix row: pass --headless-api.');
  const stripe = stripePin(await fetchManifest(revision));
  const row = {
    'Wrapper version': pkg.version,
    'Core SDK version': coreVersion,
    'iOS minimum': podspecIOSMinimum(fs.readFileSync(path.join(ROOT, 'OnramperReactNative.podspec'), 'utf8')),
    'Headless API': headlessApi,
    'Stripe iOS SDK': stripe ?? '—',
  };
  fs.writeFileSync(path.join(ROOT, 'README.md'), addMatrixRow(readme, row));
  console.log(`README.md Compatibility matrix: ${MATRIX_COLUMNS.map((column) => row[column]).join(' | ')}`);
}

if (require.main === module) {
  const commands = { prepare, matrix };
  const command = commands[process.argv[2]];
  Promise.resolve()
    .then(() => {
      if (!command) throw new Error(`Usage: release.js ${Object.keys(commands).join('|')} [options]`);
      return command();
    })
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

module.exports = { addMatrixRow, matrixRows, packaging, planRelease, podspecIOSMinimum, releaseNotes };
