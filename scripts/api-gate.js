#!/usr/bin/env node
// Breaking-change gate for the Public API snapshot (etc/onramper-react-native.api.md).
//
// Compares the committed report with the report at the last release tag: the
// highest stable tag vX.Y.Z at or below package.json's version, so a Backport
// on release/1.5 compares with 1.5.x and a Release candidate with the release
// before it. API added and removed between releases never shipped, so the base
// branch is not the baseline. A tag from before the report existed has none
// committed; its report is generated from the tag's source with this
// checkout's api-extractor.json.
//
// Rule: any removed or changed line counts as possibly breaking; pure additions
// pass. It over-reports on purpose (a widened parameter type also fails). Two
// normalizations keep it to the ADR's rules: comments are ignored (adding a doc
// comment is not an API change), and string-literal unions are compared one
// member per line, so a new case (a new error code, say) is an addition,
// allowed in a minor. Removing a case still fails.
//
// A possibly breaking change passes when the version is a major bump over the
// baseline, or with API_BREAK_APPROVED=true (CI sets it when the pull request
// carries the `sdk-api-break-approved` label).
//
// Usage: node scripts/api-gate.js [--baseline <tag>]
// The committed report must be current first (`npm run api:check`).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = process.cwd();
const REPORT = 'etc/onramper-react-native.api.md';
const LABEL = 'sdk-api-break-approved';

