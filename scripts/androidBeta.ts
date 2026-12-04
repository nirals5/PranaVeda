// The decisions behind `npm run android:beta` (KAN-66): which builds may go to
// beta testers, what they're numbered, and what the notes say. Kept free of
// Gradle, git and Firebase so tests/androidBeta.test.ts can check them; the
// command itself is scripts/android-beta.ts.

/** Why an APK may not go to testers, from `apksigner verify --print-certs`, or null. */
export function signerProblem(apksignerOutput: string): string | null {
  const dns = [...apksignerOutput.matchAll(/^Signer #\d+ certificate DN: (.+)$/gm)].map((m) => m[1]);
  if (dns.length === 0) return 'The APK is not signed. Check android/keystore.properties (see android/README "Release build").';
  if (dns.some((dn) => /CN=Android Debug/i.test(dn))) {
    return 'The APK is signed with the debug key. Beta builds must use the upload key (android/keystore.properties).';
  }
  return null;
}

/** versionCode and versionName from the number of commits on main, so each build is higher. */
export function versionFor(commitCount: number): { code: number; name: string } {
  if (!Number.isInteger(commitCount) || commitCount <= 0) throw new Error(`Can't number the build from a commit count of ${commitCount}.`);
  return { code: commitCount, name: `0.1.${commitCount}` };
}

/**
 * Release notes from the merge commits since the last beta (`git log --merges
 * --format=%B%x00`, newest first): one line per pull request, with its title,
 * or its branch when it has none.
 */
export function notesFrom(mergeMessages: string[]): string {
  const lines = mergeMessages.flatMap((message) => {
    const m = message.match(/^Merge pull request #(\d+) from [^/\s]+\/(\S+)/);
    if (!m) return [];
    const title = message.split('\n').slice(1).map((l) => l.trim()).find(Boolean);
    return [`- ${title ?? m[2]} (#${m[1]})`];
  });
  return lines.length ? lines.join('\n') : 'Small fixes';
}

export interface TreeState {
  branch: string;
  ahead: number;
  behind: number;
  /** Tracked files with changes; untracked files (such as drafts) don't count. */
  dirtyTracked: string[];
}

/** Why the checkout can't be sent to testers, or null. Builds come only from main as it is on GitHub. */
export function checkTree(tree: TreeState): string | null {
  if (tree.branch !== 'main') return `Beta builds come from main, and this is ${tree.branch}. Run: git switch main`;
  if (tree.behind > 0) return `main is ${tree.behind} commit(s) behind GitHub. Run: git pull`;
  if (tree.ahead > 0) return `main has ${tree.ahead} commit(s) not on GitHub. Merge them through a pull request first.`;
  if (tree.dirtyTracked.length) return `These files have changes that aren't on main: ${tree.dirtyTracked.join(', ')}`;
  return null;
}

/** The App Distribution group that gets beta builds: its ID in the Firebase console, which can't be renamed. */
export const BETA_GROUP = 'pranaveda-beta-testers';

/** The arguments for `firebase appdistribution:distribute`. */
export function distributeArgs(o: { apk: string; appId: string; notes: string; group: string }): string[] {
  if (!o.appId) throw new Error('No Firebase app id: set pv.fcmAppId in android/local.properties (from google-services.json).');
  return ['appdistribution:distribute', o.apk, '--app', o.appId, '--groups', o.group, '--release-notes', o.notes];
}
