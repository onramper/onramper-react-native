// scripts/verify-version.js helpers: the onramper-ios tag → commit pin and
// the product check.
const { tagCommit, missingProducts } = require('../scripts/verify-version.js');

describe('verify-version', () => {
  it('reads a lightweight tag', () => {
    expect(tagCommit('aaa\trefs/tags/v1.6.0\n', 'v1.6.0')).toBe('aaa');
  });

  it('prefers the peeled commit of an annotated tag', () => {
    expect(tagCommit('tagobj\trefs/tags/v1.6.0\ncommit\trefs/tags/v1.6.0^{}\n', 'v1.6.0')).toBe('commit');
  });

  it('returns undefined when the tag is missing', () => {
    expect(tagCommit('', 'v1.6.0')).toBeUndefined();
  });

  it('requires both products', () => {
    const both =
      '.library(name: "OnramperSDK", targets: ["OnramperSDK"]),\n.library(name: "OnramperStripe", targets: ["OnramperStripe"]),';
    expect(missingProducts(both)).toEqual([]);
    expect(missingProducts('.library(name: "OnramperSDK", targets: ["OnramperSDK", "OnramperStripe"]),')).toEqual([
      'OnramperStripe',
    ]);
  });
});

describe('Wrapper version vs embedded Core SDK version', () => {
  const { checkVersions, stripePin } = require('../scripts/verify-version.js');

  it('accepts the same major.minor with its own patch', () => {
    expect(() => checkVersions('1.6.1', '1.6.1')).not.toThrow();
    expect(() => checkVersions('1.6.2', '1.6.1')).not.toThrow();
    expect(() => checkVersions('1.7.0-rc.1', '1.7.0-rc.1')).not.toThrow();
    expect(() => checkVersions('1.7.0-rc.2', '1.7.0')).not.toThrow();
  });

  it("refuses a different major.minor, or a patch below the Core SDK's", () => {
    expect(() => checkVersions('1.7.0', '1.6.1')).toThrow(
      'must have the major.minor of the Core SDK it embeds (1.6.1)',
    );
    expect(() => checkVersions('2.6.1', '1.6.1')).toThrow('major.minor');
    expect(() => checkVersions('1.6.0', '1.6.1')).toThrow('lower patch than the Core SDK');
  });

  it('refuses malformed versions, a missing Core SDK version and a stable Wrapper on a Core SDK RC', () => {
    expect(() => checkVersions('1.6.1-1', '1.6.1')).toThrow('is not X.Y.Z or X.Y.Z-rc.N');
    expect(() => checkVersions('1.6.1', undefined)).toThrow('onramperIOS.version (missing)');
    expect(() => checkVersions('1.7.0', '1.7.0-rc.1')).toThrow('stable but embeds Core SDK Release candidate');
  });

  it('reads the Stripe pin from a Core SDK manifest', () => {
    expect(stripePin('.package(url: "https://github.com/stripe/stripe-ios-spm", exact: "26.15.1"),')).toBe('26.15.1');
    expect(stripePin('.package(url: "https://example.com/other", exact: "1.0.0"),')).toBeNull();
  });

  it('records the Core SDK version explicitly in package.json', () => {
    const pkg = require('../package.json');
    expect(() => checkVersions(pkg.version, pkg.onramperIOS.version)).not.toThrow();
    expect(pkg.onramperIOS.revision).toMatch(/^[0-9a-f]{40}$/);
  });
});
