import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Accounts are additive: the app works signed out, and nothing here is read
// for a request that carries no credentials.

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email'),
  displayName: text('display_name'),
  // IANA zone (e.g. "America/Los_Angeles"). The server has no other way to
  // know the user's evening or quiet hours.
  timezone: text('timezone'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  deletedAt: timestamptz('deleted_at'),
});

// One row per sign-in method. A table rather than columns on users, so
// another provider is a row, not a migration.
export const identities = pgTable(
  'identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider', { enum: ['apple', 'google'] }).notNull(),
    subject: text('subject').notNull(), // the provider's stable `sub`
    email: text('email'),
    // Apple "Hide My Email" addresses never match another provider's email.
    emailIsRelay: boolean('email_is_relay').notNull().default(false),
    // Kept only so Apple's tokens can be revoked when the account is deleted.
    appleRefreshTokenEnc: text('apple_refresh_token_enc'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('identities_provider_subject_key').on(t.provider, t.subject),
    index('identities_user_id_idx').on(t.userId),
    index('identities_email_idx').on(t.email),
  ]
);

// Refresh tokens are opaque and stored hashed. Rotation keeps a family: a
// retry inside the grace window gets the same successor; later reuse revokes
// the whole family.
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    client: text('client', { enum: ['web', 'ios', 'android', 'alexa'] }).notNull(),
    aud: text('aud').notNull(),
    scope: text('scope').notNull().default(''),
    expiresAt: timestamptz('expires_at').notNull(),
    rotatedAt: timestamptz('rotated_at'),
    successorEnc: text('successor_enc'), // cleared once the grace window ends
    revokedAt: timestamptz('revoked_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('refresh_tokens_token_hash_key').on(t.tokenHash),
    index('refresh_tokens_family_id_idx').on(t.familyId),
    index('refresh_tokens_user_id_idx').on(t.userId),
  ]
);

