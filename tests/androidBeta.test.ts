import { describe, expect, it } from 'vitest';
import { BETA_GROUP, checkTree, distributeArgs, notesFrom, signerProblem, versionFor } from '../scripts/androidBeta.js';

// KAN-66: npm run android:beta sends a release build to Firebase App
// Distribution's beta testers. These are its decisions, without Gradle, git or
// Firebase.

const signed = (dn: string) => `Signer #1 certificate DN: ${dn}
Signer #1 certificate SHA-256 digest: 0a1b2c
Signer #1 certificate SHA-1 digest: 3d4e5f`;

describe('the signer check', () => {
  it('refuses an APK signed with the debug key', () => {
    expect(signerProblem(signed('C=US, O=Android, CN=Android Debug'))).toMatch(/debug key/);
  });

  it('refuses an unsigned APK', () => {
    expect(signerProblem('DOES NOT VERIFY\nERROR: Missing META-INF/MANIFEST.MF')).toMatch(/not signed/);
    expect(signerProblem('')).toMatch(/not signed/);
  });

  it('accepts the upload key', () => {
    expect(signerProblem(signed('CN=Hetan Shah, O=PranaVeda, C=US'))).toBeNull();
  });
});

describe('the version', () => {
  it('follows the number of commits on main, so it always goes up', () => {
    expect(versionFor(213)).toEqual({ code: 213, name: '0.1.213' });
  });

  it('refuses a count that is not a positive whole number', () => {
    expect(() => versionFor(0)).toThrow();
    expect(() => versionFor(-3)).toThrow();
    expect(() => versionFor(Number.NaN)).toThrow();
  });
});

describe('the release notes', () => {
  it('lists the pull requests merged since the last beta, newest first', () => {
    const log = [
      'Merge pull request #157 from nirals5/feat/kan-65-my-orders-name\n\nKAN-65: call a buyer\'s own orders "My orders" on the iPhone and Android',
      'Merge pull request #156 from nirals5/feat/kan-64-order-approve-wording\n\nKAN-64: Shop admin: Approve on the website\'s order',
    ];
    expect(notesFrom(log)).toBe('- KAN-65: call a buyer\'s own orders "My orders" on the iPhone and Android (#157)\n- KAN-64: Shop admin: Approve on the website\'s order (#156)');
  });

  it('uses the branch name when a merge has no title', () => {
    expect(notesFrom(['Merge pull request #12 from nirals5/fix/cart-total'])).toBe('- fix/cart-total (#12)');
  });

  it('says "Small fixes" when nothing was merged', () => {
    expect(notesFrom([])).toBe('Small fixes');
  });
});

describe('the checkout check', () => {
  const ok = { branch: 'main', ahead: 0, behind: 0, dirtyTracked: [] as string[] };

  it('is happy on main, in step with GitHub, with no changed files', () => {
    expect(checkTree(ok)).toBeNull();
  });

  it('refuses another branch', () => {
    expect(checkTree({ ...ok, branch: 'feat/x' })).toMatch(/main/);
  });

  it('refuses a main that is behind or ahead of GitHub', () => {
    expect(checkTree({ ...ok, behind: 2 })).toMatch(/git pull/);
    expect(checkTree({ ...ok, ahead: 1 })).toMatch(/not on GitHub/);
  });

  it('refuses changed tracked files, naming them', () => {
    expect(checkTree({ ...ok, dirtyTracked: ['android/app/build.gradle.kts'] })).toMatch(/build\.gradle\.kts/);
  });
});

describe('the Firebase command', () => {
  it('sends the APK to the beta testers group with the notes', () => {
    expect(distributeArgs({ apk: '/a/app-release.apk', appId: '1:2:android:3', notes: '- KAN-65 (#157)', group: 'beta-testers' })).toEqual([
      'appdistribution:distribute', '/a/app-release.apk',
      '--app', '1:2:android:3',
      '--groups', 'beta-testers',
      '--release-notes', '- KAN-65 (#157)',
    ]);
  });

  it("uses the group made in the Firebase console, whose ID can't be renamed", () => {
    expect(BETA_GROUP).toBe('pranaveda-beta-testers');
  });

  it('refuses without the Firebase app id', () => {
    expect(() => distributeArgs({ apk: '/a.apk', appId: '', notes: 'x', group: 'beta-testers' })).toThrow(/fcmAppId/);
  });
});
