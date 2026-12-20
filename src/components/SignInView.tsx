import React from 'react';
import { User } from 'lucide-react';
import GoogleSignIn from './GoogleSignIn';
import AppleSignIn from './AppleSignIn';
import { APPLE_SERVICES_ID, type SignInRequest } from '../lib/auth';

// KAN-71: what Sign up and Sign in in the main nav open. Google (and Apple,
// once configured) create the account on first use, so both run the same
// flow; only the words differ. App moves on to Profile once signed in. A guest
// can go there too: connectors and the practice calendar need no account.

export default function SignInView({ mode, signIn, onContinueAsGuest }: { mode: 'signup' | 'signin'; signIn: (request: SignInRequest) => Promise<void>; onContinueAsGuest: () => void }) {
  const signup = mode === 'signup';
  return (
    <div className="w-full max-w-md mx-auto px-5 sm:px-6 py-10">
      <section className="bg-white/60 backdrop-blur-lg border border-white/80 rounded-[28px] p-6 sm:p-8 shadow-[0_16px_44px_rgba(138,121,165,0.14)] space-y-5 text-center">
        <div className="w-14 h-14 mx-auto rounded-full bg-[#E8E1F2] flex items-center justify-center">
          <User className="w-6 h-6 text-[#71608E]" />
        </div>
        <h1 className="text-3xl font-serif text-[#2D3436]">{signup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="text-[14px] text-stone-600 font-sans leading-relaxed">
          {signup
            ? 'Save the wellness profile Amrita builds with you and your practice history, so they follow you to your other devices.'
            : 'Sign in to pick up your wellness profile and practice history where you left them.'}
        </p>
        <div className="flex flex-col items-center gap-3">
          <GoogleSignIn signIn={signIn} />
          {APPLE_SERVICES_ID && <AppleSignIn signIn={signIn} />}
        </div>
        <button onClick={onContinueAsGuest} className="text-[13.5px] text-[#71608E] underline underline-offset-4 font-sans cursor-pointer">
          Continue as guest
        </button>
      </section>
    </div>
  );
}
