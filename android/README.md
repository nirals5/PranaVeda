# PranaVeda for Android (prototype)

A Jetpack Compose prototype of the native Android app, matching the iOS
prototype before sign-in: Amrita's chat streaming from the existing
`/api/chat` (as a guest, with the wellness profile kept on the device), Amrita's daily insight
(a short reflection from `/api/insight`, once per launch) above the chat, speaking to Amrita (the phone's speech recognition, with her reply read aloud by her ElevenLabs voice when the server has one, else the phone's own voice; asks for microphone permission the first time), ritual,
breathwork, dosha and answer-option cards, and a Library of every pose from
`/api/catalog` with Niral's room scenes, a Dosha tab (the Prakriti Amrita
assessed, with the balancing guide from `/api/dosha-guide`, as on the website's
Dosha Profile screen), guided practice (a ritual's poses one at a time with
a timer and spoken guidance, and a breathwork pacer) with a practice log and
streak that sync with the account (shown on a practice calendar in the "You" tab, as on the website, with Recovery & Trends under it: this week and last, minutes each of the last 8 weeks split by rituals and breathwork, current and longest streak, and the balance between the two; then Heart & sleep: sleep, resting heart rate and heart-rate variability from Health Connect over 14 days with practice days shaded, read on the phone after permission and never sent anywhere; real data only), saved
rituals (bookmarked from any ritual; kept on the device, and in the account while signed in, so they follow you to the website and your other devices), and optional Google sign-in (the "You"
tab) that shares the wellness profile with the website and the iOS app.

## Requirements

- Android Studio (its bundled JDK runs Gradle) with the Android SDK. The build
  compiles against API 37.2 and fetches that platform itself the first time.
- An emulator or phone on Android 8.0 (API 26) or later
- The PranaVeda server running locally (`npm run dev` in the repo root, with `ANTHROPIC_API_KEY` set)

## Build and run

Open the `android/` folder in Android Studio and run the `app` configuration,
or from a terminal:

```bash
cd android
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew installDebug
```

The emulator reaches the Mac at `10.0.2.2`, so by default the app talks to the
local server at `http://10.0.2.2:3000`.

On Android 17 (API 37) and later, the first launch asks to allow access to
devices on the local network (shown as "Nearby devices"): allow it, or the app
cannot reach the dev server. Only debug builds ask for this permission, and
only when the server address is on the local network.

## On your own phone

Put your Mac's network name in `android/local.properties` (git ignores it):

```properties
pv.apiBaseUrl=http://Your-Mac.local:3000
```

Then turn on USB debugging on the phone, connect it, and run `./gradlew installDebug`.
The phone must be on the same Wi-Fi as the Mac.

### On production

The `production` build type talks to production (`https://pranaveda.app`),
so it works anywhere without the Mac. It uses the debug key, so it installs over a
development build:

```bash
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew installProduction
```

With more than one phone connected, pick one with `ANDROID_SERIAL=<serial>`. The app
asks you to sign in once, because production has its own accounts. Practices that came
from the development account leave the phone at that point; anything the phone had
before signing in, or that never reached that account, stays and goes up to your
production account.

Tests (stream parsing, decoding of the server's events and cards, and the API
client against a stand-in server):

```bash
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew testDebugUnitTest
```

## Release build for Google Play

Google Play gets an app bundle (`.aab`) signed with your **upload key**. With Play
App Signing (the default for new apps), Google keeps the key that signs what
people install and re-signs each upload with it, so a lost upload key can be
reset through Play Console support. The release build talks to production.

### 1. Make the upload key (once)

Keep it outside the project and back it up (a password manager or an encrypted
drive). `keytool` asks for a password and for your name and organisation:

```bash
mkdir -p ~/Keys && "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" -genkeypair -v -keystore ~/Keys/pranaveda-upload.jks -alias upload -keyalg RSA -keysize 4096 -validity 10000
```

### 2. Tell Gradle where it is

Copy `keystore.properties.example` to `keystore.properties` (git ignores it) and
fill in the path, alias and passwords (a PKCS12 keystore, keytool's default, uses
the store password for the key too). Without that file a release build is left
unsigned and Play Console refuses it.

### 3. Build the bundle

