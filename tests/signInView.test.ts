// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SignInView from '../src/components/SignInView';

// KAN-71: signing in is optional, so the account page always has a way past it.
afterEach(cleanup);

describe('Sign up / Sign in page', () => {
  it('lets a guest go on to Profile without an account', () => {
    for (const mode of ['signup', 'signin'] as const) {
      const onContinueAsGuest = vi.fn();
      render(createElement(SignInView, { mode, signIn: async () => {}, onContinueAsGuest }));
      fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));
      expect(onContinueAsGuest).toHaveBeenCalledOnce();
      cleanup();
    }
  });
});
