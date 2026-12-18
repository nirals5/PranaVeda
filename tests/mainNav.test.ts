// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { accountLink, doshaAssessmentComplete, hasSignedInBefore, markSignedInBefore } from '../src/lib/nav';
import type { WellnessProfile } from '../src/types';

// KAN-71: which account item the main nav shows, and when the Dosha Profile
// appears under Profile.

afterEach(() => localStorage.clear());

describe('account item in the main nav', () => {
  it('is Sign up for someone who has never signed in on this browser', () => {
    expect(accountLink({ accountsEnabled: true, status: 'guest', returning: false })).toBe('signup');
  });

  it('is Sign in for someone signed out who has signed in here before', () => {
    expect(accountLink({ accountsEnabled: true, status: 'guest', returning: true })).toBe('signin');
  });

  it('is Profile while signed in, or while a session is being restored', () => {
    expect(accountLink({ accountsEnabled: true, status: 'user', returning: true })).toBe('profile');
    expect(accountLink({ accountsEnabled: true, status: 'checking', returning: true })).toBe('profile');
  });

  it('is Profile where accounts are switched off, so guests keep their profile', () => {
    expect(accountLink({ accountsEnabled: false, status: 'guest', returning: false })).toBe('profile');
  });

  it('remembers a first sign-in through sign-out', () => {
    expect(hasSignedInBefore()).toBe(false);
    markSignedInBefore();
    // Signing out clears the session hint but not this mark.
    localStorage.removeItem('pranaveda_signed_in');
    expect(hasSignedInBefore()).toBe(true);
  });

  it('counts someone with a session from before this change as returning', () => {
    localStorage.setItem('pranaveda_signed_in', '1');
    expect(hasSignedInBefore()).toBe(true);
  });
});

describe('completed Dosha Assessment', () => {
  const assessed = (confidence: 'low' | 'medium' | 'high'): WellnessProfile =>
    ({
      prakriti: 'Vata-Pitta',
      prakritiConfidence: confidence,
      doshaProfile: {
        primary: 'Vata',
        secondary: 'Pitta',
        balance: { vata: 50, pitta: 35, kapha: 15 },
        confidence,
        essence: 'Light and quick.',
        explanation: 'Because…',
        guidance: [],
      },
    }) as unknown as WellnessProfile;

  it('counts only a high-confidence assessment', () => {
    expect(doshaAssessmentComplete(assessed('high'))).toBe(true);
    expect(doshaAssessmentComplete(assessed('medium'))).toBe(false);
    expect(doshaAssessmentComplete(assessed('low'))).toBe(false);
  });

  it('does not count a constitution noted in passing without an assessment', () => {
    expect(doshaAssessmentComplete({ prakriti: 'Kapha', prakritiConfidence: 'high' } as WellnessProfile)).toBe(false);
    expect(doshaAssessmentComplete({} as WellnessProfile)).toBe(false);
  });
});
