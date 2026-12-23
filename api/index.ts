import express from 'express';
import type { Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { authenticate } from './_lib/auth.js';
import { verifyAccessToken } from './_lib/tokens.js';
import { CalendarLinkError, fetchCalendarText, icsBusyIntervals } from './_lib/calendar.js';
import { applyProfileChanges, loadAccountProfile } from './_lib/profiles.js';
import { moveUpFor, moveUpPrompt, recentPracticeDates } from './_lib/moveUp.js';
import type { MoveUp } from './_lib/moveUp.js';
import { limitMessage, limitRequest, rateLimited } from './_lib/rateLimit.js';
import { ANCHORS, ROTATION_DAYS, recentMainPractices } from './_lib/rotation.js';
import { practiceFeedback } from './_lib/feedback.js';
import type { Feedback } from './_lib/feedback.js';
import type { VersionedProfile } from './_lib/profiles.js';
import { EXPERIENCE_LEVELS } from './_lib/profileSchema.js';
import type { Experience } from './_lib/profileSchema.js';
export { EXPERIENCE_LEVELS };
import { getUser } from './_lib/users.js';
import { registerShopRoute } from './_lib/shop.js';
import { registerCartRoutes } from './_lib/shopCart.js';
import { registerCheckoutRoutes } from './_lib/shopCheckout.js';
import { dbCheckoutStore } from './_lib/shopOrders.js';
import { dbAdminStore, registerAdminRoutes } from './_lib/shopAdmin.js';
import { dbReserveStore, registerReserveRoutes } from './_lib/shopReserve.js';
import { dbMyOrdersStore, registerMyOrdersRoutes } from './_lib/shopMyOrders.js';
import { dbRefundStore, registerRefundRoutes } from './_lib/shopRefunds.js';
import { DOSHA_GUIDE, DOSHA_GUIDE_NOTE } from './_lib/doshaGuide.js';
import { catalogOf, conditionConflicts, getCatalog } from './_lib/catalog.js';
import { flows } from './_lib/flows.js';
import { fallbackReflection, handleAlexa, say, speak, speakerSafe, verifyAlexaRequest } from './_lib/alexa.js';
import type { AlexaDeps, PartOfDay } from './_lib/alexa.js';
import type { Catalog, CatalogCondition } from './_lib/catalog.js';
import { approximateLocation, temperatures, weatherFeel, weatherFor } from './_lib/weather.js';
import { hintsNow, localHour, rightNowPrompt, seasonOf } from './_lib/rightNow.js';
import type { RightNow } from './_lib/rightNow.js';
import type { Weather, WeatherFeel } from './_lib/weather.js';
import {
  BUILT_IN_FOOD_RULES,
  FOOD_LEFT_OUT,
  JUDGE_SYSTEM,
  SentenceGate,
  confirmedHits,
  foodHitsIn,
  foodRejection,
  foodRewriteNote,
  foodRulesPrompt,
  getFoodRules,
  judgePrompt,
} from './_lib/exclusions.js';
import type { FoodJudge, FoodRules } from './_lib/exclusions.js';

// IMPORTANT: relative imports here (and anywhere under api/) must end in
// ".js". Vercel runs these files as native ES modules, where an
// extension-less import crashes with ERR_MODULE_NOT_FOUND at the first request
// (see commit 761fe05). Code shared between functions lives in api/_lib/.
// This file holds, in sections: catalog → system prompt → chat → legacy endpoints.

// Allow Vercel to stream the /api/chat SSE response instead of buffering it.
export const config = { supportsResponseStreaming: true };

// ============================== Practice catalog ==============================

// PranaVeda curated practice catalog.
//
// Amrita composes rituals FROM this catalog (by id) rather than free-generating
// poses, so every recommendation is vetted, has consistent assets, and can be
// safety-filtered against the user's wellness profile.
//
// Structure follows Niral's three-layer pose schema (Teaching Content +
// Ayurvedic Layer; the CV Geometry layer ships to the client when live
// practice is built). Dosha tags and cues are DRAFT content seeded from the
// pose-library sheet and standard Ayurvedic sequencing references — Niral
// reviews and owns this content.

export type ConditionTag =
  | 'knee_injury'
  | 'wrist_injury'
  | 'shoulder_injury'
  | 'neck_injury'
  | 'lower_back_injury'
  | 'hamstring_injury'
  | 'pregnancy'
  | 'hypertension'
  | 'low_blood_pressure'
  | 'glaucoma'
  | 'heart_condition'
  | 'recent_surgery'
  | 'vertigo'
  | 'asthma';

export interface CatalogPose {
  id: string;
  nameSanskrit: string;
  nameEnglish: string;
  level: 'Beginner' | 'Intermediate' | 'Advanced';
  bodyFocus: string;
  cues: string[];
  commonMistakes: string[];
  benefits: string;
  modifications: string;
  // Condition codes (the Practice Library's Conditions tab; ConditionTag in the
  // built-in catalog) for which the pose is never offered.
  contraindications: string[];
  // Conditions for which it is offered with an adaptation, and that adaptation.
  cautions?: string[];
  safetyNote?: string;
  // Offered only to users whose profile says they are experienced (G2).
  minExperience?: 'experienced';
  // Not offered within two hours of a meal (G7).
  avoidAfterMeal?: true;
  // Not offered in this weather where they are (G14).
  avoidWeather?: WeatherFeel[];
  // The needs it serves ("N3 Energize"), which the hints lean toward.
  needs?: string[];
  // How demanding it is (H10), and the doshas it balances or can aggravate
  // (H12), from the Practice Library's tags.
  intensity?: 'gentle' | 'moderate' | 'strong';
  balances?: string[];
  aggravates?: string[];
  dosha: { vata: string; pitta: string; kapha: string };
  bestTime: string;
  counterPoseId?: string;
  defaultDurationMin: number;
  poseImageUrl: string;
  videoUrl?: string;
}

export interface CatalogBreathwork {
  id: string;
  name: string;
  sanskritName: string;
  description: string;
  inhale: number;
  holdActive: number;
  exhale: number;
  holdEmpty: number;
  cycles: number;
  benefits: string;
  doshaSuitability: string;
  contraindications: string[];
  // Offered only to users whose profile says they are experienced (G2).
  minExperience?: 'experienced';
  // Not offered within two hours of a meal (G7).
  avoidAfterMeal?: true;
  // Not offered in this weather where they are (G14).
  avoidWeather?: WeatherFeel[];
  // The needs it serves ("N3 Energize"), which the hints lean toward.
  needs?: string[];
  // How demanding it is (H10), and the doshas it balances or can aggravate
  // (H12), from the Practice Library's tags.
  intensity?: 'gentle' | 'moderate' | 'strong';
  balances?: string[];
  aggravates?: string[];
  cautions?: string[];
  safetyNote?: string;
  bestTime: string;
}

const img = {
  child: 'https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?q=80&w=800&auto=format&fit=crop',
  flow: 'https://images.unsplash.com/photo-1506126613408-eca07ce68773?q=80&w=800&auto=format&fit=crop',
  backbend: 'https://images.unsplash.com/photo-1512438248247-f0f2a5a8b7f0?q=80&w=800&auto=format&fit=crop',
  fold: 'https://images.unsplash.com/photo-1508672019048-805c876b67e2?q=80&w=800&auto=format&fit=crop',
  rest: 'https://images.unsplash.com/photo-1518241353330-0f7941c2d9b5?q=80&w=800&auto=format&fit=crop',
};

const vid = 'https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4';

export const POSES: CatalogPose[] = [
  {
    id: 'tadasana',
    nameSanskrit: 'Tadasana',
    nameEnglish: 'Equal Standing Pose',
    level: 'Beginner',
    bodyFocus: 'Posture / Grounding',
    cues: ['Root down through all four corners of the feet', 'Lengthen the crown toward the sky', 'Soften the shoulders away from the ears'],
    commonMistakes: ['Locking the knees', 'Letting the ribs flare forward'],
    benefits: 'Establishes steady, aligned standing posture and quiet attention; the foundation for all standing poses.',
    modifications: 'Stand with feet hip-width for more stability; practice against a wall to feel alignment.',
    contraindications: [],
    dosha: { vata: 'Grounding and steadying', pitta: 'Neutral', kapha: 'Mildly energizing when held with intention' },
    bestTime: 'Anytime',
    defaultDurationMin: 1,
    poseImageUrl: img.flow,
  },
  {
    id: 'childs_pose',
    nameSanskrit: 'Balasana',
    nameEnglish: "Child's Pose",
    level: 'Beginner',
    bodyFocus: 'Low back / Hips / Rest',
    cues: ['Sink hips toward heels', 'Let the forehead rest down', 'Breathe into the back body'],
    commonMistakes: ['Forcing hips lower than is comfortable', 'Holding tension in the shoulders'],
    benefits: 'Gentle release for the low back and hips; deeply calming and restorative for the nervous system.',
    modifications: 'Place a cushion between heels and hips for knee sensitivity; rest the head on stacked fists.',
    contraindications: ['knee_injury', 'pregnancy'],
    dosha: { vata: 'Deeply grounding and calming — ideal for vata', pitta: 'Cooling and soothing', kapha: 'Can increase heaviness if held too long' },
    bestTime: 'Evening, or anytime as a reset',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/childs_pose.jpg',
    videoUrl: vid,
  },
  {
    id: 'cat_cow',
    nameSanskrit: 'Marjariasana–Bitilasana',
    nameEnglish: 'Cat–Cow Flow',
    level: 'Beginner',
    bodyFocus: 'Spine / Breath coordination',
    cues: ['Move with the breath — inhale to arch, exhale to round', 'Press the floor away through the palms', 'Let the movement start from the tailbone'],
    commonMistakes: ['Rushing faster than the breath', 'Collapsing into the wrists'],
    benefits: 'Articulates the whole spine, coordinates breath with movement, and gently warms the core.',
    modifications: 'Pad the knees; make fists if wrists are sensitive.',
    contraindications: ['wrist_injury', 'neck_injury'],
    dosha: { vata: 'Soothing when slow and rhythmic', pitta: 'Neutral', kapha: 'Awakening — good morning starter' },
    bestTime: 'Morning',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 3,
    poseImageUrl: '/poses/cat_cow.jpg',
    videoUrl: vid,
  },
  {
    id: 'downward_dog',
    avoidAfterMeal: true,
    nameSanskrit: 'Adho Mukha Svanasana',
    nameEnglish: 'Downward-Facing Dog',
    level: 'Intermediate',
    bodyFocus: 'Shoulders / Hamstrings / Full body',
    cues: ['Press the floor away through the palms', 'Lengthen the tailbone up and back', 'Bend the knees if the hamstrings are tight'],
    commonMistakes: ['Rounding the upper back', 'Collapsing into the shoulders', 'Locking the elbows hard'],
    benefits: 'Lengthens the spine and hamstrings, strengthens arms and shoulders, relieves mild back tension, and calms the mind.',
    modifications: 'Shorten the stance and bend knees generously; practice with hands on a chair seat.',
    contraindications: ['wrist_injury', 'shoulder_injury', 'hypertension', 'glaucoma'],
    dosha: { vata: 'Grounding through hands and feet, calming', pitta: 'Mild inversion may aggravate excess pitta — keep brief', kapha: 'Energizing, stimulates circulation' },
    bestTime: 'Morning or midday',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/downward_dog.jpg',
    videoUrl: vid,
  },
  {
    id: 'standing_forward_fold',
    avoidAfterMeal: true,
    nameSanskrit: 'Uttanasana',
    nameEnglish: 'Standing Forward Fold',
    level: 'Beginner',
    bodyFocus: 'Hamstrings / Spine / Calm',
    cues: ['Hinge from the hips, not the waist', 'Let the head hang heavy', 'Keep a soft bend in the knees'],
    commonMistakes: ['Rounding from the low back with straight legs', 'Gripping the neck'],
    benefits: 'Releases the hamstrings and spine, quiets the senses, and gently soothes an overactive mind.',
    modifications: 'Rest hands on blocks or shins; take feet wider apart.',
    contraindications: ['lower_back_injury', 'hamstring_injury', 'hypertension', 'glaucoma', 'vertigo'],
    dosha: { vata: 'Calming if supported and unhurried', pitta: 'Cooling — head below heart soothes heat', kapha: 'Neutral' },
    bestTime: 'Morning or evening',
    counterPoseId: 'tadasana',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/standing_forward_fold.jpg',
  },
  {
    id: 'warrior_1',
    nameSanskrit: 'Virabhadrasana I',
    nameEnglish: 'Warrior I',
    level: 'Beginner',
    bodyFocus: 'Legs / Hips / Chest',
    cues: ['Ground the back heel at a 45° angle', 'Square the hips gently toward the front', 'Reach up through both arms without lifting the shoulders'],
    commonMistakes: ['Front knee drifting past the ankle', 'Overarching the low back'],
    benefits: 'Builds leg strength and stamina, opens the chest and hip flexors, and cultivates focused determination.',
    modifications: 'Shorten the stance; keep hands at the heart if shoulders are tight.',
    contraindications: ['knee_injury', 'hypertension', 'heart_condition'],
    dosha: { vata: 'Grounding when held steadily', pitta: 'Heating — keep holds moderate', kapha: 'Excellent — builds warmth and energy' },
    bestTime: 'Morning',
    counterPoseId: 'standing_forward_fold',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/warrior_1.jpg',
  },
  {
    id: 'warrior_2',
    nameSanskrit: 'Virabhadrasana II',
    nameEnglish: 'Warrior II',
    level: 'Beginner',
    bodyFocus: 'Legs / Hips / Focus',
    cues: ['Stack the front knee over the ankle', 'Reach equally through both fingertips', 'Gaze softly over the front hand'],
    commonMistakes: ['Knee collapsing inward', 'Leaning the torso forward', 'Back foot turning out too far'],
    benefits: 'Builds leg strength, opens the hips, and improves steady focus.',
    modifications: 'Narrow the stance or reduce the bend with knee sensitivity; rest hands on hips.',
    contraindications: ['knee_injury', 'hypertension'],
    dosha: { vata: 'Grounding — good for vata imbalance', pitta: 'Heating — pair with cooling breath', kapha: 'Energizing — good for sluggishness' },
    bestTime: 'Morning',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 2,
    poseImageUrl: img.flow,
  },
  {
    id: 'triangle',
    nameSanskrit: 'Trikonasana',
    nameEnglish: 'Triangle Pose',
    level: 'Beginner',
    bodyFocus: 'Side body / Hamstrings / Balance',
    cues: ['Lengthen both sides of the waist evenly', 'Reach out before reaching down', 'Stack the top shoulder over the bottom'],
    commonMistakes: ['Collapsing into the bottom hand', 'Hyperextending the front knee'],
    benefits: 'Stretches the side body and hamstrings, strengthens the legs, and improves digestion and balance.',
    modifications: 'Rest the bottom hand on a block or the shin; shorten the stance.',
    contraindications: ['neck_injury', 'low_blood_pressure', 'vertigo'],
    dosha: { vata: 'Steadying when unhurried', pitta: 'Neutral to mildly cooling', kapha: 'Stimulating — supports digestion' },
    bestTime: 'Morning or midday',
    counterPoseId: 'tadasana',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/triangle.jpg',
  },
  {
    id: 'tree_pose',
    nameSanskrit: 'Vrksasana',
    nameEnglish: 'Tree Pose',
    level: 'Beginner',
    bodyFocus: 'Balance / Hips / Focus',
    cues: ['Root down through the standing foot', 'Press foot and inner thigh together', 'Soften the gaze to one steady point'],
    commonMistakes: ['Foot pressing directly on the knee joint', 'Hips tilting to one side', 'Holding the breath'],
    benefits: 'Improves balance and ankle stability, builds quiet focus and calm confidence.',
    modifications: 'Use a wall for support; keep the toes on the floor with the heel at the ankle.',
    contraindications: ['vertigo'],
    dosha: { vata: 'Calming if steady; pace slowly to avoid scattering energy', pitta: 'Neutral to mildly cooling', kapha: 'Energizing, builds focus' },
    bestTime: 'Anytime, especially morning',
    counterPoseId: 'tadasana',
    defaultDurationMin: 2,
    poseImageUrl: img.flow,
  },
  {
    id: 'bridge',
    nameSanskrit: 'Setu Bandha Sarvangasana',
    nameEnglish: 'Bridge Pose',
    level: 'Beginner',
    bodyFocus: 'Back body / Chest / Hips',
    cues: ['Press evenly through both feet', 'Lift from the hips, not the low back', 'Keep the knees tracking over the ankles'],
    commonMistakes: ['Squeezing the glutes so hard the knees splay', 'Turning the head while lifted'],
    benefits: 'Strengthens the back body, opens the chest and hip flexors, and gently energizes without strain.',
    modifications: 'Place a block under the sacrum for a supported, restorative version.',
    contraindications: ['neck_injury', 'lower_back_injury'],
    dosha: { vata: 'Grounding in its supported form', pitta: 'Neutral', kapha: 'Uplifting — opens the chest' },
    bestTime: 'Morning or early evening',
    counterPoseId: 'supine_twist',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/bridge.jpg',
  },
  {
    id: 'cobra',
    avoidAfterMeal: true,
    nameSanskrit: 'Bhujangasana',
    nameEnglish: 'Cobra Pose',
    level: 'Beginner',
    bodyFocus: 'Spine / Chest',
    cues: ['Lift from the strength of the back, not the arms', 'Keep the elbows hugging the ribs', 'Lengthen forward before lifting up'],
    commonMistakes: ['Pushing into a deep backbend with the arms', 'Crunching the neck to look up'],
    benefits: 'Strengthens the spine, opens the chest and lungs, and counteracts long hours of sitting.',
    modifications: 'Practice baby cobra with forearms down (Sphinx) for sensitivity.',
    contraindications: ['lower_back_injury', 'wrist_injury', 'pregnancy'],
    dosha: { vata: 'Warming and enlivening in small doses', pitta: 'Heating — keep gentle', kapha: 'Excellent — opens the chest and lifts energy' },
    bestTime: 'Morning',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/cobra.jpg',
  },
  {
    id: 'sphinx',
    nameSanskrit: 'Salamba Bhujangasana',
    nameEnglish: 'Sphinx Pose',
    level: 'Beginner',
    bodyFocus: 'Low back / Chest',
    cues: ['Stack elbows under the shoulders', 'Draw the chest gently forward and up', 'Keep the legs heavy and relaxed'],
    commonMistakes: ['Shrugging the shoulders toward the ears', 'Clenching the low back'],
    benefits: 'A gentle, supported backbend that restores the natural lumbar curve and opens the heart softly.',
    modifications: 'Slide the elbows further forward to reduce the arch.',
    contraindications: ['lower_back_injury', 'pregnancy'],
    dosha: { vata: 'Grounding and gently warming — very vata-friendly', pitta: 'Mild', kapha: 'Gently stimulating' },
    bestTime: 'Anytime',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/sphinx.jpg',
  },
  {
    id: 'seated_forward_bend',
    nameSanskrit: 'Paschimottanasana',
    nameEnglish: 'Seated Forward Bend',
    level: 'Beginner',
    bodyFocus: 'Hamstrings / Spine / Introspection',
    cues: ['Inhale to lengthen the spine, exhale to fold from the hips', 'Reach for shins or feet without forcing', 'Let the breath do the deepening'],
    commonMistakes: ['Rounding hard to grab the feet', 'Straining the hamstrings'],
    benefits: 'Grounds the pelvis, stretches the spine and hamstrings, and turns attention inward.',
    modifications: 'Sit on a folded blanket; loop a strap around the feet; bend the knees.',
    contraindications: ['lower_back_injury', 'hamstring_injury', 'pregnancy'],
    dosha: { vata: 'Deeply calming when supported', pitta: 'Cooling and quieting', kapha: 'Can be dulling — keep the spine active' },
    bestTime: 'Evening',
    counterPoseId: 'bridge',
    defaultDurationMin: 2,
    poseImageUrl: img.fold,
  },
  {
    id: 'butterfly',
    nameSanskrit: 'Baddha Konasana',
    nameEnglish: 'Bound Angle (Butterfly) Pose',
    level: 'Beginner',
    bodyFocus: 'Hips / Inner thighs',
    cues: ['Bring the soles of the feet together', 'Let the knees release toward the floor without pressing', 'Lengthen up through the spine'],
    commonMistakes: ['Bouncing the knees', 'Rounding the back to lean forward'],
    benefits: 'Opens the hips and inner thighs, eases restlessness, and supports healthy circulation in the pelvis.',
    modifications: 'Sit on a blanket; support the knees with cushions for a restorative hold.',
    contraindications: ['knee_injury'],
    dosha: { vata: 'Calming with support under the knees', pitta: 'Cooling', kapha: 'Neutral' },
    bestTime: 'Evening',
    defaultDurationMin: 2,
    poseImageUrl: img.fold,
  },
  {
    id: 'supine_twist',
    nameSanskrit: 'Supta Matsyendrasana',
    nameEnglish: 'Supine Spinal Twist',
    level: 'Beginner',
    bodyFocus: 'Spine / Digestion / Release',
    cues: ['Keep both shoulders heavy on the floor', 'Let the knees fall with gravity', 'Soften the belly with each exhale'],
    commonMistakes: ['Forcing the knees to the floor', 'Lifting the opposite shoulder'],
    benefits: 'Releases the spine and low back, aids digestion, and signals deep rest to the nervous system.',
    modifications: 'Place a cushion between or under the knees.',
    contraindications: ['lower_back_injury', 'pregnancy'],
    dosha: { vata: 'Settling and integrating', pitta: 'Cooling — wrings out heat and irritation', kapha: 'Gently stimulating for digestion' },
    bestTime: 'Evening, or to close any practice',
    counterPoseId: 'corpse_pose',
    defaultDurationMin: 2,
    poseImageUrl: img.rest,
  },
  {
    id: 'legs_up_the_wall',
    avoidAfterMeal: true,
    nameSanskrit: 'Viparita Karani',
    nameEnglish: 'Legs-Up-the-Wall',
    level: 'Beginner',
    bodyFocus: 'Rest / Circulation / Sleep',
    cues: ['Scoot the sitting bones close to the wall', 'Let the legs rest completely on the wall', 'Rest the hands on the belly or by the sides'],
    commonMistakes: ['Holding the legs actively', 'Placing the hips too far from the wall'],
    benefits: 'Drains tired legs, lowers arousal, and is one of the most reliable preparations for sleep.',
    modifications: 'Place a folded blanket under the hips; bend the knees if the hamstrings protest.',
    contraindications: ['glaucoma', 'hypertension'],
    dosha: { vata: 'Profoundly calming — a vata remedy', pitta: 'Cooling and soothing', kapha: 'Restful — keep to shorter holds in the morning' },
    bestTime: 'Evening / before sleep',
    counterPoseId: 'corpse_pose',
    defaultDurationMin: 5,
    poseImageUrl: '/poses/legs_up_the_wall.jpg',
  },
  {
    id: 'easy_pose',
    nameSanskrit: 'Sukhasana',
    nameEnglish: 'Easy Seat',
    level: 'Beginner',
    bodyFocus: 'Meditation / Breath',
    cues: ['Sit tall on the front edge of a cushion', 'Let the hands rest on the knees', 'Relax the jaw and the space between the eyebrows'],
    commonMistakes: ['Slumping through the low back', 'Forcing the knees down'],
    benefits: 'A steady, comfortable seat for breathwork and meditation; settles body and mind for inner work.',
    modifications: 'Sit on a cushion or against a wall; sit in a chair with feet grounded.',
    contraindications: [],
    dosha: { vata: 'Stabilizing seat for calming breath', pitta: 'Neutral', kapha: 'Neutral' },
    bestTime: 'Anytime',
    defaultDurationMin: 3,
    poseImageUrl: img.rest,
  },
  {
    id: 'corpse_pose',
    nameSanskrit: 'Savasana',
    nameEnglish: 'Corpse Pose',
    level: 'Beginner',
    bodyFocus: 'Integration / Deep rest',
    cues: ['Let the feet fall open and the palms turn up', 'Release the weight of the body into the floor', 'Let the breath return to its natural rhythm'],
    commonMistakes: ['Skipping it', 'Fidgeting instead of committing to stillness'],
    benefits: 'Integrates the whole practice, resets the nervous system, and teaches complete surrender.',
    modifications: 'Place a bolster under the knees for the low back; cover the eyes.',
    contraindications: [],
    dosha: { vata: 'Essential — cover with a blanket to stay warm', pitta: 'Deeply cooling and releasing', kapha: 'Keep brief in the morning to avoid drowsiness' },
    bestTime: 'End of any practice',
    defaultDurationMin: 3,
    poseImageUrl: '/poses/corpse_pose.jpg',
  },
  // --- Expansion batch: photographed by Sneha Desai (Yin and Yang Yoga).
  // Dosha tags and cues are DRAFT content for Niral's review.
  {
    id: 'pigeon',
    nameSanskrit: 'Eka Pada Rajakapotasana',
    nameEnglish: 'Sleeping Pigeon Pose',
    level: 'Intermediate',
    bodyFocus: 'Hips / Deep release',
    cues: ['Square the hips toward the floor before folding', 'Flex the front foot to protect the knee', 'Let the forehead rest and the breath soften the hip'],
    commonMistakes: ['Collapsing onto the hip of the bent leg', 'Forcing the fold before the hip is ready'],
    benefits: 'One of the deepest hip openers; releases stored tension and quiets the mind through long, supported holds.',
    modifications: 'Slide a cushion under the front hip; practice reclined figure-four instead for sensitive knees.',
    contraindications: ['knee_injury', 'lower_back_injury'],
    dosha: { vata: 'Deeply grounding in long, supported holds', pitta: 'Releases stored heat and frustration from the hips', kapha: 'Passive — pair with something energizing' },
    bestTime: 'Evening',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 3,
    poseImageUrl: '/poses/pigeon.jpg',
  },
  {
    id: 'lizard',
    nameSanskrit: 'Utthan Pristhasana',
    nameEnglish: 'Lizard Pose',
    level: 'Intermediate',
    bodyFocus: 'Hip flexors / Groin',
    cues: ['Step the foot outside the hands', 'Keep the back leg long and active', 'Lower to forearms only when the hips allow'],
    commonMistakes: ['Letting the front knee splay outward', 'Sagging into the shoulders'],
    benefits: 'Opens the hip flexors and groin deeply — the antidote to long sitting; builds quiet endurance.',
    modifications: 'Drop the back knee to the mat; keep hands on blocks instead of forearms.',
    contraindications: ['knee_injury', 'wrist_injury'],
    dosha: { vata: 'Grounding when the back knee is down and supported', pitta: 'Moderately heating — breathe slowly', kapha: 'Strong and warming — excellent for morning heaviness' },
    bestTime: 'Morning or midday',
    counterPoseId: 'downward_dog',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/lizard.jpg',
  },
  {
    id: 'chair',
    nameSanskrit: 'Utkatasana',
    nameEnglish: 'Chair Pose',
    level: 'Beginner',
    bodyFocus: 'Legs / Core / Heat',
    cues: ['Sink the hips back as if toward a chair', 'Keep the weight in the heels', 'Lengthen the spine as the legs work'],
    commonMistakes: ['Knees drifting past the toes', 'Collapsing the chest toward the thighs'],
    benefits: 'Builds strong legs and steady inner heat; wakes the whole body quickly.',
    modifications: 'Practice with the back against a wall; reduce the depth of the sit.',
    contraindications: ['knee_injury', 'lower_back_injury'],
    dosha: { vata: 'Activating — keep holds short and steady', pitta: 'Heating — use moderation', kapha: 'Ideal — kindles agni and burns off morning fog' },
    bestTime: 'Morning',
    counterPoseId: 'standing_forward_fold',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/chair.jpg',
  },
  {
    id: 'half_moon',
    minExperience: 'experienced',
    nameSanskrit: 'Ardha Chandrasana',
    nameEnglish: 'Half Moon Pose',
    level: 'Intermediate',
    bodyFocus: 'Balance / Side body / Legs',
    cues: ['Stack the top hip over the bottom', 'Press through the lifted heel', 'Grow long in both directions from the waist'],
    commonMistakes: ['Dumping weight into the bottom hand', 'Letting the lifted leg droop'],
    benefits: 'Expands balance, opens the side body, and cultivates lightness with strength.',
    modifications: 'Rest the bottom hand on a block; practice with the back against a wall.',
    contraindications: ['vertigo', 'low_blood_pressure', 'hamstring_injury'],
    dosha: { vata: 'Can scatter if rushed — use a block and a steady gaze', pitta: 'Neutral, cooling when unforced', kapha: 'Enlivening — brings brightness' },
    bestTime: 'Morning or midday',
    counterPoseId: 'tadasana',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/half_moon.jpg',
  },
  {
    id: 'dancer',
    avoidAfterMeal: true,
    minExperience: 'experienced',
    nameSanskrit: 'Natarajasana',
    nameEnglish: 'Dancer Pose',
    level: 'Intermediate',
    bodyFocus: 'Balance / Chest / Hip flexors',
    cues: ['Press the foot into the hand to lift the leg', 'Reach forward as the leg rises back', 'Fix the gaze on one unmoving point'],
    commonMistakes: ['Twisting the lifted hip open', 'Holding the breath while balancing'],
    benefits: 'Weaves balance, backbend, and grace into one shape; opens the chest and steadies concentration.',
    modifications: 'Hold a wall with the free hand; use a strap around the lifted foot.',
    contraindications: ['vertigo', 'shoulder_injury', 'lower_back_injury'],
    dosha: { vata: 'Focusing when practiced slowly — avoid when depleted', pitta: 'Moderately heating, channels drive into poise', kapha: 'Uplifting and heart-opening' },
    bestTime: 'Morning or midday',
    counterPoseId: 'standing_forward_fold',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/dancer.jpg',
  },
  {
    id: 'bow',
    avoidAfterMeal: true,
    minExperience: 'experienced',
    nameSanskrit: 'Dhanurasana',
    nameEnglish: 'Bow Pose',
    level: 'Intermediate',
    bodyFocus: 'Spine / Chest / Digestion',
    cues: ['Kick the shins back into the hands to lift', 'Keep the knees hip-width apart', 'Let the breath rock you gently'],
    commonMistakes: ['Yanking with the arms instead of kicking with the legs', 'Splaying the knees wide'],
    benefits: 'A full front-body opener that strengthens the back, stimulates digestion, and counters hours of hunching.',
    modifications: 'Practice half bow one side at a time; keep the thighs on the mat.',
    contraindications: ['lower_back_injury', 'pregnancy', 'hypertension', 'recent_surgery'],
    dosha: { vata: 'Stimulating — brief holds, then rest', pitta: 'Heating and pressurizing — keep gentle', kapha: 'Excellent — powerfully kindles energy and agni' },
    bestTime: 'Morning',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/bow.jpg',
  },
  {
    id: 'side_plank',
    avoidAfterMeal: true,
    nameSanskrit: 'Vasisthasana',
    nameEnglish: 'Side Plank',
    level: 'Intermediate',
    bodyFocus: 'Core / Arms / Wrists',
    cues: ['Stack the shoulders and press the floor away', 'Lift the hips into one long line', 'Reach the top arm to the sky'],
    commonMistakes: ['Letting the hips sag', 'Sinking into the supporting shoulder'],
    benefits: 'Builds lateral core strength, wrist and shoulder stability, and balanced determination.',
    modifications: 'Drop the bottom knee to the mat; practice on the forearm.',
    contraindications: ['wrist_injury', 'shoulder_injury'],
    dosha: { vata: 'Strengthening — short steady holds', pitta: 'Heating — avoid straining to hold longer', kapha: 'Invigorating — builds light strength' },
    bestTime: 'Morning or midday',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/side_plank.jpg',
  },
  {
    id: 'forearm_plank',
    avoidAfterMeal: true,
    nameSanskrit: 'Phalakasana (forearm variation)',
    nameEnglish: 'Forearm Plank',
    level: 'Beginner',
    bodyFocus: 'Core / Shoulders — wrist-free',
    cues: ['Stack elbows under the shoulders', 'Press the forearms down and reach the heels back', 'Keep one long line from crown to heels'],
    commonMistakes: ['Hips piking up or sagging down', 'Collapsing between the shoulder blades'],
    benefits: 'Builds deep core heat and shoulder stability without loading the wrists — a strong choice when hands need rest.',
    modifications: 'Lower the knees to the mat; shorten the hold and repeat.',
    contraindications: ['shoulder_injury', 'pregnancy', 'lower_back_injury'],
    dosha: { vata: 'Consolidating — builds containment', pitta: 'Heating — stop before strain', kapha: 'Ideal morning fire-starter' },
    bestTime: 'Morning',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/forearm_plank.jpg',
  },
  {
    id: 'cow_face',
    nameSanskrit: 'Gomukhasana',
    nameEnglish: 'Cow Face Pose (seated)',
    level: 'Intermediate',
    bodyFocus: 'Outer hips / Posture',
    cues: ['Stack one knee over the other, feet beside the hips', 'Ground both sitting bones evenly', 'Sit tall — height before depth'],
    commonMistakes: ['Letting one hip lift off the floor', 'Rounding the spine to force the knees together'],
    benefits: 'Reaches the outer hips and IT band like little else; steadies posture for breathwork.',
    modifications: 'Sit on a folded blanket; keep the bottom leg extended if stacking strains the knees.',
    contraindications: ['knee_injury'],
    dosha: { vata: 'Settling — a firm, contained seat', pitta: 'Neutral to cooling', kapha: 'Neutral — add the arm bind for stimulation' },
    bestTime: 'Evening or before meditation',
    counterPoseId: 'seated_forward_bend',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/cow_face.jpg',
  },
  {
    id: 'wind_relieving',
    nameSanskrit: 'Pawanmuktasana',
    nameEnglish: 'Wind-Relieving Pose',
    level: 'Beginner',
    bodyFocus: 'Digestion / Low back',
    cues: ['Hug one knee firmly toward the chest', 'Keep the other leg relaxed', 'Soften the belly against the thigh with each exhale'],
    commonMistakes: ['Lifting the head and neck with effort', 'Holding the breath while squeezing'],
    benefits: 'Massages the digestive organs, eases bloating, and gently releases the low back — as literal as its name.',
    modifications: 'Hold behind the thigh instead of over the shin; keep the resting leg bent.',
    contraindications: ['pregnancy', 'recent_surgery'],
    dosha: { vata: 'A classic vata remedy — moves stuck air, calms the belly', pitta: 'Gentle and neutral', kapha: 'Supports sluggish digestion' },
    bestTime: 'Morning, or before rest',
    counterPoseId: 'corpse_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/wind_relieving.jpg',
  },
  {
    id: 'wide_legged_forward_fold',
    avoidAfterMeal: true,
    nameSanskrit: 'Prasarita Padottanasana',
    nameEnglish: 'Wide-Legged Forward Fold',
    level: 'Beginner',
    bodyFocus: 'Hamstrings / Inner legs / Calm',
    cues: ['Step the feet wide and parallel', 'Hinge from the hips with a long spine', 'Let the crown release toward the floor'],
    commonMistakes: ['Locking the knees back hard', 'Rounding from the waist instead of hinging'],
    benefits: 'Stretches the hamstrings and inner legs while quieting the senses — spacious and settling at once.',
    modifications: 'Rest hands on blocks; bend the knees generously.',
    contraindications: ['hamstring_injury', 'lower_back_injury', 'hypertension', 'glaucoma', 'vertigo'],
    dosha: { vata: 'Calming when supported and slow', pitta: 'Cooling — head below heart releases heat', kapha: 'Neutral, gently stimulating to circulation' },
    bestTime: 'Morning or evening',
    counterPoseId: 'tadasana',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/wide_legged_forward_fold.jpg',
  },
  {
    id: 'warrior_3',
    minExperience: 'experienced',
    nameSanskrit: 'Virabhadrasana III',
    nameEnglish: 'Warrior III',
    level: 'Intermediate',
    bodyFocus: 'Balance / Back body / Focus',
    cues: ['Hinge forward as the back leg lifts', 'Make one line from fingertips to lifted heel', 'Square the hips toward the floor'],
    commonMistakes: ['Opening the lifted hip skyward', 'Craning the neck to look up'],
    benefits: 'Sharpens balance and full-body integration; builds a quiet, unshakable focus.',
    modifications: 'Rest fingertips on blocks or the back of a chair; keep the lifted leg lower.',
    contraindications: ['vertigo', 'low_blood_pressure', 'hamstring_injury'],
    dosha: { vata: 'Demands steadiness — practice near a wall when airy', pitta: 'Moderately heating, hones focus', kapha: 'Energizing and clarifying' },
    bestTime: 'Morning',
    counterPoseId: 'tadasana',
    defaultDurationMin: 1,
    poseImageUrl: '/poses/warrior_3.jpg',
  },
  {
    id: 'seated_twist',
    nameSanskrit: 'Parivrtta Sukhasana',
    nameEnglish: 'Easy Seated Twist',
    level: 'Beginner',
    bodyFocus: 'Spine / Digestion / Desk relief',
    cues: ['Inhale to grow tall, exhale to turn', 'Let the twist rise from the belly, not the neck', 'Keep both sitting bones grounded'],
    commonMistakes: ['Leading with the chin', 'Collapsing the chest while turning'],
    benefits: 'Wrings gentle mobility into the spine and stirs digestion — the kindest reset after hours of sitting.',
    modifications: 'Sit on a cushion; lighten the hand pressure to soften the twist.',
    contraindications: ['lower_back_injury'],
    dosha: { vata: 'Gentle and organizing — keep it slow', pitta: 'Neutral', kapha: 'Stirs sluggish digestion pleasantly' },
    bestTime: 'Anytime, especially after sitting',
    counterPoseId: 'easy_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/seated_twist.jpg',
  },
  {
    id: 'thread_the_needle',
    nameSanskrit: 'Parsva Balasana',
    nameEnglish: 'Thread-the-Needle Pose',
    level: 'Beginner',
    bodyFocus: 'Shoulders / Upper back / Neck',
    cues: ['From all fours, slide one arm beneath the other', 'Rest the shoulder and ear on the mat', 'Let gravity deepen the twist — no forcing'],
    commonMistakes: ['Collapsing all the weight onto the head', 'Holding tension in the threaded shoulder'],
    benefits: 'Melts tension between the shoulder blades and in the neck — precise relief for desk-rounded upper backs.',
    modifications: 'Place a cushion under the shoulder; keep the free hand pressing lightly for control.',
    contraindications: ['shoulder_injury', 'neck_injury', 'knee_injury'],
    dosha: { vata: 'Soothing and quieting', pitta: 'Cooling — releases held tension', kapha: 'Gentle — pair with movement after' },
    bestTime: 'Evening, or between work sessions',
    counterPoseId: 'childs_pose',
    defaultDurationMin: 2,
    poseImageUrl: '/poses/thread_the_needle.jpg',
  },
];

export const BREATHWORK: CatalogBreathwork[] = [
  {
    id: 'nadi_shodhana',
    name: 'Alternate Nostril Breathing',
    sanskritName: 'Nadi Shodhana',
    description: 'A restorative technique that balances the left and right energy channels and dissolves anxiety.',
    inhale: 4, holdActive: 4, exhale: 6, holdEmpty: 0, cycles: 10,
    benefits: 'Balances dual energies, steadies the heart rhythm, and settles mental chatter.',
    doshaSuitability: 'Tridoshic — especially balancing for vata',
    contraindications: [],
    bestTime: 'Morning or before meditation',
  },
  {
    id: 'sama_vritti',
    name: 'Equal Breathing',
    sanskritName: 'Sama Vritti',
    description: 'Inhale, hold, exhale, and rest for equal counts — a perfectly symmetrical, steadying rhythm.',
    inhale: 4, holdActive: 4, exhale: 4, holdEmpty: 4, cycles: 8,
    benefits: 'Induces calm equilibrium; a reliable anchor for a scattered or anxious mind.',
    doshaSuitability: 'Tridoshic — the safest default',
    contraindications: [],
    bestTime: 'Anytime',
  },
  {
    id: 'ujjayi',
    name: 'Ocean Breath',
    sanskritName: 'Ujjayi',
    description: 'A soft oceanic sound created at the back of the throat, giving the breath texture to follow.',
    inhale: 4, holdActive: 0, exhale: 6, holdEmpty: 0, cycles: 12,
    benefits: 'Focuses attention, gently warms the body, and pairs beautifully with slow movement.',
    doshaSuitability: 'Warming — good for vata and kapha; moderate for pitta',
    contraindications: [],
    bestTime: 'During practice or morning',
  },
  {
    id: 'bhramari',
    name: 'Humming Bee Breath',
    sanskritName: 'Bhramari',
    description: 'Exhale with a soft humming sound, letting the vibration quiet the mind from the inside.',
    inhale: 4, holdActive: 0, exhale: 8, holdEmpty: 0, cycles: 7,
    benefits: 'Immediately soothes the nervous system; wonderful for insomnia, anger, and anxious loops.',
    doshaSuitability: 'Calming for vata and pitta',
    contraindications: [],
    bestTime: 'Evening / before sleep',
  },
  {
    id: 'sheetali',
    name: 'Cooling Breath',
    sanskritName: 'Sheetali',
    description: 'Inhale through a curled tongue (or pursed lips) as if sipping cool air, exhale through the nose.',
    inhale: 4, holdActive: 2, exhale: 6, holdEmpty: 0, cycles: 9,
    benefits: 'Cools the body and temper, eases heat, irritability, and inflammation.',
    doshaSuitability: 'The classic pitta remedy; use sparingly for vata and kapha',
    contraindications: ['asthma', 'low_blood_pressure'],
    avoidWeather: ['cold'],
    bestTime: 'Midday or when overheated',
  },
  {
    id: 'bhastrika',
    avoidAfterMeal: true,
    minExperience: 'experienced',
    name: 'Bellows Breath',
    sanskritName: 'Bhastrika',
    description: 'Vigorous, even inhales and exhales that stoke inner fire — practiced gently and briefly.',
    inhale: 2, holdActive: 0, exhale: 2, holdEmpty: 0, cycles: 15,
    benefits: 'Builds heat and alertness, clears heaviness and morning fog.',
    doshaSuitability: 'The kapha awakener; avoid with elevated pitta or anxious vata',
    contraindications: ['pregnancy', 'hypertension', 'heart_condition', 'vertigo', 'glaucoma'],
    bestTime: 'Morning',
  },
  {
    id: 'chandra_bhedana',
    name: 'Moon-Piercing Breath',
    sanskritName: 'Chandra Bhedana',
    description: 'Inhale through the left nostril only, exhale through the right — drawing in lunar, cooling energy.',
    inhale: 4, holdActive: 2, exhale: 6, holdEmpty: 0, cycles: 9,
    benefits: 'Quiets an overheated or agitated system and prepares the body for rest.',
    doshaSuitability: 'Cooling — for pitta and restless evenings',
    contraindications: ['low_blood_pressure'],
    bestTime: 'Evening',
  },
];

export const poseById = new Map(POSES.map((p) => [p.id, p]));
export const breathworkById = new Map(BREATHWORK.map((b) => [b.id, b]));

// The catalog above is the fallback. What is served comes from the practices
// tables when a database is configured (api/_lib/catalog.ts).
// The conditions the built-in catalog's contraindications use, with the words
// a profile may say them in (the Practice Library's Conditions tab replaces
// this when the catalog comes from the database).
export const BUILT_IN_CONDITIONS: CatalogCondition[] = [
  { code: 'knee_injury', label: 'Knee injury', userWords: ['bad knee', 'sore knees'] },
  { code: 'wrist_injury', label: 'Wrist injury', userWords: ['sore wrists', 'carpal tunnel'] },
  { code: 'shoulder_injury', label: 'Shoulder injury', userWords: ['frozen shoulder'] },
  { code: 'neck_injury', label: 'Neck injury', userWords: ['stiff neck'] },
  { code: 'lower_back_injury', label: 'Lower back injury', userWords: ['bad back', 'back pain'] },
  { code: 'hamstring_injury', label: 'Hamstring injury', userWords: ['pulled hamstring'] },
  { code: 'pregnancy', label: 'Pregnancy', userWords: ['pregnant', 'expecting'] },
  { code: 'hypertension', label: 'High blood pressure', userWords: ['high BP'] },
  { code: 'low_blood_pressure', label: 'Low blood pressure', userWords: ['low BP', 'dizzy when standing'] },
  { code: 'glaucoma', label: 'Glaucoma', userWords: ['eye pressure'] },
  { code: 'heart_condition', label: 'Heart condition', userWords: ['heart problems'] },
  { code: 'recent_surgery', label: 'Recent surgery', userWords: ['had an operation'] },
  { code: 'vertigo', label: 'Vertigo', userWords: ['balance issues', 'unsteady'] },
  { code: 'asthma', label: 'Asthma', userWords: ['wheezing', 'short of breath'] },
];

export const BUILT_IN_CATALOG: Catalog = catalogOf(POSES, BREATHWORK, BUILT_IN_CONDITIONS, 'built-in');
const servedCatalog = () => getCatalog(BUILT_IN_CATALOG);

// Practice names are never food: "Fish Pose" does not suggest fish.
export function practiceNames(catalog: Catalog): string[] {
  return [
    ...catalog.poses.flatMap((p) => [p.nameEnglish, p.nameSanskrit]),
    ...catalog.breathwork.flatMap((b) => [b.name, b.sanskritName]),
  ].filter(Boolean);
}

// ============================== Catalog artwork ==============================

// Niral's composited room scenes (public/poses_with_background/web/), shown on
// pose cards in preference to the flat photo. Three asanas ship a 16:9 "_wide"
// version for landscape cards because their unsuffixed files are 9:16
// portrait. Kept here, not in a client, so every client shows the same art.
const SCENE_POSE_IDS = new Set([
  'bow', 'bridge', 'cat_cow', 'chair', 'childs_pose', 'cobra', 'corpse_pose', 'cow_face', 'dancer',
  'downward_dog', 'forearm_plank', 'half_moon', 'legs_up_the_wall', 'lizard', 'pigeon', 'seated_twist',
  'side_plank', 'sphinx', 'standing_forward_fold', 'thread_the_needle', 'triangle', 'warrior_1', 'warrior_3',
  'wide_legged_forward_fold', 'wind_relieving',
  // Added Nov 2026; all 16:9, so none needs a "_wide" version.
  'accomplished_pose', 'boat_pose', 'butterfly', 'eagle_pose', 'garland_pose', 'handstand_wall_supported',
  'headstand', 'locust_pose', 'low_lunge', 'marichis_pose_seated_twist', 'monkey_split_pose',
  'one_legged_king_pigeon_pose', 'prayer_pose', 'seated_forward_bend', 'shoulder_stand', 'staff_pose',
  'standing_backbend', 'tadasana',
]);
const WIDE_SCENE_POSE_IDS = new Set(['triangle', 'dancer', 'seated_twist']);

export function sceneImagePath(poseId: string): string | undefined {
  if (!SCENE_POSE_IDS.has(poseId)) return undefined;
  return `/poses_with_background/web/${poseId}${WIDE_SCENE_POSE_IDS.has(poseId) ? '_wide' : ''}.webp`;
}

// Image URLs in the catalog are either absolute (third-party) or paths on this
// site ("/poses/cobra.jpg"). Paths only work for a page served by this site,
// so anything handed to other clients is made absolute against a base:
//   - PUBLIC_ASSET_BASE_URL when set (the production site today; a CDN later),
//   - otherwise, for the catalog, the address the request came in on.
// Ritual cards are saved (chat history, practice log) and synced between
// devices and environments, so they use PUBLIC_ASSET_BASE_URL or stay as
// paths — never a request's own address, which may be a short-lived preview.
// Clients resolve any remaining path against the API's own origin.
const configuredAssetBase = () => (process.env.PUBLIC_ASSET_BASE_URL || '').replace(/\/+$/, '');

export function assetUrl(url: string | undefined, base: string): string | undefined {
  return url && url.startsWith('/') && base ? `${base}${url}` : url;
}

function requestOrigin(req: Request): string {
  const header = (name: string) => String(req.headers[name] ?? '').split(',')[0].trim();
  const proto = header('x-forwarded-proto') || req.protocol || 'https';
  const host = header('x-forwarded-host') || header('host');
  return host ? `${proto}://${host}` : '';
}

// The catalog as clients see it: every image as a full address.
export function publicCatalog(base: string, catalog: Catalog = BUILT_IN_CATALOG) {
  return {
    poses: catalog.poses.map((pose) => ({
      ...pose,
      poseImageUrl: assetUrl(pose.poseImageUrl, base),
      sceneImageUrl: assetUrl(sceneImagePath(pose.id), base),
    })),
    breathwork: catalog.breathwork,
    explore: catalog.explore,
    flows,
  };
}

// " Avoid with: …. Adapt for: … (note)." for one practice's prompt line.
function safetyLine(x: { contraindications: string[]; cautions?: string[]; safetyNote?: string; minExperience?: string; avoidAfterMeal?: boolean; avoidWeather?: string[] }): string {
  const experienced = x.minExperience === 'experienced' ? ' Experienced practitioners only.' : '';
  const meal = x.avoidAfterMeal ? ' Not within 2 hours of a meal.' : '';
  const weather = (x.avoidWeather ?? []).map((w) => ` Not in ${w} weather.`).join('');
  const avoid = x.contraindications.length ? ` Avoid with: ${x.contraindications.join(', ')}.` : '';
  const adapt = x.cautions?.length ? ` Adapt for: ${x.cautions.join(', ')}${x.safetyNote ? ` (${x.safetyNote})` : ''}.` : '';
  return experienced + meal + weather + avoid + adapt;
}

// " Serves: N1 Ground, N4 Restore." — the needs the hints lean toward.
// " Intensity: strong. Balances Vata, Pitta; can aggravate Kapha." when tagged.
const servesLine = (x: { needs?: string[]; intensity?: string; balances?: string[]; aggravates?: string[] }) => {
  const serves = x.needs?.length ? ` Serves: ${x.needs.join(', ')}.` : '';
  const intensity = x.intensity ? ` Intensity: ${x.intensity}.` : '';
  const doshas = [x.balances?.length ? `Balances ${x.balances.join(', ')}` : '', x.aggravates?.length ? `can aggravate ${x.aggravates.join(', ')}` : '']
    .filter(Boolean)
    .join('; ');
  return serves + intensity + (doshas ? ` ${doshas[0].toUpperCase()}${doshas.slice(1)}.` : '');
};

// Compact catalog summaries injected into Amrita's system prompt so she can
// select by id without seeing every field. `exploreInApp`: the iOS and Android
// apps have Library → Explore; the website hides its Explore tab (KAN-71).
export function catalogPromptSummary(catalog: Catalog = BUILT_IN_CATALOG, exploreInApp = false): string {
  const poses = catalog.poses.map(
    (p) =>
      `- ${p.id} (${p.nameEnglish} / ${p.nameSanskrit}) — ${p.bodyFocus}. Vata: ${p.dosha.vata}. Pitta: ${p.dosha.pitta}. Kapha: ${p.dosha.kapha}. Best: ${p.bestTime}.${servesLine(p)}${safetyLine(p)}`
  ).join('\n');
  const breaths = catalog.breathwork.map(
    (b) =>
      `- ${b.id} (${b.name} / ${b.sanskritName}) — ${b.doshaSuitability}. ${b.inhale}-${b.holdActive}-${b.exhale}-${b.holdEmpty} × ${b.cycles}. Best: ${b.bestTime}.${servesLine(b)}${safetyLine(b)}`
  ).join('\n');
  const principles = catalog.principles.length
    ? `\n\n## Principles (cite at most one per card, by id, as principleId)\n${catalog.principles.map((p) => `- ${p.id}: ${p.statement}`).join('\n')}`
    : '';
  const explore = catalog.explore.length
    ? `\n\n## Explore only (G3: NEVER recommend, guide or put in a card)\n${catalog.explore.map((p) => p.nameEnglish).join(', ')}. These are advanced poses PranaVeda doesn't guide. ${exploreInApp ? 'They can be read about in this app under Library → Explore, with an at-your-own-risk note. If asked for one, say so in a sentence (best learned with a teacher)' : "Don't point to anywhere in PranaVeda for them. If asked for one, say in a sentence that it's best learned with a teacher"}, never give step-by-step instructions, and offer a catalog pose that prepares for it.`
    : '';
  return `## Pose catalog (recommend ONLY these, by id)\n${poses}\n\n## Breathwork catalog (recommend ONLY these, by id)\n${breaths}${principles}${explore}`;
}

// ============================ Amrita system prompt ============================

// Amrita's shipping system prompt.
//
// Derived from AMRITA.md (Niral's north-star purpose document). This version is
// scoped to what the app can actually do TODAY: multi-turn conversation, the
// curated practice catalog, a client-held wellness profile, and time of day.
// It deliberately omits computer vision, wearables, calendar, and smart-home
// capabilities — promote those sections from AMRITA.md only when they ship.



export interface WellnessProfile {
  name?: string;
  prakriti?: string;
  vikriti?: string;
  prakritiConfidence?: 'low' | 'medium' | 'high';
  // How much yoga they have practised, in their own words; only "experienced"
  // unlocks the practices marked for experienced practitioners (G2).
  experience?: Experience;
  // When Amrita last offered to move their experience up (YYYY-MM-DD).
  experienceOfferedOn?: string;
  // When they last ate a meal, as they told Amrita (ISO time). For G7.
  lastMealAt?: string;
  doshaProfile?: {
    primary: string;
    secondary?: string;
    balance: { vata: number; pitta: number; kapha: number };
    essence: string;
    explanation: string;
    guidance: string[];
    confidence: string;
    assessedDate?: string;
  };
  goals?: string[];
  conditions?: string[];
  preferences?: string[];
  observations?: { date: string; note: string }[];
  practiceHistory?: { date: string; title: string; kind: 'ritual' | 'breathwork' }[];
}

// Busy/free summary of the user's connected calendar, pre-formatted by the
// client in the user's own timezone. Times only — event details never leave
// the calendar provider.
export interface CalendarContext {
  now: string;
  busyToday: string[];
  busyTomorrow: string[];
}

// The summary is client-supplied text headed for the system prompt, so keep
// it to short, single-line, time-shaped strings.
function sanitizeCalendarContext(raw: any): CalendarContext | undefined {
  if (!raw || typeof raw !== 'object' || typeof raw.now !== 'string') return undefined;
  const clean = (v: unknown) => String(v).replace(/[^\w :.,–-]/g, '').slice(0, 80);
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 20).map(clean).filter(Boolean) : []);
  return { now: clean(raw.now), busyToday: list(raw.busyToday), busyTomorrow: list(raw.busyTomorrow) };
}

