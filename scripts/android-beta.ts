// npm run android:beta -- [--notes "What changed"] [--dry-run]
//
// Sends the Android app to beta testers through Firebase App Distribution
// (KAN-66). It builds the release APK from main (production server, signed with
// the upload key), checks the signature, uploads it to the
// "pranaveda-beta-testers" group, and pushes an android-beta-<versionCode> tag so the next build's notes
// start after this one. --dry-run does everything except the upload and tag,
// and only warns when the checkout isn't main as it is on GitHub.
// Setup and what testers do: android/README "Beta testers (Firebase)".

import { execFileSync, type ExecFileSyncOptions } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { BETA_GROUP, checkTree, distributeArgs, notesFrom, signerProblem, versionFor } from './androidBeta.js';

const FIREBASE_TOOLS = 'firebase-tools@15.37.0';
const GROUP = BETA_GROUP;
const root = join(import.meta.dirname, '..');
const android = join(root, 'android');
const sdk = process.env.ANDROID_HOME || join(homedir(), 'Library/Android/sdk');
const javaHome = process.env.JAVA_HOME || '/Applications/Android Studio.app/Contents/jbr/Contents/Home';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const notesArg = args.includes('--notes') ? args[args.indexOf('--notes') + 1] : undefined;

const run = (cmd: string, cmdArgs: string[], opts: ExecFileSyncOptions = {}) =>
  execFileSync(cmd, cmdArgs, { cwd: root, encoding: 'utf8', ...opts }) as string;
const git = (...a: string[]) => run('git', a).trim();
const stop = (why: string): never => {
  console.error(`\n✗ ${why}`);
  process.exit(1);
};

// 1. Only main, as it is on GitHub.
git('fetch', '-q', 'origin', 'main');
const [behind, ahead] = git('rev-list', '--left-right', '--count', 'origin/main...HEAD').split(/\s+/).map(Number);
const dirtyTracked = git('status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean).map((l) => l.slice(3));
const treeProblem = checkTree({ branch: git('branch', '--show-current'), ahead, behind, dirtyTracked });
// A dry run only warns, so the command can be tried from a branch.
if (treeProblem && !dryRun) stop(treeProblem);
if (treeProblem) console.warn(`! ${treeProblem} (dry run: carrying on)`);

// 2. Number it and write the notes.
const version = versionFor(Number(git('rev-list', '--count', 'HEAD')));
const lastTag = git('tag', '--list', 'android-beta-*', '--sort=-v:refname').split('\n')[0] || null;
const merges = git('log', '--merges', '--format=%B%x00', ...(lastTag ? [`${lastTag}..HEAD`] : ['-15']))
  .split('\0').map((m) => m.trim()).filter(Boolean);
const notes = notesArg?.trim() || notesFrom(merges);

// 3. Build the release APK.
console.log(`Building ${version.name} (versionCode ${version.code}) for beta testers…`);
run('./gradlew', ['assembleRelease', '-q', `-Ppv.versionCode=${version.code}`, `-Ppv.versionName=${version.name}`], {
  cwd: android,
  stdio: 'inherit',
  env: { ...process.env, JAVA_HOME: javaHome, ANDROID_HOME: sdk },
});
const apk = join(android, 'app/build/outputs/apk/release/app-release.apk');
if (!existsSync(apk)) stop(`No APK at ${apk}. Is android/keystore.properties set up? (android/README "Release build")`);

// 4. Only the upload key.
const buildTools = readdirSync(join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
if (!buildTools) stop(`No Android build-tools in ${sdk}.`);
let signers = '';
try {
  signers = run(join(sdk, 'build-tools', buildTools!, 'apksigner'), ['verify', '--print-certs', apk]);
} catch (e) {
  signers = String((e as { stdout?: string }).stdout ?? '');
}
const signProblem = signerProblem(signers);
if (signProblem) stop(signProblem);

// 5. Send it.
const props = readFileSync(join(android, 'local.properties'), 'utf8');
const appId = props.match(/^pv\.fcmAppId=(.+)$/m)?.[1]?.trim() ?? '';
let firebaseArgs: string[];
try {
  firebaseArgs = distributeArgs({ apk, appId, notes, group: GROUP });
} catch (e) {
  stop((e as Error).message);
}

console.log(`\nRelease notes:\n${notes}\n`);
if (dryRun) {
  console.log(`Dry run: built and checked ${apk}.`);
  console.log(`Would run: npx -y ${FIREBASE_TOOLS} ${firebaseArgs!.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
  console.log(`Would tag: android-beta-${version.code}`);
  process.exit(0);
}

run('npx', ['-y', FIREBASE_TOOLS, ...firebaseArgs!], { stdio: 'inherit' });

// 6. Mark where the next build's notes start.
const tag = `android-beta-${version.code}`;
git('tag', '-a', tag, '-m', `Android beta ${version.name}\n\n${notes}`);
git('push', '-q', 'origin', tag);
console.log(`\n✓ Sent ${version.name} to the "${GROUP}" group, and tagged ${tag}.`);
