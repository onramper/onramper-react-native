// scripts/api-gate.js: the breaking-change rule on the Public API snapshot.
import * as fs from 'node:fs';
import * as path from 'node:path';

const { baselineTag, compareVersions, evaluate, splitLiteralUnion } = require('../scripts/api-gate.js');

const report = fs.readFileSync(path.join(__dirname, '..', 'etc', 'onramper-react-native.api.md'), 'utf8');

function gate(changed: string, { version = '1.7.0', approved = false } = {}) {
  return evaluate({ baselineReport: report, currentReport: changed, baselineVersion: '1.6.1', version, approved });
}

function replaced(from: string, to: string) {
  expect(report).toContain(from);
  return report.replace(from, to);
}

const sessionCredentials = `// @public (undocumented)
export interface SessionCredentials {
    // (undocumented)
    sessionId: string;
    // (undocumented)
    sessionToken: string;
}
`;

describe('api-gate rule', () => {
  it('passes an unchanged report', () => {
    expect(gate(report)).toMatchObject({ pass: true, removed: [], added: [] });
  });

  it('fails when an export is removed', () => {
    const verdict = gate(replaced(sessionCredentials, ''));
    expect(verdict.pass).toBe(false);
    expect(verdict.removed).toContain('export interface SessionCredentials {');
  });

  it("fails when a type's shape changes", () => {
    expect(gate(replaced('    sessionToken: string;\n', '    sessionToken: number;\n')).pass).toBe(false);
    expect(gate(replaced('    sessionToken: string;\n', '    sessionToken?: string;\n')).pass).toBe(false);
  });

  it('passes an added export', () => {
    const verdict = gate(
      replaced(sessionCredentials, `${sessionCredentials}\n// @public\nexport type Extra = string;\n`),
    );
    expect(verdict).toMatchObject({ pass: true, removed: [], added: ['export type Extra = string;'] });
  });

  it('passes an added optional field', () => {
    const verdict = gate(replaced('    sessionToken: string;\n', '    sessionToken: string;\n    region?: string;\n'));
    expect(verdict).toMatchObject({ pass: true, added: ['region?: string;'] });
  });

  it('passes a new case of a string-literal union, and fails a removed one', () => {
    expect(gate(replaced("'development' | 'production';", "'development' | 'production' | 'sandbox';")).pass).toBe(
      true,
    );
    expect(gate(replaced("'system' | 'light' | 'dark';", "'system' | 'light';")).pass).toBe(false);
  });

  it('ignores comments', () => {
    const verdict = gate(
      replaced('    // (undocumented)\n    sessionId: string;\n', '    /** The id. */\n    sessionId: string;\n'),
    );
    expect(verdict).toMatchObject({ pass: true, removed: [], added: [] });
  });

  it('lets the label or a major bump pass a breaking change', () => {
    const breaking = replaced(sessionCredentials, '');
    expect(gate(breaking, { approved: true })).toMatchObject({
      pass: true,
      reason: 'the sdk-api-break-approved label',
    });
    expect(gate(breaking, { version: '2.0.0' })).toMatchObject({ pass: true, reason: 'major bump (1.6.1 → 2.0.0)' });
    expect(gate(breaking, { version: '2.0.0-rc.1' }).pass).toBe(true);
    expect(gate(breaking, { version: '1.6.2' }).pass).toBe(false);
  });
});

describe('splitLiteralUnion', () => {
  it('splits a union of string literals one member per line', () => {
    expect(splitLiteralUnion("export type T = 'a' | 'b';")).toEqual(['export type T =', "    | 'a'", "    | 'b'", ';']);
    expect(splitLiteralUnion("    type: 'tos' | 'privacy_policy';")).toEqual([
      '    type:',
      "        | 'tos'",
      "        | 'privacy_policy'",
      '    ;',
    ]);
  });

  it('leaves other lines alone', () => {
    for (const line of [
      '    url?: string;',
      '    id: string | null;',
      "    type: 'tos';",
      "export type U = 'a' | B;",
    ]) {
      expect(splitLiteralUnion(line)).toEqual([line]);
    }
  });
});

describe('baselineTag', () => {
  const tags = ['v1.0.1', 'v1.2.2', 'v1.2.2-1', 'v1.5.0', 'v1.5.1', 'v1.6.0', 'v1.6.1', 'v1.7.0-rc.1', 'other', ''];

  it('is the highest stable tag at or below the version', () => {
    expect(baselineTag(tags, '1.6.1')).toBe('v1.6.1');
    expect(baselineTag(tags, '1.6.2')).toBe('v1.6.1');
    expect(baselineTag(tags, '1.7.0')).toBe('v1.6.1');
    expect(baselineTag(tags, '1.7.0-rc.2')).toBe('v1.6.1');
    expect(baselineTag(tags, '1.5.2')).toBe('v1.5.1');
    expect(baselineTag(tags, '1.2.3')).toBe('v1.2.2');
    expect(baselineTag(tags, '0.9.0')).toBeNull();
  });

  it('orders prereleases below their release', () => {
    expect(compareVersions('1.7.0-rc.1', '1.7.0')).toBeLessThan(0);
    expect(compareVersions('1.7.0-rc.2', '1.7.0-rc.10')).toBeLessThan(0);
    expect(compareVersions('1.7.0-rc.1', '1.6.9')).toBeGreaterThan(0);
  });
});