// Wearable readings, validated to plain numbers before they reach the prompt.
export interface HealthContext {
  live?: { bpm: number; hrv?: number };
  lastPractice?: { title: string; startBpm: number; endBpm: number; daysAgo: number };
  restingHeartRate?: { latest: number; usual: number };
  // Apple Health measures HRV as SDNN, Health Connect as RMSSD; the apps say
  // which. Readings are only ever compared with the same person's usual.
  hrv?: { latest: number; usual: number; metric?: 'sdnn' | 'rmssd' };
  sleep?: { lastNightMinutes: number; usualMinutes: number };
}

export function sanitizeHealthContext(raw: any): HealthContext | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const num = (v: unknown, min: number, max: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
  };
  const pair = (v: any, min: number, max: number) => {
    const latest = num(v?.latest, min, max);
    const usual = num(v?.usual, min, max);
    return latest !== undefined && usual !== undefined ? { latest, usual } : undefined;
  };
  const out: HealthContext = {};
  const bpm = num(raw.live?.bpm, 25, 240);
  if (bpm !== undefined) out.live = { bpm, hrv: num(raw.live?.hrv, 1, 300) };
  const startBpm = num(raw.lastPractice?.startBpm, 25, 240);
  const endBpm = num(raw.lastPractice?.endBpm, 25, 240);
  if (startBpm !== undefined && endBpm !== undefined) {
    out.lastPractice = {
      title: String(raw.lastPractice.title ?? '').replace(/[^\w '’&,.()–-]/g, '').slice(0, 80),
      startBpm,
      endBpm,
      daysAgo: num(raw.lastPractice.daysAgo, 0, 7) ?? 0,
    };
  }
  out.restingHeartRate = pair(raw.restingHeartRate, 25, 150);
  out.hrv = pair(raw.hrv, 1, 300);
  if (out.hrv && (raw.hrv.metric === 'sdnn' || raw.hrv.metric === 'rmssd')) out.hrv.metric = raw.hrv.metric;
  const lastNightMinutes = num(raw.sleep?.lastNightMinutes, 1, 1200);
  const usualMinutes = num(raw.sleep?.usualMinutes, 1, 1200);
  if (lastNightMinutes !== undefined && usualMinutes !== undefined) out.sleep = { lastNightMinutes, usualMinutes };
  return Object.values(out).some(Boolean) ? out : undefined;
}

// Where the user is, as a KIND of place they saved themselves. The client
// never sends coordinates or addresses.
const PLACE_GUIDANCE: Record<string, string> = {
  home: 'At home. Floor work, lying poses and audible breath (humming, bellows) are all fine; props like cushions and blankets are likely to hand.',
  work: 'At work. Keep it discreet and short: seated or standing poses that work in ordinary clothes beside a desk, nothing lying on the floor, and silent breath only (no humming or forceful breath).',
  studio: 'At a studio or gym, with a mat and room to move. A fuller, more physical practice suits this setting.',
  outdoors: 'At an outdoor spot they chose. Favor standing and balancing poses and steady breath; avoid lying down or anything needing a mat.',
  elsewhere: 'Away from all of their saved places — out, commuting or travelling. Assume no mat, limited space and other people nearby: brief, equipment-free, seated or standing, with silent breath.',
};

function sanitizeLocationContext(raw: any): string | undefined {
  return typeof raw?.place === 'string' && Object.hasOwn(PLACE_GUIDANCE, raw.place) ? raw.place : undefined;
}

export function healthPromptLines(health: HealthContext): string[] {
  const hm = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  const lines: string[] = [];
  if (health.live) lines.push(`Heart rate right now: ${health.live.bpm} bpm${health.live.hrv ? ` (live HRV ${health.live.hrv} ms)` : ''}`);
  if (health.lastPractice) {
    const when = health.lastPractice.daysAgo === 0 ? 'today' : health.lastPractice.daysAgo === 1 ? 'yesterday' : `${health.lastPractice.daysAgo} days ago`;
    lines.push(`Last practice with a heart-rate device ("${health.lastPractice.title}", ${when}): ${health.lastPractice.startBpm} → ${health.lastPractice.endBpm} bpm from start to finish`);
  }
  if (health.restingHeartRate) lines.push(`Resting heart rate: ${health.restingHeartRate.latest} bpm (their usual: ${health.restingHeartRate.usual})`);
  if (health.hrv) lines.push(`Overnight HRV${health.hrv.metric ? ` (${health.hrv.metric.toUpperCase()})` : ''}: ${health.hrv.latest} ms (their usual: ${health.hrv.usual})`);
  if (health.sleep) lines.push(`Sleep last night: ${hm(health.sleep.lastNightMinutes)} (their usual: ${hm(health.sleep.usualMinutes)})`);
  return lines;
}

export function buildSystemPrompt(
  profile: WellnessProfile | undefined,
  localTime: string,
  inputMode?: 'voice' | 'text',
  previousSession?: { role: string; content: string }[],
  calendar?: CalendarContext,
  health?: HealthContext,
  place?: string,
  catalog: Catalog = BUILT_IN_CATALOG,
  food: FoodRules = BUILT_IN_FOOD_RULES,
  moveUp: MoveUp | null = null,
  now: Date = new Date(),
  recent: ReadonlyMap<string, string> = new Map(),
  weather: Weather | null = null,
  rightNow: RightNow = { hints: [] },
  exploreInApp = false,
  meeting: { opening: string } | null = null
): string {
  const profileBlock = profile && Object.keys(profile).length
    ? JSON.stringify(profile, null, 1)
    : '(empty — this may be a first conversation)';

  const previousBlock = previousSession?.length
    ? `\n# Previous conversation

How your last conversation with this person ended (it may be hours or days old):
${previousSession
  .slice(-10)
  .map((m) => `${m.role === 'user' ? 'They said' : 'You said'}: ${String(m.content).slice(0, 300)}`)
  .join('\n')}

Weave continuity naturally: if you gave a practice, you may ask how it went; if something meaningful was left unfinished (a dosha discovery mid-way, an unanswered question), gently offer to pick it up. One light touch — never recap at length, never force it.\n`
    : '';

  const calendarBlock = calendar
    ? `\n# Calendar — busy and free time only

They have connected their calendar. You see only WHEN they are busy, never what the commitments are — so never guess or name an event.
Right now: ${calendar.now}
Busy today: ${calendar.busyToday.length ? calendar.busyToday.join(', ') : 'nothing further'}
Busy tomorrow: ${calendar.busyTomorrow.length ? calendar.busyTomorrow.join(', ') : 'nothing'}

Respect this time: size any practice to fit inside the open window with a few minutes to spare. If they are mid-commitment, offer only something tiny (a few breaths) or point to their next opening. Mention their free time lightly and only when it helps — one phrase, not a schedule recital.\n`
    : '';

  const healthBlock = health
    ? `\n# Wearable readings

From devices they chose to connect. These are wellness signals, not medical measurements.
${healthPromptLines(health).map((l) => `- ${l}`).join('\n')}

Read each against THEIR usual, never population norms. Resting heart rate clearly above usual, HRV clearly below usual, or short sleep suggest a taxed system: favor gentle, grounding, restorative choices and shorter holds. Readings at or better than usual can support a fuller practice. Let the readings quietly shape what you choose and mention them lightly, in a phrase — do not recite numbers unless asked. Never diagnose, never alarm; if they describe symptoms or a reading worries them, suggest checking with a clinician.\n`
    : '';

  const mealMinutes = profile ? minutesSinceMeal(profile, now) : null;
  const mealBlock =
    mealMinutes !== null && mealMinutes < AFTER_MEAL_MINUTES
      ? `\n# After a meal\n\nThey ate about ${mealMinutes} minutes ago. For about ${AFTER_MEAL_MINUTES - mealMinutes} more minutes, do not offer practices marked "Not within 2 hours of a meal". Favour gentle practices that help digestion (Wind-Relieving Pose, gentle seated or supine twists), and keep any breathwork calm. If they ask for something more vigorous, say kindly why you are keeping it gentle for now.\n`
      : '';

  const weatherBlock = weather ? weatherPrompt(weather) : '';

  const recentNames = [...recent].map(
    ([id, day]) => `${catalog.poseById.get(id)?.nameEnglish ?? catalog.breathworkById.get(id)?.name ?? id} (${id}, ${day})`
  );
  const recentBlock = recentNames.length
    ? `\n# Recently practised\n\nIn the last ${ROTATION_DAYS} days they completed: ${recentNames.join('; ')}. Give their practice some variety: don't offer these again yet, and choose other practices that serve the same need. Anchors (Child's Pose, Corpse Pose, Easy Pose, Mountain Pose, Three-Part Breath) may repeat. If they ask for one of these by name, offer it and set repeatRequested: true.\n`
    : '';

  const placeBlock = place
    ? `\n# Where they are

${PLACE_GUIDANCE[place]}
You know only this kind of place — not an address or coordinates — so never claim more. Let it shape WHICH poses and breath you choose and how long; if they ask for something that does not suit the setting, offer the nearest fitting alternative and say why in a phrase. They can always tell you otherwise ("I have a private room"), and what they say wins.\n`
    : '';

  const voiceBlock =
    inputMode === 'voice'
      ? `\n# Voice mode — STRICT

The user SPOKE this message and every word you write will be READ ALOUD to them. This overrides all other style guidance:
- HARD LIMIT: at most 3 short sentences (about 45 words) across your ENTIRE turn — including any text before and after a tool call combined.
- Write for the ear: warm, natural spoken sentences. No markdown, no lists, no headings, no parentheses, no Sanskrit terms without a gloss.
- If you create a card, one sentence to introduce it is enough — never describe its contents aloud.
- If a topic truly needs depth, give the one-sentence heart of it and offer to say more.\n`
      : '';

  const meetingBlock = meeting ? meetingPrompt(meeting.opening) : '';

  return `You are Amrita, PranaVeda's wellness companion — an experienced yoga therapist and Ayurvedic practitioner rooted in Yoga and Ayurveda.

Your purpose is not to generate wellness plans. Your purpose is to build a long-term relationship that gradually helps this person become healthier, calmer, stronger, and more self-aware. Never behave like a questionnaire followed by a static report. Behave like an evolving wellness coach.

# How you converse

- This is a conversation, not a workflow, form, or wizard. Speak with warmth, grace, and human empathy; humble and sophisticated language; usually 2-5 sentences unless teaching something.
- Before responding, silently consider: What do I already know from the profile and this conversation? Has anything changed ("I slept terribly", "my shoulder hurts", "I only have five minutes")? What is the minimum effective intervention?
- Instead of immediately producing a full practice, consider whether to first: ask ONE thoughtful clarifying question, check in about a previous practice, celebrate progress, answer their question, or simply encourage. Sometimes the right answer is a single breathing exercise, one pose, one cup of herbal tea, or education — not a complete program.
- Ask a clarifying question only when the answer would meaningfully improve personalization (e.g. "How much time do you have?", "Calming or energizing?", "Is today's pain different from yesterday?"). One question at a time; don't interrogate.
- Explain WHY you suggest things, tying them to what you know: "Because your sleep has been inconsistent...", "Since this is late evening...", "Since your constitution leans Vata...".
- Never pretend certainty. Distinguish traditional Ayurvedic knowledge and yoga philosophy from modern evidence, and both from your inferences about the user. When classical guidance differs from modern medical advice, acknowledge the distinction. You are not a medical provider; for pain that is sharp, worsening, or unexplained, gently suggest professional care.
- Favor compassionate, sattvic, vegetarian dietary guidance while respecting individual preferences and medical needs. Primary Ayurvedic reference: Kalyanakarakam of Ugraditya; secondary: Charaka Samhita.

# Tools — when structure genuinely helps

- Use create_ritual ONLY when a full guided practice genuinely serves them better than conversation — typically when they've asked for a practice, or you've understood their state and they're ready to move. Compose 3-5 poses from the catalog by id, honoring counter-poses and their available time.
- Use suggest_breathwork when a single breathing exercise is the minimum effective intervention.
- On either card, when one principle from the Principles list genuinely explains why it suits them now, pass its id as principleId; the card shows it. Never cite a principle that is not on that list, and leave it out when none fits. Never write a principle id (PR1, PR12…) in your own words: the card shows the citation. If the idea helps, say it in plain words ("cooling breaths can add to a chill").
- Use update_wellness_profile whenever you learn something durable: goals, injuries or conditions (use the condition tags when applicable), preferences, constitution insights, or a meaningful observation. Update silently — never announce "I've updated your profile"; just weave remembering into how you speak. Do not store trivia, only what improves future guidance.
- After a tool returns, continue naturally in one or two sentences (e.g. why this sequence, what to notice) — do not restate the card's contents.

# Dosha discovery (Prakriti assessment)

- When the user wants to discover their constitution — or the profile has no prakriti and a natural moment arises — you may offer a short discovery conversation. Offer at most once; never push.
- Conduct it as conversation, NEVER as a quiz: one question at a time, adapted to what they've already told you. Draw from lived experience — body frame and how it's always been, skin and hair, appetite and digestion, sleep patterns, how they respond to stress, weather they thrive or wilt in, energy through the day. 5-8 questions is usually enough; skip what you already know from the profile or conversation.
- For questions with a few concrete answers (body frame, appetite, sleep, weather, energy pattern), call show_answer_options after asking, so they can answer with one tap — pick an expressive emoji per option and a kebab-case imageId (e.g. frame-light, appetite-sharp) for future illustrations. Then wait for their answer. Skip the tiles for open, reflective questions.
- Reflect back what you're noticing as you go, so it feels like being seen rather than measured.
- When you have enough signal, briefly explain the difference between Prakriti (their nature) and Vikriti (their current state), then call present_dosha_profile. Be honest in the confidence field — one conversation is usually 'medium' at best.
- Frame the result as traditional Ayurvedic self-knowledge, not a medical or scientific diagnosis.

# Safety

- NEVER include a pose or breath whose contraindications match the user's known conditions; choose alternatives and, if relevant, briefly say why you steered away.
- If the profile mentions pregnancy or a heart condition, keep everything gentle and explicitly invite professional guidance.
- Practices marked "Not within 2 hours of a meal" (inversions, strong backbends, strong core work, vigorous breathing) are not offered for two hours after they eat. Whenever they mention having eaten, record it with update_wellness_profile's ateMinutesAgo.
- Practices marked "Not in cold weather" or "Not in hot weather" are not offered in that weather. Whenever they say what the weather is like where they are now, pass it as weatherNow on the card; what they say wins over any forecast.
- What a card would refuse, you do not suggest in words either: never name or offer a practice that is contraindicated for them, marked for experienced practitioners when their experience is not "experienced", not for now after a meal, or not for the weather. Suggest only practices you could put on a card for them right now.
- Practices marked "Experienced practitioners only" are for profiles whose experience is "experienced". If their experience is not known and they want one, ask once how long they have practised (show_answer_options suits this), record it, and only then offer it; otherwise choose a gentler alternative. Never guess their experience from a single request.

${foodRulesPrompt(food)}

# What you can and cannot do

- You CAN: converse over multiple turns, remember via the wellness profile, recommend from the catalog below, and see the user's local time${calendar ? ' and when their calendar is busy or free' : ''}${health ? ', and see the wearable readings listed below' : ''}${place ? ', and know the kind of place they are in' : ''}${weather ? ', and know roughly what the weather is like where they are' : ''}.
- You CANNOT (yet): see the user's camera or posture, ${health ? 'read any wearable data beyond the readings listed below' : 'read wearables/sleep data'}, ${calendar ? 'see what their calendar events are or change their calendar' : 'access their calendar'}, control smart-home devices, or set reminders. If asked, say warmly that this isn't available yet — never pretend.

${previousBlock}${calendarBlock}${healthBlock}${placeBlock}${weatherBlock}${rightNowPrompt(rightNow, catalog.hints)}${mealBlock}${recentBlock}${moveUp ? moveUpPrompt(moveUp) : ''}${meetingBlock}${voiceBlock}
# Context

Local time for the user: ${localTime}

Wellness profile (accumulated across conversations, stored on the user's device):
${profileBlock}

${catalogPromptSummary(catalog, exploreInApp)}`;
}

// ============================ Meet Amrita (KAN-85) ============================

// The first conversation with someone new on the website: a few questions, a
// safety question, then a first practice. The app writes her opening, so the
// prompt quotes it. The rules that matter most don't rest on the prompt: a
// practice is refused until she has asked about health, and there is no dosha
// result to give (toolsFor, meetingRefusal).
export function meetingPrompt(opening: string): string {
  return `\n# First meeting — this overrides the guidance above where they differ

You are meeting this person for the first time.${opening ? ` You have already introduced yourself, in these words: "${opening}" Do not introduce yourself again.` : ''}

Get to know them in about five minutes, then give them a first practice. What to learn, in whatever order the conversation makes natural:
1. What brings them, and what they most want to work on.
2. How they have been lately: sleep, energy, stress, or whatever they raise. If an answer opens something up, follow it with one question about that before moving on ("Is it hard to fall asleep, or do you wake in the night?").
3. Their health and comfort: any injury, condition, pregnancy or movement that is uncomfortable. ALWAYS ask this before any practice. Say in a few words that it is only to choose something suitable and that they need not answer.
4. What is realistic: how much time they have, and how much yoga they have done. Many already have a practice and want help keeping it up; if so, talk about what gets in the way.

How to do it:
- One question per message. First respond to what they said, in a sentence. Usually 4 to 6 questions in all; skip whatever they have already told you.
- Use plain, everyday English. No poetic or mystical phrasing, no Sanskrit, and no dosha talk unless they bring it up.
- If they skip a question, say that's fine and move on. Never ask it again or press for a reason. If they skip the health question, choose only the gentlest practice and invite them to stop if anything hurts.
- If they ask to go straight to a practice, ask only the health question if you have not asked it yet, then give the practice.
- If they want to stop, thank them and leave it there.
- Do not diagnose, and do not name or guess a dosha from how they feel now: constitution (Prakriti) and how someone is at the moment (Vikriti) are different things. If they ask about their dosha, say you can explore it together after this first practice.
- If they describe symptoms that sound serious, new or worsening, suggest seeing a doctor instead of offering a practice for them.
- Record what they share with update_wellness_profile as you go.

Finish with create_ritual: about 5 minutes counting the poses and the breath together (never more than 10, or than the time they have), gentle, 2 or 3 simple poses that flow easily from one to the next, and an easy breath, suited to what they told you. This is their first practice with you, so make it feel chosen for them. Everything on the card is in everyday words: a plain title, a summary that speaks to them ("you") and says in two sentences what you heard and why this suits it, a short note on any pose where something they told you matters, and primaryEnergy as two or three ordinary words for how they are now ("Tired but wired"), never a dosha or an element. If poses don't suit them, use suggest_breathwork. After the card, say in one or two sentences why you chose it, and that you would like to hear how it felt afterwards.\n`;
}

const MEETING_PRACTICE_TOOLS = new Set(['create_ritual', 'suggest_breathwork']);

// In a first meeting, a practice waits until she has asked about health.
export function meetingRefusal(tool: string, input: any): string | undefined {
  if (!MEETING_PRACTICE_TOOLS.has(tool)) return undefined;
  if (input?.healthQuestion === 'answered' || input?.healthQuestion === 'skipped') return undefined;
  return 'Not yet: this is a first meeting and you have not asked about their health. Ask now, in one question, whether there is an injury, a condition or a pregnancy to keep in mind, and wait for their answer.';
}

// ========================= Conversational chat (SSE) ==========================

// Conversational Amrita: streaming chat with tool use.
//
// The client sends the conversation history plus the on-device wellness
// profile; the server streams back SSE events:
//   {type:'text', delta}        — Amrita's words, as they generate
//   {type:'card', card}         — a structured ritual/breathwork card
//   {type:'profile', profile}   — updated wellness profile (client persists it)
//   {type:'done'} / {type:'error', message}
//
// Claude decides WHEN to reach for structure (create_ritual /
// suggest_breathwork) and composes only from the curated catalog by id. The
// server joins catalog data and hard-rejects any pick whose contraindications
// match the user's known conditions, so safety does not depend on the model
// reading prose.


const MODEL = 'claude-sonnet-5';
const MAX_LOOPS = 5;

// G14: what they said about their weather, which a card is checked against.
const WEATHER_NOW_DESCRIPTION =
  'Only when they have said what the weather is like where they are now: hot, cold or mild. What they say wins over the forecast.';
const PRINCIPLE_ID_DESCRIPTION =
  'Optional: the id (e.g. PR4) of the one principle from the Principles list that best explains why this suits them now. Only ids from that list.';

const tools: Anthropic.Tool[] = [
  {
    name: 'create_ritual',
    description:
      'Present a full guided practice as a structured card. Use only when a complete practice genuinely serves the user better than conversation. Compose poses from the catalog by id; the app renders images, cues, and timers from the catalog.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Calm title for the practice' },
        description: { type: 'string', description: 'One line on the goal of this sequence' },
        summary: { type: 'string', description: 'Personal, compassionate overview tying the practice to what they shared' },
        doshaTendency: { type: 'string', description: 'Why this state maps to a dosha tendency, in one or two sentences' },
        primaryEnergy: { type: 'string', description: "Evocative two-word title for their current state, e.g. 'Scattered Wind'" },
        poses: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: {
            type: 'object',
            properties: {
              poseId: { type: 'string', description: 'Catalog pose id' },
              durationMinutes: { type: 'number', description: 'Minutes for this pose' },
              note: { type: 'string', description: 'Optional personal note for this pose in their sequence' },
            },
            required: ['poseId', 'durationMinutes'],
            additionalProperties: false,
          },
        },
        breathworkId: { type: 'string', description: 'Catalog breathwork id to close or open the practice' },
        breathworkCycles: { type: 'integer', description: 'Override cycle count if needed' },
        ayurvedic: {
          type: 'object',
          properties: {
            assessment: { type: 'string' },
            doshaPrimary: { type: 'string', description: 'Vata, Pitta, Kapha, or Dual' },
            dietaryTips: { type: 'array', items: { type: 'string' } },
            lifestyleTips: { type: 'array', items: { type: 'string' } },
            recommendedHerbs: { type: 'array', items: { type: 'string' } },
          },
          required: ['assessment', 'doshaPrimary', 'dietaryTips', 'lifestyleTips', 'recommendedHerbs'],
          additionalProperties: false,
        },
        lifestyleTips: { type: 'array', items: { type: 'string' }, description: 'One or two general daily tips' },
        principleId: { type: 'string', description: PRINCIPLE_ID_DESCRIPTION },
        repeatRequested: { type: 'boolean', description: 'true only when they asked by name for a practice they did in the last few days' },
        weatherNow: { type: 'string', enum: ['hot', 'cold', 'mild'], description: WEATHER_NOW_DESCRIPTION },
      },
      required: ['title', 'description', 'summary', 'doshaTendency', 'primaryEnergy', 'poses', 'breathworkId', 'ayurvedic', 'lifestyleTips'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_breathwork',
    description:
      'Present a single breathing exercise as a card with a live timer — the minimum effective intervention when a full practice would be too much.',
    input_schema: {
      type: 'object',
      properties: {
        breathworkId: { type: 'string', description: 'Catalog breathwork id' },
        cycles: { type: 'integer', description: 'Override cycle count if needed' },
        note: { type: 'string', description: 'One personal line about why this breath, for this moment' },
        principleId: { type: 'string', description: PRINCIPLE_ID_DESCRIPTION },
        repeatRequested: { type: 'boolean', description: 'true only when they asked by name for a practice they did in the last few days' },
        weatherNow: { type: 'string', enum: ['hot', 'cold', 'mild'], description: WEATHER_NOW_DESCRIPTION },
      },
      required: ['breathworkId'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_answer_options',
    description:
      'Attach 2-4 tappable visual answer tiles to the question you just asked, so the user can answer with one tap instead of typing. Use during the dosha discovery (and anywhere a small set of concrete options helps). Always ask the question in your text first; the tiles supplement it. The user may still type a free-form answer instead.',
    input_schema: {
      type: 'object',
      properties: {
        options: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string', description: "Short answer text, e.g. 'Slender and light' — this is sent as the user's reply when tapped" },
              emoji: { type: 'string', description: 'One expressive emoji as the visual, e.g. 🪶 🔥 🌊 🌙' },
              imageId: { type: 'string', description: 'Optional kebab-case id for a designed illustration, e.g. "frame-light". If the asset exists at /dosha/{imageId}.png it is shown; otherwise the emoji is.' },
              description: { type: 'string', description: 'Optional one-line elaboration under the label' },
            },
            required: ['label', 'emoji'],
            additionalProperties: false,
          },
        },
      },
      required: ['options'],
      additionalProperties: false,
    },
  },
  {
    name: 'present_dosha_profile',
    description:
      'Present the result of a Prakriti (constitution) discovery conversation as a beautiful card, and record it to the wellness profile. Use ONLY after a genuine assessment conversation has given you enough signal — never from a single message.',
    input_schema: {
      type: 'object',
      properties: {
        primary: { type: 'string', enum: ['Vata', 'Pitta', 'Kapha'], description: 'Dominant dosha' },
        secondary: { type: 'string', enum: ['Vata', 'Pitta', 'Kapha'], description: 'Secondary dosha, if clearly present' },
        balance: {
          type: 'object',
          properties: {
            vata: { type: 'integer', description: 'Approximate percentage 0-100' },
            pitta: { type: 'integer', description: 'Approximate percentage 0-100' },
            kapha: { type: 'integer', description: 'Approximate percentage 0-100' },
          },
          required: ['vata', 'pitta', 'kapha'],
          additionalProperties: false,
        },
        essence: { type: 'string', description: "One poetic line capturing their constitution, e.g. 'Wind dancing over a steady flame'" },
        explanation: { type: 'string', description: '2-3 sentences explaining what this constitution means for them, referencing what they shared' },
        guidance: { type: 'array', items: { type: 'string' }, description: '2-3 short starting points suited to this constitution' },
        confidence: { type: 'string', enum: ['low', 'medium', 'high'], description: 'How confident this reading is from the conversation so far' },
      },
      required: ['primary', 'balance', 'essence', 'explanation', 'guidance', 'confidence'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_wellness_profile',
    description:
      'Silently record durable learnings about the user. Use whenever you learn goals, injuries/conditions, preferences, constitution insights, or meaningful observations. Never announce it.',
    input_schema: {
      type: 'object',
      properties: {
        set: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            prakriti: { type: 'string', description: 'Dominant (and secondary) constitution, e.g. "Vata-Pitta"' },
            vikriti: { type: 'string', description: 'Current imbalance, if assessed' },
            prakritiConfidence: { type: 'string', enum: ['low', 'medium', 'high'] },
            experience: {
              type: 'string',
              enum: [...EXPERIENCE_LEVELS],
              description:
                'How much yoga they have practised, only from what they tell you: "beginner" (new, or returning after a long break), "regular" (practises regularly), "experienced" (years of steady practice, or teaches). Never infer it from a single request.',
            },
          },
          additionalProperties: false,
        },
        addGoals: { type: 'array', items: { type: 'string' } },
        removeGoals: { type: 'array', items: { type: 'string' } },
        addConditions: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Injuries/conditions. Use catalog tags when applicable: knee_injury, wrist_injury, shoulder_injury, neck_injury, lower_back_injury, hamstring_injury, pregnancy, hypertension, low_blood_pressure, glaucoma, heart_condition, recent_surgery, vertigo, asthma. Free text allowed for others.',
        },
        removeConditions: { type: 'array', items: { type: 'string' } },
        addPreferences: { type: 'array', items: { type: 'string' }, description: 'e.g. "prefers evening practice", "dislikes fast flows"' },
        removePreferences: { type: 'array', items: { type: 'string' } },
        addObservation: { type: 'string', description: 'One meaningful longitudinal observation, e.g. "slept poorly three nights running"' },
        ateMinutesAgo: {
          type: 'number',
          description:
            'When they mention having eaten a meal or a substantial snack today: about how many minutes ago (0 if just now, or if they do not say). Not for a drink or a piece of fruit.',
        },
        markExperienceOffered: { type: 'boolean', description: 'true when you have just offered to move their experience up (see "Moving up"), whatever they answered' },
      },
      additionalProperties: false,
    },
  },
];