// Single-use, short-lived codes: the Android Sign in with Apple hand-off now,
// Alexa account linking later.
export const oauthCodes = pgTable(
  'oauth_codes',
  {
    codeHash: text('code_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    redirectUri: text('redirect_uri'),
    codeChallenge: text('code_challenge'),
    scope: text('scope').notNull().default(''),
    expiresAt: timestamptz('expires_at').notNull(),
    usedAt: timestamptz('used_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('oauth_codes_expires_at_idx').on(t.expiresAt)]
);

// One row per sign-in (a refresh-token family): which kind of device it is.
// Coarse on purpose — enough for a "signed-in devices" list and for knowing
// which platforms people use, with nothing that fingerprints a device.
export const sessions = pgTable(
  'sessions',
  {
    familyId: uuid('family_id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    client: text('client', { enum: ['web', 'ios', 'android', 'alexa'] }).notNull(),
    deviceClass: text('device_class', { enum: ['desktop', 'phone', 'tablet', 'speaker'] }),
    os: text('os'),
    osVersion: text('os_version'), // major version only
    browser: text('browser'), // web only
    deviceModel: text('device_model'), // native only
    appVersion: text('app_version'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)]
);

// The wellness profile Amrita builds up, for signed-in users. Stored whole, as
// the same JSON the app keeps on the device, because Amrita's profile tool
// adds to its shape over time. `version` goes up by one on every write, so two
// writers cannot silently overwrite each other.
export const wellnessProfiles = pgTable('wellness_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  data: jsonb('data').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

// Saved places and the website's calendar link, kept on the account only
// once the user turns that on (api/_lib/connections.ts). `data` is sealed
// JSON (AES-256-GCM under CONNECTIONS_ENC_KEY): a calendar link works like a
// password, and places are where someone lives and works.
export const accountConnections = pgTable('account_connections', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  data: text('data').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

// Push nudges (api/push.ts). One row per browser that turned them on; a
// signed-in user can have several. The endpoint is the push service's address
// for that browser, and the keys encrypt what is sent to it.
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('push_subscriptions_user_id_idx').on(t.userId)]
);

// Push nudges for the apps (KAN-31): one row per phone that registered. The
// token is the phone's address at APNs (iOS) or FCM (Android); `environment`
// is APNs's sandbox or live service, by how the app was signed.
export const appPushTokens = pgTable(
  'app_push_tokens',
  {
    token: text('token').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    environment: text('environment').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('app_push_tokens_user_id_idx').on(t.userId)]
);

// Usage counts (KAN-32, api/usage.ts): counts, never content, and never the
// account. An install id made on the device (a reinstall makes a new one),
// the platform and app version, and for each event its name, time and
// whether someone was signed in. Removed after 13 months.
export const usageEvents = pgTable(
  'usage_events',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    installId: uuid('install_id').notNull(),
    platform: text('platform', { enum: ['web', 'ios', 'android'] }).notNull(),
    appVersion: text('app_version').notNull(),
    name: text('name').notNull(),
    signedIn: boolean('signed_in').notNull(),
    occurredAt: timestamptz('occurred_at').notNull(),
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
  },
  (t) => [index('usage_events_occurred_at_idx').on(t.occurredAt)]
);

// What the push check needs to know about a user between visits: busy times
// only (start and end, never what an event is), whether those were complete,
// when PranaVeda was last on screen, and the last nudge sent.
export const pushNudgeState = pgTable('push_nudge_state', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  busy: jsonb('busy').$type<[number, number][]>(),
  // False when a connected calendar could not be read: then no nudge at all.
  trusted: boolean('trusted').notNull().default(false),
  // A Google calendar is connected, which the server cannot read itself.
  google: boolean('google').notNull().default(false),
  uploadedAt: timestamptz('uploaded_at'),
  coveredUntil: timestamptz('covered_until'),
  seenAt: timestamptz('seen_at'),
  lastSlotKey: text('last_slot_key'),
  lastNotifiedAt: timestamptz('last_notified_at'),
});

// The Alexa account behind a linked skill, so the 15-minute check can send
// that person an Alexa notification. `alexaUserId` arrives with every request
// from the skill; `notifications` follows what the person allowed in the
// Alexa app (Amazon tells the skill when it changes).
export const alexaLinks = pgTable(
  'alexa_links',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    alexaUserId: text('alexa_user_id').notNull(),
    notifications: boolean('notifications').notNull().default(false),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('alexa_links_alexa_user_id_key').on(t.alexaUserId)]
);

// What a person chose for Alexa notifications in the Alexa app, by Amazon's ID
// for them. Amazon can say so before the skill knows whose Alexa it is (the
// events come out of order, up to an hour late), so the choice is kept here
// and applied to `alexa_links` once it does.
export const alexaNotificationChoices = pgTable('alexa_notification_choices', {
  alexaUserId: text('alexa_user_id').primaryKey(),
  notifications: boolean('notifications').notNull(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

// Finished practices, for signed-in users. Append-only: an entry is never
// changed or removed (except with the account), and its id is made on the
// device, so uploading the same entry twice is harmless. `seq` is the order
// entries reached the server — devices ask for "everything after seq N".
export const practiceLogEntries = pgTable(
  'practice_log_entries',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryId: text('entry_id').notNull(),
    completedAt: timestamptz('completed_at').notNull(),
    localDate: text('local_date').notNull(), // YYYY-MM-DD in the user's own timezone
    kind: text('kind', { enum: ['ritual', 'breathwork'] }).notNull(),
    data: jsonb('data').notNull(), // the whole entry, as the device keeps it
    receivedAt: timestamptz('received_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('practice_log_entries_user_entry_key').on(t.userId, t.entryId),
    index('practice_log_entries_user_seq_idx').on(t.userId, t.seq),
  ]
);

// Rituals a signed-in user bookmarked, from any device. Unlike the practice
// log they can be removed: a removal keeps the row as a marker (removed_at
// set, data cleared), so a device that uploads the same ritual late cannot
// bring it back.
export const savedRituals = pgTable(
  'saved_rituals',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ritualId: text('ritual_id').notNull(),
    data: jsonb('data'), // the saved ritual, as the device keeps it; null once removed
    savedAt: timestamptz('saved_at').notNull().defaultNow(),
    removedAt: timestamptz('removed_at'),
  },
  (t) => [uniqueIndex('saved_rituals_user_ritual_key').on(t.userId, t.ritualId)]
);

// Request counts for rate limiting (api/_lib/rateLimit.ts): one row per caller
// (a user, or a guest's network address) per route and time window. Rows are
// deleted once their window has passed, so nothing here is kept for long.
export const rateLimitCounts = pgTable(
  'rate_limit_counts',
  {
    caller: text('caller').notNull(), // "user:<id>" or "ip:<address>"
    bucket: text('bucket').notNull(), // route and window, e.g. "chat:minute:29384756"
    count: integer('count').notNull(),
    expiresAt: timestamptz('expires_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.caller, t.bucket] }), index('rate_limit_counts_expires_idx').on(t.expiresAt)]
);

// ---------------------------------------------------------------------------
// Food library. Reference data, not user data: the "PranaVeda – Food Library"
// Google Sheet is where it is edited, and these tables are a copy of it that
// `npm run food:import` replaces whole (db/food/). Never edit these rows in the
// database: the next import overwrites them.
// ---------------------------------------------------------------------------

export const RECIPE_STATUSES = ['sattvik', 'adapted', 'check', 'not_sattvik', 'not_for_home_use'] as const;
export const HOW_TAKEN = ['drink', 'eat', 'chew', 'lick'] as const;
export const POTENCIES = ['warming', 'cooling'] as const;
export const DVIDAL = ['pulse_with_curd', 'pulse_with_milk'] as const;
export const FOOD_GROUPS = [
  'animal', 'dairy', 'fermented', 'fruit', 'grain', 'herb', 'meat', 'nut', 'oil',
  'other', 'pulse', 'salt', 'seed', 'spice', 'sweetener', 'unknown', 'vegetable', 'water',
] as const;
export const KITCHEN = ['yes', 'no', 'unknown'] as const;
export const INGREDIENT_SATTVIK = ['ok', 'excluded', 'to_confirm', 'unsafe'] as const;
export const EXCLUSION_STATUSES = [
  'excluded', 'unsafe', 'combination_rule', 'allowed_by_exception', 'allowed_in_small_amounts',
] as const;
export const SUBSTITUTION_ROLES = ['primary', 'classical', 'jain_adaptation'] as const;

// One row per import, so it is always clear which copy of the sheet is live.
export const foodImports = pgTable('food_imports', {
  id: serial('id').primaryKey(),
  importedAt: timestamptz('imported_at').notNull().defaultNow(),
  fileName: text('file_name').notNull(),
  fileSha256: text('file_sha256').notNull(),
  counts: jsonb('counts').notNull(), // rows per table
  warnings: jsonb('warnings').notNull(), // what the import noticed but let through
});

export const foodSources = pgTable('food_sources', {
  id: text('id').primaryKey(), // F1, F2…
  title: text('title').notNull(),
  author: text('author'),
  edition: text('edition'),
  rights: text('rights'),
  role: text('role'),
});

// Every recipe in the compendium, kept and removed alike, so a code can never
// be reused. Removed recipes keep only their names, status, reason and page.
// A recipe dropped from the sheet is retired, not deleted: a user may have
// saved it.
export const foodRecipes = pgTable(
  'food_recipes',
  {
    code: text('code').primaryKey(), // FC04.01: compendium chapter and number
    status: text('status', { enum: RECIPE_STATUSES }).notNull(),
    statusReason: text('status_reason'),
    englishName: text('english_name').notNull(),
    englishNameDrafted: boolean('english_name_drafted').notNull().default(true), // AI-drafted, not yet reviewed
    sanskritName: text('sanskrit_name').notNull(),
    dishType: text('dish_type'),
    howTaken: text('how_taken', { enum: HOW_TAKEN }),
    kitchenReady: boolean('kitchen_ready'),
    potency: text('potency', { enum: POTENCIES }),
    // As the source lists them; the Sanskrit list does not line up one-to-one
    // with the English one, so the per-ingredient links come from the English.
    ingredientsSanskrit: text('ingredients_sanskrit'),
    classicalProperties: text('classical_properties'),
    // Reference only. Never shown in the app or sent to a client: they read as
    // health claims.
    classicalIndications: text('classical_indications'),
    contraindications: text('contraindications'),
    classicalReference: text('classical_reference'),
    sourceId: text('source_id').references(() => foodSources.id),
    sourcePage: integer('source_page'),
    preparationNote: text('preparation_note'),
    dvidal: text('dvidal', { enum: DVIDAL }),
    fermentedBatter: boolean('fermented_batter').notNull().default(false),
    // The only recipes the app may draw from (still subject to review).
    appCandidate: boolean('app_candidate').notNull().default(false),
    retiredAt: timestamptz('retired_at'),
  },
  (t) => [index('food_recipes_app_idx').on(t.code).where(sql`${t.appCandidate} and ${t.retiredAt} is null`)]
);

// The glossary: every ingredient once, under its natural English name.
export const foodIngredients = pgTable(
  'food_ingredients',
  {
    name: text('name').primaryKey(),
    botanicalName: text('botanical_name'),
    foodGroup: text('food_group', { enum: FOOD_GROUPS }).notNull(),
    kitchen: text('kitchen', { enum: KITCHEN }).notNull(), // can a home cook buy it?
    sattvik: text('sattvik', { enum: INGREDIENT_SATTVIK }).notNull(),
    note: text('note'),
  },
  (t) => [uniqueIndex('food_ingredients_name_lower_key').on(sql`lower(${t.name})`)]
);

// The Sanskrit (and other) spellings an ingredient goes by in the sources.
export const foodIngredientNames = pgTable(
  'food_ingredient_names',
  {
    ingredient: text('ingredient')
      .notNull()
      .references(() => foodIngredients.name, { onDelete: 'cascade', onUpdate: 'cascade' }),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.ingredient, t.name] }), index('food_ingredient_names_lower_idx').on(sql`lower(${t.name})`)]
);

export const foodRecipeIngredients = pgTable(
  'food_recipe_ingredients',
  {
    recipeCode: text('recipe_code')
      .notNull()
      .references(() => foodRecipes.code, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    ingredient: text('ingredient')
      .notNull()
      .references(() => foodIngredients.name, { onUpdate: 'cascade' }),
    // The classical ingredient is honey; the recipe uses a honey swap instead
    // (food_substitutions for the Honey exclusion).
    honeySwapped: boolean('honey_swapped').notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.recipeCode, t.position] }),
    index('food_recipe_ingredients_ingredient_idx').on(t.ingredient),
  ]
);

