// scripts/release.js: what the release workflow publishes, its notes and the
// README Compatibility matrix.
import * as fs from 'node:fs';
import * as path from 'node:path';

const { addMatrixRow, matrixRows, planRelease, podspecIOSMinimum, releaseNotes } = require('../scripts/release.js');

const root = path.join(__dirname, '..');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

describe('planRelease', () => {
  it('publishes a Core SDK release and a Wrapper-only patch to latest from master', () => {
    const latest = { distTag: 'latest', branch: 'master', prerelease: false, latest: true };
    expect(planRelease({ version: '1.6.1', coreVersion: '1.6.1' })).toEqual(latest);
    expect(planRelease({ version: '1.6.2', coreVersion: '1.6.1' })).toEqual(latest);
  });

  it('refuses a Wrapper version on another major.minor', () => {
    expect(() => planRelease({ version: '1.7.0', coreVersion: '1.6.1' })).toThrow('major.minor');
  });
});

describe('releaseNotes', () => {
  const changelog =
    '# Changelog\n\n## [1.6.2]\n\nWraps `OnramperSDK@1.6.1`.\n\n### Fixed\n\n- A fix.\n\n## [1.6.1]\n\nOld.\n';

  it("returns the entry's body", () => {
    expect(releaseNotes(changelog, '1.6.2', '1.6.1')).toBe('Wraps `OnramperSDK@1.6.1`.\n\n### Fixed\n\n- A fix.\n');
  });

  it('requires an entry that names the embedded Core SDK', () => {
    expect(() => releaseNotes(changelog, '1.6.3', '1.6.1')).toThrow('no "## [1.6.3]" entry');
    expect(() => releaseNotes(changelog, '1.6.2', '1.6.2')).toThrow('must name the Core SDK it embeds');
  });

  it('accepts the entries already released', () => {
    const real = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    expect(releaseNotes(real, '1.6.1', '1.6.1')).toContain('OnramperSDK@1.6.1');
    expect(releaseNotes(real, '1.2.2-1', '1.2.2')).toContain('OnramperSDK@1.2.2');
  });
});

describe('Compatibility matrix', () => {
  // A fixture, not the README: the release workflow adds rows to the README
  // before it runs these tests.
  const table = [
    '## Versioning',
    '',
    '<!-- compatibility-matrix:start -->',
    '| Wrapper version | Core SDK version | iOS minimum | Headless API | Stripe iOS SDK |',
    '| -- | -- | -- | -- | -- |',
    '| 1.6.1 | 1.6.1 | 16.0 | v1, v2 (Stripe) | 26.15.1 |',
    '| 1.4.1 | 1.4.1 | 16.0 | v1 | — |',
    '<!-- compatibility-matrix:end -->',
    '',
    'After.',
    '',
  ].join('\n');
  const row = {
    'Wrapper version': '1.6.2',
    'Core SDK version': '1.6.1',
    'iOS minimum': '16.0',
    'Headless API': 'v1, v2 (Stripe)',
    'Stripe iOS SDK': '26.15.1',
  };

  it('lists the published releases in the README, newest first', () => {
    const versions = matrixRows(readme).map((r: Record<string, string>) => r['Wrapper version']);
    expect(versions).toEqual(expect.arrayContaining(['1.6.1', '1.6.0', '1.5.0', '1.2.2-1', '1.0.1']));
    expect(versions.indexOf('1.6.1')).toBeLessThan(versions.indexOf('1.0.1'));
    expect(matrixRows(readme).find((r: Record<string, string>) => r['Wrapper version'] === '1.6.1')).toEqual({
      'Wrapper version': '1.6.1',
      'Core SDK version': '1.6.1',
      'iOS minimum': '16.0',
      'Headless API': 'v1, v2 (Stripe)',
      'Stripe iOS SDK': '26.15.1',
    });
  });

  it('adds a row at the top, and replaces one for the same version', () => {
    const once = addMatrixRow(table, row);
    expect(once).toContain('| 1.6.2 | 1.6.1 | 16.0 | v1, v2 (Stripe) | 26.15.1 |\n| 1.6.1 | 1.6.1 |');
    expect(matrixRows(once)).toHaveLength(3);
    const twice = addMatrixRow(once, { ...row, 'Stripe iOS SDK': '26.16.0' });
    expect(matrixRows(twice)).toHaveLength(3);
    expect(matrixRows(twice)[0]['Stripe iOS SDK']).toBe('26.16.0');
    expect(twice.replace(/^\| 1\.6\.2 .*\n/m, '')).toBe(table);
  });

  it('refuses an incomplete row', () => {
    expect(() => addMatrixRow(table, { 'Wrapper version': '1.6.2' })).toThrow('missing Core SDK version');
  });

  it("reads the podspec's iOS minimum", () => {
    expect(podspecIOSMinimum(fs.readFileSync(path.join(root, 'OnramperReactNative.podspec'), 'utf8'))).toBe('16.0');
  });
});