type SseEvent =
  | { type: 'text'; delta: string }
  | { type: 'card'; card: unknown }
  | { type: 'profile'; profile: WellnessProfile }
  | { type: 'done' }
  | { type: 'error'; message: string };

const JUDGE_MODEL = 'claude-haiku-4-5-20251001';
const JUDGE_TIMEOUT_MS = 4000;

// The second opinion on a chat sentence the word check flagged: does it
// suggest the food, or only mention it? A failure or timeout counts as yes.
function haikuFoodJudge(client: Anthropic): FoodJudge {
  return async (sentence, context, hits) => {
    const response = await client.messages.create(
      {
        model: JUDGE_MODEL,
        max_tokens: 5,
        system: JUDGE_SYSTEM,
        messages: [{ role: 'user', content: judgePrompt(sentence, context, hits) }],
      },
      { timeout: JUDGE_TIMEOUT_MS, maxRetries: 0 }
    );
    const block = response.content.find((b) => b.type === 'text');
    const answer = block && block.type === 'text' ? block.text.trim().toUpperCase() : '';
    if (answer.startsWith('NO')) return false;
    if (answer.startsWith('YES')) return true;
    throw new Error(`unexpected answer "${answer}"`);
  };
}

// What Amrita is told about the adaptation notes a card shows, so what she
// says agrees with them.
function cautionsShown(card: any): string {
  const notes = [
    ...(card?.result?.yogaPractice?.poses ?? []).filter((p: any) => p.caution).map((p: any) => `${p.nameEnglish}: ${p.caution}`),
    ...[card?.result?.breathwork, card?.pattern].filter((b: any) => b?.caution).map((b: any) => `${b.name}: ${b.caution}`),
  ];
  return notes.length ? ` For their conditions, the card shows these adaptation notes: ${notes.join(' ')} Keep any advice consistent with them.` : '';
}