// The sattvik rule. Shared with the practice library, which keeps its own copy
// of the same list today.
export const exclusions = pgTable('exclusions', {
  id: text('id').primaryKey(), // slug of the item, e.g. "honey"
  item: text('item').notNull(),
  status: text('status', { enum: EXCLUSION_STATUSES }).notNull(),
  notes: text('notes'), // a combination rule's whole wording lives here
  appliesTo: text('applies_to'),
  // Phrases where a term means something else and is not food, e.g. "lift your
  // spirits" for Alcohol; the food check ignores a term inside one of these.
  notWhen: text('not_when').array().notNull().default(sql`'{}'::text[]`),
});

// The words that trigger an exclusion, in English, Hindi or Sanskrit.
export const exclusionTerms = pgTable(
  'exclusion_terms',
  {
    exclusionId: text('exclusion_id')
      .notNull()
      .references(() => exclusions.id, { onDelete: 'cascade' }),
    term: text('term').notNull(),
  },
  (t) => [primaryKey({ columns: [t.exclusionId, t.term] })]
);

export const foodSubstitutions = pgTable('food_substitutions', {
  position: integer('position').primaryKey(), // order in the sheet
  replaces: text('replaces').notNull(),
  exclusionId: text('exclusion_id').references(() => exclusions.id),
  swap: text('swap').notNull(),
  basis: text('basis'),
  ayurvedicQuality: text('ayurvedic_quality'), // still to be reviewed
  howToUse: text('how_to_use'),
  role: text('role', { enum: SUBSTITUTION_ROLES }),
});

