// scripts/release.js: what the release workflow publishes, its notes and the
// README Compatibility matrix.
import * as fs from 'node:fs';
import * as path from 'node:path';

const {
  addMatrixRow,
  matrixRows,
  packaging,
  planRelease,
  podspecIOSMinimum,
  releaseNotes,
} = require('../scripts/release.js');

const root = path.join(__dirname, '..');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');

describe('planRelease', () => {
  const latest = { distTag: 'latest', branch: 'master', prerelease: false, latest: true };

  it('publishes a Core SDK release and a Wrapper-only patch to latest from master', () => {
    expect(planRelease({ version: '1.6.1', coreVersion: '1.6.1' })).toEqual(latest);
    expect(planRelease({ version: '1.6.2', coreVersion: '1.6.1', sourceRef: 'master', npmLatest: '1.6.1' })).toEqual(
      latest,
    );
    expect(planRelease({ version: '1.7.0', coreVersion: '1.7.0', npmLatest: '1.7.0-rc.2' })).toEqual(latest);
  });

  it('refuses a Wrapper version on another major.minor', () => {
    expect(() => planRelease({ version: '1.7.0', coreVersion: '1.6.1' })).toThrow('major.minor');
  });

  it('publishes a Release candidate to next from master, not marked latest', () => {
    expect(planRelease({ version: '1.7.0-rc.1', coreVersion: '1.7.0-rc.1', npmLatest: '1.6.1' })).toEqual({
      distTag: 'next',
      branch: 'master',
      prerelease: true,
      latest: false,
    });
  });

  it('publishes a Backport from release/X.Y to release-X.Y on that branch, never latest', () => {
    expect(
      planRelease({ version: '1.5.1', coreVersion: '1.5.1', sourceRef: 'release/1.5', npmLatest: '1.6.1' }),
    ).toEqual({ distTag: 'release-1.5', branch: 'release/1.5', prerelease: false, latest: false });
    expect(
      planRelease({ version: '1.6.3', coreVersion: '1.6.2', sourceRef: 'release/1.6', npmLatest: '2.0.0' }),
    ).toMatchObject({ distTag: 'release-1.6', branch: 'release/1.6', latest: false });
  });

  it('refuses a release from master at or below npm latest', () => {
    expect(() => planRelease({ version: '1.5.1', coreVersion: '1.5.1', npmLatest: '1.6.1' })).toThrow(
      'release it from release/1.5',
    );
    expect(() => planRelease({ version: '1.6.1', coreVersion: '1.6.1', npmLatest: '1.6.1' })).toThrow('not above');
  });

  it('refuses a mismatched or newest line, a Release candidate and other refs on a release branch', () => {
    const backport = { coreVersion: '1.5.1', sourceRef: 'release/1.5', npmLatest: '1.6.1' };
    expect(() => planRelease({ ...backport, version: '1.6.2', coreVersion: '1.6.1' })).toThrow('not on the 1.5');
    expect(() => planRelease({ ...backport, version: '1.5.2-rc.1', coreVersion: '1.5.1' })).toThrow('from master');
    expect(() =>
      planRelease({ version: '1.6.2', coreVersion: '1.6.1', sourceRef: 'release/1.6', npmLatest: '1.6.1' }),
    ).toThrow('1.6 is the latest Release line');
    expect(() => planRelease({ version: '1.6.2', coreVersion: '1.6.1', sourceRef: 'feature/x' })).toThrow(
      'master or release/X.Y',
    );
  });

  it('requires the Core SDK version on lines that vendor the xcframework', () => {
    const xcframework = { sourceRef: 'release/1.5', npmLatest: '1.6.1', kind: 'xcframework' };
    expect(planRelease({ ...xcframework, version: '1.5.1', coreVersion: '1.5.1' }).distTag).toBe('release-1.5');
    expect(() => planRelease({ ...xcframework, version: '1.5.1', coreVersion: '1.5.0' })).toThrow(
      'must be the Core SDK version (1.5.0)',
    );
  });
});

describe('packaging', () => {
  it('tells an SPM pin from a vendored xcframework', () => {
    expect(packaging({ onramperIOS: { revision: 'abc' } })).toBe('spm');
    expect(packaging({ onramperSDK: { checksum: 'abc' } })).toBe('xcframework');
    expect(() => packaging({})).toThrow('neither');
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
