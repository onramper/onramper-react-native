#!/usr/bin/env node
// Release tooling for .github/workflows/release.yml. See CONTRIBUTING.md
// "Releasing".
//
//   node scripts/release.js prepare --version 1.6.2 --core 1.6.1 [--notes <file>]
//     Checks the version pair, sets package.json `version` and
//     `onramperIOS.version`, and writes the CHANGELOG entry's notes (which must
//     name the embedded Core SDK). Writes the npm dist-tag and the GitHub
//     release flags to $GITHUB_OUTPUT when set.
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

const fs = require('node:fs');
const path = require('node:path');
const { checkVersions, fetchManifest, stripePin } = require('./verify-version.js');

const ROOT = process.cwd();
const MATRIX_START = '<!-- compatibility-matrix:start -->';
const MATRIX_END = '<!-- compatibility-matrix:end -->';
const MATRIX_COLUMNS = ['Wrapper version', 'Core SDK version', 'iOS minimum', 'Headless API', 'Stripe iOS SDK'];

// How a release is published.
function planRelease({ version, coreVersion }) {
  checkVersions(version, coreVersion);
  if (version.includes('-')) throw new Error(`${version} is a prerelease; this workflow releases X.Y.Z.`);
  return { distTag: 'latest', branch: 'master', prerelease: false, latest: true };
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
  const plan = planRelease({ version, coreVersion });
  const notes = releaseNotes(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), version, coreVersion);

  const pkg = readJSON('package.json');
  pkg.version = version;
  pkg.onramperIOS = { ...pkg.onramperIOS, version: coreVersion };
  fs.writeFileSync(path.join(ROOT, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);

  const notesFile = option('notes');
  if (notesFile) fs.writeFileSync(notesFile, notes);
  writeOutputs({
    dist_tag: plan.distTag,
    branch: plan.branch,
    prerelease: plan.prerelease,
    latest: plan.latest,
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

module.exports = { addMatrixRow, matrixRows, planRelease, podspecIOSMinimum, releaseNotes };