// ---------------------------------------------------------------------------
// Practice library. Reference data, like the food library: the "PranaVeda –
// Practice Library" Google Sheet is where it is edited, and these tables are a
// copy of it that `npm run practice:import` replaces whole (db/practice/).
// Never edit these rows in the database: the next import overwrites them.
// ---------------------------------------------------------------------------

export const PRACTICE_TYPES = ['asana', 'pranayama'] as const;
export const WHERE_SHOWN = ['right_now', 'explore_only', 'hidden'] as const;
export const MIN_EXPERIENCE = ['any', 'experienced'] as const;
export const INTENSITIES = ['gentle', 'moderate', 'strong'] as const;
export const DOSHA_EFFECTS = ['balances', 'neutral', 'aggravates'] as const;
export const PRACTICE_EFFECTS = [
  'grounding', 'calming', 'energizing', 'warming', 'cooling', 'balancing', 'digestive', 'focusing', 'restorative',
] as const;
export const SETTINGS = ['floor', 'standing', 'chair', 'lying'] as const;
export const BEST_TIMES = ['morning', 'midday', 'evening', 'any', 'after_meals'] as const;
export const WEATHER = ['hot', 'cold', 'any'] as const;
export const REVIEW_STATUSES = ['draft', 'reviewed', 'approved'] as const;
export const RULE_KINDS = ['guardrail', 'hint'] as const;
export const SOURCE_LEVELS = ['Beginner', 'Intermediate', 'Advanced'] as const;
export const PRACTICE_BASIS = ['AI-drafted', 'app_catalog', 'cited'] as const;
export const CONDITION_LEVELS = ['avoid', 'caution'] as const;
export const SOURCE_STATUSES = ['approved', 'proposed'] as const;