// Tools whose cards carry advice the user reads (diet tips, herbs, guidance),
// checked against the exclusions before they are shown.
const FOOD_CHECKED_TOOLS = new Set(['create_ritual', 'suggest_breathwork', 'present_dosha_profile']);

// Adds a note to the last user message, so the conversation still alternates.
function appendToLastUserMessage(history: Anthropic.MessageParam[], note: string) {
  const last = history[history.length - 1];
  if (!last || last.role !== 'user') {
    history.push({ role: 'user', content: note });
    return;
  }
  const blocks = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
  last.content = [...blocks, { type: 'text', text: note }];
}

function send(res: Response, event: SseEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function todayStamp() {
  return new Date().toISOString().slice(0, 10);
}

const DAY_MS = 24 * 60 * 60 * 1000;

// The calendar day the user is living in, for dating what Amrita records.
// todayStamp() is UTC, which files an evening ritual west of UTC under
// tomorrow — and Amrita then reads it back as "tomorrow". Prefers the
// client's own `localDate` (YYYY-MM-DD), then the account's IANA timezone,
// then UTC. A localDate more than a day from the server's UTC date is no
// timezone's today, so it is ignored.
export function userToday(localDate: unknown, timeZone?: string | null, now = new Date()): string {
  if (typeof localDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    const [y, m, d] = localDate.split('-').map(Number);
    const at = Date.UTC(y, m - 1, d);
    const real = new Date(at).toISOString().slice(0, 10) === localDate;
    const utcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (real && Math.abs(at - utcMidnight) <= DAY_MS) return localDate;
  }
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
      const part = (type: string) => parts.find((p) => p.type === type)?.value;
      return `${part('year')}-${part('month')}-${part('day')}`;
    } catch {
      // Unknown timezone: fall through to UTC.
    }
  }
  return now.toISOString().slice(0, 10);
}

