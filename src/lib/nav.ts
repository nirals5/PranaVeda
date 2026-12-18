import type { WellnessProfile } from '../types';

// KAN-71: the website's main nav is Ask Amrita, Shop and one account item.

export type AccountLink = 'signup' | 'signin' | 'profile';

// Set on a first sign-in and kept through sign-out, so a returning visitor
// sees "Sign in" rather than "Sign up".
const RETURNING_KEY = 'pranaveda_signed_in_before';
// The session hint from lib/auth: someone signed in before this mark existed.
const SESSION_HINT_KEY = 'pranaveda_signed_in';

export function hasSignedInBefore(): boolean {
  try {
    return localStorage.getItem(RETURNING_KEY) === '1' || localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function markSignedInBefore() {
  try {
    localStorage.setItem(RETURNING_KEY, '1');
  } catch {
    // Private mode: they'll see "Sign up" next time, which still works.
  }
}

// Signed in, or a session being restored: Profile. Where accounts are off,
// guests keep Profile (their connectors and practice calendar live there).
export function accountLink({ accountsEnabled, status, returning }: { accountsEnabled: boolean; status: 'guest' | 'checking' | 'user'; returning: boolean }): AccountLink {
  if (!accountsEnabled || status !== 'guest') return 'profile';
  return returning ? 'signin' : 'signup';
}

// The Dosha Profile shows under Profile only once Amrita has completed the
// assessment with high confidence: she had all she needed to be sure.
export function doshaAssessmentComplete(profile: WellnessProfile): boolean {
  return profile.doshaProfile?.confidence === 'high';
}
