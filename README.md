<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/8cc0863b-b75e-48c1-a990-c33be1a563fd

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` (Amrita). `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` are optional and enable the spoken voice; `VITE_GOOGLE_CLIENT_ID` is optional and enables the Google connectors.
3. Run the app:
   `npm run dev`

Accounts and sync are optional and off by default (they're on in production); see [Accounts and sync](#accounts-and-sync-optional-off-by-default) to switch them on.

Checks: `npm run lint` (type check) and `npm test` (Vitest). The tests that need a database run when `DATABASE_URL` is set and are skipped otherwise; they create throwaway accounts and delete them afterwards, so point `DATABASE_URL` at a development database, never production.

Android beta testers get builds through Firebase App Distribution: `npm run android:beta` builds the release APK from `main` and sends it to them (KAN-66; setup and what testers do are in [android/README.md](android/README.md#beta-testers-firebase)).

GitHub Actions runs these checks on every pull request (`.github/workflows/`): the website's type check and tests, and, when a pull request touches `ios/` or `android/`, the iOS tests on a simulator and the Android unit tests. The database tests are skipped there, since CI has no database. `tests/apiImports.test.ts` also fails if a file the Vercel functions load has a relative import without a `.js` extension: it would pass every other check and only crash on Vercel.

The site lives at `https://pranaveda.app`. The old Vercel addresses, `pranaveda-five.vercel.app` and `v0-pranaveda.vercel.app`, send every path to the same path there with a permanent (308) redirect, set in `vercel.json` by host so preview links are untouched (KAN-30). Anything saved in a browser on an old address (a guest's profile, practice log, saved rituals) stays with that address and doesn't move across.

## Main navigation (KAN-71)

The website's top navigation has three items ([KAN-71](https://tanvirsha.atlassian.net/browse/KAN-71), epic [KAN-72](https://tanvirsha.atlassian.net/browse/KAN-72)). The iPhone and Android apps keep their own tabs for now.

| Who | Main nav |
|---|---|
| New visitor (never signed in on this browser) | Ask Amrita · Shop · **Sign up** |
| Returning visitor (signed in here before, now signed out) | Ask Amrita · Shop · **Sign in** |
| Signed in | Ask Amrita · Shop · **Profile** |
| Session being restored on load | Ask Amrita · Shop · **Account**, until it's known whether the session is still good |
| Accounts switched off (`VITE_ACCOUNTS_ENABLED` unset) | Ask Amrita · Shop · **Profile**, so guests keep their connectors and practice calendar |

- **Sign up / Sign in** open a small account page (`src/components/SignInView.tsx`) with Google (and Apple once configured). Google creates the account on first use, so both run the same flow; only the words differ. Once signed in, the page moves on to Profile. **Continue as guest** opens Profile without an account, so connectors and the practice calendar stay reachable. "Returning" is `pranaveda_signed_in_before` in the browser, set on a first sign-in, kept through sign-out and cleared when the account is deleted (`src/lib/nav.ts`).
- **Dosha Profile** is a section of Profile, shown once Amrita has saved a Dosha Assessment (`doshaProfile`), at any confidence; it names the confidence and offers to revisit it with her. Without one, Ask Amrita offers the assessment from the home screen.
- **Hidden:** Recovery & Trends (placeholder data), Flows and Explore. Their components stay in `src/components/` so they can come back. Until a progress dashboard arrives under Profile, the streak and the "From your devices" trends card (both only shown in Recovery & Trends) aren't on the website.
- **Amrita** no longer points website visitors to an Explore tab for the explore-only poses (the website sends `client: 'web'` with each chat; in the apps she still mentions Library → Explore); she says they're best learned with a teacher and offers a catalog pose that prepares for one.
- **Tests:** `tests/tabBar.test.ts` (each nav state) and `tests/mainNav.test.ts` (which account item, the returning mark, what counts as a completed assessment); the prompt check is in `tests/catalogFromDb.test.ts`.

## Features: practice calendar, connectors, wearables, and location

