import type { WellnessProfile } from '../types';

// KAN-71: the website's main nav is Ask Amrita, Shop and one account item.

export type AccountLink = 'signup' | 'signin' | 'checking' | 'profile';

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

// After the account is deleted there is nothing to sign in to: "Sign up" again.
export function forgetSignedInBefore() {
  try {
    localStorage.removeItem(RETURNING_KEY);
  } catch {}
}

// Signed in: Profile. While a session is being restored it's a neutral
// "Account", as it may turn out to have expired. Where accounts are off,
// guests keep Profile (their connectors and practice calendar live there).
export function accountLink({ accountsEnabled, status, returning }: { accountsEnabled: boolean; status: 'guest' | 'checking' | 'user'; returning: boolean }): AccountLink {
  if (!accountsEnabled || status === 'user') return 'profile';
  if (status === 'checking') return 'checking';
  return returning ? 'signin' : 'signup';
}

// The Dosha Profile shows under Profile once Amrita has saved an assessment,
// at any confidence: the view names the confidence and offers to revisit it.
export function doshaAssessmentComplete(profile: WellnessProfile): boolean {
  return !!profile.doshaProfile;
}