const textArray = (name: string) => text(name).array().notNull().default(sql`'{}'::text[]`);

export const practiceImports = pgTable('practice_imports', {
  id: serial('id').primaryKey(),
  importedAt: timestamptz('imported_at').notNull().defaultNow(),
  fileName: text('file_name').notNull(),
  fileSha256: text('file_sha256').notNull(),
  counts: jsonb('counts').notNull(),
  warnings: jsonb('warnings').notNull(),
});

export const practiceSources = pgTable('practice_sources', {
  id: text('id').primaryKey(), // S1, S2…
  title: text('title').notNull(),
  author: text('author'),
  role: text('role'),
  edition: text('edition'),
  rights: text('rights'),
  status: text('status', { enum: SOURCE_STATUSES }).notNull(),
  notes: text('notes'),
});

// The health conditions a practice can be avoided or adapted for. Shared:
// the wellness profile's conditions should come to use the same codes.
export const conditions = pgTable('conditions', {
  code: text('code').primaryKey(), // knee_injury
  label: text('label').notNull(),
  userWords: textArray('user_words'), // how people say it: "bad knee"
  sourcePhrases: text('source_phrases'),
});

// The states a session can serve: N1 Ground … N6 Wind down.
export const needs = pgTable('needs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  typicalSignals: text('typical_signals'),
  effectsThatServe: textArray('effects_that_serve'),
  doshaFocus: text('dosha_focus'),
  avoidEffects: text('avoid_effects'),
  whyTemplate: text('why_template'),
});

// One row per pose (P01…) or breath practice (B01…). A practice dropped from
// the sheet is retired, not deleted: a user may have it in a saved ritual.
export const practices = pgTable(
  'practices',
  {
    id: text('id').primaryKey(),
    appId: text('app_id'), // the app's catalog id, e.g. downward_dog
    type: text('type', { enum: PRACTICE_TYPES }).notNull(),
    nameSanskrit: text('name_sanskrit').notNull(),
    nameEnglish: text('name_english').notNull(),
    sourceLevel: text('source_level', { enum: SOURCE_LEVELS }),
    sourceBodyArea: text('source_body_area'),
    // Blank until the practice is tagged; the engine skips untagged rows.
    whereShown: text('where_shown', { enum: WHERE_SHOWN }),
    mergedInto: text('merged_into'),
    minExperience: text('min_experience', { enum: MIN_EXPERIENCE }),
    intensity: text('intensity', { enum: INTENSITIES }),
    settings: textArray('settings'),
    settingNote: text('setting_note'),
    durationMin: real('duration_min'),
    effects: textArray('effects'),
    vata: text('vata', { enum: DOSHA_EFFECTS }),
    pitta: text('pitta', { enum: DOSHA_EFFECTS }),
    kapha: text('kapha', { enum: DOSHA_EFFECTS }),
    // How the practice suits each dosha, in words (Amrita quotes these).
    doshaVata: text('dosha_vata'),
    doshaPitta: text('dosha_pitta'),
    doshaKapha: text('dosha_kapha'),
    bestTimes: textArray('best_times'), // in order: the first is preferred
    timingNote: text('timing_note'),
    bestWeather: textArray('best_weather'),
    counterPoseId: text('counter_pose_id'),
    avoidNotes: text('avoid_notes'),
    avoidWeather: textArray('avoid_weather'),
    avoidAfterMeal: boolean('avoid_after_meal').notNull().default(false),
    plainBenefit: text('plain_benefit'),
    image: text('image'), // file name under public/poses/
    cues: textArray('cues'),
    commonMistakes: textArray('common_mistakes'),
    modifications: text('modifications'),
    breathDescription: text('breath_description'),
    inhaleSec: integer('inhale_sec'),
    holdInSec: integer('hold_in_sec'),
    exhaleSec: integer('exhale_sec'),
    holdOutSec: integer('hold_out_sec'),
    cycles: integer('cycles'),
    ayurvedicNote: text('ayurvedic_note'),
    sourceCaution: text('source_caution'),
    dataFlag: text('data_flag'),
    basis: text('basis', { enum: PRACTICE_BASIS }),
    status: text('status', { enum: REVIEW_STATUSES }),
    reviewedBy: text('reviewed_by'),
    reviewedOn: date('reviewed_on'),
    iyengarRef: text('iyengar_ref'),
    classicalRef: text('classical_ref'),
    classicalSourceId: text('classical_source_id').references(() => practiceSources.id),
    retiredAt: timestamptz('retired_at'),
  },
  (t) => [uniqueIndex('practices_app_id_key').on(t.appId)]
);