Each upload needs a higher `versionCode` than the last:

```bash
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" ./gradlew bundleRelease -Ppv.versionCode=1 -Ppv.versionName=0.1.0
```

The bundle is `app/build/outputs/bundle/release/app-release.aab`.

### 4. Google sign-in on the store build

Apps installed from Play are signed with Google's app signing key, so Google
sign-in needs an Android OAuth client for that key's SHA-1 (Play Console → Test
and release → App integrity → App signing), plus one for the upload key's SHA-1
to test a locally built release:

```bash
"/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" -list -v -keystore ~/Keys/pranaveda-upload.jks -alias upload | grep SHA1
```

## Beta testers (Firebase)

Before the app is on Google Play, testers get it through **Firebase App
Distribution** (free), in the same Firebase project as push notifications
(KAN-66). One command builds the release APK from `main`, checks it's signed
with the upload key, sends it to the testers, and tags the commit:

```bash
npm run android:beta -- --notes "What to try in this build"
```

- **Where it comes from:** `main` only, matching GitHub, with no changes to tracked files. Untracked drafts are fine.
- **Version:** `versionCode` is the number of commits on `main` and `versionName` is `0.1.<that number>`, so every build is newer and testers' phones offer the update.
- **Notes:** without `--notes`, they list the pull requests merged since the last beta. The last beta is the newest `android-beta-<versionCode>` tag, which the command pushes after each upload.
- **Signing:** it refuses an APK that's unsigned or signed with the debug key.
- **Server:** the build talks to production (`https://pranaveda.app`).
- **Trying it out:** `npm run android:beta -- --dry-run` builds and checks everything, then prints the upload it would make, without uploading or tagging. It also works from a branch, with a warning.

### Once, before the first build

1. **Firebase console** → the PranaVeda project → **Release & Monitor → App Distribution** → **Get started** for the Android app (`com.pranaveda.app`).
2. **Testers & Groups** → the group is **PranaVeda Beta Testers** (ID `pranaveda-beta-testers`, set in `scripts/androidBeta.ts`). Add testers' emails to it. A group's ID can't be changed, so a new group means changing `BETA_GROUP` too.
3. **Sign the Firebase CLI in on the Mac.** It opens a browser and the login stays on the Mac; nothing goes in the repo:

   ```bash
   npx -y firebase-tools@15.37.0 login
   ```

4. **Google sign-in for beta builds:** in Google Cloud → APIs & Services → Credentials, add an **Android** OAuth client for package `com.pranaveda.app` with the upload key's SHA-1. To print it:

   ```bash
   "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" -list -v -keystore ~/Keys/pranaveda-upload.jks -alias upload | grep SHA1
   ```

   Until it's added, Google sign-in in beta builds fails with a "developer error"; other ways of signing in still work.

### What testers do

1. Open the invite email from Firebase and accept it, on the Android phone.
2. Install **App Tester** when asked, and allow it to install apps ("Install unknown apps").
3. Install PranaVeda from App Tester. Later builds arrive as an email and an update in App Tester.

### Moving to Google Play later

Play installs are signed with Google's app signing key, so a phone with the Firebase build has to uninstall it once before installing from Play. That's avoided if, when the Play listing is created, Play App Signing is given the upload key as the app signing key (KAN-12).

## Google sign-in

- The app asks Google for an ID token issued to the **web** OAuth client (`pv.googleWebClientId`, defaulting to the one in `app/build.gradle.kts`). Android's Credential Manager requires that, and the server already accepts it, so the server needs no Android-specific setting.
- Google recognises the app through a separate **Android** OAuth client in the same Google Cloud project, registered for package `com.pranaveda.app` and the SHA-1 of the signing key. The one there now is for the debug key (`~/.android/debug.keystore`); a release build signed with another key needs its own Android client (see "Release build for Google Play"). Without a matching one, sign-in fails with a "developer error".
- The emulator needs a Google account signed in. Use a system image "with Google Play" or "with Google APIs".
- The session's refresh token is encrypted with a key in the Android Keystore and is left out of backups. The access token is kept only in memory.

## Notes