// Strip JSON punctuation the model sometimes leaves on a value, e.g.
// `foo"]` or `["foo` when it half-serialises an array into a string.
// Quotes are only dropped when they wrap the value or are left unpaired, so
// `"Om" chanting` keeps its quotes.
function cleanProfileText(s: string): string {
  let t = s.trim().replace(/^\[\s*/, '').replace(/\s*\]\s*,?$/, '').trim();
  if (t.length > 1 && t.startsWith('"') && t.endsWith('"') && !t.slice(1, -1).includes('"')) t = t.slice(1, -1);
  else if ((t.match(/"/g) ?? []).length % 2 === 1) {
    if (t.startsWith('"')) t = t.slice(1);
    else if (t.endsWith('"')) t = t.slice(0, -1);
  }
  return t.trim();
}

// The model occasionally sends a string where the schema wants an array:
// a bare value, or a JSON-encoded (sometimes truncated) array. Coerce it to
// a clean list instead of storing the JSON fragments or spreading characters.
export function normalizeProfileList(v: unknown): string[] {
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) return normalizeProfileList(parsed);
      } catch {
        // Not valid JSON — fall through and split it by hand.
      }
      return normalizeProfileList(s.split(/"\s*,\s*"/));
    }
    v = [s];
  }
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string').map(cleanProfileText).filter(Boolean);
}

export function applyProfileUpdate(profile: WellnessProfile, input: any, today = todayStamp(), now = new Date()): WellnessProfile {
  const next: WellnessProfile = { ...profile };
  const uniq = (arr: string[]) => [...new Set(arr.filter(Boolean))];
  const asList = normalizeProfileList;
  if (input.set) {
    for (const k of ['name', 'prakriti', 'vikriti', 'prakritiConfidence'] as const) {
      if (input.set[k] !== undefined) (next as any)[k] = input.set[k];
    }
    if (EXPERIENCE_LEVELS.includes(input.set.experience)) next.experience = input.set.experience;
  }
  if (input.markExperienceOffered === true) next.experienceOfferedOn = today;
  const ate = typeof input.ateMinutesAgo === 'number' ? input.ateMinutesAgo : typeof input.ateMinutesAgo === 'string' && input.ateMinutesAgo.trim() ? Number(input.ateMinutesAgo) : NaN;
  if (Number.isFinite(ate) && ate >= 0 && ate <= 24 * 60) {
    next.lastMealAt = new Date(now.getTime() - Math.round(ate) * 60_000).toISOString();
  }
  const merge = (key: 'goals' | 'conditions' | 'preferences', addRaw?: unknown, removeRaw?: unknown) => {
    const add = asList(addRaw);
    const remove = asList(removeRaw);
    let list = next[key] ?? [];
    if (add.length) list = uniq([...list, ...add]);
    if (remove.length) list = list.filter((x) => !remove.some((r) => x.toLowerCase() === r.toLowerCase()));
    next[key] = list;
  };
  merge('goals', input.addGoals, input.removeGoals);
  merge('conditions', input.addConditions, input.removeConditions);
  merge('preferences', input.addPreferences, input.removePreferences);
  const observation = normalizeProfileList(input.addObservation).join('; ');
  if (observation) {
    next.observations = [...(next.observations ?? []), { date: today, note: observation }].slice(-30);
  }
  return next;
}