// avoid: a user with the condition never gets the practice (guardrail G1).
// caution: they get it, with its avoid_notes (G13).
export const practiceConditions = pgTable(
  'practice_conditions',
  {
    practiceId: text('practice_id')
      .notNull()
      .references(() => practices.id, { onDelete: 'cascade' }),
    conditionCode: text('condition_code')
      .notNull()
      .references(() => conditions.code, { onUpdate: 'cascade' }),
    level: text('level', { enum: CONDITION_LEVELS }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.practiceId, t.conditionCode] }),
    index('practice_conditions_condition_idx').on(t.conditionCode),
  ]
);

export const practiceNeeds = pgTable(
  'practice_needs',
  {
    practiceId: text('practice_id')
      .notNull()
      .references(() => practices.id, { onDelete: 'cascade' }),
    needId: text('need_id')
      .notNull()
      .references(() => needs.id),
  },
  (t) => [primaryKey({ columns: [t.practiceId, t.needId] }), index('practice_needs_need_idx').on(t.needId)]
);

export const practicePrinciples = pgTable('practice_principles', {
  id: text('id').primaryKey(), // PR1…
  statement: text('statement').notNull(),
  concept: text('concept'),
  reference: text('reference'),
  basis: text('basis'),
  status: text('status', { enum: REVIEW_STATUSES }).notNull(),
  reviewedBy: text('reviewed_by'),
  reviewedOn: date('reviewed_on'),
});

export const practicePrincipleSources = pgTable(
  'practice_principle_sources',
  {
    principleId: text('principle_id')
      .notNull()
      .references(() => practicePrinciples.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => practiceSources.id),
  },
  (t) => [primaryKey({ columns: [t.principleId, t.sourceId] })]
);

// The engine's rules, as reference text. The checks themselves live in code;
// enforced_by says where (or "not yet").
export const practiceRules = pgTable('practice_rules', {
  id: text('id').primaryKey(), // G1…, H1…
  kind: text('kind', { enum: RULE_KINDS }).notNull(),
  whenText: text('when_text').notNull(),
  thenText: text('then_text').notNull(),
  why: text('why'),
  enforcedBy: text('enforced_by'),
  basis: text('basis'),
  status: text('status', { enum: REVIEW_STATUSES }).notNull(),
  reviewedBy: text('reviewed_by'),
  reviewedOn: date('reviewed_on'),
});

export const practiceRulePrinciples = pgTable(
  'practice_rule_principles',
  {
    ruleId: text('rule_id')
      .notNull()
      .references(() => practiceRules.id, { onDelete: 'cascade' }),
    principleId: text('principle_id')
      .notNull()
      .references(() => practicePrinciples.id),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.principleId] })]
);

// The named sequences in the original Yogism dataset ("Hatha Yoga",
// "Stress relief"…), and which poses each one uses.
export const practiceFlows = pgTable('practice_flows', {
  id: text('id').primaryKey(), // slug of name and category
  name: text('name').notNull(),
  category: text('category').notNull(), // e.g. yoga-styles, life-style-yoga
});

export const practiceFlowMembers = pgTable(
  'practice_flow_members',
  {
    flowId: text('flow_id')
      .notNull()
      .references(() => practiceFlows.id, { onDelete: 'cascade' }),
    practiceId: text('practice_id')
      .notNull()
      .references(() => practices.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.flowId, t.practiceId] }), index('practice_flow_members_practice_idx').on(t.practiceId)]
);

// The original Yogism text for P01–P46, kept for reference. A community
// dataset, not a clinical source.
export const practiceSourceText = pgTable('practice_source_text', {
  practiceId: text('practice_id')
    .primaryKey()
    .references(() => practices.id, { onDelete: 'cascade' }),
  level: text('level'),
  bodyArea: text('body_area'),
  time: text('time'),
  benefits: text('benefits'),
  target: text('target'),
  variations: text('variations'),
  cautionNotes: text('caution_notes'),
  steps: text('steps'),
});

// ================================ Shop (KAN-38) ================================
//
// PranaVeda's own store. The "PranaVeda – Shop Library" sheet is where products
// are edited; `npm run shop:import` copies it here (db/shop/). Prices are whole
// cents. Products and variants dropped from the sheet are made inactive, never
// deleted, so orders (KAN-50) can always point at what was bought.