// --- versions ---------------------------------------------------------------

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parseVersion(value) {
  const match = SEMVER.exec(value);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

// Semver precedence: negative when a < b.
function compareVersions(a, b) {
  const x = typeof a === 'string' ? parseVersion(a) : a;
  const y = typeof b === 'string' ? parseVersion(b) : b;
  for (const key of ['major', 'minor', 'patch']) {
    if (x[key] !== y[key]) return x[key] - y[key];
  }
  if (x.prerelease.length === 0 || y.prerelease.length === 0) {
    return y.prerelease.length - x.prerelease.length;
  }
  for (let i = 0; i < Math.max(x.prerelease.length, y.prerelease.length); i += 1) {
    const p = x.prerelease[i];
    const q = y.prerelease[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn) return -1;
    if (qn) return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// The release a version's API must stay compatible with: the highest stable
// vX.Y.Z tag at or below it. Prerelease tags (1.2.2-1, 1.7.0-rc.1) never count.
function baselineTag(tags, version) {
  let best = null;
  for (const tag of tags) {
    const match = /^v(\d+\.\d+\.\d+)$/.exec(tag);
    if (!match || compareVersions(match[1], version) > 0) continue;
    if (!best || compareVersions(match[1], best.slice(1)) > 0) best = tag;
  }
  return best;
}

// --- report diff ------------------------------------------------------------

// Splits a line at top-level `|` (outside quotes, brackets and braces).
function topLevelUnion(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{<'.includes(c)) depth += 1;
    else if (')]}>'.includes(c)) depth -= 1;
    else if (c === '|' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

const STRING_LITERAL = /^(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")$/;

// `export type Code = 'a' | 'b';` → `export type Code =`, `| 'a'`, `| 'b'`, `;`
// (and the same for a property `type: 'a' | 'b';`).
function splitLiteralUnion(line) {
  const match = /^(\s*)(.*?(?:=|\??:))\s+(.+?)(;?)$/.exec(line);
  if (!match) return [line];
  const [, indent, head, rhs, end] = match;
  const members = topLevelUnion(rhs);
  if (members.length < 2 || !members.every((m) => STRING_LITERAL.test(m))) return [line];
  return [`${indent}${head}`, ...members.map((m) => `${indent}    | ${m}`), ...(end ? [`${indent}${end}`] : [])];
}

// The report's API lines: inside the ```ts fence, without comments, blank
// lines or indentation-only differences, string-literal unions one per line.
function normalizeReport(text) {
  const start = text.indexOf('```ts');
  const body = start >= 0 ? text.slice(start + 5, text.lastIndexOf('```')) : text;
  const withoutBlockComments = body.replace(/\/\*[\s\S]*?\*\//g, '');
  return withoutBlockComments
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim() !== '' && !line.trim().startsWith('//'))
    .flatMap(splitLiteralUnion)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// Line diff (longest common subsequence). Returns the removed and added lines.
function diffLines(before, after) {
  const n = before.length;
  const m = after.length;
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      removed.push(before[i]);
      i += 1;
    } else {
      added.push(after[j]);
      j += 1;
    }
  }
  while (i < n) removed.push(before[i++]);
  while (j < m) added.push(after[j++]);
  return { removed, added };
}

// The verdict for one comparison, without I/O.
function evaluate({ baselineReport, currentReport, baselineVersion, version, approved }) {
  const { removed, added } = diffLines(normalizeReport(baselineReport), normalizeReport(currentReport));
  if (removed.length === 0) return { pass: true, reason: 'no removed or changed API', removed, added };
  if (parseVersion(version).major > parseVersion(baselineVersion).major) {
    return { pass: true, reason: `major bump (${baselineVersion} → ${version})`, removed, added };
  }
  if (approved) return { pass: true, reason: `the ${LABEL} label`, removed, added };
  return { pass: false, reason: 'possibly breaking change', removed, added };
}

// --- I/O --------------------------------------------------------------------

function git(args, options = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', ...options });
}

function committedReport(tag) {
  try {
    return git(['show', `${tag}:${REPORT}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

// The tag's typings, built from its source with this checkout's node_modules
// and reported with this checkout's api-extractor.json.
function generateReport(tag) {
  const { Extractor, ExtractorConfig } = require('@microsoft/api-extractor');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onramper-api-'));
  try {
    const archive = execFileSync('git', ['archive', '--format=tar', tag], { cwd: ROOT, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', dir], { input: archive });
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    const out = path.join(dir, 'lib', 'typescript', 'commonjs');
    const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
    try {
      execFileSync(
        process.execPath,
        [tsc, '-p', 'tsconfig.json', '--noEmit', 'false', '--declaration', '--emitDeclarationOnly', '--outDir', out],
        { cwd: dir, stdio: 'ignore' },
      );
    } catch {
      // tsc exits non-zero on type errors against today's dependencies but
      // still emits the typings; api-extractor below fails if it didn't.
    }
    const configObject = ExtractorConfig.loadFile(path.join(ROOT, 'api-extractor.json'));
    configObject.projectFolder = dir;
    configObject.apiReport.reportFolder = path.join(dir, 'etc');
    configObject.apiReport.reportTempFolder = path.join(dir, 'temp');
    fs.mkdirSync(path.join(dir, 'etc'));
    const config = ExtractorConfig.prepare({
      configObject,
      configObjectFullPath: path.join(dir, 'api-extractor.json'),
      packageJsonFullPath: path.join(dir, 'package.json'),
    });
    const result = Extractor.invoke(config, {
      localBuild: true,
      messageCallback: (m) => {
        m.handled = true;
      },
    });
    if (!result.succeeded) throw new Error(`api-extractor failed on ${tag}'s typings`);
    return fs.readFileSync(path.join(dir, REPORT), 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const argIndex = process.argv.indexOf('--baseline');
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  if (!parseVersion(version)) throw new Error(`package.json version ${version} is not semver.`);
  const tag =
    argIndex > 0 ? process.argv[argIndex + 1] : baselineTag(git(['tag', '--list', 'v*']).split('\n'), version);
  if (!tag) {
    console.log(`No release tag at or below ${version}; nothing to compare with.`);
    return;
  }

  let baselineReport = committedReport(tag);
  const source = baselineReport ? `${REPORT} at ${tag}` : `generated from ${tag}'s source`;
  baselineReport ??= generateReport(tag);
  const currentReport = fs.readFileSync(path.join(ROOT, REPORT), 'utf8');
  const verdict = evaluate({
    baselineReport,
    currentReport,
    baselineVersion: tag.slice(1),
    version,
    approved: process.env.API_BREAK_APPROVED === 'true',
  });

  console.log(`Public API ${version} vs ${tag} (${source}).`);
  console.log(`${verdict.added.length} line(s) added, ${verdict.removed.length} removed or changed.`);
  if (verdict.removed.length > 0) {
    console.log('\nRemoved or changed (normalized report lines):');
    for (const line of verdict.removed) console.log(`  - ${line}`);
  }
  if (verdict.pass) {
    console.log(`\nOK: ${verdict.reason}.`);
    return;
  }
  console.error(
    `\nFAIL: ${verdict.reason}. If partners' code can break, release it as a major; if it can't (a widened ` +
      `parameter type, say), an owner adds the \`${LABEL}\` label to the pull request.`,
  );
  process.exit(1);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  baselineTag,
  compareVersions,
  diffLines,
  evaluate,
  normalizeReport,
  parseVersion,
  splitLiteralUnion,
};