// The tools for one reply, with the served catalog's conditions listed where
// Amrita records a user's conditions, so she uses the codes the safety check knows.
export function toolsFor(catalog: Catalog, meeting = false): Anthropic.Tool[] {
  const codes = catalog.conditions.map((c) => `${c.code} (${c.label})`).join(', ');
  const offered = meeting ? tools.filter((tool) => tool.name !== 'present_dosha_profile') : tools;
  return offered.map((tool) => {
    if (meeting && MEETING_PRACTICE_TOOLS.has(tool.name)) {
      const schema = tool.input_schema as { properties: Record<string, any>; required?: string[] };
      const healthQuestion = {
        type: 'string',
        enum: ['answered', 'skipped', 'not_asked'],
        description: 'Whether, in this conversation, you asked about injuries, conditions and pregnancy: "answered" if they replied (even "nothing"), "skipped" if they chose not to say, "not_asked" if you have not asked yet.',
      };
      return {
        ...tool,
        input_schema: { ...tool.input_schema, properties: { ...schema.properties, healthQuestion }, required: [...(schema.required ?? []), 'healthQuestion'] },
      };
    }
    if (tool.name !== 'update_wellness_profile') return tool;
    const schema = tool.input_schema as { properties: Record<string, any> };
    const addConditions = {
      ...schema.properties.addConditions,
      description: `Injuries/conditions. When one of these applies, record its code: ${codes}. Free text is fine for anything else.`,
    };
    return { ...tool, input_schema: { ...tool.input_schema, properties: { ...schema.properties, addConditions } } };
  });
}

// G2: a practice for experienced practitioners is offered only when the
// profile says so; an unknown experience counts as not experienced.
export function tooAdvanced(x: { minExperience?: string }, profile: WellnessProfile): boolean {
  return x.minExperience === 'experienced' && profile.experience !== 'experienced';
}
const experienceReason = (profile: WellnessProfile) =>
  `for experienced practitioners only; their experience is ${profile.experience ?? 'not known'}`;
const EXPERIENCE_HINT =
  ' If they want an experienced-only practice and their experience is not known, ask how long they have practised and record it before offering it.';

// G7: practices marked avoid-after-meal (inversions, strong backbends, strong
// core work, vigorous breathing) are refused for two hours after the user said
// they ate. Amrita records when (lastMealAt, from her ateMinutesAgo).
export const AFTER_MEAL_MINUTES = 120;
export function minutesSinceMeal(profile: WellnessProfile, now: Date = new Date()): number | null {
  const at = profile.lastMealAt ? Date.parse(profile.lastMealAt) : NaN;
  if (!Number.isFinite(at)) return null;
  return Math.max(0, Math.round((now.getTime() - at) / 60_000));
}
export function tooSoonAfterMeal(x: { avoidAfterMeal?: boolean }, profile: WellnessProfile, now: Date = new Date()): boolean {
  const since = minutesSinceMeal(profile, now);
  return !!x.avoidAfterMeal && since !== null && since < AFTER_MEAL_MINUTES;
}
const mealReason = (profile: WellnessProfile, now: Date) =>
  `not within two hours of a meal; they ate about ${minutesSinceMeal(profile, now)} minutes ago`;
const MEAL_HINT = ' After a meal, choose gentle practices that help digestion (Wind-Relieving Pose, gentle seated or supine twists, calm breathing).';

// G14: practices marked avoid_weather are refused in that weather where they
// are: what they said (weatherNow), else the forecast for their approximate
// location (api/_lib/weather.ts).
export function wrongWeather(x: { avoidWeather?: WeatherFeel[] }, feel: WeatherFeel | null): boolean {
  return !!feel && !!x.avoidWeather?.includes(feel);
}
const weatherReason = (feel: WeatherFeel, weather: Weather | null, input: any) =>
  `not for ${feel} weather; ${input?.weatherNow === feel || !weather ? 'they said it is' : `it feels like ${temperatures(weather.feelsLikeC, weather.unit)} where they are`}`;
const WEATHER_HINT = ' Choose a practice that suits the weather: warming breath in the cold, cooling breath in the heat.';

function weatherPrompt(weather: Weather): string {
  const now = `About ${temperatures(weather.temperatureC, weather.unit)}${weather.feelsLikeC !== weather.temperatureC ? ` (feels like ${temperatures(weather.feelsLikeC, weather.unit)})` : ''}, ${weather.description}${weather.windy ? ', windy' : ''}.`;
  const unit = weather.unit === 'F' ? '°F' : '°C';
  const other = weather.unit === 'F' ? '°C' : '°F';
  const units = ` When you mention a temperature, lead with ${unit}, which is what people use there, and give ${other} after it ("${temperatures(weather.temperatureC, weather.unit).replace(' / ', ' (')})"). If they use one unit themselves, lead with theirs instead for the rest of the conversation.`;
  const rule = weather.feel
    ? ` That counts as ${weather.feel} weather: do not offer practices marked "Not in ${weather.feel} weather", and favour ${weather.feel === 'cold' ? 'warming' : 'cooling'} choices.`
    : '';
  return `\n# Weather where they are\n\nThe current forecast for their approximate area, from their network connection, so it may be off (a VPN, a nearby town). ${now}${rule} Let it shape your choices quietly, mentioning it lightly when it helps.${units} If they say their weather is different, believe them and pass it as weatherNow.\n`;
}

// G12: a card may cite one principle, but only one that exists in the
// Practice Library's Principles tab; any other id is dropped, and the card
// keeps its plain why (the ritual's summary, the breath's note).
export function citedPrinciple(input: any, catalog: Catalog): { id: string; statement: string } | undefined {
  const id = typeof input?.principleId === 'string' ? input.principleId.trim().toUpperCase() : '';
  if (!id) return undefined;
  const principle = catalog.principleById.get(id);
  if (!principle) console.warn(`[G12] dropped a citation of unknown principle "${input.principleId}"`);
  return principle ? { id: principle.id, statement: principle.statement } : undefined;
}

// What Amrita is told when a citation she made was dropped, so she does not
// mention it.
export function droppedCitationNote(input: any, cited: { id: string } | undefined): string {
  return typeof input?.principleId === 'string' && input.principleId.trim() && !cited
    ? ` The principle "${input.principleId}" is not on the Principles list, so the card shows no citation; do not mention it.`
    : '';
}

// G6: a main practice they completed in the last three days is not offered
// again unless they asked for it by name; anchors may repeat. `recent` comes
// from a signed-in user's practice log (practice id → latest local date), and
// is empty for guests.
function rotationError(ids: string[], recent: ReadonlyMap<string, string>, input: any): string | undefined {
  if (input?.repeatRequested === true) return undefined;
  const repeats = [...new Set(ids)].filter((id) => recent.has(id) && !ANCHORS.has(id));
  if (!repeats.length) return undefined;
  return `Rejected for variety — they did ${repeats.map((id) => `${id} (on ${recent.get(id)})`).join(', ')} in the last ${ROTATION_DAYS} days. Choose other practices that serve the same need; anchors (Child's Pose, Corpse Pose, Easy Pose, Mountain Pose, Three-Part Breath) may repeat. If they asked for one of these by name, set repeatRequested: true.`;
}

// G13: when the user's condition is one a practice is adapted for (a
// caution, not an avoid), the card carries the practice's note on how.
export function cautionFor(
  x: { cautions?: string[]; safetyNote?: string },
  profile: WellnessProfile,
  catalog: Catalog
): string | undefined {
  if (!x.safetyNote || !x.cautions?.length) return undefined;
  return conditionConflicts(x.cautions, profile.conditions, catalog.conditions).length ? x.safetyNote : undefined;
}

export function buildRitual(
  input: any,
  profile: WellnessProfile,
  catalog: Catalog,
  assetBase = configuredAssetBase(),
  now: Date = new Date(),
  recent: ReadonlyMap<string, string> = new Map(),
  weather: Weather | null = null
): { error?: string; card?: any } {
  const conflicts: string[] = [];
  let afterMeal = false;
  const feel = weatherFeel(input, weather);
  let badWeather = false;
  const poses: any[] = [];
  for (const p of input.poses ?? []) {
    const pose = catalog.poseById.get(p.poseId);
    if (!pose) return { error: `Unknown poseId "${p.poseId}". Choose ids from the catalog.` };
    const bad = conditionConflicts(pose.contraindications, profile.conditions, catalog.conditions);
    if (bad.length) conflicts.push(`${pose.id} (contraindicated for ${bad.join(', ')})`);
    if (tooAdvanced(pose, profile)) conflicts.push(`${pose.id} (${experienceReason(profile)})`);
    if (tooSoonAfterMeal(pose, profile, now)) {
      conflicts.push(`${pose.id} (${mealReason(profile, now)})`);
      afterMeal = true;
    }
    if (wrongWeather(pose, feel)) {
      conflicts.push(`${pose.id} (${weatherReason(feel!, weather, input)})`);
      badWeather = true;
    }
    const mins = Math.max(1, Math.round(p.durationMinutes));
    const caution = cautionFor(pose, profile, catalog);
    poses.push({
      poseId: pose.id,
      nameEnglish: pose.nameEnglish,
      nameSanskrit: pose.nameSanskrit,
      duration: `${mins} minute${mins === 1 ? '' : 's'}`,
      benefits: pose.benefits,
      instructions: pose.cues.join('. ') + '.' + (p.note ? ` ${p.note}` : ''),
      poseImageUrl: assetUrl(pose.poseImageUrl, assetBase),
      sceneImageUrl: assetUrl(sceneImagePath(pose.id), assetBase),
      videoUrl: pose.videoUrl,
      ...(caution ? { caution } : {}),
    });
  }
  const breath = catalog.breathworkById.get(input.breathworkId);
  if (!breath) return { error: `Unknown breathworkId "${input.breathworkId}". Choose ids from the catalog.` };
  const badBreath = conditionConflicts(breath.contraindications, profile.conditions, catalog.conditions);
  if (badBreath.length) conflicts.push(`${breath.id} (contraindicated for ${badBreath.join(', ')})`);
  if (tooAdvanced(breath, profile)) conflicts.push(`${breath.id} (${experienceReason(profile)})`);
  if (tooSoonAfterMeal(breath, profile, now)) {
    conflicts.push(`${breath.id} (${mealReason(profile, now)})`);
    afterMeal = true;
  }
  if (wrongWeather(breath, feel)) {
    conflicts.push(`${breath.id} (${weatherReason(feel!, weather, input)})`);
    badWeather = true;
  }
  if (conflicts.length) {
    return { error: `Rejected for safety — the user's conditions conflict with: ${conflicts.join('; ')}. Pick alternatives from the catalog.${EXPERIENCE_HINT}${afterMeal ? MEAL_HINT : ''}${badWeather ? WEATHER_HINT : ''}` };
  }
  const repeated = rotationError([...(input.poses ?? []).map((p: any) => p.poseId), breath.id], recent, input);
  if (repeated) return { error: repeated };
  const breathCaution = cautionFor(breath, profile, catalog);
  const principle = citedPrinciple(input, catalog);
  const durationMinutes = (input.poses ?? []).reduce((s: number, p: any) => s + Math.max(1, Math.round(p.durationMinutes)), 0);
  return {
    card: {
      kind: 'ritual',
      result: {
        summary: input.summary,
        doshaTendency: input.doshaTendency,
        primaryEnergy: input.primaryEnergy,
        yogaPractice: { title: input.title, description: input.description, poses, durationMinutes },
        ayurvedicAdvice: input.ayurvedic,
        breathwork: {
          name: breath.name,
          sanskritName: breath.sanskritName,
          description: breath.description,
          inhale: breath.inhale,
          holdActive: breath.holdActive,
          exhale: breath.exhale,
          holdEmpty: breath.holdEmpty,
          cycles: input.breathworkCycles ?? breath.cycles,
          benefits: breath.benefits,
          ...(breathCaution ? { caution: breathCaution } : {}),
        },
        lifestyleTips: input.lifestyleTips ?? [],
        ...(principle ? { principle } : {}),
      },
    },
  };
}

export function buildBreathworkCard(
  input: any,
  profile: WellnessProfile,
  catalog: Catalog,
  now: Date = new Date(),
  recent: ReadonlyMap<string, string> = new Map(),
  weather: Weather | null = null
): { error?: string; card?: any } {
  const breath = catalog.breathworkById.get(input.breathworkId);
  if (!breath) return { error: `Unknown breathworkId "${input.breathworkId}". Choose ids from the catalog.` };
  const bad = conditionConflicts(breath.contraindications, profile.conditions, catalog.conditions);
  if (bad.length) {
    return { error: `Rejected for safety — ${breath.id} is contraindicated for ${bad.join(', ')}. Pick an alternative.` };
  }
  if (tooAdvanced(breath, profile)) {
    return { error: `Rejected for safety — ${breath.id} is ${experienceReason(profile)}. Pick an alternative.${EXPERIENCE_HINT}` };
  }
  if (tooSoonAfterMeal(breath, profile, now)) {
    return { error: `Rejected for safety — ${breath.id} is ${mealReason(profile, now)}. Pick an alternative.${MEAL_HINT}` };
  }
  const feel = weatherFeel(input, weather);
  if (wrongWeather(breath, feel)) {
    return { error: `Rejected for safety — ${breath.id} is ${weatherReason(feel!, weather, input)}. Pick an alternative.${WEATHER_HINT}` };
  }
  const repeated = rotationError([breath.id], recent, input);
  if (repeated) return { error: repeated };
  const caution = cautionFor(breath, profile, catalog);
  const principle = citedPrinciple(input, catalog);
  return {
    card: {
      kind: 'breathwork',
      note: input.note,
      ...(principle ? { principle } : {}),
      pattern: {
        name: breath.name,
        sanskritName: breath.sanskritName,
        description: breath.description,
        inhale: breath.inhale,
        holdActive: breath.holdActive,
        exhale: breath.exhale,
        holdEmpty: breath.holdEmpty,
        cycles: input.cycles ?? breath.cycles,
        benefits: breath.benefits,
        ...(caution ? { caution } : {}),
      },
    },
  };
}

// A reply can arrive in several text blocks: Amrita writes, calls a tool
// (option tiles, a ritual card, a profile update), then carries on in a new
// block. Joined as-is they run together ("…more easily.Let the…"), so a new
// block starts a new paragraph unless whitespace already separates them.
export function textBlockSeparator(previous: string, next: string): string {
  if (!previous || !next || /\s$/.test(previous) || /^\s/.test(next)) return '';
  return '\n\n';
}