export const shopImports = pgTable('shop_imports', {
  id: serial('id').primaryKey(),
  importedAt: timestamptz('imported_at').notNull().defaultNow(),
  fileName: text('file_name').notNull(),
  fileSha256: text('file_sha256').notNull(),
  counts: jsonb('counts').notNull(),
  warnings: jsonb('warnings').notNull(),
});

export const shopCategories = pgTable('shop_categories', {
  id: text('id').primaryKey(), // bags, clothes…
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull(),
});

export const shopProducts = pgTable(
  'shop_products',
  {
    id: text('id').primaryKey(), // URL-safe slug, e.g. leo-block-bag
    name: text('name').notNull(),
    // Not a foreign key: a category can leave the sheet while an inactive
    // product still names it.
    categoryId: text('category_id').notNull(),
    description: text('description'),
    active: boolean('active').notNull(),
    sortOrder: integer('sort_order').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('shop_products_category_idx').on(t.categoryId)]
);

// What is actually bought: one row per size or colour, or one row for a
// product without options.
export const shopVariants = pgTable(
  'shop_variants',
  {
    sku: text('sku').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => shopProducts.id),
    option: text('option'), // "M", "Blue"; null for a product without options
    priceCents: integer('price_cents').notNull(),
    compareAtCents: integer('compare_at_cents'), // the crossed-out price during a sale
    // Stock: the sheet's number at the last import, and what is left now.
    // Orders lower stock_on_hand; an import resets it only when the sheet's
    // number changed (db/shop/parse.ts, nextStock).
    sheetStock: integer('sheet_stock').notNull(),
    stockOnHand: integer('stock_on_hand').notNull(),
    // Units held by open checkouts (KAN-50), so the last one can't be sold
    // twice. What can be bought is stock_on_hand - held_quantity. The
    // importer never touches it.
    heldQuantity: integer('held_quantity').notNull().default(0),
    // Never sent to customers.
    costCents: integer('cost_cents'),
    supplierSku: text('supplier_sku'),
    weightGrams: integer('weight_grams'),
    active: boolean('active').notNull(),
    position: integer('position').notNull(), // order within the product
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [index('shop_variants_product_idx').on(t.productId)]
);

export const shopProductImages = pgTable(
  'shop_product_images',
  {
    productId: text('product_id')
      .notNull()
      .references(() => shopProducts.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    url: text('url').notNull(), // on media.pranaveda.app
    altText: text('alt_text').notNull(),
    // KAN-73: the choice this photo shows ("Bottle Green"), or null for all.
    option: text('option'),
  },
  (t) => [primaryKey({ columns: [t.productId, t.position] })]
);

// A signed-in user's cart (KAN-49), so it follows them between devices. One
// row per user, the whole cart as JSON lines ({sku, productId, priceCents,
// quantity}); a guest's cart stays on their device.
export const shopCarts = pgTable('shop_carts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  lines: jsonb('lines').notNull(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
});

// ================================ Orders (KAN-50) ===============================
//
// A checkout is one trip to Stripe's payment page: the lines and prices it
// was opened with, and the stock it holds until it's paid or expires. A paid
// checkout becomes an order. Order rows are never deleted: they're needed for
// tax and returns, so deleting an account only unlinks them.

export const CHECKOUT_STATUSES = ['open', 'completed', 'expired'] as const;
export const ORDER_STATUSES = ['paid', 'needs_attention', 'shipped', 'refunded'] as const;

