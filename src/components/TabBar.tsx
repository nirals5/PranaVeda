import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { AccountLink } from '../lib/nav';

// The website's main nav (KAN-71): Ask Amrita, Shop, and one account item:
// Sign up for someone new, Sign in for someone returning, Profile once
// signed in ("Account" while a session is restored). Dosha Profile now lives under Profile; Recovery & Trends, Flows
// and Explore are hidden (their screens stay in the code). Three items fit
// one row on a phone.

export type TabView = 'coach' | 'shop' | 'profile' | 'account';

const ACCOUNT_LABEL: Record<AccountLink, string> = { signup: 'Sign up', signin: 'Sign in', checking: 'Account', profile: 'Profile' };

const tone = (selected: boolean) => (selected ? 'bg-[#8A79A5]/90 text-white shadow-sm' : 'text-stone-550 hover:text-stone-900');

interface Props {
  current: string;
  account: AccountLink;
  onSelect: (view: TabView) => void;
  amritaHint: boolean; // "Amrita is your AI wellness companion." under Ask Amrita
  onAmritaHover: (over: boolean) => void;
}

export default function TabBar({ current, account, onSelect, amritaHint, onAmritaHover }: Props) {
  const tab = (view: TabView, label: string, extra = '') => (
    <button
      onClick={() => onSelect(view)}
      aria-current={current === view ? 'page' : undefined}
      className={`sm:flex-none py-2 px-1.5 sm:px-5 rounded-xl text-[11px] sm:text-[14px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer ${tone(current === view)} ${extra}`}
    >
      {label}
    </button>
  );

  return (
    <div className="relative w-full sm:w-auto">
      <nav
        aria-label="Main"
        className="grid grid-cols-3 gap-1 sm:flex sm:items-center sm:gap-2 bg-white/40 p-1 rounded-2xl border border-white/60 shadow-xs w-full sm:w-auto"
      >
        <div className="relative" onMouseEnter={() => onAmritaHover(true)} onMouseLeave={() => onAmritaHover(false)}>
          {tab('coach', 'Ask Amrita', 'w-full h-full sm:w-auto sm:h-auto')}
          <AnimatePresence>
            {amritaHint && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.4, ease: 'easeInOut' }}
                className="absolute top-full mt-2 left-0 whitespace-nowrap text-[12px] sm:text-[14px] font-sans text-[#8A79A5] pointer-events-none"
              >
                Amrita is your AI wellness companion.
              </motion.p>
            )}
          </AnimatePresence>
        </div>
        {tab('shop', 'Shop')}
        {tab(account === 'profile' ? 'profile' : 'account', ACCOUNT_LABEL[account])}
      </nav>
    </div>
  );
}