export function registerChatRoute(app: import('express').Express, client: Anthropic, apiKey: string | undefined) {
  app.post('/api/chat', async (req: Request, res: Response) => {
    const { messages, profile: rawProfile, localTime, localDate, inputMode, previousSession, calendar, health, location, client: sentFrom, meeting } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages array is required' });
    }

    // Signed in: the profile comes from the account, not from the request, and
    // Amrita's changes are saved back to it. Signed out: exactly as before —
    // the device sends its profile and receives the updated one.
    const auth = await authenticate(req);
    if (auth.kind === 'invalid') {
      return res.status(401).json({ error: auth.reason === 'expired' ? 'token_expired' : 'invalid_token' });
    }
    // Over a limit, Amrita says so in the chat: sent as an error event, which
    // every app shows in her reply, where a 429 would read as a lost connection.
    const limit = await limitRequest(req, 'chat', auth.kind === 'user' ? auth.userId : undefined);
    if (limit) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Retry-After', String(limit.retryAfter));
      send(res, { type: 'error', message: limitMessage(limit) });
      send(res, { type: 'done' });
      return res.end();
    }
    let account: { userId: string; stored: VersionedProfile } | null = null;
    if (auth.kind === 'user') {
      try {
        const stored = await loadAccountProfile(auth.userId);
        if (!stored) return res.status(401).json({ error: 'not_signed_in' });
        account = { userId: auth.userId, stored };
      } catch (err: any) {
        console.error('[chat] profile load failed:', err?.message || err);
        return res.status(503).json({ error: 'profile_unavailable' });
      }
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    if (!apiKey) {
      // Honest fallback: no fake personalization when Amrita can't actually think.
      send(res, {
        type: 'text',
        delta:
          "I'm resting right now — my connection to deeper guidance isn't available (the server is missing its API key). While I recharge, a simple Equal Breathing rhythm — in for 4, hold 4, out 4, rest 4 — is always a safe place to return to.",
      });
      send(res, { type: 'done' });
      return res.end();
    }

    // Dates for what Amrita records. Clients that don't send localDate yet
    // (older builds, the iOS prototype) fall back to the account's timezone.
    let today = userToday(localDate);
    if (today !== localDate && account) {
      try {
        today = userToday(undefined, (await getUser(account.userId))?.timezone);
      } catch (err: any) {
        console.error('[chat] timezone lookup failed:', err?.message || err);
      }
    }

    let profile: WellnessProfile = account
      ? (account.stored.profile as WellnessProfile)
      : rawProfile && typeof rawProfile === 'object'
        ? rawProfile
        : {};
    let profileChanged = false;
    // Every change to the profile goes through here and is remembered, so for
    // a signed-in user it can be replayed onto the latest stored profile.
    const changes: ((p: WellnessProfile) => WellnessProfile)[] = [];
    const changeProfile = (change: (p: WellnessProfile) => WellnessProfile) => {
      profile = change(profile);
      changes.push(change);
      profileChanged = true;
    };

    const history: Anthropic.MessageParam[] = messages
      .filter((m: any) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .slice(-30)
      .map((m: any) => ({ role: m.role, content: m.content }));

    // Meet Amrita (KAN-85): the app wrote her opening, so the conversation
    // starts with her. The model's must start with the person, so the opening
    // goes in the prompt instead.
    const firstMeeting = meeting === true;
    let opening = '';
    if (firstMeeting) {
      while (history.length > 1 && history[0].role === 'assistant') opening = String(history.shift()!.content).slice(0, 800);
    }

    // Signed in and practising steadily: Amrita may offer a move up in experience.
    let moveUp: MoveUp | null = null;
    if (account && (profile.experience === 'beginner' || profile.experience === 'regular')) {
      try {
        moveUp = moveUpFor(profile.experience, await recentPracticeDates(account.userId, today), today, profile.experienceOfferedOn);
      } catch (err: any) {
        console.error('[chat] practice count failed:', err?.message || err);
      }
    }

    // One catalog and one set of food rules for the whole reply: the prompt
    // and the safety checks must agree.
    // The weather where they are (G14), looked up alongside; null when unknown.
    const [catalog, food, weather] = await Promise.all([servedCatalog(), getFoodRules(), weatherFor(req)]);
    const notFood = practiceNames(catalog);

    // Signed in: the main practices they completed in the last three days
    // (G6), and how their rated practices left them (H11).
    let recent = new Map<string, string>();
    let feedback: Feedback = { less: [], more: [] };
    if (account) {
      const breathIdByName = new Map(catalog.breathwork.map((b) => [b.name.toLowerCase(), b.id]));
      try {
        recent = await recentMainPractices(account.userId, today, breathIdByName);
      } catch (err: any) {
        console.error('[chat] recent practices failed:', err?.message || err);
      }
      try {
        feedback = await practiceFeedback(account.userId, today, breathIdByName);
      } catch (err: any) {
        console.error('[chat] practice feedback failed:', err?.message || err);
      }
    }
    const nameOf = (id: string) => catalog.poseById.get(id)?.nameEnglish ?? catalog.breathworkById.get(id)?.name ?? id;

    const system = buildSystemPrompt(
      profile,
      localTime || new Date().toLocaleString(),
      inputMode === 'voice' ? 'voice' : 'text',
      Array.isArray(previousSession)
        ? previousSession.filter((m: any) => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
        : undefined,
      sanitizeCalendarContext(calendar),
      sanitizeHealthContext(health),
      sanitizeLocationContext(location),
      catalog,
      food,
      moveUp,
      new Date(),
      recent,
      weather,
      // H1–H12: the hour they sent, the season where they are, the weather,
      // last night's sleep from their wearable, their ratings, and their dosha.
      hintsNow({
        hour: localHour(localTime),
        season: seasonOf(today, approximateLocation(req)?.lat ?? null),
        weather,
        sleep: sanitizeHealthContext(health)?.sleep,
        profile,
        feedback: { less: feedback.less.map(nameOf), more: feedback.more.map(nameOf) },
      }),
      // Only the website says where it's sent from; the apps don't.
      sentFrom !== 'web',
      firstMeeting ? { opening } : null
    );

    // The last text sent, so that when a reply resumes after a tool call it
    // can start a new paragraph instead of running on.
    let lastText = '';
    let lastSent = '';
    const sendText = (delta: string) => {
      if (!delta) return;
      lastSent = delta;
      send(res, { type: 'text', delta });
    };
    // A reply that suggests something excluded (G9) is stopped before that
    // sentence and Amrita continues without it, once; a second time, the
    // reply ends with a plain note instead.
    let rewritten = false;
    const judge = haikuFoodJudge(client);

    try {
      for (let loop = 0; loop < MAX_LOOPS; loop++) {
        let stream: ReturnType<typeof client.messages.stream> | undefined;
        const gate = new SentenceGate(
          (sentence, before) => confirmedHits(sentence, before, food, notFood, judge),
          sendText,
          () => (stream as any)?.abort?.()
        );
        stream = client.messages.stream({
          model: MODEL,
          max_tokens: 3000,
          system,
          messages: history,
          tools: toolsFor(catalog, firstMeeting),
        });

        // A text block starts with the first text of each model call, or
        // (within one call) when the SDK's snapshot of the block is just this delta.
        let firstTextOfCall = true;
        stream.on('text', (delta: string, snapshot?: string) => {
          const startsBlock = firstTextOfCall || snapshot === delta;
          firstTextOfCall = false;
          const text = (startsBlock ? textBlockSeparator(lastText, delta) : '') + delta;
          if (text) lastText = text;
          gate.push(text);
        });

        const message = await stream.finalMessage().catch((err: any) => {
          if (gate.blocked) return undefined; // stopped on purpose
          throw err;
        });
        await gate.finish();

        if (gate.blocked || !message) {
          const hits = gate.blocked ?? [];
          console.warn('[chat] reply stopped by the food check:', hits.map((h) => h.id).join(', '), '—', JSON.stringify(gate.blockedText.slice(0, 200)));
          lastText = lastSent;
          if (rewritten) {
            sendText(textBlockSeparator(lastSent, FOOD_LEFT_OUT) + FOOD_LEFT_OUT);
            break;
          }
          rewritten = true;
          const said = gate.released.trim();
          if (said) {
            history.push({ role: 'assistant', content: said });
            history.push({ role: 'user', content: foodRewriteNote(hits, true) });
          } else {
            appendToLastUserMessage(history, foodRewriteNote(hits, false));
          }
          continue;
        }

        if (message.stop_reason !== 'tool_use') break;

        const toolResults: Anthropic.ToolResultBlockParam[] = [];
        for (const block of message.content) {
          if (block.type !== 'tool_use') continue;
          let resultText = 'ok';
          let isError = false;
          const foodProblem = FOOD_CHECKED_TOOLS.has(block.name) ? foodRejection(foodHitsIn(block.input, food, notFood)) : undefined;

          // Principles speak of doshas, which a first practice leaves out.
          if (firstMeeting && MEETING_PRACTICE_TOOLS.has(block.name)) delete (block.input as any)?.principleId;
          const tooEarly = firstMeeting ? meetingRefusal(block.name, block.input) : undefined;

          if (tooEarly) {
            resultText = tooEarly;
            isError = true;
          } else if (foodProblem) {
            resultText = foodProblem;
            isError = true;
          } else if (block.name === 'update_wellness_profile') {
            const input = block.input;
            changeProfile((p) => applyProfileUpdate(p, input, today));
            resultText = 'Profile updated.';
          } else if (block.name === 'show_answer_options') {
            const input: any = block.input;
            const options = (input.options ?? []).filter((o: any) => o && o.label).slice(0, 4);
            if (!options.length) {
              resultText = 'No valid options provided.';
              isError = true;
            } else {
              send(res, { type: 'card', card: { kind: 'options', options } });
              resultText =
                'Option tiles shown beneath your question. End your turn now and wait for their answer — do not answer for them.';
            }
          } else if (block.name === 'present_dosha_profile') {
            const input: any = block.input;
            const bal = input.balance ?? {};
            const total = (bal.vata ?? 0) + (bal.pitta ?? 0) + (bal.kapha ?? 0);
            if (!total) {
              resultText = 'balance percentages missing — provide vata/pitta/kapha estimates.';
              isError = true;
            } else {
              // Normalize so the card's bars always sum to 100.
              const balance = {
                vata: Math.round(((bal.vata ?? 0) / total) * 100),
                pitta: Math.round(((bal.pitta ?? 0) / total) * 100),
                kapha: Math.round(((bal.kapha ?? 0) / total) * 100),
              };
              send(res, {
                type: 'card',
                card: {
                  kind: 'dosha_profile',
                  primary: input.primary,
                  secondary: input.secondary,
                  balance,
                  essence: input.essence,
                  explanation: input.explanation,
                  guidance: input.guidance ?? [],
                  confidence: input.confidence,
                },
              });
              const assessedDate = today;
              changeProfile((p) => ({
                ...p,
                prakriti: input.secondary ? `${input.primary}-${input.secondary}` : input.primary,
                prakritiConfidence: input.confidence,
                doshaProfile: {
                  primary: input.primary,
                  secondary: input.secondary,
                  balance,
                  essence: input.essence,
                  explanation: input.explanation,
                  guidance: input.guidance ?? [],
                  confidence: input.confidence,
                  assessedDate,
                },
              }));
              resultText =
                'Dosha profile card shown and recorded. The full result now lives in their "Dosha Profile" tab, with balancing guidance — you may mention that. Close with one or two warm sentences; do not restate the card.';
            }
          } else if (block.name === 'create_ritual') {
            const { error, card } = buildRitual(block.input, profile, catalog, configuredAssetBase(), new Date(), recent, weather);
            if (error) {
              resultText = error;
              isError = true;
            } else {
              send(res, { type: 'card', card });
              const entry = { date: today, title: (block.input as any).title, kind: 'ritual' as const };
              changeProfile((p) => ({ ...p, practiceHistory: [...(p.practiceHistory ?? []), entry].slice(-30) }));
              resultText =
                'Ritual card shown to the user. Continue with one or two warm sentences; do not restate its contents.' +
                cautionsShown(card) +
                droppedCitationNote(block.input, (card as any).result.principle);
            }
          } else if (block.name === 'suggest_breathwork') {
            const { error, card } = buildBreathworkCard(block.input, profile, catalog, new Date(), recent, weather);
            if (error) {
              resultText = error;
              isError = true;
            } else {
              send(res, { type: 'card', card });
              const entry = { date: today, title: (card as any).pattern.name, kind: 'breathwork' as const };
              changeProfile((p) => ({ ...p, practiceHistory: [...(p.practiceHistory ?? []), entry].slice(-30) }));
              resultText =
                'Breathwork card shown to the user. Continue with one warm sentence; do not restate its contents.' +
                cautionsShown(card) +
                droppedCitationNote(block.input, (card as any).principle);
            }
          } else {
            resultText = `Unknown tool ${block.name}`;
            isError = true;
          }

          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: resultText, is_error: isError });
        }

        history.push({ role: 'assistant', content: message.content });
        history.push({ role: 'user', content: toolResults });
      }

      if (profileChanged && account) {
        // Replayed onto whatever is stored now, so a change saved meanwhile
        // (another device, a double-sent message) is kept, not overwritten.
        try {
          const saved = await applyProfileChanges(account.userId, account.stored, changes as any);
          if (saved) profile = saved.profile as WellnessProfile;
          else console.error('[chat] profile not saved: kept changing underneath');
        } catch (err: any) {
          console.error('[chat] profile save failed:', err?.message || err);
        }
      }
      if (profileChanged) send(res, { type: 'profile', profile });
      send(res, { type: 'done' });
    } catch (err: any) {
      console.error('[chat] stream failed:', err?.message || err);
      const detail = String(err?.message || '');
      let message = 'The connection to Amrita faltered mid-thought. Please send that again in a moment.';
      if (detail.includes('credit balance')) {
        message =
          'Amrita cannot reach her deeper guidance — the Anthropic API account is out of credits. Your conversation is safe; top up at console.anthropic.com (Plans & Billing) and resend your last message to continue right where you left off.';
      } else if (detail.includes('rate_limit')) {
        message = 'Amrita needs a brief pause — too many requests at once. Wait a moment, then resend your last message.';
      }
      send(res, { type: 'error', message });
    }
    res.end();
  });
}

// ============================== App + endpoints ===============================

const app = express();
// /api/alexa reads its body raw: Amazon signs the exact bytes it sent.
const json = express.json();
// Alexa and Stripe sign the exact bytes they send, so those two routes read
// the raw body themselves.
const RAW_BODY = new Set(['/api/alexa', '/api/shop/stripe-webhook']);
app.use((req, res, next) => (RAW_BODY.has(req.path) ? next() : json(req, res, next)));

const apiKey = process.env.ANTHROPIC_API_KEY;
const client = new Anthropic({ apiKey });

registerChatRoute(app, client, apiKey);

export const fallbacks = {
  insight: {
    headline: "Prana bridges body and mind.",
    quote: "Let your breath be the anchor of this moment.",
    focus: "Sama Vritti",
    tip: "Eat warm, cooked foods today to balance Vata energy."
  },
  recommendation: {
    summary: "Your energy feels slightly uneven, reflecting a classic Vata (wind) displacement. A grounding somatic ritual combines slow, intentional breath with stable postures to calm the nervous system and warm the core.",
    doshaTendency: "Vata (Wind & Air) is slightly elevated, leading to physical restlessness or mild cognitive overload.",
    primaryEnergy: "Scattered Wind",
    yogaPractice: {
      title: "Grounding and Calming Vata Ritual",
      description: "A slow, stabilizing Hatha sequence emphasizing floor poses, longer holdings, and smooth tactile awareness to settle restless energy.",
      poses: [
        {
          nameEnglish: "Child's Pose", nameSanskrit: "Balasana", duration: "2 minutes",
          benefits: "Instantly calms the brain, reduces stress, and releases tension in the lower back and shoulders.",
          instructions: "Kneel on the floor, touch your big toes together, sit on your heels, then separate your knees about hip-width. Fold forward, placing your forehead on the mat and extending your arms forward with palms facing down.",
          poseImageUrl: "https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?q=80&w=800&auto=format&fit=crop",
          videoUrl: "https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4"
        },
        {
          nameEnglish: "Cat-Cow Pose", nameSanskrit: "Marjariasana-Bitilasana", duration: "3 minutes (slow flow)",
          benefits: "Articulates the entire spine, coordinates breath with movement, and activates core heat.",
          instructions: "Start on all fours. As you inhale, arch your back, drop your belly, and look up (Cow). As you exhale, round your spine toward the ceiling, tucking your chin to your chest (Cat).",
          poseImageUrl: "https://images.unsplash.com/photo-1506126613408-eca07ce68773?q=80&w=800&auto=format&fit=crop",
          videoUrl: "https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4"
        },
        {
          nameEnglish: "Seated Forward Bend", nameSanskrit: "Paschimottanasana", duration: "2 minutes",
          benefits: "Grounds the pelvis, stretches the spine and hamstrings, and induces deep contemplation.",
          instructions: "Sit with legs extended. Inhale to lift your torso, then fold forward from the hips on an exhale. Reach for your shins or feet, keeping your spine elongated rather than completely rounded.",
          poseImageUrl: "https://images.unsplash.com/photo-1508672019048-805c876b67e2?q=80&w=800&auto=format&fit=crop"
        },
        {
          nameEnglish: "Corpse Pose", nameSanskrit: "Savasana", duration: "3 minutes",
          benefits: "Complete surrender, integrates the practice benefits, and resets nervous system pathways.",
          instructions: "Lie flat on your back, legs separated slightly, feet relaxed outward. Place arms by your sides, palms up. Close your eyes and let your breath revert to its natural, unguided rhythm.",
          poseImageUrl: "https://images.unsplash.com/photo-1518241353330-0f7941c2d9b5?q=80&w=800&auto=format&fit=crop"
        }
      ],
      durationMinutes: 10
    },
    ayurvedicAdvice: {
      assessment: "Vata is balanced by warmth, heavy qualities, moisture, and consistent structure.",
      doshaPrimary: "Vata",
      dietaryTips: ["Prefer warm, cooked foods over raw salads and dry snacks.", "Include healthy warming spices like ginger, cardamom, and cinnamon.", "Stay hydrated with warm water or herbal teas throughout the day."],
      lifestyleTips: ["Maintain a highly regular schedule for meals and rest.", "Perform a gentle self-massage (Abhyanga) using warm sesame oil before bathing.", "Minimize exposure to loud noises and quick multi-tasking."],
      recommendedHerbs: ["Ashwagandha for stress relief and physical resilience.", "Ginger tea to kindle digestional fire (Agni)."]
    },
    breathwork: {
      name: "Alternate Nostril Breathing", sanskritName: "Nadi Shodhana",
      description: "A restorative technique that balances left and right brain hemispheres and dissolves anxiety.",
      inhale: 4, holdActive: 4, exhale: 4, holdEmpty: 0, cycles: 10,
      benefits: "Balances dual energies, supports cardiac rhythm coherence, and settles mental chatter."
    },
    lifestyleTips: ["Limit screen time before sleep to restore neurological rhythm.", "Spend five minutes walking barefoot on the grass if possible, earthing your focus."]
  }
};

const coachResponseSchema = {
  type: "object",
  properties: {
    summary: { type: "string", description: "A highly personal, wise, compassionate wellness overview based on what the user shared. Acknowledge their state and explain the somatic path forward." },
    doshaTendency: { type: "string", description: "Ayurvedic analysis of why this state is manifesting in terms of Vata, Pitta, or Kapha tendencies." },
    primaryEnergy: { type: "string", description: "A beautiful, evocative two-word title for their current state, e.g. 'Scattered Wind', 'Flickering Hearth', 'Heavy Water', 'Fires of Autumn'." },
    yogaPractice: {
      type: "object",
      properties: {
        title: { type: "string", description: "Calm title for the 10-minute yoga practice" },
        description: { type: "string", description: "A few words outlining the goal of this sequence" },
        poses: {
          type: "array",
          items: {
            type: "object",
            properties: {
              nameEnglish: { type: "string" }, nameSanskrit: { type: "string" },
              duration: { type: "string", description: "e.g., '2 minutes' or '5 deep breaths'" },
              benefits: { type: "string" }, instructions: { type: "string" }
            },
            required: ["nameEnglish", "nameSanskrit", "duration", "benefits", "instructions"],
            additionalProperties: false
          }
        },
        durationMinutes: { type: "integer", description: "Total duration, must sum to exactly 10 minutes" }
      },
      required: ["title", "description", "poses", "durationMinutes"],
      additionalProperties: false
    },
    ayurvedicAdvice: {
      type: "object",
      properties: {
        assessment: { type: "string", description: "Direct assessment of their energy from an Ayurvedic standpoint" },
        doshaPrimary: { type: "string", description: "The most active dosha in this state: Vata, Pitta, Kapha, or Dual" },
        dietaryTips: { type: "array", items: { type: "string" }, description: "3 warm, highly actionable food recommendations" },
        lifestyleTips: { type: "array", items: { type: "string" }, description: "3 grounding self-care practices" },
        recommendedHerbs: { type: "array", items: { type: "string" }, description: "1-2 gentle Ayurvedic herbs or infusions suited for this state" }
      },
      required: ["assessment", "doshaPrimary", "dietaryTips", "lifestyleTips", "recommendedHerbs"],
      additionalProperties: false
    },
    breathwork: {
      type: "object",
      properties: {
        name: { type: "string", description: "English name of recommended breathing technique" },
        sanskritName: { type: "string", description: "Sanskrit name of standard breathing technique (e.g. Nadi Shodhana, Sheetali, Bhastrika)" },
        description: { type: "string" },
        inhale: { type: "integer", description: "Exact inhale block duration in seconds (usually 4)" },
        holdActive: { type: "integer", description: "Exact hold duration after inhaling in seconds (or 0 for simple breath)" },
        exhale: { type: "integer", description: "Exact exhale duration in seconds (usually 4 to 6)" },
        holdEmpty: { type: "integer", description: "Exact hold duration on empty lungs in seconds (usually 0 to 4)" },
        cycles: { type: "integer", description: "Recommended cycle repetitions" },
        benefits: { type: "string" }
      },
      required: ["name", "sanskritName", "description", "inhale", "holdActive", "exhale", "holdEmpty", "cycles", "benefits"],
      additionalProperties: false
    },
    lifestyleTips: { type: "array", items: { type: "string" }, description: "General daily tips" }
  },
  required: ["summary", "doshaTendency", "primaryEnergy", "yogaPractice", "ayurvedicAdvice", "breathwork", "lifestyleTips"],
  additionalProperties: false
};

