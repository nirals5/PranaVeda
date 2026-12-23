import type { ChatItem, PracticeLogEntry, WellnessProfile } from '../types';

// Meet Amrita (KAN-85): the first conversation with someone new. Her opening
// is written here, not generated, so it is instant, always the same and costs
// nothing; Amrita herself takes over from the first answer.

export type MeetingStart = 'voice' | 'text' | 'quick';

const MEETING_KEY = 'pranaveda_meeting';

export const INTENTIONS = ['Better sleep', 'Less stress', 'More energy', 'Flexibility and strength', 'Healthy aging', 'Overall balance'];

const OPENING =
  "Hi, I'm Amrita. I'm an AI companion for yoga and Ayurveda. I'll ask you a few questions, one at a time, and then suggest a short practice that suits you. You can skip any question or stop whenever you like.\n\nWhat brings you to PranaVeda? What would you most like to work on?";

// Someone short on time skips the interview, but not the safety question.
const QUICK_OPENING =
  "Hi, I'm Amrita. I'm an AI companion for yoga and Ayurveda, and a short practice is a good place to start.\n\nOne question first, so I choose something suitable: is there an injury, a health condition or a pregnancy I should keep in mind? You don't have to share anything you'd rather not.";

export function openingItem(start: MeetingStart, id = `a_${Date.now()}`): ChatItem {
  const quick = start === 'quick';
  const labels = quick ? ['Nothing to keep in mind', "I'd rather not say"] : INTENTIONS;
  return {
    id,
    role: 'assistant',
    text: quick ? QUICK_OPENING : OPENING,
    cards: [{ kind: 'options', options: labels.map((label) => ({ label })) }],
  };
}

export const SKIP_QUESTION = "I'd like to skip that question.";
export const SKIP_TO_PRACTICE = "I'd like to go straight to a short practice.";

export function meetingUnderWay(): boolean {
  try {
    return localStorage.getItem(MEETING_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberMeeting(on: boolean) {
  try {
    if (on) localStorage.setItem(MEETING_KEY, '1');
    else localStorage.removeItem(MEETING_KEY);
  } catch {
    // Private mode: the meeting still works until the page is closed.
  }
}

// It ends once she has given the first practice.
export const endsMeeting = (card: { kind?: string } | undefined) => card?.kind === 'ritual' || card?.kind === 'breathwork';

// New: never said a word to Amrita, never practised or saved anything, and
// never signed in on this browser. Opening the meeting without answering
// doesn't count, so they are welcomed again.
export function isNewVisitor(v: {
  signedOut: boolean;
  signedInBefore: boolean;
  items: ChatItem[];
  hadConversation: boolean;
  profile: WellnessProfile;
  practices: number;
  saved: number;
}): boolean {
  return (
    v.signedOut &&
    !v.signedInBefore &&
    !v.hadConversation &&
    !v.items.some((i) => i.role === 'user') &&
    Object.keys(v.profile).length === 0 &&
    v.practices === 0 &&
    v.saved === 0
  );
}

// After the first practice: what they'd like next, so the second one fits
// better. Asked once; the answer goes to Amrita, who remembers it.
const NEXT_TIME_ID = 'first_practice_next_time';

export function nextTimeItem(): ChatItem {
  return {
    id: NEXT_TIME_ID,
    role: 'assistant',
    text: "That's your first practice done. What would you like next time?",
    cards: [{ kind: 'options', options: ['More movement', 'Something calmer', 'A little more challenge', 'This was just right'].map((label) => ({ label })) }],
  };
}

export function askAboutNextTime(log: PracticeLogEntry[], items: ChatItem[], today: string): boolean {
  return log.length > 0 && log.every((e) => e.localDate === today) && items.some((i) => i.role === 'user') && !items.some((i) => i.id === NEXT_TIME_ID);
}

// Someone back on a later day, with only a few days of practice so far: the
// practice to pick up from. After that the usual home screen is enough.
const EARLY_DAYS = 3;

export function practiceToPickUp(log: PracticeLogEntry[], today: string): PracticeLogEntry | null {
  const days = new Set(log.map((e) => e.localDate));
  if (!days.size || days.size > EARLY_DAYS || days.has(today)) return null;
  return [...log].reverse().find((e) => e.kind === 'ritual' && e.result) ?? null;
}