- The app icon is the website's lotus (`src/assets/pranaveda_icon.svg`), converted to vector drawables, on the app's soft gradient (an adaptive icon with a monochrome layer for themed icons).
- Shop tab (KAN-57, `shop/`): the website's shop, shown once `/api/shop` has products. Checkout opens Stripe's page in a Custom Tab (Google Pay works there) and comes back through `/api/shop/app-return` to `pranaveda://shop/order?session=…` or `pranaveda://shop/cart`; closing the tab asks the server whether it was paid. `MainActivity` is `singleTask` so that link returns to the open app. Signed in, the cart follows the account and the You tab lists the shop orders, with "Return received — refund on its way" while a return's refund is still to come (KAN-63). Locally, product photos come from the dev server's `/shop-media/`. See the README's Shop section.
- Widgets (Jetpack Glance, `widget/`): "Today" (streak, whether you have practised today, the day's reflection, Talk to Amrita, the newest saved ritual) and "This week" (practice days as dots), resizable. The app saves a snapshot to `files/widget-snapshot.json` whenever the practice log, saved rituals or the reflection change and redraws the widgets; widgets never call the server. They draw with the system's serif and sans (Glance cannot load the app's fonts). Links open the app: `pranaveda://talk` (the chat, already listening), `pranaveda://ritual/<id>`, `pranaveda://you`.
- Heart rate during a practice (`health/HeartSensor.kt`): a Bluetooth sensor using the standard Heart Rate service, picked under Heart & sleep. A guided practice connects to it, shows the reading, and keeps a summary by the website's rules. Bands that only talk to their own app, such as VeryFit ones, don't offer this service and won't appear. Not yet tried with a real sensor.
- Practice in progress (`practice/PracticeNotice.kt`): while a ritual or breathwork runs, a silent ongoing notification shows the pose or breath phase, where you are and a countdown that runs on its own ("Paused · 1:05 left" when paused); on Android 16+ it asks to show as a Live Update (status-bar chip). Notification permission is asked once, on the first practice. Tapping it returns to the practice; it goes when the practice finishes or closes.
- Talk to Amrita Quick Settings tile (`widget/TalkTileService.kt`): add it from the Quick Settings edit screen; it opens `pranaveda://talk` (unlocking first if needed).
- App shortcuts (long-press the app icon, `res/xml/shortcuts.xml`): "Talk to Amrita" (`pranaveda://talk`) and "Start my practice" (`pranaveda://practice`: the newest saved ritual's guided practice, or the Library when nothing is saved). No "Hey Google" phrases: Gemini, now the Pixel's assistant, doesn't reliably run App Actions, and they can only be tested once the app is in the Play Console.
- Light only, as on iOS: the system's dark theme does not change the design. All text sizes are in `sp`, so text follows the system font size. Tab labels stop at 130% so "Ask Amrita" fits. With Remove animations on, the breathing circle holds still and shows each phase by colour, the recording waves stop easing, and the chat jumps instead of gliding. Card titles and the greeting are TalkBack headings.
- Plain `http` is allowed only for `10.0.2.2`, `localhost` and `*.local` (`res/xml/network_security_config.xml`); everything else needs https.
- Image addresses from the API are either full addresses or site paths (`/poses/cobra.jpg`); paths are resolved against the API's address (`AppConfig.resolve`).
- The web app's fonts are bundled: Playfair Display for headings and quotes, Plus Jakarta Sans for text (`res/font`; SIL Open Font License, shipped in `assets/licenses`).
- "Hey Amrita" (`voice/HeyAmrita.kt`, Android 13+ with an on-device recogniser), off until you turn it on with the ear button on Ask Amrita or a practice screen. Same behaviour and wake-phrase rules (`voice/WakePhrase.kt`, tested in `HeyAmritaTest`) as on iOS. The app records the microphone itself (`VOICE_COMMUNICATION` with the echo canceller and noise suppressor) and feeds it to the on-device recogniser through a pipe (`EXTRA_AUDIO_SOURCE`, a segmented session), so the guide's voice is cancelled and no audio leaves the phone. Listening pauses while recording, while Amrita speaks, in the background and with Battery Saver on.
- Spoken guidance uses the phone's built-in voice (the website uses ElevenLabs when it is configured); the speaker button on the practice screen turns it off. Practice timing follows the clock, so it stays right if the screen sleeps or the app goes to the background briefly.