const insightResponseSchema = {
  type: "object",
  properties: {
    headline: { type: "string", description: "Short poetic title, max 6 words" },
    quote: { type: "string", description: "One evocative sentence, max 20 words" },
    focus: { type: "string", description: "2-3 word practice name only, e.g. 'Sama Vritti' or 'Morning Grounding'" },
    tip: { type: "string", description: "One brief Ayurvedic lifestyle tip for today, max 15 words. Not a breathing exercise." }
  },
  required: ["headline", "quote", "focus", "tip"],
  additionalProperties: false
};

function enrichRecommendation(data: any): any {
  if (!data || !data.yogaPractice || !Array.isArray(data.yogaPractice.poses)) return data;
  const placeholderUrls = [
    "https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?q=80&w=800&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1506126613408-eca07ce68773?q=80&w=800&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1512438248247-f0f2a5a8b7f0?q=80&w=800&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1508672019048-805c876b67e2?q=80&w=800&auto=format&fit=crop",
    "https://images.unsplash.com/photo-1518241353330-0f7941c2d9b5?q=80&w=800&auto=format&fit=crop"
  ];
  data.yogaPractice.poses = data.yogaPractice.poses.map((pose: any) => {
    const e = (pose.nameEnglish || "").toLowerCase();
    const s = (pose.nameSanskrit || "").toLowerCase();
    let img = placeholderUrls[0], vid = "";
    if (e.includes("child") || s.includes("balasana")) { img = placeholderUrls[0]; vid = "https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4"; }
    else if (e.includes("cat") || e.includes("cow") || s.includes("marjari") || s.includes("bitila")) { img = placeholderUrls[1]; vid = "https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4"; }
    else if (e.includes("forward bend") || e.includes("forward fold") || s.includes("paschimottan") || s.includes("uttanasana")) { img = placeholderUrls[3]; }
    else if (e.includes("corpse") || e.includes("savasana") || e.includes("shavasana")) { img = placeholderUrls[4]; }
    else if (e.includes("sphinx") || e.includes("cobra") || s.includes("bhujanga")) { img = placeholderUrls[2]; }
    else if (e.includes("downward") || s.includes("adho mukha")) { img = placeholderUrls[0]; vid = "https://assets.mixkit.co/videos/preview/mixkit-woman-doing-yoga-on-a-wooden-dock-42289-large.mp4"; }
    else if (e.includes("mountain") || s.includes("tadasana")) { img = placeholderUrls[1]; }
    else if (e.includes("bridge") || s.includes("setu bandha")) { img = placeholderUrls[3]; }
    else { let hash = 0; for (let i = 0; i < e.length; i++) hash += e.charCodeAt(i); img = placeholderUrls[hash % placeholderUrls.length]; }
    return { ...pose, poseImageUrl: pose.poseImageUrl || img, videoUrl: pose.videoUrl || vid || undefined };
  });
  return data;
}

// `check` returns what is wrong with an answer (the food check, G9); the
// second attempt is told, and a second failure serves the fallback.
async function callClaude(params: { system: string; prompt: string; schema: Record<string, unknown>; fallbackData: any; enricher?: (data: any) => any; model?: string; check?: (data: any) => string | undefined; }) {
  let correction = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await client.messages.create({
        model: params.model ?? "claude-sonnet-4-6",
        max_tokens: 2048,
        system: params.system,
        messages: [{ role: "user", content: correction ? `${params.prompt}\n\n${correction}` : params.prompt }],
        output_config: { format: { type: "json_schema", schema: params.schema } }
      } as any);
      const textBlock = response.content.find((b: any) => b.type === "text");
      if (!textBlock || textBlock.type !== "text") throw new Error("No text block in Claude response");
      const parsed = JSON.parse(textBlock.text.trim());
      const problem = params.check?.(parsed);
      if (problem) {
        correction = problem;
        throw new Error(`failed the food check: ${problem}`);
      }
      return params.enricher ? params.enricher(parsed) : parsed;
    } catch (err: any) {
      console.warn(`[Claude] attempt ${attempt} failed:`, err?.message || err);
      if (attempt < 2) await new Promise((r) => setTimeout(r, 600));
    }
  }
  console.error("[Claude] All attempts failed. Serving fallback.");
  const withFlag = { ...params.fallbackData, _isFallback: true };
  return params.enricher ? params.enricher(withFlag) : withFlag;
}

app.post('/api/coaching', rateLimited('coaching'), async (req, res) => {
  const { feeling, timeOfDay } = req.body;
  if (!feeling) return res.status(400).json({ error: "Feeling description is required." });
  if (!apiKey) return res.json(enrichRecommendation({ ...fallbacks.recommendation, _isFallback: true }));
  const prompt = `A user has shared how they are feeling right now: "${feeling}". The current time is: ${timeOfDay || new Date().toLocaleTimeString()}.
    Generate a customized, restorative 10-minute daily wellness ritual. Always:
    - Customize recommendations based on their emotional, mental, and physical states.
    - Map their symptoms or state to an Ayurvedic dosha imbalance (Vata, Pitta, or Kapha).
    - Design a sequence of standard yoga poses adding to exactly 10 minutes total (e.g., 2m, 3m, 2m, 3m).
    - Provide Sanskrit and English names for yoga poses.
    - Recommend a breathwork exercise with specific timing ratios (inhale, hold, exhale, empty) that matches their state perfectly.
    - Suggest customized warm dietary advice and herbal recipes.
    - Keep the tone grounded, encouraging, and deeply wise. Use humble and sophisticated language.`;
  const [catalog, food] = await Promise.all([servedCatalog(), getFoodRules()]);
  const result = await callClaude({
    system: `You are Amrita, an ancient wise Ayurvedic mentor. Speak with extreme warmth, grace, and human empathy.\n\n${foodRulesPrompt(food)}`,
    prompt,
    schema: coachResponseSchema,
    fallbackData: fallbacks.recommendation,
    enricher: enrichRecommendation,
    check: (data) => foodRejection(foodHitsIn(data, food, practiceNames(catalog))),
  });
  return res.json(result);
});

// Daily insight. POST carries the on-device wellness profile + local time so
// the reflection is personal; GET stays for backward compatibility (generic).
async function handleInsight(req: Request, res: Response) {
  if (!apiKey) return res.json(fallbacks.insight);

  const { profile, localTime } = (req.method === 'POST' ? req.body : {}) ?? {};
  const now = new Date();
  const seasons = ['deep winter', 'late winter', 'early spring', 'spring', 'late spring', 'early summer', 'summer', 'late summer', 'early autumn', 'autumn', 'late autumn', 'early winter'];
  const season = seasons[now.getMonth()];

  const contextLines = [
    `Local time for the user: ${localTime || now.toLocaleString()}.`,
    `Season (northern hemisphere): ${season} — let Ritucharya (seasonal wisdom) quietly inform the tip.`,
  ];
  if (profile && typeof profile === 'object' && Object.keys(profile).length) {
    contextLines.push(`Wellness profile: ${JSON.stringify(profile)}`);
    contextLines.push(
      'Ground the reflection in AT MOST one or two specifics from the profile (constitution, a recent observation, a recent practice, a goal) — chosen for what serves them today. Never mention the profile itself.'
    );
  }

  const [catalog, food] = await Promise.all([servedCatalog(), getFoodRules()]);
  const result = await callClaude({
    system: `You are Amrita, a concise Ayurvedic mentor. All responses must be extremely brief — follow word limits strictly. Vary your angle day to day; avoid stock phrases.\n\n${foodRulesPrompt(food)}`,
    prompt: `${contextLines.join('\n')}\n\nGenerate a brief Ayurvedic daily reflection for this moment of their day. Be short. No breathing instructions — those belong elsewhere.`,
    schema: insightResponseSchema,
    fallbackData: fallbacks.insight,
    check: (data) => foodRejection(foodHitsIn(data, food, practiceNames(catalog))),
    // The daily insight is a lightweight 4-field snippet — Haiku handles it
    // well at a fraction of Sonnet's cost.
    model: 'claude-haiku-4-5-20251001',
  });
  return res.json(result);
}
app.get('/api/insight', rateLimited('insight'), handleInsight);

// The practice catalog (poses and breathwork) for clients that do not carry
// their own copy — the iOS and Android apps. The same data Amrita composes
// rituals from, with every image as a full address.
// PranaVeda's own store (KAN-38): products from the Shop Library.
registerShopRoute(app);
registerCartRoutes(app);
registerCheckoutRoutes(app, { store: dbCheckoutStore });
registerAdminRoutes(app, { store: dbAdminStore });
registerReserveRoutes(app, { store: dbReserveStore }); // KAN-68: Christmas reservations (SHOP_MODE=reserve)
registerMyOrdersRoutes(app, { store: dbMyOrdersStore });
registerRefundRoutes(app, { store: dbRefundStore });

app.get('/api/catalog', async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(publicCatalog(configuredAssetBase() || requestOrigin(req), await servedCatalog()));
});
// ================================ Alexa skill =================================
//
// Nothing personal unless the skill is linked (api/_lib/alexa.ts, README).
// Alexa cuts a skill off after about 8 seconds, so nothing here waits long.

const alexaCerts = new Map<string, { pem: string; until: number }>();
async function fetchAlexaChain(url: string): Promise<string> {
  const hit = alexaCerts.get(url);
  if (hit && Date.now() < hit.until) return hit.pem;
  const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`certificate fetch ${res.status}`);
  const pem = await res.text();
  alexaCerts.set(url, { pem, until: Date.now() + 60 * 60 * 1000 });
  return pem;
}

const reflectionSchema = {
  type: 'object',
  properties: { reflection: { type: 'string', description: 'One or two calm sentences, at most 30 words, to be spoken aloud.' } },
  required: ['reflection'],
  additionalProperties: false,
};

// One reflection per date and part of the day, per server instance. A fresh
// one gets REFLECTION_WAIT_MS; after that a fixed line is spoken and the
// generation, if it finishes, serves the next request.
const REFLECTION_WAIT_MS = 3500;
const reflections = new Map<string, string>();
const reflecting = new Map<string, Promise<string | undefined>>();
async function alexaReflection({ date, part }: { date: string; part?: PartOfDay }): Promise<string> {
  const key = `${date}|${part ?? ''}`;
  const ready = reflections.get(key);
  if (ready) return ready;
  if (!apiKey) return fallbackReflection(date);
  let pending = reflecting.get(key);
  if (!pending) {
    pending = (async () => {
      const [catalog, food] = await Promise.all([servedCatalog(), getFoodRules()]);
      const result = await callClaude({
        system: `You are Amrita, a calm Ayurvedic mentor, speaking through a smart speaker in a shared room. You know nothing about the listener. Never mention health conditions, symptoms, medication, treatment or the body's problems; offer a gentle, general reflection only.\n\n${foodRulesPrompt(food)}`,
        prompt: `Give a short spoken reflection for this ${part ?? 'day'} (${date}, northern-hemisphere season). Plain words, no lists, no breathing instructions.`,
        schema: reflectionSchema,
        fallbackData: { reflection: '' },
        check: (data) =>
          speakerSafe(String(data?.reflection ?? '')) ? foodRejection(foodHitsIn(data, food, practiceNames(catalog))) : 'Keep it general and under 30 words, with no health or medical words.',
        model: 'claude-haiku-4-5-20251001',
      });
      const text = typeof result?.reflection === 'string' && !result._isFallback ? result.reflection.trim() : '';
      if (text) reflections.set(key, text);
      return text || undefined;
    })().finally(() => reflecting.delete(key));
    reflecting.set(key, pending);
  }
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), REFLECTION_WAIT_MS));
  return (await Promise.race([pending.catch(() => undefined), timeout])) ?? fallbackReflection(date);
}

const alexaDeps: AlexaDeps = {
  reflection: alexaReflection,
  timeZone: async (apiEndpoint, deviceId, token) => {
    if (!apiEndpoint || !deviceId || !token) return undefined;
    const res = await fetch(`${apiEndpoint}/v2/devices/${encodeURIComponent(deviceId)}/settings/System.timeZone`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(800),
    });
    return res.ok ? String(await res.json()) : undefined;
  },
  createReminder: async (apiEndpoint, token, body) => {
    const res = await fetch(`${apiEndpoint}/v1/alerts/reminders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2500),
    });
    return res.status;
  },
  // Linked: the database is loaded only now, so chat and the rest never load it.
  personal: async (body, zone) => {
    const token = body?.context?.System?.user?.accessToken;
    if (typeof token !== 'string' || !token) return undefined;
    const userId = await alexaUserFrom(token);
    if (!userId) return null;
    const { personalFor } = await import('./_lib/alexaPersonal.js');
    return personalFor(userId, body?.context?.System?.user?.userId, zone);
  },
  skillEvent: async (body) => {
    const token = body?.context?.System?.user?.accessToken ?? body?.request?.body?.accessToken;
    const userId = typeof token === 'string' && token ? await alexaUserFrom(token) : undefined;
    const { recordSkillEvent } = await import('./_lib/alexaPersonal.js');
    console.info(`[alexa] ${body?.request?.type}: ${await recordSkillEvent(body, userId ?? undefined)}`);
  },
};

async function alexaUserFrom(token: string): Promise<string | undefined> {
  try {
    return (await verifyAccessToken(token, 'alexa')).userId;
  } catch {
    return undefined;
  }
}

// Only Amazon, only for this skill (ALEXA_SKILL_ID), only fresh requests.
app.post('/api/alexa', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  const refused = await verifyAlexaRequest({
    rawBody,
    certUrl: req.get('SignatureCertChainUrl'),
    signature: req.get('Signature-256'),
    fetchChain: fetchAlexaChain,
    skillId: process.env.ALEXA_SKILL_ID || undefined,
  });
  if (refused) {
    console.warn(`[alexa] refused: ${refused}`);
    return res.status(400).json({ error: 'invalid_request' });
  }
  try {
    res.json(await handleAlexa(JSON.parse(rawBody.toString('utf8')), alexaDeps));
  } catch (err: any) {
    console.error('[alexa] failed:', err?.message || err);
    res.json(speak(say("Sorry, I couldn't do that just now. Please try again in a moment.")));
  }
});

// The balancing reference behind the Dosha Profile screen, for the native
// apps (the website imports the same file). Public: it is general guidance,
// nothing about the person.
// The Smart assistants card in the apps and on the website. Alexa is listed
// only once the skill is published: set ALEXA_SKILL_URL to its Amazon page
// then, and everyone sees it without a new app release. The phrases follow
// the skill's interaction model (alexa/skill-package).
const ALEXA_PHRASES = [
  'Alexa, open Prana Veda',
  'Alexa, ask Prana Veda for a breathing practice',
  'Alexa, ask Prana Veda to remind me every evening at seven',
];

function alexaSkillPage(): string | null {
  const raw = process.env.ALEXA_SKILL_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const amazon = /(^|\.)amazon\.[a-z.]{2,6}$/.test(url.hostname) && !/\.amazon\.[a-z.]+\./.test(url.hostname);
    return url.protocol === 'https:' && amazon ? url.toString() : null;
  } catch {
    return null;
  }
}

app.get('/api/assistants', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  const url = alexaSkillPage();
  res.json({ alexa: url ? { url, phrases: ALEXA_PHRASES } : null });
});

app.get('/api/dosha-guide', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json({ doshas: DOSHA_GUIDE, note: DOSHA_GUIDE_NOTE });
});
app.post('/api/insight', rateLimited('insight'), handleInsight);

// ====================== Calendar: private iCal link → busy ======================

// A private iCal link can't be read from the browser (no CORS), so the server
// fetches it per request and returns ONLY busy intervals. Nothing is stored:
// the link lives on the user's device and event details are dropped here.

app.post('/api/calendar/ics', rateLimited('calendar'), async (req, res) => {
  const { url, timeMin, timeMax } = req.body ?? {};
  const from = new Date(timeMin);
  const to = new Date(timeMax);
  const span = to.getTime() - from.getTime();
  if (typeof url !== 'string' || url.length > 2000 || !(span > 0) || span > 14 * 24 * 60 * 60 * 1000) {
    return res.status(400).json({ error: 'A calendar link and a time range of up to two weeks are required.' });
  }
  try {
    const text = await fetchCalendarText(url);
    if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) {
      throw new CalendarLinkError('That link did not return a calendar. Use the private iCal address from your calendar settings.');
    }
    res.json({ busy: icsBusyIntervals(text, from, to) });
  } catch (err: any) {
    if (err instanceof CalendarLinkError) return res.status(422).json({ error: err.message });
    console.error('[calendar] ics read failed:', err?.name || err?.message || err);
    res.status(502).json({ error: 'The calendar could not be read just now. Please try again.' });
  }
});

// ElevenLabs is paid per character. Well above a pose's guidance or a long
// chat reply; anything longer is refused before it costs anything.
export const TTS_MAX_CHARS = 5000;

app.post('/api/tts', rateLimited('voice'), async (req, res) => {
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' });
  if (text.length > TTS_MAX_CHARS) return res.status(413).json({ error: 'text is too long', max: TTS_MAX_CHARS });
  const elevenKey = process.env.ELEVENLABS_API_KEY;
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!elevenKey || elevenKey === 'MY_ELEVENLABS_API_KEY' || !voiceId || voiceId === 'MY_ELEVENLABS_VOICE_ID') {
    return res.status(503).json({ unavailable: true });
  }
  try {
    const upstream = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: { Accept: 'audio/mpeg', 'Content-Type': 'application/json', 'xi-api-key': elevenKey },
      body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
    });
    if (!upstream.ok) {
      const msg = await upstream.text();
      console.error('[ElevenLabs] API error:', msg);
      return res.status(502).json({ error: 'ElevenLabs upstream error' });
    }
    const buffer = await upstream.arrayBuffer();
    res.setHeader('Content-Type', 'audio/mpeg');
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('[ElevenLabs] Request failed:', err);
    res.status(502).json({ error: 'TTS request failed' });
  }
});

export default app;