Everything below lives under **Profile → Connectors** (Profile is in the top navigation once signed in, or always where accounts are off; otherwise Sign up / Sign in → Continue as guest; see [Main navigation](#main-navigation-kan-71)). The Profile header shows the name and constitution Amrita has learned, or "Guest". Where accounts are switched on it also holds sign-in (see [Accounts and sync](#accounts-and-sync-optional-off-by-default)); the connectors below work the same signed in or out.

| Connector | Status | What it does |
|---|---|---|
| Calendar | Live | Practice calendar, outside-calendar free time, free-time nudges |
| Wearables | Live | Nearby heart-rate device, Google Health readings |
| Location | Live | Recognises saved places so Amrita suggests a practice that suits the setting |
| Health monitors | Placeholder | Marked "Coming soon" |

New connectors are one entry each in the `CONNECTORS` array in `src/components/ProfileView.tsx`.

### Practice log and calendar

- **What is logged:** a practice is saved when the guided yoga flow reaches its end, or when the breathwork timer finishes its cycles. Each entry holds a timestamp, the user's local calendar date, kind, title, duration, and a snapshot of the ritual.
- **How do you feel now?** When a practice finishes, the website, iPhone and Android apps ask one optional question: More settled, About the same or Less settled. The answer is saved on that log entry as `feeling` and used by H11 below. It can be changed with another tap, or skipped.
- **Calendar view:** a month grid with a day panel. Rituals show as a filled dot and breathwork as a hollow ring. "Open ritual" reopens the full practice. Arrow keys move between days, including across months.
- **Streak:** consecutive days with at least one practice. It stays alive through today until the day ends. The same number appears in Recovery & Trends, which is hidden on the website for now (KAN-71).

Things to know:

- Tapping the next arrow through every pose counts as finishing the ritual.
- The breathwork card inside the Amrita chat has no timer, so only breathwork run inside a ritual is logged.
- The log on a device keeps 500 entries; only the 40 most recent keep the ritual snapshot behind "Open ritual". When signed in, the account keeps every entry.
- Opening a ritual from the calendar and pressing Back returns to the Amrita view, not the calendar.

### Outside calendar and free time

Amrita reads **when the user is busy, never what the events are**. Two ways to connect:

- **Private calendar link:** the user pastes the private iCal address from Apple iCloud, Outlook, or Google. The server fetches it on each refresh through `POST /api/calendar/ics` and returns only busy intervals. The link is kept on the device; the server stores nothing.
- **Google sign-in:** a browser-only popup asking for read-only free/busy access. Requires `VITE_GOOGLE_CLIENT_ID`.

Busy times cover today and tomorrow and refresh every 10 minutes and whenever the tab regains focus. With a calendar connected, each chat message carries a short busy/free summary, and Amrita is told to size practices to the open window and never guess what an event is.

Things to know:

- **All-day events never count as busy, on every path (KAN-28).** A holiday, a vacation or an out-of-office day is a good day for a practice, so it never silences Amrita. Timed events on those days still count.
  - Private link, iPhone and Android: all-day entries are skipped.
  - Google sign-in: Google's free/busy answer counts an all-day "Busy" or "Out of office" event as busy from midnight to midnight and gives no event types, so `withoutWholeDays` removes every whole local day from its busy blocks and keeps the timed parts either side. The cost: on a day Google marks busy all day, a timed meeting is merged into that block and is lost too.
- Cancelled events and events marked "free" do not count as busy. Recurring events, deleted occurrences, and moved occurrences are handled.
- **Google access lapses about every hour.** Browser-only sign-in cannot renew silently, so the user must click "Reconnect". The private link has no such limit, and the server can re-read it at every nudge check, so the card steers people to it (KAN-27):
  - with Google connected and no private link, the Google row adds "Google asks you to confirm about once an hour; for no interruptions, use your calendar's private link below", and a lapsed row says the link does not lapse;
  - **How to find your private link** under the link field opens steps for Google Calendar (Settings → your calendar → Integrate calendar → *Secret address in iCal format*), Apple iCloud (Public Calendar) and Outlook (Publish a calendar, "Can view when I'm busy"), and warns that anyone with the link can see the calendar.
  - A server-kept Google refresh token was weighed and not built: until Google verifies the app it expires weekly, and verification of the calendar permission takes days to weeks.
- **Fail closed:** if any connected calendar has lapsed or errored, free time is not trusted and Amrita does not nudge at all.
- The link reader only accepts public `https://` or `webcal://` addresses and refuses private, loopback, and cloud-metadata addresses.

### Free-time nudges

A nudge only ever appears in open calendar time. It never appears:

- during a busy block;
- when the gap before the next commitment is under 10 minutes;
- before 7 AM or after 10 PM;
- within two hours of a finished practice;
- when no calendar is connected, or a connected calendar cannot be read.

**In-app bar.** On the home screen, for example "You have 40 open minutes, until 9:35 PM", with a "Practice now" button that asks Amrita for something that fits. Dismissing it hides it for that opening. It shows on the home screen only, not in chat or other tabs.

**Notifications.** Turned on from the "Notifications" row under Profile → Connectors → Calendar, which triggers the browser's permission prompt. They work one of two ways.

**Signed in: push notifications.** These arrive even when PranaVeda is closed, on desktop browsers, Android Chrome, and an iPhone or iPad with PranaVeda added to the Home Screen (iOS 16.4 or later).

- **How:** the browser subscribes through a service worker (`public/sw.js`). Every 15 minutes a free Cloudflare cron (`cloudflare/push-ticker`) calls `POST /api/push/tick`. The server checks each subscribed user against the rules above and sends a nudge with the `web-push` library.
- **What the server keeps:** busy start and end times for today and tomorrow, uploaded by the website while it is open (also while Alexa is linked); whether every connected calendar could be read; and when PranaVeda was last on screen. It never receives event titles, places or people. The `push_nudge_state` and `push_subscriptions` tables hold this, and both go with the account.
- **Calendar link on the account:** if "Keep my places and calendar link on my account" is on, the server also re-reads that link at each check, so a meeting added after PranaVeda was closed still blocks a nudge.
- **Uploaded busy times expire after a day.** Without a fresh upload, a user is nudged only if the account's calendar link is their only calendar. A Google calendar can only be read by the website, so its busy times must be uploaded.
- **On top of the rules above:**
  - nothing is sent while PranaVeda was on screen in the last 15 minutes (the open page reports this every 5 minutes);
  - at most one nudge per opening;
  - at least three hours between nudges;
  - a nudge not delivered within 15 minutes is dropped.
- **Fail closed:** if a connected calendar could not be read, whether on the device or the account's link at check time, nothing is sent.
- **Signing out** unsubscribes the browser. A browser that unsubscribes, or clears the site's data, is removed the next time a nudge fails to reach it.
- **Logs:** each nudge logs its outcome per channel, without ids: `[push] nudge: web ok; alexa ok` (or `failed`, `gone`, `off`). A failure says why: `[push] send failed: …`, `[alexa] notifications not configured`, `[alexa] skill sign-in for notifications refused: 401 invalid_client`, or `[alexa] notification failed: <status> <Amazon's reason>`. The Cloudflare Worker logs each check's totals (`push tick {"users":…,"sent":…}`); its logging is set in `wrangler.toml`, so a deploy keeps it on.
- **On a Mac,** Chrome shows notifications only if macOS allows it: System Settings → Notifications → Google Chrome.
- **Timing:** with a check every 15 minutes, a nudge can arrive up to 15 minutes into an opening, and a short opening can be missed. The interval keeps the free Neon database asleep between checks.

**Signed out, or before push is set up: notifications from an open tab.** On top of the rules above:

- the tab must have been out of view for at least 15 minutes;
- at most one notification per free slot;
- at least three hours between notifications;
- nothing fires while a ritual is open.

These are desktop-only in practice (Android Chrome and iPhone Safari do not allow them from a plain web page), and they stop when the tab or browser closes. Browsers slow background tabs, so one can arrive a minute or so late.

Either way, clicking a notification brings PranaVeda forward on the home screen, where the in-app bar offers "Practice now".

**Setting up push (free):**

1. Generate a key pair once with `npx web-push generate-vapid-keys`. Set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in Vercel. Changing the pair later stops every existing subscription.
2. Set `PUSH_TICK_SECRET` in Vercel to a long random string (for example `openssl rand -hex 32`), then redeploy.
3. Run the database migration (`npm run db:migrate`, `0011_push_nudges`).
4. Deploy the cron from `cloudflare/push-ticker` with the Cloudflare account that holds pranaveda.app:
   - `npx wrangler login`
   - `npx wrangler secret put PUSH_TICK_SECRET` (the same value)
   - `npx wrangler deploy`

   Workers' free plan includes cron triggers. The Worker's logs show each check's result: `{"users":…,"sent":…,"removed":…}`.

Without the keys, `/api/push/key` answers 503 and the Notifications row offers tab notifications as before.

Pacing values are constants: the 15-minute and 3-hour rules at the top of `src/hooks/useNudgeNotifications.ts`, and the 10-minute, waking-hours, and rest-after-practice rules beside `findOpenSlot` in `src/hooks/useExternalCalendar.ts`. Push uses the same values in `api/_lib/pushRules.ts`, worked out in the user's own time zone (the account's `timezone`).

### Calendar and free-time reminders in the apps

The iPhone and Android apps read the phone's own calendar instead of a link or a Google sign-in. That covers any Google, Outlook or iCloud calendar already synced to the phone. It is off until turned on from the Calendar card on the You tab.

- **What Amrita gets:** the same busy/free summary the website sends (`CalendarContext`): free now or busy until when, and busy times today and tomorrow. Titles, places and people never leave the phone.
- **What counts as busy:** the website's rules. All-day events, events marked "free", and cancelled or declined events don't count.
- **Permission:** iPhone asks for full calendar access, since iOS has no "busy times only" permission. Android asks to read the calendar.
- **Welcome screen:** the website's free-time bar ("You have 40 open minutes, until 9:35 PM") with Practice now. Dismissing it hides it for that opening.
- **Reminders:** a separate switch under the Calendar card, asking for notification permission. They follow the website's pacing: 7 AM–10 PM only, gaps of 10 minutes or more, not within 2 hours of a practice, one per opening, at least 3 hours apart, never while the app is on screen, and only after it has been off screen for 15 minutes. Tapping one opens the Amrita tab.
  - **Android:** WorkManager runs a check every 15 minutes that reads the calendar as it is then (`calendar/CalendarStore.kt`).
  - **iPhone:** iOS allows no regular check, so the app plans the day's reminders as local notifications when it leaves the screen, and again whenever iOS wakes it in the background (`Models/CalendarStore.swift`). iOS never tells a closed app that the calendar changed, so a meeting added while the app is closed can still get a planned reminder until the next wake (KAN-29). To make wakes more frequent, the app asks for background refresh every 15 minutes (iOS decides when) and also re-plans when an arrival wakes it. A re-plan keeps clear of a pending arrival reminder's three hours (`FreeTime.clearOf`). Reminders are never planned for shorter stretches, which would drop nudges whenever iOS does not wake the app. If stray reminders in meetings stay common, the next step is a silent push from the server's 15-minute check to wake the app.
  - **iPhone tap (KAN-23):** the notification handler is set in the app's `init`, before launch finishes, and uses the completion-handler forms called on the main queue. The `async` forms finished off the main thread, and UIKit stopped the app at the tap, so the app never appeared. A tap that arrives before the screens are up is kept (`reminderOpened`) and opens Amrita in front of any open ritual or practice.
  - **Test reminder:** a build with `'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) REMINDER_TEST'` (or any Debug build) shows a **Test** button under the reminders switch: a reminder in 30 seconds, to tap straight away. Such a build also writes `Documents/reminder-trace.txt` (launches, screen changes, taps), copied off with `xcrun devicectl device copy from --domain-type appDataContainer --domain-identifier com.pranaveda.app --source Documents/reminder-trace.txt`. Store builds have neither.
- **No server, no paid account:** reminders are the phone's own notifications. A free Apple ID install still expires after 7 days, and its reminders stop with it.
- **Fail closed:** if calendar access is withdrawn, there is no bar and no reminder.
- **Rules in code:** `FreeTime.swift` and `FreeTime.kt`, with the same constants as the website.

### Explore (G3)

Practices marked `where_shown = explore_only` in the Practice Library (Headstand, Handstand, Shoulder Stand, Plow, Camel and Crow) are advanced poses Amrita never offers. The iPhone and Android apps show them in an **Explore** section at the end of the Library tab, and the website in its **Explore** tab.

- **Served:** `/api/catalog` lists them under `explore`, with cues, common mistakes, how to build up to them, the pose to follow with, and the conditions to avoid them with. A row with no cues or benefit is left out and named in the log.
- **The caveat first:** each pose page opens with "At your own risk": Amrita won't suggest it, it is best learned with a teacher, and it is for experienced practitioners only.
- **Not for you:** when a condition on the profile matches one to avoid (by code, label and everyday words, as the server matches), the tile and page say so. The website's check is `exploreNotFor` in `api/_lib/explore.ts`; the apps carry the same rule in Swift and Kotlin.
- **Never practised in the app:** no guided practice, voice or logging. There are no photographs yet, so a placeholder shows.
- **Amrita:** her prompt names these poses as explore-only. If asked for one, she says it's best learned with a teacher, points to Library → Explore in the apps but nowhere on the website (KAN-71), and offers a catalog pose that prepares for it. She never puts one in a card.
- **Website:** an Explore tab, hidden from the header since KAN-71 (`src/components/ExploreView.tsx` is kept). Each card opens in place; nothing is fetched beyond `/api/catalog`.

### Alexa skill

"Alexa, open Prana Veda" gives a short reflection for this part of the day, then offers a guided breath or a daily reminder. Without account linking, the skill never knows who is listening and never says anything personal. Linked to a PranaVeda account (Phase 1.5b, below), it greets the person by name with their open time and practice history, and Alexa can notify them when free time opens.

- **What it does:**
  - **Open:** a one- or two-sentence reflection for the morning, afternoon or evening where the Echo is, then "a short breathing practice, or a daily reminder?".
  - **"Ask Prana Veda for a breathing practice":** about a minute of calm breathing (in for 4, out for 6, six times), spoken from fixed text with timed pauses. No AI runs while it plays.
  - **"Ask Prana Veda to remind me every evening at seven":** a daily Alexa reminder through Amazon's Reminders API. The first time, Alexa asks for permission by voice.
  - **Help and stop** as Amazon requires.
- **Endpoint:** `POST /api/alexa` in `api/index.ts`, with the logic in `api/_lib/alexa.ts`. It refuses with 400 anything not signed by Amazon: the certificate address, the certificate chain to a trusted root and `echo-api.amazon.com`, the SHA-256 signature over the exact body, a timestamp within 150 seconds, and, when `ALEXA_SKILL_ID` is set, the skill ID.
- **Within Alexa's 8-second limit:** the reflection is made by Haiku once per date and part of the day, per server instance, and cached. A new one gets 3.5 seconds; after that a fixed line is spoken instead.
- **Safe for a shared room:** the reflection prompt knows nothing about the listener, and a check rejects health, medical and condition words. The food rules apply as for the daily insight.
- **Skill definition:** `alexa/skill-package/` has the manifest (`skill.json`) and the phrases (`interactionModels/custom/en-US.json`). The invocation name is "prana veda".

**Setting it up (free):**

1. Sign in at [developer.amazon.com](https://developer.amazon.com) with the same Amazon account as the Echo, and accept the developer agreement.
2. In the Alexa developer console, create a skill: name "PranaVeda", English (US), **Custom** model, **Provision your own** hosting, "Start from scratch".
3. **Build → Interaction Model → JSON Editor:** paste `alexa/skill-package/interactionModels/custom/en-US.json`, then **Save** and **Build skill**.
4. **Build → Endpoint:** HTTPS, default region `https://pranaveda.app/api/alexa`, certificate option "My development endpoint has a certificate from a trusted certificate authority".
5. **Build → Permissions:** turn on **Reminders**.
6. Copy the skill ID (shown under the skill's name) into Vercel as `ALEXA_SKILL_ID`, then redeploy.
7. **Test:** set "Skill testing is enabled in" to **Development**. Try it in the console's simulator, then on any Echo signed in to the same Amazon account. Up to 500 more people can be invited as beta testers. Publishing to everyone needs Amazon's certification.

The ASK CLI can deploy the same `alexa/skill-package/` folder instead of pasting.

#### Linking an account (Phase 1.5b)

In the Alexa app, the skill's page has **Link account**. It opens `pranaveda.app/link/alexa`, where the person signs in (Google or Apple) and chooses **Allow** or **Not now**.

- **What a linked person hears on opening:**
  - "Good evening, Hetan.", using the first word of the account's display name;
  - the reflection, as before;
  - their open time, for example "You have 40 open minutes, until 3:00 PM.", or "Your calendar is busy until 1:15 PM.";
  - when they last practised, for example "You last practised yesterday, and 3 times this past week.";
  - then the usual offer of a breath or a reminder. The card in the Alexa app shows the same lines.
- **Never said:** event titles, the wellness profile, conditions or anything about health. A speaker is heard by the whole room, and the consent page says so.
- **Where the open time comes from:** the same busy times as push nudges (`push_nudge_state`, plus the account's calendar link read at that moment). While Alexa is linked, the website uploads busy times even with website notifications off. Without a calendar the server can trust, the open-time line is left out rather than guessed. A slow calendar link is skipped after 2.5 seconds, to stay within Alexa's 8-second limit.
- **The link ended on the website:** Alexa's token is refused, so the skill says the usual reflection, asks the person to link again, and shows Amazon's link card.
- **Alexa notifications:** the 15-minute push check (`runTick`) also covers people who allowed PranaVeda notifications in the Alexa app.
  - It sends Amazon's `AMAZON.MessageAlert.Activated` event, so the Echo lights up and says "You have one new message from Amrita". "Alexa, open Prana Veda" then gives the open time.
  - It follows the same rules as push nudges, and one opening is one nudge, whichever way it arrives.
  - An event expires after 15 minutes.
  - If Amazon refuses a person (notifications turned off), they are left out until Amazon says they turned them back on.
  - Amazon's event schemas have nothing for wellness, so a message alert is the closest fit. Amazon's certification may question it.
- **How linking works:** PranaVeda is an OAuth 2.0 authorization server with one client, the skill (authorization-code grant). The routes are in `api/auth.ts`, and the checks and codes in `api/_lib/oauth.ts`.
  - `GET /api/oauth/authorize` checks the client and that the redirect address is one of Amazon's three (`pitangui.amazon.com`, `layla.amazon.com` or `alexa.amazon.co.jp`, path `/api/skill/link/<vendor id>`, matched exactly). It then sends the browser to `/link/alexa`. A bad client or address is refused on the spot; other mistakes go back to Amazon.
  - `POST /api/oauth/authorize` (signed in, same site) records the answer. It issues a code that is single-use, kept only as a hash in `oauth_codes`, and expires in 5 minutes.
  - `POST /api/oauth/token` accepts the skill's credentials by HTTP Basic or in the form. It trades a code, or a refresh token, for a session on client `alexa`, audience `alexa` and device class `speaker`.
  - Alexa's access tokens are refused by every app endpoint, and app tokens by the skill. Each refresh endpoint rotates only its own kind of token.
- **Skill events** (subscribed in `skill.json`):
  - account linked, and notifications allowed or withdrawn, are recorded in `alexa_links`;
  - disabling the skill forgets the Alexa account;
  - a notifications choice that arrives before the skill knows whose Alexa it is (events come out of order) is kept in `alexa_notification_choices` and applied when the link is recorded;
  - each event is logged with what was done (`[alexa] AlexaSkillEvent.…: notifications on`), without ids;
  - Amazon may send these up to an hour late, so they are accepted that old (other requests: 150 seconds).
- **Unlinking:** **Unlink** on the Smart assistants card (Profile) ends the skill's sessions and forgets the Alexa account. Deleting the PranaVeda account does the same.
- **Code:** linked requests load `api/_lib/alexaPersonal.ts` (database) only when a linked token arrives. Notifications are sent by `api/_lib/alexaEvents.ts`.

**Setting up linking (free):**

1. Make a client ID (for example `alexa-skill`) and a long random secret. Set them in Vercel as `ALEXA_OAUTH_CLIENT_ID` and `ALEXA_OAUTH_CLIENT_SECRET`.
2. In the Alexa developer console, go to **Build → Account Linking** and turn on "Do you allow users to create an account or link to an existing account with you?".
   - **Auth Code Grant**.
   - **Web Authorization URI:** `https://pranaveda.app/api/oauth/authorize`.
   - **Access Token URI:** `https://pranaveda.app/api/oauth/token`.
   - **Client ID** and **Secret:** from step 1.
   - **Authentication Scheme:** HTTP Basic.
   - **Scope:** `nudges`.
   - **Domain list:** leave empty.
   - **Default Access Token Expiration Time:** leave empty (the server sends 900 seconds).
   - Save.
3. Optional: copy the vendor ID from the **Alexa Redirect URLs** on that page (the last part) into `ALEXA_VENDOR_ID`.
4. **Build → Permissions:** turn on **Alexa Notifications**. Copy the skill's **Client ID** and **Client Secret** shown there ("Alexa Skill Messaging") into `ALEXA_EVENTS_CLIENT_ID` and `ALEXA_EVENTS_CLIENT_SECRET`.
5. Deploy `skill.json` with the ASK CLI, or add the same `events` block in the console's manifest editor. It holds the message-alert publication and the three subscriptions.
6. Redeploy on Vercel. Then, in the Alexa app: PranaVeda → **Settings** → **Link account**. For notifications: PranaVeda → **Settings** → **Manage permissions** → **Alexa Notifications**.
7. `ALEXA_EVENTS_STAGE` stays `development` (only the developer account's devices) until Amazon certifies the skill, then becomes `live`.

### Wearables

Readings are wellness signals, not medical measurements.

- **Nearby heart-rate device (Bluetooth):** "Find nearby devices" opens the browser's own list of devices in range; the user picks one. PranaVeda then reads live heart rate, plus HRV when the device sends beat-to-beat timing.
- **Google Health sign-in:** read-only access to the last two weeks of sleep, resting heart rate, and overnight HRV. This is the successor to the Fitbit Web API (switched off on 30 October 2026) and carries Fitbit and Pixel Watch data. Requires `VITE_GOOGLE_CLIENT_ID` and the Google Health API enabled on the same Google Cloud project.

Where the readings go:

- **Live in practice:** heart rate shows on the yoga timer and the breathwork timer. When a practice finishes, its start-to-finish heart rate is saved with the log entry, shown in a toast, and listed on that day in the practice calendar.
- **Amrita:** each chat message carries a short summary: live heart rate, the last practice's heart rate, and resting heart rate, HRV, and sleep against the user's own recent average. Amrita is told to lean gentle when readings are worse than usual, never diagnose, and not recite numbers unless asked.
- **Trends:** a "From your devices" card at the top of Recovery & Trends charts resting heart rate, HRV, sleep, and heart-rate change per practice. It appears only once there is data. The rest of Recovery & Trends is still sample data, and the tab is hidden on the website since KAN-71.

Limits:

- **No automatic recognition.** A web page cannot detect devices on its own; the user must click to search. A previously connected device may reconnect on load where the browser supports it, but this is experimental.
- **Bluetooth works in Chrome and Edge only**, on desktop and Android. Safari, Firefox, and all iPhone browsers show a "cannot use Bluetooth" message.
- **Most watches will not appear in the device list.** Chest straps and arm bands will; a watch appears only if it has a "broadcast heart rate" mode switched on.
- **Apple Watch is not supported on the website.** It does not broadcast heart rate as a standard Bluetooth sensor, and its data lives in Apple Health, which only a native iPhone app can read. The iPhone app supports it (below).
- **Google Health access lapses about hourly.** Saved readings stay visible; refreshing needs a "Reconnect" click.
- Google may require app verification for health-data access before public launch.

#### Apple Watch in the iPhone app

A switch under **Heart & sleep** on the You tab, "Heart rate from Apple Watch during practice", off by default and shown once PranaVeda's watch app is on a paired watch.

- **During a guided practice** (a ritual or breathwork), the iPhone opens PranaVeda on the watch (`startWatchApp(toHandle:)`). The watch runs a Mind and Body workout, the only way a watch app gets heart rate every few seconds, and mirrors it to the iPhone (watchOS 10 / iOS 17 workout mirroring); each reading travels as a small message. The practice screen shows a live heart badge.
- **At the end** the summary is saved with the practice in the website's shape (start, end, average, lowest, highest; no HRV, which Apple Watch doesn't share live) and shown as "Your heart rate moved from 78 to 64 bpm…". It syncs to the account like any practice. The watch saves the workout to Apple Health; a practice closed early saves nothing.
- **Code:** `ios/PranaVeda/Models/WatchHeart.swift` and `HeartSummary.swift` (the website's `summarizeSession`), and the watch app in `ios/PranaVedaWatch/` (target `PranaVedaWatch`, watchOS 10, so a Series 5 works).
- **Installing on a watch for development:** turn on Developer Mode on the watch (it appears under Settings › Privacy & Security only while Xcode is asking for it; confirm after the restart), let Xcode connect to it once (Xcode reaches the watch over Wi-Fi), then build the `PranaVedaWatch` scheme for the watch so the free team registers it. Like the phone app, it needs reinstalling every 7 days on a free account.

### Location

Location tells Amrita the **kind of place** the user is in, so the practice fits the setting. It is off until the user turns it on under Profile → Connectors → Location, which triggers the browser's permission prompt.

How it works:

- While PranaVeda is open, the browser reports the device's position, and updates it as the user moves.
- The user marks the spots that matter by pressing "I am here" while standing in them: Home, Work, Studio or gym, and Outdoor spot. There is one spot per kind; pressing "Move here" relocates it.
- The current position is matched to the nearest saved spot within about 150 metres. A good position that matches none is treated as "Somewhere else".

What changes with the place:

- **Home screen:** the first suggestion chip reflects the place, for example "I'm at work. Something quiet I can do at my desk, please."
- **Amrita:** each chat message carries the kind of place, with guidance for it:
  - Home: floor work, lying poses and audible breath are fine.
  - Work: discreet and short, seated or standing, silent breath only.
  - Studio or gym: a fuller, more physical practice.
  - Outdoor spot: standing and balancing poses, nothing lying down.
  - Somewhere else: brief, equipment-free, seated or standing.
- What the user says always wins over the place ("I have a private room").

Privacy:

- Coordinates stay on the device. Only the kind of place is sent with a chat message; no address or coordinates are sent.
- No location history is kept. Only the saved spots are stored; the current position lives in memory while the app is open.

Limits:

- **Only while the app is open.** A web page cannot follow location in the background or with the tab closed, so there is no all-day trail.
- **Nothing is suggested until at least one spot is saved.** With none saved, Amrita is told nothing about location.
- **A rough position is ignored.** If the device can only place the user to within about 2 km (common on desktops without Wi-Fi positioning), the app says so and does not guess.
- Places are not looked up on a map. The app does not know that a spot is a park or an office unless the user saves it as one.

The 150-metre match radius and the 2 km accuracy cut-off are constants at the top of `src/hooks/usePlace.ts`; the per-place guidance is `PLACE_GUIDANCE` in `api/index.ts`.

In the iPhone and Android apps:

- **Where to turn it on:** a Location card on the You tab. It has the same places, the same rules and the same promise.
- **Permission:** saved places need location "while using the app" only. iPhone uses Core Location; Android uses its built-in fused provider.
- **Approximate location:** if someone allows only an approximate location, the card says it is too vague to tell places apart, and asks them to allow precise location.
- **Shared between devices only if asked:** saved spots stay on the phone unless the user turns on "Places on your account" (see Accounts and sync).
- **Code:** `ios/PranaVeda/Models/PlaceStore.swift` and `android/.../place/PlaceStore.kt`.
- **Arrival reminders (apps only, opt-in):** a switch on the Location card, shown once Home, Studio or Outdoor spot is saved. When they arrive at one and stay 5 minutes, the phone shows a note such as "You're home. A few minutes of slow breathing to settle in?". Tapping it opens Ask Amrita, where the first suggestion fits the place. Work is left out on purpose.
  - **Pacing:** as the free-time reminders: 7 AM to 10 PM, not within 2 hours of a practice, at least 3 hours after any PranaVeda reminder (free-time and arrival reminders share the gap), never while the app is open, never during a busy calendar event, and at most once a day per place.
  - **How:** the phone watches a 150 m circle around each place, with the app closed and after a restart. iPhone uses Core Location's `CLMonitor` plus a local notification that waits out the stay (leaving first cancels it); Android uses Google Play services geofences (`play-services-location`) with a 5-minute dwell. No server, and coordinates still never leave the phone.
  - **Permission:** location "Always" (iPhone) or "Allow all the time" with precise location (Android), asked for when the switch is turned on. Without it the card says how to allow it in Settings; saved places keep working either way. Publishing to Google Play will need its background-location declaration and a short video.
  - **Code:** `ios/PranaVeda/Models/Arrival.swift` and `android/.../place/Arrival.kt`, with `ArrivalTests` on both.
- **Suggestion chips:** the apps' welcome shows the website's home-screen suggestions, with the place chip first when the phone knows where it is. Tapping one sends it to Amrita. `tests/appSuggestions.test.ts` checks the apps use the website's words.

### Weather

Amrita knows roughly what the weather is like where the user is, so practices the Practice Library marks `avoid_weather` are not offered in that weather (G14): Cooling Breath and Hissing Breath in the cold, Sun-Piercing Breath in the heat. It works on the website and both apps, with no permission prompt:

- **Where:** the approximate location Vercel adds to every request, worked out from the network address (city level). It can be off behind a VPN, or by a town.
- **Weather:** Apple's [WeatherKit REST API](https://developer.apple.com/weatherkit/), included with the Apple Developer Program (500,000 calls a month; commercial use allowed). The server signs a short-lived token with the WeatherKit key (`WEATHERKIT_SERVICE_ID`, `WEATHERKIT_KEY_ID`, `WEATHERKIT_PRIVATE_KEY`, plus `APPLE_TEAM_ID`) and reuses it for 50 minutes. Apple requires the credit "Apple Weather" with a link to its [data sources](https://developer.apple.com/weatherkit/data-source-attribution/); the website footer and the apps' You tab show it. If WeatherKit fails, or without its settings (as in local development), [MET Norway](https://api.met.no/)'s Locationforecast stands in: free, no key, commercial use allowed under CC BY 4.0, credited next to Apple Weather. It asks for an identifying User-Agent (`MET_NORWAY_USER_AGENT`) and gives no feels-like temperature, so the server works one out with Steadman's apparent-temperature formula from temperature, humidity and wind.
- **Hot or cold:** a feels-like temperature of 10 °C or below is cold, and 30 °C or above is hot (`COLD_AT_C`, `HOT_AT_C`).
- **What they say wins.** If the user says their weather is different ("my room is hot"), Amrita passes that on with the card, and it is checked against that instead.
- One lookup per area every half hour, shared by everyone there. If the lookup fails, or takes more than 1.5 seconds, Amrita is told nothing about weather, and the next try is five minutes later.

Privacy: coordinates are rounded to about 10 km before they are sent to Apple or MET Norway, and are never stored. Amrita is told the temperature and conditions, not the place.

- **Locally** there are no Vercel headers, so set `WEATHER_TEST_LOCATION="47.6,-122.3"` to test with a fixed place.
- **Turn it off:** `WEATHER=off`.

### Time of day, season, weather, sleep, feedback and dosha hints

Hints H1–H12 in the Practice Library's Rules tab gently steer Amrita's choices, in a "Right now" section of her prompt (`api/_lib/rightNow.ts`). They never refuse a card: what the user says, and every safety rule, comes first.

- **Time of day,** from the time the website or app sends:
  - **H1, 6–10 am:** energise.
  - **H2, 10 am–2 pm:** cool if irritable or hot.
  - **H3, 2–6 pm:** ground if scattered or anxious.
  - **H4, 8 pm–4 am:** wind down.
- **Season,** from the user's own date:
  - **H5, Sep 23 – Jan 15:** grounding and warming.
  - **H6, Jan 16 – Jun 20:** energising.
  - **H7, Jun 21 – Sep 22:** cooling.
  - South of the tropics the dates are six months on. Within about 23.5° of the equator no season hint is given. When the location is unknown, northern dates are used.
- **Weather:**
  - **H8, cold or windy:** grounding and warming.
  - **H9, hot:** cooling.

- **Sleep (H10):**
  - **What it does:** after a short night, Amrita avoids strong practices and leans toward N4 Restore or N1 Ground.
  - **What counts:** under 6 hours, or an hour or more below their usual (`SHORT_SLEEP_MINUTES`, `SHORT_OF_USUAL_MINUTES`).
  - **Where it comes from:** the wearable reading the website sends, else what the user says. The iPhone and Android apps also send their readings, but only when the user turns on "Let Amrita see my sleep and heart readings" under Heart & sleep. It's off by default.
    - **What's sent:** only a summary: last night's sleep, resting heart rate and HRV, each beside the user's usual, worked out as on the website.
    - **HRV:** each reading names its kind, SDNN from Apple Health or RMSSD from Health Connect.
- **Learning from feedback (H11):**
  - **What it does:** a practice that left them less settled at least twice weighs less: Amrita chooses others that serve the same need, unless they ask for it by name. A practice that left them more settled at least twice weighs more.
  - **What counts:** ratings in the last 90 days (`FEEDBACK_DAYS`, `FEEDBACK_TIMES` in `api/_lib/feedback.ts`). A rating covers every main practice in that session, each pose and the breath; anchors such as Child's Pose are left out. A practice is listed only when one side outnumbers the other, so a later good session can cancel a bad one.
  - **Who it covers:** signed-in users, from the account's practice log, like rotation. A guest's ratings stay on their device.
  - **Syncing a later rating:** log entries are otherwise never changed. A rating given after the entry was sent goes up again with the entry, and the server takes only its `feeling`. Other devices keep the copy they already have.
- **Their dosha (H12):**
  - **What it does:** between equally good options, Amrita prefers practices that balance the person's dosha.
  - **Which dosha:** their current imbalance (`vikriti`) when Amrita has recorded one, else their constitution (`prakriti`).
  - **When it's skipped:** when the constitution was recorded with low confidence.

What each hint leans toward is the Rules tab's `then` text, and the windows are in code. Amrita's catalog shows, for each practice, the needs it serves, its intensity and the doshas it balances or can aggravate. For example: "Serves: N1 Ground, N6 Wind down. Intensity: gentle. Balances Vata". With that she can follow the hints.

### Rate limits

The routes that cost money per request or fetch for the caller are limited per person, or per network address for guests. Counts are kept in Postgres (`rate_limit_counts`), so every server instance shares them; the day resets at midnight UTC.

| Route | Variable | Built-in limit (per minute / per day) |
|---|---|---|
| `/api/chat` | `RATE_LIMIT_CHAT` | 10 / 300 |
| `/api/tts` (voice) | `RATE_LIMIT_VOICE` | 30 / 600 |
| `/api/insight` | `RATE_LIMIT_INSIGHT` | 5 / 50 |
| `/api/coaching` | `RATE_LIMIT_COACHING` | 5 / 50 |
| `/api/calendar/ics` | `RATE_LIMIT_CALENDAR` | 10 / 300 |

- **Change a limit:** set its variable to `<per minute>/<per day>`, e.g. `RATE_LIMIT_CHAT=20/500`. A malformed value is logged and the built-in limit kept.
- **Turn limiting off:** `RATE_LIMITS=off`.
- On Vercel, redeploy after changing either.
- Over a chat limit, Amrita says so in her reply. The other routes answer `429` with `Retry-After`, and the apps fall back (built-in voice, no insight card). If the counts can't be read, requests go through.

### Accounts and sync (optional, off by default)

Signing in is optional, and only offered where `VITE_ACCOUNTS_ENABLED` is `"true"`. It's on in production (pranaveda.app). With it unset (the default), the sign-in code is left out of the build and the app behaves exactly as a signed-out app always has.

What signing in does:

- **Wellness profile:** the profile Amrita builds is saved to the account and follows the person to other devices. While signed in, Amrita reads it from the account and saves her changes there.
- **Practice history:** every finished practice is saved to the account, so the calendar, streak and trends show practices from all devices. A practice finished offline is uploaded later.
- **Saved rituals:** bookmarks are saved to the account and follow the person to other devices. Removing one removes it everywhere; the server keeps a small marker in its place, so a device that was offline cannot bring it back.
- **Greeting:** the home screen greets the person by first name.
- **Places and calendar link (opt-in):** a switch in the account card ("Places and calendar link" on the website, "Places on your account" in the apps), off by default. Turned on, the saved places (home, work, studio, outdoor spot) and the website's private calendar link are kept on the account, encrypted, and every signed-in device uses them: save Home on a phone and the website knows it. The apps sync places only; they read the phone's own calendar and leave the link alone.
  - **Joining:** a device that turns it on (or signs in where it is already on) adds its own places to the account's; for a kind both have, the account's spot wins, and the account's link wins over the device's.
  - **Changes:** a place saved, moved or removed, or the link changed, is sent straight away; only what changed is sent, so a phone moving Home does not overwrite a link changed on another computer.
  - **Off:** turning it off removes them from the account; each device keeps what it has. Signing out puts back the device's own places and link from before it followed the account.
  - **Stored:** sealed with AES-256-GCM under `CONNECTIONS_ENC_KEY` (see below), never in the clear; without the key the switch reports it is unavailable. `GET`/`PUT`/`DELETE /api/sync/connections`, with a version so two devices cannot overwrite each other (`api/_lib/connections.ts`).

Not synced: Google sign-ins (each browser's lasts about an hour), the phones' own calendars and health stores, location and reminder on/off settings, wearable readings and the chat conversation stay on the device.

- **First sign-in on a device:** if the account has no profile yet, this device's profile becomes the account's. Otherwise the account's replaces the device's copy. If the device had details the account lacks, a bar on the chat screen offers to add them. Nothing is added without a yes, and the account's own values are never replaced.
- **Sign-out:** by any route (signing out, a session that ended, account deletion), the device goes back to how it was before sign-in. The account's profile, practices and saved rituals are removed from it, and its own pre-sign-in data is put back, so the next person on a shared device does not see them. A practice that never reached the account is kept rather than lost.
- **Account deletion:** "Delete account" in the Profile header removes the account, its sign-in methods, sessions, profile, practice history and saved rituals from the server, and signs out every device.

Sign-in methods:

- **Google:** live. Uses the same `VITE_GOOGLE_CLIENT_ID` as the Google connectors.
- **Apple:** built but hidden until `VITE_APPLE_SERVICES_ID` and the Apple signing key are configured. Apple does not accept `localhost`, so it can only be tried on a deployed site.

How sessions work:

- **Web:** web sessions live in httpOnly cookies, so page scripts never see a token. Native apps (to come) get tokens in the response and keep them in the platform keystore.
- **Lifetime:** access tokens last 15 minutes and refresh automatically. A sign-in lasts 60 days from last use.
- **Device type:** each sign-in records a coarse device description (web or app, desktop/phone/tablet, operating system and major version, browser) for a signed-in-devices list and platform analytics. Browsers do not reveal the device model, so it is only recorded for the native apps.

Switching it on (locally, on a preview, or in production):

1. Create a Neon Postgres database, using a separate branch for each environment. Set `DATABASE_URL` (direct connection) and `DATABASE_URL_POOLED` (pooled).
2. Create the tables with `npm run db:migrate`. After changing `db/schema.ts`, run `npm run db:generate` first.
3. Set `AUTH_JWT_SECRET` to a new random value for each environment, for example from `openssl rand -base64 48`.
4. Set `VITE_GOOGLE_CLIENT_ID`, and add the site's address to the OAuth client's "Authorized JavaScript origins". For anyone other than listed test users to sign in, the OAuth consent screen must be published.
5. Set `VITE_ACCOUNTS_ENABLED` to `"true"`, then rebuild. `VITE_` settings are read at build time.
6. For places and the calendar link on the account, set `CONNECTIONS_ENC_KEY` to at least 32 random characters (`openssl rand -base64 48`), separately for each environment, and never change it once set: what was sealed under the old key can't be opened.

Server endpoints:

- **`/api/auth/*`** and **`/api/me`:** sign-in, refresh, sign-out, the current user, and account deletion (`api/auth.ts`).
- **`/api/sync/*`:** profile, practice-log, saved-ritual, and places-and-calendar-link sync (`api/sync.ts`).
- **Shared code:** lives in `api/_lib/`, and relative imports under `api/` must end in `.js`. Vercel runs these files as native ES modules, where an import without the extension fails at the first request.

### Website visits (KAN-84)

Visits to the website are counted with [Vercel Web Analytics](https://vercel.com/docs/analytics), without cookies. To see them, open the project in Vercel, then **Analytics**: visitors, pages, referrers, countries and devices. The Hobby plan includes 50,000 page views a month and shows the last month.

- **What is sent** (`src/lib/visits.ts`): only `/`, `/shop` and `/shop/<product id>`, for a product opened in the Shop. That last one is a name for the report; the product's real link is `/shop?product=<id>`. Every screen other than the Shop counts as `/`. The script's own address tracking is off, and a last check drops anything after the page, such as a checkout session. `/admin/orders`, `/link/alexa` and the plain pages (`/privacy` and so on) aren't counted.
- **Off** with "Share anonymous usage counts" in the profile, like the usage counts (KAN-32). Nothing is sent in local development.
- **WhatsApp** and other apps often don't say where a visitor came from, so those visits show without a referrer.
- The usage counts (KAN-32: opens, chats, practices) are separate, in our own database: `npm run usage:summary`.

### Practice catalog API

`GET /api/catalog` returns the poses and breathwork patterns Amrita composes rituals from, for clients that do not carry their own copy (the planned iOS and Android apps). Every image is a full address.

Pose images and Niral's room scenes are referenced as site paths (`/poses/cobra.jpg`). Set `PUBLIC_ASSET_BASE_URL` to the live site's address (or, later, a CDN) so ritual cards carry full addresses too. Rituals are saved and synced, so without that setting they keep site paths rather than the address of whichever copy of the site served them.

`GET /api/dosha-guide` returns the classical balancing reference shown on the Dosha Profile screen (qualities, diet, daily rhythm, practice and breath per dosha). The website imports the same file (`api/_lib/doshaGuide.ts`), so the text has one home.

### Shop (KAN-38)

PranaVeda sells products it stocks itself, starting with SkiD O2's range, and takes payment with Stripe. The epic is [KAN-38](https://tanvirsha.atlassian.net/browse/KAN-38); each story below has its own ticket with its test cases.

Until at least one product is live, the Shop tab keeps showing the embedded SkiD O2 store, so the live site doesn't change until the shop is ready. KAN-41 removes the embedded store at launch.

#### Settings

| Setting | What it's for |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe's secret key: `sk_test_…` in `.env` for local work, the live key only in Vercel. Never in website code (a test checks this). |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for `POST /api/shop/stripe-webhook`. Locally it comes from `stripe listen` (see below). In Vercel it comes from the webhook endpoint set up in Stripe's dashboard. Without it, the webhook answers 503. |
| `SHOP_ADMIN_EMAILS` | Comma-separated emails that can open `/admin/orders`. Case and spaces don't matter. The person has to sign in to PranaVeda with that Google or Apple account. |
| `SHOP_REFUND_ADMINS` | Comma-separated emails, from the admins, that can refund and approve refunds on `/admin/orders` (KAN-59). Personal accounts only, so the history shows who refunded. |
| `STRIPE_REFUND_KEY` | A restricted Stripe key allowed only to make refunds (Refunds: Write), used for refunds from the admin page. Without it, refunds are made in Stripe's dashboard. It can be revoked without touching checkout. |
| `SHOP_REFUNDS` | Set to `off` to stop refunds from the admin page straight away; Stripe's dashboard still works. |
| `CLOUDFLARE_EMAIL_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Store alerts by email (KAN-51) through Cloudflare Email Sending: an API token with only **Email Sending: Edit**, and the Cloudflare account pranaveda.app is on. Without them, alerts are only logged. |
| `SHOP_ALERT_EMAILS` | Who gets the store alerts, comma-separated. On Cloudflare's free plan each must be a verified destination address in Email Routing. |
| `SHOP_EMAIL_FROM`, `SHOP_EMAIL_REPLY_TO` | Optional. The alerts' sender (default `orders@pranaveda.app`) and reply-to (default `info@pranaveda.app`). |
| `SHOP_MEDIA_BASE` | Local preview only: `/shop-media/` serves product photos from `shop-seed/photos` before they're uploaded to `media.pranaveda.app`. |
| `SHOP_MODE` | `reserve` turns on Christmas reservations (KAN-68, below): the website takes reservations instead of payments, and the apps' Shop tab hides. Unset is the normal shop. |
| `SHOP_RESERVE_UNTIL` | With `SHOP_MODE=reserve`, the last day to reserve, as `YYYY-MM-DD`, to the end of that day in Pacific time. Unset means no last day. |

#### Policies: terms of sale, shipping & returns (KAN-55)

`/terms-of-sale` and `/shipping-returns` are plain pages in `public/`, served like `/privacy` (a rewrite in `vercel.json`, and the page list in `server.ts`). `/privacy` has a "When you buy from the Shop" section, and Stripe, Cloudflare and the carrier in its providers table. Its introduction names PranaVeda's makers, Niral Shah & Hetan Shah.

- **Links:** the web Shop tab and cart, the iPhone and Android Shop screens and carts, and Stripe's checkout page (`custom_text` by the Pay button, linking to the site the buyer came from).
- **The shipping prices and times** on `/shipping-returns` must match `SHIPPING` in `api/_lib/shopCheckout.ts`. `tests/shopPolicies.test.ts` fails if they drift apart, and if any page still has a "Decide" placeholder.
- **Changing a policy:** edit the page, update its "Effective" date, and change the code with it if it's a rule the code follows (shipping prices, where we ship).

#### Christmas reservations (KAN-68)

Until the company is formed and live payments are set up, `SHOP_MODE=reserve` lets shoppers on the website reserve products, for example for Christmas gifts. A reservation is a stated **intent to buy** at the price shown. Payment and delivery are arranged by email, off the site.

- **The website's Shop tab** asks for `/api/shop?view=web`. In reserve mode that adds `mode`, `reserveUntil` and `reservationsOpen`. Each product's **Add to cart** becomes **Reserve**, which opens a form in the card: quantity, name, email, an optional gift note, and an "I intend to buy this item at this price" box the button waits on. The wording says what they're reserving and the total, that they won't be charged now, and that we'll email within 1 business day. There's no cart, checkout or Terms of sale / Shipping & returns links, and My orders hides for buyers with no orders. The line under the heading gives the last day ("Reserve until Thursday, December 31.") and doesn't mention Christmas, so `SHOP_RESERVE_UNTIL` can run past it. After the last day, it says reservations have closed and Reserve is turned off.
- **Live stock (KAN-70):** in reserve mode `/api/shop?view=web` reads the database on every request and is never cached (`Cache-Control: no-store`), so a reserved item shows as sold out for everyone straight away. After a reservation, or a "just been reserved by someone else" refusal, the Shop tab reads the list again.
- **The apps** ask for plain `/api/shop`, which has no products in reserve mode, so their Shop tab stays hidden and no app release is needed.
- **`POST /api/shop/reserve`** (`api/_lib/shopReserve.ts`) takes the stock and saves the reservation in one statement, numbered R-1001, R-1002 and so on (`shop_reservations`, migration 0023). Two shoppers can't both get the last unit, and open checkouts' holds are counted. The price comes from the database, never the browser. It's rate limited (5 a minute, 30 a day). A hidden field catches bots. `POST /api/shop/checkout` answers 403 `reserve_only`.
- **The store's alert** goes to `SHOP_ALERT_EMAILS` through Cloudflare, with Reply-To set to the shopper, so replying reaches them. Shoppers get no automatic email. A failed email never undoes a reservation.
- **`/admin/orders` → Reservations** lists them with the item, total, name, email (a reply link) and note. **Done** keeps the stock off. **Cancel** asks first, then puts the stock back, once. The alert's link opens this tab (`?tab=reservations`). Done and cancelled reservations are deleted 30 days later, as `/privacy` says.
- **To turn it on:** set `SHOP_MODE=reserve` and `SHOP_RESERVE_UNTIL` in Vercel Production, then redeploy. **To turn it off:** remove `SHOP_MODE`, set the products' `active` to no in the Shop Library, import it, and redeploy.

#### Products: the Shop Library (KAN-39, KAN-48, KAN-69, KAN-73, KAN-76, KAN-77, KAN-79, KAN-80)

The Shop Library is the source of truth, like the Food and Practice Libraries. It lives in the Google Sheet [PranaVeda – Shop Library](https://docs.google.com/spreadsheets/d/1IKsxJVVP9kA9yxXGNojAzlUiqT0plC9zex5cRBcTh00/edit), shared with Hetan and Niral as editors. **To change prices, stock or which products show:** edit the Sheet, then ask Claude to "import the Shop Library". Claude downloads it as .xlsx, runs a dry run, imports it to the dev database, and imports it to production only with Hetan's OK. Products show on the site once both the product and its variant are `active`. It has four tabs, each with exactly these columns, in this order (`db/shop/parse.ts`):

| Tab | Columns |
|---|---|
| Categories | `category_id`, `name`, `sort_order` |
| Products | `product_id`, `name`, `category_id`, `description`, `active`, `sort_order` |
| Variants | `sku`, `product_id`, `option`, `price`, `compare_at_price`, `stock`, `cost`, `supplier_sku`, `weight_grams`, `active` |
| Images | `product_id`, `url`, `alt_text`, `position`, `option` (KAN-73), `main` (KAN-77). A sheet can leave out `main`, or both; blank columns after the last one are ignored. A `preview` column of `=IMAGE(...)` thumbnails (KAN-79) can sit anywhere in any tab and is skipped |

- `npm run shop:import -- <file.xlsx> [--dry-run]` checks the workbook and loads it. Errors stop the import; warnings are saved with it. A variant's stock is only reset when its `stock` number in the sheet has changed since the last import, so an import never undoes sales. Stock held by open checkouts is never touched. Photos must be on `https://media.pranaveda.app/`.
- **To change stock or prices**, edit the workbook and import it again.
- **Feature bullets (KAN-73)** are plain round bullets (`•`) on every product. Write them as `• text` in the sheet. The import also drops an emoji after a `•`, and turns two or more lines in a row that start with an emoji into `•` bullets (`roundBullets` in `db/shop/parse.ts`), so the shop looks the same even if an emoji slips in. A single emoji line that isn't a list (🛒 Add to cart…) is left as written.
- **Description style (KAN-73, KAN-75):** follow the [Shop copy guide](db/shop/COPY.md). The dry run warns about text that breaks it (`db/shop/copy.ts`): emojis, UK spellings, metric with no US unit, prices, calls to action, return rules, "colors may vary", the supplier's name, health claims, trademarks and other bullets. In short: no emojis, US spelling and units, a `Features:` (or `Details:` for T-shirts) list in the same words for each bag style, and no "add to cart" lines, internal notes or return rules (those live on `/shipping-returns`). "Colors may vary" is said once, in `/terms-of-sale` → Product photos, not in each description.
- **Photos by color (KAN-73):** a photo's `option` names the choice it shows, as the Variants tab writes it (`Bottle Green`), or one part of a combined option (`Red` for `S / Red`). Leave it blank for a photo that fits every choice. Picking a choice on the website, iPhone or Android shows its own photos first, then the blank ones, and hides the other colors' photos; nothing picked, or a choice with no photos of its own, shows them all (`photosFor` in `db/shop/photoChoice.ts`, `ShopProduct.photos(for:)` in Swift, `ShopProduct.photosFor` in Kotlin). The cart's photo follows the choice too. The dry run errors on an option the product doesn't have. Stored in `shop_product_images.option` (migration 0024).
- **Starting choice (KAN-78):** a product's pop-up on the website starts on its first option in stock, in the Variants tab's row order, the way the Android app does (the iPhone app starts on the first option). So put first the color its first photo shows; for the Mat Pack Bag that's `Grey`. If every option is sold out, nothing is chosen and Add to cart / Reserve stay off.
- **Product page order (KAN-73):** photos, then the choices, price and button, then the description, on the website and both apps.
- **Browsing (KAN-77).** Every tile in the grid is the same shape: a square photo, a name with room kept for two lines, the price, and a line kept for the stock note, so the grid lines up on the website and both apps. On the website, tapping a tile opens the product in a rounded pop-up over the grid (full screen on a phone) instead of in place, so the other tiles never move. It's part of the page, not a browser window, so pop-up blockers don't affect it. The round [X] in the top right (white, with a shadow, so it shows on light and dark photos), Esc, the back button or a tap outside close it, and the focus goes back to the tile. An open product has its own link, `/shop?product=<product_id>`, which opens the Shop tab with that product; `/shop` alone opens the Shop tab. In the pop-up, the large photo is followed by thumbnails (each photo once; a video shows as a thumbnail with a play mark). When there are more thumbnails than fit, a round arrow sits at that end of the row over a soft fade (KAN-80); a tap moves the row along, and the arrow hides once that end is reached (`ThumbStrip`). Swiping still works. Tapping the large photo opens the **photo viewer**: the photo at full size in a rounded window on a dark backdrop, with arrows, the arrow keys or a swipe between photos, "3 of 8", and the same [X]; Esc closes the viewer first. On iPhone and Android, tapping a photo on the product screen opens the same viewer full screen, with swiping and pinch to zoom (`PhotoViewer` in both apps); one finger swipes, two fingers zoom up to four times, and the photo returns to normal size when you let go (Android since KAN-86); Android's product screen now swipes through every photo, as the iPhone's did.
- **Main photo (KAN-77):** `Yes` in the Images tab's `main` column makes that photo the card's and the first in the product. The import puts it before the product's lowest position (`parseShopLibrary`), so the database and `/api/shop` need no change. The dry run errors on two `Yes` rows for one product, a `Yes` on a video, or any other word, and warns when a product lists the same file twice.
- **Thumbnails in the sheet (KAN-79):** the Images tab has a `preview` column, `=IMAGE(...)` of each row's `url` (a video's `-poster.webp`), so photos can be checked by eye. `parseShopLibrary` drops any column headed `preview` before the header check, in every tab.
- **Photo check (KAN-77):** `npm run shop:photos -- <export.xlsx> [--out <dir>]` downloads every photo in the sheet from `media.pranaveda.app` and lists (1) the same picture listed twice for one product, by file content, and (2) photos with white strips along an edge (`db/shop/photoTrim.ts`). With `--out`, it writes trimmed copies, full size and 600px, at their R2 paths, and prints the `wrangler r2 object put` commands to upload them. Thin strips (up to 8% a side) are cut off photos with a real background, so a bright sky is never cropped; a product shot on plain white is trimmed and centered on a white square. It changes nothing on R2 or in the sheet by itself. It uses `sharp` (a dev dependency).
- **Photos and videos (KAN-76).** Each Images row is a photo (`.webp`, `.jpg` or `.png`) or a short video (`.mp4`), on `media.pranaveda.app`. Any other file type stops the import. Photos live under `shop/`, with a 600px copy named `<name>-600.webp` for the cards. Videos live under `videos/`, with a still frame named `<name>-poster.webp`. A video shows only on the website: in the open product card, at its `position` among the photos, muted, looping, with controls, and it never plays by itself. A video with a color in its `option` shows only for that color, in its place among that color's photos; with a blank `option` it shows for every color (KAN-81, `videosFor` in `db/shop/photoChoice.ts`). A color with no video of its own never shows another color's. The apps and the cart show photos only, so a product still needs at least one photo; the dry run warns if it has only a video. To prepare a video, compress it with `ffmpeg -i in.mov -vf "scale=-2:720,fps=30" -c:v libx264 -crf 24 -preset slow -c:a aac -b:a 96k -movflags +faststart out.mp4`, and make the poster with `ffmpeg -i out.mp4 -frames:v 1 frame.png && cwebp -q 80 frame.png -o out-poster.webp`. Upload both with `wrangler r2 object put pranaveda-media/videos/<name>.mp4 --file out.mp4 --content-type video/mp4 --remote` (and the poster with `--content-type image/webp`).
- `npm run shop:seed [-- --out <dir>] [--upload]` built the first workbook from skido2.com's public store (`db/shop/seed-from-skido2.ts`), with photos converted to WebP (macOS only: it uses `sips` and `cwebp`). Every product starts hidden with stock 0, and a Review tab lists what needs checking. skido2.com's prices aren't reliable (some are $0, and some are rupees shown as dollars), so prices are set by hand (KAN-42). `--upload` puts the photos on R2, and waits on SkiD O2's permission (KAN-44). `shop-seed/` is git-ignored.

`GET /api/shop` returns live categories, products, options, photos (`images`) and videos (`videos`, each with its `poster`, its `option`, and `at`, the number of photos before it), with how many of each are available (stock minus what's held). It's cached for a minute, except the website's `?view=web` in reserve mode, which is always live. Three or fewer left counts as low stock.

#### Cart and checkout (KAN-40, KAN-49, KAN-50)

- The cart is kept in the browser (`pranaveda_cart`). Signed in, it's also saved to the account (`GET`/`PUT /api/shop/cart`). On first sign-in the two carts are merged, and on sign-out the browser's cart is emptied.
- `POST /api/shop/checkout` prices the cart from the database (never from the browser) and holds the stock for 31 minutes. The hold is one all-or-nothing statement, so two buyers can't both get the last unit. It then opens a Stripe Checkout page. Shipping is US only: Standard $8, free at $75 or more, and Express $20 (`SHIPPING` in `api/_lib/shopCheckout.ts`; placeholder rates).
- The Stripe webhook turns a paid checkout into an order numbered PV-1001, PV-1002 and so on. It takes the stock, empties the signed-in buyer's saved cart, and releases holds on checkouts that expire. Each Stripe event is handled once (`shop_stripe_events`), however many times Stripe sends it. If a payment arrives after its hold ran out and the stock has since gone, the order is still made, marked "needs attention".
- After paying, the buyer comes back to `?shop_order=`, which shows the order number once the webhook has made the order (`GET /api/shop/order`).

#### The iPhone app's Shop tab (KAN-56)

The iPhone app has the same shop as a Shop tab (`ios/PranaVeda/Features/Shop/`), using the same server. The tab only appears once `/api/shop` has products, so the app looks as it did until the store goes live.

- **Same rules as the website.** The products and cart rules (10 of one item, 50 lines, price changes, sold-out and removed items) are in `ios/PranaVeda/Models/Shop.swift`. The cart is kept on the phone, and on the account while signed in (the same `GET`/`PUT /api/shop/cart`), so it's one cart across the website and the phone.
- **Checkout** sends only SKUs and quantities, with `"client": "ios"`. The server prices them, as for the website, and opens Stripe's page in Safari inside the app (`SFSafariViewController`), where Apple Pay works. Physical goods may be paid outside in-app purchase (App Review Guideline 3.1.3(e)), so Apple takes no commission.
- **Coming back to the app.** For an app checkout, Stripe returns the buyer to `GET /api/shop/app-return` (`?session=` after paying, `?cancel=1` after cancelling). That page hands over to `pranaveda://shop/order?session=…` or `pranaveda://shop/cart`, with a link to tap, because Safari won't open the app on its own. When the buyer closes Stripe's page with ✕ instead, the app asks `GET /api/shop/order` itself: paid shows the confirmation, otherwise the cart. The checkout response also returns the Stripe session `id` for this.
- **After paying,** the confirmation stays at the top of the Shop tab until it's closed, and asks the server for the order each time the tab reappears. The phone's cart is emptied only the first time an order is confirmed, so anything added after paying stays in the cart.
- **My orders** is on the You tab while signed in (KAN-65: named as on the website), from `GET /api/shop/orders`, worded as on the website. After paying, the confirmation links to it.

#### The Android app's Shop tab (KAN-57)

The Android app has the same shop as the iPhone app (`android/app/src/main/java/com/pranaveda/app/shop/`), using the same server. The tab appears between Library and You once `/api/shop` has products.

- **Same rules.** Products, the cart's rules (10 of one item, 50 lines, price changes, sold-out and removed items) and My orders' wording are ports of the iPhone app's (`Shop.kt`, `ShopOrders.kt`). The cart is kept on the phone (`pranaveda_cart` in SharedPreferences) and, signed in, on the account (`GET`/`PUT /api/shop/cart`), merged once on first sign-in and emptied on sign-out.
- **Checkout** sends only SKUs and quantities with `"client": "android"`, which the server treats like the iPhone's. Stripe's page opens in a **Custom Tab** (`androidx.browser`), where Google Pay works; physical goods are allowed outside Google Play Billing.
- **Coming back.** Stripe returns to `GET /api/shop/app-return`, which hands over to `pranaveda://shop/order?session=…` or `pranaveda://shop/cart`. `MainActivity` is `singleTask`, so that link comes back to the open app and closes the Custom Tab, and only `pranaveda://shop` is `BROWSABLE` (Chrome follows a web page's link into an app only then), so web pages can't open the app's other links. Closing the tab without the link asks `GET /api/shop/order` on return. The confirmation empties the cart once per order.
- **My orders** is on the You tab while signed in (KAN-65: named as on the website), and the confirmation links to it.

#### Admin orders in the iPhone app (KAN-62)

The shop's admins can process orders from the iPhone app as well as the website's `/admin/orders`. Signed in, the You tab shows **Orders (admin)** when `GET /api/shop/admin/me` says the account is an admin (`SHOP_ADMIN_EMAILS`); everyone else never sees it, and the server refuses them anyway. It uses the same `/api/shop/admin/*` endpoints as the website, with the app's Bearer token (the endpoints' same-origin check only applies to browsers, which send an `Origin` header). No server changes.

- **Orders**: the website's tabs (All, To ship, Needs attention, Returns to refund, Shipped, Refunded), search by number, email or name, and pull to refresh.
- **An order**: buyer and address, items with returned counts, totals and refunds, tracking link and history, worded as on the website. **Mark shipped** (carrier and tracking number, checked as the server checks them) and **Process return** (how many came back, back in stock or damaged) are on the order itself.
- **Refunds for returned items (KAN-63)**: an order with returned items still to refund opens with the refund ready to confirm (**Refund $X**, or **Not now**), as does Process return; same limits: over $75 it becomes a request for the other refund admin. Requests waiting for approval are listed at the top of Orders and on their order, with **Approve** for the other refund admin and "waiting" for the one who asked. Other refunds (damaged, cancelled, goodwill) are still made on the website.
- **Low stock** and **Refunds** are in the Orders screen's menu. Refunds waiting for approval can be approved by the other refund admin (`SHOP_REFUND_ADMINS`); the server's limits apply, and a sign-in older than 15 minutes shows a Sign in again prompt.
- Buyer details are only held while the screens are open, never saved on the phone, and dropped on sign-out. Code: `ios/PranaVeda/Models/ShopAdmin*.swift`, `Networking/ShopAdminAPI.swift`, `Features/Shop/AdminOrdersView.swift`; tests in `ios/PranaVedaTests/ShopAdminTests.swift`.

#### My orders (KAN-54)

Signed in, the Profile screen has a **My orders** panel (`src/components/MyOrders.tsx`). It lists each order's number, date, items, total and status (Being prepared, Shipped or Refunded), with a tracking link once it's shipped and any partial refund. Once a return has been recorded and until its refund is sent, it says **Return received — refund on its way** (KAN-63; the same on the iPhone and Android apps, from `returnInProgress`). With no orders, it says so and offers the Shop tab.

- `GET /api/shop/orders` returns only the signed-in buyer's orders (`api/_lib/shopMyOrders.ts`). It never includes the address or email, and the store's own "needs attention" status shows to the buyer as Being prepared.
- **Guest orders** placed with the account's email are linked to the account the first time the list loads. An account only stores its email once Google or Apple has verified it, so the match is the same person. Letter case doesn't matter.
- **Deleting an account** keeps its orders for the store's records (tax and returns). The link to the account is removed and the orders are marked (`shop_orders.account_deleted_at`), so they never show again, even to a new account with the same email.

#### Admin orders page (KAN-52, KAN-53)

`/admin/orders` is for the people in `SHOP_ADMIN_EMAILS`. They reach it from the **Orders (admin)** row on their Profile screen (named as on the iPhone, KAN-65), which only admins see: the app asks `GET /api/shop/admin/me`, so the admin list never reaches the browser (KAN-58). The page has the app's look, with the PranaVeda logo and a **Back to PranaVeda** link, both leading home (KAN-60); the packing slip prints plain. It opens on all orders, with tabs for To ship, Needs attention, Returns to refund, Shipped and Refunded, and search by order number, email or name.

- **Mark shipped** records the carrier and tracking number. USPS, UPS and FedEx tracking numbers become links.
- **Print packing slip** prints the items and address, without prices.
- **Process return** records how many of each item came back. Items marked back in stock are added to stock; untick that for damaged items. A return can't exceed what's still out. For a refund admin it also shows **Refund $X for the items** with **Record return and refund** (goes straight to the refund's confirm step) or **Record return only** (see Returns below).
- **Low stock** lists what has three or fewer left.
- Each order keeps a history of who did what and when (`shop_order_events`).

**Refunds are made in Stripe's dashboard**, and PranaVeda follows along through the webhook:

- `charge.refunded`: a full refund marks the order Refunded. A partial refund records the amount and leaves the status as it was. Stripe sends the running total, so several partial refunds add up correctly.
- `charge.dispute.created`: marks the order Needs attention and alerts the store. Respond to the dispute in Stripe's dashboard.
- The store's dispute alert is emailed (see Emails below). The buyer's refund notice comes from Stripe's own refund receipt.

**Refunds from the admin page (KAN-59).** Admins on `SHOP_REFUND_ADMINS` can also refund from an order, so a return can be handled in one place (`api/_lib/shopRefunds.ts`). The money only ever goes back to the card or wallet the buyer paid with; the safeguards are against refunds that shouldn't happen:

| Refund | What happens |
|---|---|
| $75 or less | Sent straight away |
| Over $75, up to $150 | The other refund admin approves it on the page first; a request lasts 7 days |
| Over $150, or over $300 in a day for all admin-page refunds together (Pacific time, approved ones included) | Refused; make it in Stripe's dashboard |

- Orders from the last 90 days only, and never more than is left unrefunded, counting refunds already made or on their way.
- Making or approving a refund needs a sign-in from the last 15 minutes (the session's start, which a token refresh doesn't change); otherwise the page asks the admin to sign in again.
- A reason (returned, damaged, cancelled or goodwill) and a note on every refund. A returned-items refund needs a return recorded first, and can't be more than is owed for the returned items (see Returns below).
- Each refund attempt has an id from the browser, which is also Stripe's idempotency key, so pressing again after a timeout can't refund twice. The daily cap and approvals are decided inside one locked transaction, so two admins at once can't slip past it.
- Every refund and request alerts the admins by email (KAN-51), and the order's history records who, how much and why. The **Refunds** panel on the page shows today's total, requests waiting for approval, and the last 7 days' refunds, flagging any with no return recorded.
- Stripe's webhook still sets the order's refunded total. When it reports a refund already recorded from the admin page, it marks it confirmed instead of adding a second history entry.
- The limits are `REFUND_LIMITS` in `api/_lib/shopRefunds.ts`. Routes: `POST /api/shop/admin/orders/:number/refunds`, `POST /api/shop/admin/refunds/:id/approve` and `GET /api/shop/admin/refunds`, rate-limited (`RATE_LIMIT_REFUND`, 5 a minute and 50 a day by default) and same-site only.

**Returns (KAN-63).** A return and its refund are one job that nobody can lose track of (`api/_lib/shopReturns.ts`):

- **What's owed** for an order's returned items is worked out by the server, never stored: each returned item's price × how many came back, minus refunds with reason "returned" that are sent, on their way or waiting for approval (a request older than 7 days no longer counts), and never more than is left to refund on the order. So a refund made in Stripe's dashboard also settles it. The admin orders list and order carry it as `returnOwedCents` and `returnPendingCents`.
- **Returns to refund** (`GET /api/shop/admin/orders?status=to_refund`, a tab on the website and the iPhone app) lists orders with returned items still to refund or a refund for them waiting for approval. Any such order shows **Refund $X for returned items**, after a reload and for the other admin too. A refund waiting for approval also shows on its order, with **Approve $X** for the other refund admin and a "waiting" line for the one who asked (KAN-64; the same on the iPhone). A returned-items refund's note is just the items (notes from before KAN-64 that start "Returned: " show without the repeat).
- **The cap.** A "returned" refund can't be more than the returned items' value minus what's already covered (409 `over_returned`), checked again at approval, inside the same lock as the other limits. Once every item has come back, shipping can be refunded with them: the website's **Refund shipping too** tick box, unticked until the returns policy (KAN-55) decides. Every other limit is unchanged, including the other refund admin's approval over $75.
- **The buyer** sees "Return received — refund on its way" in My orders until the refund is sent. There's no email for it yet; Stripe's refund receipt follows the refund.

#### Emails (KAN-51)

Kept free for now, so it adds no paid service:

- **Buyers** get **Stripe's own receipts** for payments and refunds. Turn them on in Stripe → Settings → Customer emails (in the sandbox and in live mode). Signed-in buyers also see tracking under You → My orders.
- **The store** gets email alerts through **Cloudflare Email Sending** (`api/_lib/shopEmail.ts`), sent from `orders@pranaveda.app` with replies to info@. The alerts cover each new order (number, buyer, items, totals, address and a link to `/admin/orders`), paid orders whose stock had run out, disputes, and refund requests and refunds from the admin page. Each has HTML and a text version, with names and addresses always shown as text.
- On Cloudflare's free plan, Email Sending delivers only to **verified destination addresses** (Email Routing → Destination addresses), which is why it's used for store alerts only. Emailing customers (shipping emails, for example) needs Cloudflare's Workers Paid plan; the same code would then send to them.
- Sending never holds up or undoes an order. A failed send is retried twice (after half a second, then two seconds) and then logged. A repeated Stripe event makes no new order, so it sends no new alert.
- DNS: pranaveda.app is onboarded in Email Sending, with its records on the `cf-bounce` subdomain, so info@ forwarding is unaffected. DMARC is `p=none`, with reports to info@pranaveda.app.

#### Trying it locally with Stripe test mode

1. Put the test key in `.env` as `STRIPE_SECRET_KEY` and sign in to the Stripe CLI with `stripe login`. The login expires every so often; when it has, `stripe listen` stops with a 401 error and needs `stripe login` again.
2. Forward the events the shop handles to the local server, and keep it running:

   ```bash
   stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.expired,charge.refunded,charge.dispute.created --forward-to localhost:3000/api/shop/stripe-webhook
   ```

3. Start the app on port 3000 with the signing secret from `stripe listen --print-secret` as `STRIPE_WEBHOOK_SECRET`. Port 3000 matters because Google sign-in only allows that origin locally.
4. Pay with Stripe's test card `4242 4242 4242 4242`, any future date and any CVC. Refund it in Stripe's dashboard (test mode) to see the order follow.

For the live site, set up a webhook endpoint in Stripe's dashboard at `https://pranaveda.app/api/shop/stripe-webhook` with the same five events, and put its signing secret in Vercel.

#### Database

| What | Table |
|---|---|
| Each import of the workbook, with its warnings | `shop_imports` |
| Categories, products, options (price, stock on hand, stock held) and photos | `shop_categories`, `shop_products`, `shop_variants`, `shop_product_images` |
| A signed-in shopper's saved cart | `shop_carts` |
| Checkouts and the stock they hold, until paid or expired | `shop_checkouts` |
| Orders: buyer's email, the account they belong to (if any), shipping name and address, totals, shipping and refunds; and what was bought, at the price paid, with how many came back | `shop_orders`, `shop_order_items` |
| Stripe events already handled | `shop_stripe_events` |
| Each order's history | `shop_order_events` |
| Refunds and refund requests made from the admin page, with who, why and Stripe's refund id | `shop_refunds` |

When a migration adds columns that new code reads, **migrate production before merging**. Otherwise the live site breaks between the deploy and the migration.

### Where data is stored

Signed out, or with accounts switched off, everything is kept in the browser on the user's device and the server stores nothing.

| What | Browser storage key |
|---|---|
| Wellness profile Amrita has built | `pranaveda_profile` |
| Current conversation, and the end of the previous one | `pranaveda_chat`, `pranaveda_chat_ts`, `pranaveda_last_session` |
| Practice log | `pranaveda_practice_log` |
| Saved (bookmarked) rituals | `pranaveda_practices` |
| Calendar connections (including the private link) | `pranaveda_calendar_connections` |
| Notification preference and last notification | `pranaveda_nudge_notifications`, `pranaveda_nudge_notified` |
| Google Health daily readings (up to 90 days) | `pranaveda_health_days` |
| Remembered Bluetooth device name | `pranaveda_hr_device` |
| Location on/off and saved spots | `pranaveda_location_enabled`, `pranaveda_places` |
| Google access tokens (this tab only, about an hour) | `pranaveda_google_token`, `pranaveda_google_health_token` |

Disconnecting Google Health also clears its saved readings.

Signed in, the browser also keeps a few markers so sync can hand the device back on sign-out: `pranaveda_signed_in`, `pranaveda_profile_owner`, `pranaveda_profile_offer_declined`, `pranaveda_profile_before_signin`, and `pranaveda_practice_owner`, `pranaveda_practice_own_ids`, `pranaveda_practice_synced_ids`, `pranaveda_practice_cursor`, and `pranaveda_saved_owner`, `pranaveda_saved_own_ids`, `pranaveda_saved_synced_ids`, `pranaveda_saved_removed_ids`, and `pranaveda_connections_owner`, `pranaveda_connections_version`, `pranaveda_connections_synced`, `pranaveda_connections_own`.

Signed in, the server (Neon Postgres) also stores:

| What | Table |
|---|---|
| Account: email, display name, timezone | `users` |
| Sign-in methods (Google, Apple) | `identities` |
| Sign-ins with coarse device type | `sessions` |
| Session tokens, stored hashed | `refresh_tokens` |
| Wellness profile | `wellness_profiles` |
| Practice history, including heart readings and ritual snapshots | `practice_log_entries` |
| Saved rituals, and markers for removed ones (no ritual content) | `saved_rituals` |
| Saved places and the private calendar link, only if the user turns that on; encrypted | `account_connections` |
| Browsers with push nudges on (push service address and keys) | `push_subscriptions` |
| For push nudges: busy start/end times for today and tomorrow, whether calendars could be read, when PranaVeda was last on screen, the last nudge | `push_nudge_state` |
| Linked Alexa account (Amazon's ID for the person) and whether Alexa notifications are allowed | `alexa_links` |
| Alexa notifications choice, by Amazon's ID for the person, until the skill knows whose it is | `alexa_notification_choices` |
| Single-use Alexa linking codes, stored hashed, for 5 minutes | `oauth_codes` |
| Saved shop cart (see [Shop](#shop-kan-38)) | `shop_carts` |

Everything is removed when the account is deleted, except shop orders: the store keeps them for its records (shipping, refunds, tax), no longer linked to the account (`shop_orders.user_id` is cleared and `account_deleted_at` set, so they're never linked to an account again; see [My orders](#my-orders-kan-54)).

### Setup for the Google connectors

1. In Google Cloud Console, create an OAuth client of type "Web application".
2. Add your site origins under "Authorized JavaScript origins", including `http://localhost:3000` for local work.
3. Enable the **Google Calendar API** on the same project (APIs & Services → Library). Without it, sign-in succeeds but Google refuses the busy-times request, and the page says the API is not enabled.
4. For Google Health, enable the Google Health API on the same project.
5. Set `VITE_GOOGLE_CLIENT_ID` to the client ID (see `.env.example`).

When Google refuses the busy-times request, the calendar row says why: lapsed access offers **Reconnect**; the Calendar API not enabled, the free/busy permission left unticked, or Google limiting requests each get their own message (`googleRefusal` in `src/hooks/useExternalCalendar.ts`). Reconnect shows Google's account chooser each time, because the busy-times permission does not tell the page which account was used.

Without the client ID, both Google options show "Not set up yet for this site". The private calendar link and the Bluetooth device work without it.

### Verification status

`npm test` covers sign-in, sessions, account deletion, profile and practice-log sync, the catalog, and the signed-in chat (with a scripted stand-in for Claude), against a real database when one is configured.

Tested in a browser with simulated data:

- Thumbnail-row arrows in the product pop-up (22 December 2026, KAN-80): Chromium at 1280×900 and as an iPhone 13, Rust Pyramid with 8 photos. Only the right arrow showed at first; one tap scrolled the row, the left arrow appeared and the right one hid at the end.
- Shop Library with the `preview` column (22 December 2026, KAN-79): the live sheet's .xlsx export, with `preview` as column C and the `main` header added, passed the import's parse step (40 products, 117 variants, 273 photos, no errors).
- The Shop tab's grid, product pop-up and photo viewer (21 December 2026, KAN-77): Chromium at 1280×900 and as an iPhone 13, against the local dev server with `/api/shop` answered from the 20 December Shop Library export and real photos from `media.pranaveda.app`. Tiles lined up in even rows; the Rust Pyramid opened in the pop-up and its link became `/shop?product=rust-pyramid-block-style-yoga-bag`; the large photo opened the viewer ("1 of 8"); Esc closed the viewer, then the product, and the link went back to `/shop`; `/shop?product=daily-ayur-kit` opened the Daily Ayur Kit. On the phone the [X] stayed in place while the description scrolled.
- Practice logging, calendar, and streak.
- The private calendar link reader (recurring events, time zones, deleted and moved occurrences, blocked addresses) and the connect flow.
- The in-app nudge appearing when free and disappearing when busy.
- Browser notification rules and one end-to-end notification, using a stand-in for the real notification.
- Push nudges: the rules in the user's time zone (`tests/pushRules.test.ts`), and subscribing, uploads, the 15-minute check, one nudge per opening and removal of gone browsers against the dev database with a stand-in push service (`tests/push.integration.test.ts`).
- The Bluetooth and Google Health flows, session heart-rate saving, the Trends card, and the summary sent to Amrita, using a simulated strap and simulated Google Health responses.
- Location: place matching, saving spots, the place-aware suggestion, and the chat request carrying only the kind of place, using a simulated position.

Tested against the real thing:

- The ritual details staying still while they scroll (30 December 2026, KAN-91), in test builds that logged the sheet's position. On an Android emulator (Android 17, 1080×2400), the old sheet was thrown up to 279 pixels past its place at the end of the list and kept bouncing about three times a second with nobody touching it. Now the list keeps its own scroll and the sheet is full height: flings and slow drags at both ends moved nothing, then or in the next 5 seconds, with 1, 6 and 12 poses, at the largest text size, and with animations off. Opening from the calendar, the chat card and a saved ritual, the bookmark, Begin Guided Practice and Begin Breathwork worked, and so did closing with back and by dragging or tapping the handle. Pulling the list down no longer closes the sheet on Android. The iPhone's sheet (iPhone 17 simulator, iOS 27.0) and the website's page (Chromium at 375×812) already stayed still, and weren't changed. Not yet tried on a real Android phone.
- Shop browsing in the iPhone and Android apps (24 December 2026, KAN-82), with the live site's products: an iPhone 17 simulator (iOS 27.0), an iPhone 16 Pro Max (iOS 27.3) and an Android emulator (Android 17). Test builds asked for the website's product list, because the shop is hidden in the apps while it only takes reservations. Even tiles, swiping through every photo, colors changing the photo, the photo viewer and the photo order of the Earth and Rust Pyramid bags passed on all three, except that swiping did nothing in Android's photo viewer. With the fix (KAN-86), checked again on the emulator: swiping reached all 5 backpack photos and back, pinching zoomed, letting go returned the photo to normal size, swiping still worked after that, and the close button and back closed the viewer. Not tried on a real Android phone.
- Google sign-in with a real client ID, locally: account, session and timezone recorded, and the session restored on a later visit.
- Amrita with the live model, signed in and signed out: profile updates saved to the account, and returned to the device for a guest.
- Push nudges in production (9 November 2026): the Cloudflare cron's check sent a real nudge through Google's push service to Chrome on a Mac, and it appeared on screen. It only appeared once Chrome was allowed to notify in macOS System Settings → Notifications.
- Alexa account linking in production (9 November 2026): linked from the Alexa app with Google sign-in. Opening the skill then said "Good afternoon, Hetan.", the reflection, "Your calendar is open for the rest of today." and "You last practised on Friday."
- Google Calendar in production (9 November 2026), with the real client ID: connected and read busy times once the Google Calendar API was enabled; after about an hour the row said access had lapsed and the free-time line was hidden; **Reconnect** (after Google's account chooser) restored both.
- Amrita with the live model and a real calendar (9 November 2026): asked "I have a little time, what should I practise?" with about 30 minutes before an event, she gave a 22-minute wind-down, said it ends "well before your 9:15 commitment", and did not guess what the event was.
- Free-time reminders on real phones (10 November 2026, KAN-23): the iPhone's 7:00 AM reminder waited for a 7–8 AM test meeting and arrived after it ended. On the Pixel 7a, tapping a reminder opened Ask Amrita. On the iPhone, the first tap crashed the app (see "iPhone tap" above); after the fix, test reminders opened Ask Amrita both with the app in the background and after it had been closed, with no crash.
- An Alexa notification in production (9 November 2026): the 15-minute check sent the message alert, the log read `[push] nudge: web ok; alexa ok`, and the Echo Dot lit up with one new message from Amrita. Amazon had refused earlier checks (`401 invalid_client`) until the skill's messaging credentials in Vercel were used exactly as Amazon lists them (they are now trimmed).
- Siri AI on a real iPhone (10 November 2026, KAN-21; iPhone 16 Pro Max on the iOS 27.3 beta, build from Xcode 27.3 beta): the new Siri handled all four requests as expected. "How's my practice streak in PranaVeda?" gave the summary; "Start my <saved ritual> in PranaVeda" began the practice; "Ask Amrita in PranaVeda what I should eat for dinner" opened the chat with the question asked; "Help me wind down for bed with PranaVeda" followed the wind-down skill.
- The Library with the new Siri (10 November 2026, KAN-21; same iPhone and builds): "Show me Child's Pose in PranaVeda" opened the pose's page, "Play Warrior Flow in PranaVeda" and "Play a yin video in PranaVeda" played a flow full screen, and the Library's own pages and flows worked as before. At first a flow opened by Siri started playing on its own only one time in three; after the player was made to ask again until the video starts, it played every time.
- What's on screen, with the new Siri (10 November 2026, KAN-21; same iPhone and builds), without naming the item: "Start this one" on an open saved ritual began its guided practice; "What is this pose good for?" on a pose's page answered about that pose; "Play this flow" on a pose page played the flow listed there; "Show me the second pose" on the Library's main page opened the second pose.
- Scripted Siri checks on the iPhone (10 November 2026, KAN-21; `ios/PranaVedaSiriEvaluations`): all 9 requests in 5 groups passed, with the wind-down skill loaded for both of its requests. They found a real bug: Siri saw only the first 20 flows, so "Yin Dragon with Puppy" played "Integrated 2 – Dragon & Garland"; it plays the right flow now. "Play a yin video" gets a question back ("Which of these would you like to play?") rather than a yin flow, which the suite accepts.

Not yet tested against the real thing:

- The Google Health connector with a real client ID. Its field names and filters come from Google's documentation, not a live call.
- Sign in with Apple (needs an Apple Developer account).
- A real Bluetooth heart-rate device.
- Location with a real device position and the browser's real permission prompt.
- Amrita's replies using wearable and location context with the live model (calendar context is confirmed above).