export const shopCheckouts = pgTable('shop_checkouts', {
  id: text('id').primaryKey(), // our id, also in the Stripe session's metadata
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  lines: jsonb('lines').notNull(), // [{sku, productId, name, option, priceCents, quantity}]
  status: text('status').notNull().default('open'), // CHECKOUT_STATUSES
  stripeSessionId: text('stripe_session_id').unique(),
  expiresAt: timestamptz('expires_at').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

export const shopOrders = pgTable(
  'shop_orders',
  {
    id: serial('id').primaryKey(),
    number: text('number').generatedAlwaysAs(sql`'PV-' || (id + 1000)`), // PV-1001, PV-1002…
    checkoutId: text('checkout_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    status: text('status').notNull(), // ORDER_STATUSES
    subtotalCents: integer('subtotal_cents').notNull(),
    shippingCents: integer('shipping_cents').notNull(),
    taxCents: integer('tax_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    currency: text('currency').notNull(),
    shippingName: text('shipping_name'),
    shippingAddress: jsonb('shipping_address'),
    stripeSessionId: text('stripe_session_id').notNull().unique(),
    stripePaymentIntent: text('stripe_payment_intent'),
    // Set by Mark shipped on the admin orders page (KAN-52).
    carrier: text('carrier'),
    trackingNumber: text('tracking_number'),
    shippedAt: timestamptz('shipped_at'),
    // Refunds are made in Stripe's dashboard; its running total lands here (KAN-53).
    refundedCents: integer('refunded_cents').notNull().default(0),
    // Set when the buyer's PranaVeda account is deleted (KAN-54): the order is
    // kept for the store's records, and never linked to an account again.
    accountDeletedAt: timestamptz('account_deleted_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('shop_orders_user_idx').on(t.userId), index('shop_orders_status_idx').on(t.status)]
);

// What was bought, with the name and price at the time.
export const shopOrderItems = pgTable(
  'shop_order_items',
  {
    orderId: integer('order_id')
      .notNull()
      .references(() => shopOrders.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    productId: text('product_id').notNull(),
    name: text('name').notNull(),
    option: text('option'),
    priceCents: integer('price_cents').notNull(),
    quantity: integer('quantity').notNull(),
    // Recorded with Return received on the admin page (KAN-53).
    returnedQuantity: integer('returned_quantity').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.sku] })]
);

// Refunds made from the admin orders page (KAN-59), one row each, and
// requests waiting for the other admin's approval. The id comes from the
// browser for each attempt and is also Stripe's idempotency key, so the same
// refund is never sent twice. Totals still come from Stripe's webhook.
export const shopRefunds = pgTable(
  'shop_refunds',
  {
    id: uuid('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => shopOrders.id, { onDelete: 'cascade' }),
    amountCents: integer('amount_cents').notNull(),
    reason: text('reason').notNull(), // returned, damaged, cancelled, goodwill
    note: text('note').notNull(),
    requestedBy: text('requested_by').notNull(),
    approvedBy: text('approved_by'),
    // pending (waiting for approval) → sending (on its way to Stripe) → sent,
    // or failed (Stripe refused it).
    status: text('status').notNull(),
    // When it was committed to being sent: what the daily cap counts.
    decidedAt: timestamptz('decided_at'),
    stripeRefundId: text('stripe_refund_id'),
    // Set when Stripe's webhook reports it, so it isn't recorded twice.
    confirmed: boolean('confirmed').notNull().default(false),
    error: text('error'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [index('shop_refunds_order_idx').on(t.orderId), index('shop_refunds_status_idx').on(t.status)]
);

// Stripe events already handled. Stripe can send one more than once.
export const shopStripeEvents = pgTable('shop_stripe_events', {
  id: text('id').primaryKey(), // evt_…
  type: text('type').notNull(),
  receivedAt: timestamptz('received_at').notNull().defaultNow(),
});

// What happened to an order and who did it (KAN-52): paid (Stripe), shipped
// (an admin's email), later refunds and returns (KAN-53).
export const shopOrderEvents = pgTable(
  'shop_order_events',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => shopOrders.id, { onDelete: 'cascade' }),
    at: timestamptz('at').notNull().defaultNow(),
    actor: text('actor').notNull(), // 'stripe', or the admin's email
    action: text('action').notNull(), // paid, needs_attention, shipped…
    detail: jsonb('detail'),
  },
  (t) => [index('shop_order_events_order_idx').on(t.orderId)]
);

// KAN-68: Christmas reservations, while SHOP_MODE=reserve. A shopper says
// they intend to buy an item at the shown price; its stock is taken off at
// once and payment and delivery are arranged by email. Done and cancelled
// reservations are deleted after 30 days (api/_lib/shopReserve.ts).
export const shopReservations = pgTable(
  'shop_reservations',
  {
    id: serial('id').primaryKey(),
    number: text('number').generatedAlwaysAs(sql`'R-' || (id + 1000)`), // R-1001, R-1002…
    sku: text('sku').notNull(), // not a foreign key: the item can leave the sheet
    productName: text('product_name').notNull(),
    option: text('option'),
    priceCents: integer('price_cents').notNull(), // each, from the shop at the time
    quantity: integer('quantity').notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    note: text('note'),
    status: text('status').notNull().default('open'), // open, done, cancelled
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    handledBy: text('handled_by'), // the admin who marked it done or cancelled
  },
  (t) => [index('shop_reservations_status_idx').on(t.status, t.updatedAt)]
);
