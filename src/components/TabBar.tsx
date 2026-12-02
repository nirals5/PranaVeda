import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { User } from 'lucide-react';

// The app's top tabs (KAN-43). On a phone the six tabs wrap into a 3 × 2
// grid, so every label shows without sideways scrolling, and the profile
// button sits beside the logo (ProfileButton, placed by the header). From
// the sm breakpoint up it's the single row it always was, profile included.

export const TABS = [
  { view: 'coach', label: 'Ask Amrita' },
  { view: 'dosha', label: 'Dosha Profile' },
  { view: 'recovery', label: 'Recovery & Trends' },
  { view: 'flows', label: 'Flows' },
  { view: 'explore', label: 'Explore' },
  { view: 'shop', label: 'Shop' },
] as const;

export type TabView = (typeof TABS)[number]['view'] | 'profile';

const tone = (selected: boolean) => (selected ? 'bg-[#8A79A5]/90 text-white shadow-sm' : 'text-stone-550 hover:text-stone-900');

export function ProfileButton({ current, onSelect, className }: { current: string; onSelect: (view: TabView) => void; className: string }) {
  const selected = current === 'profile';
  return (
    <button
      onClick={() => onSelect('profile')}
      aria-label="Profile and connectors"
      aria-current={selected ? 'page' : undefined}
      title="Profile and connectors"
      className={`flex-shrink-0 w-9 h-9 items-center justify-center rounded-xl transition-all cursor-pointer ${tone(selected)} ${className}`}
    >
      <User className="w-4 h-4" />
    </button>
  );
}

interface Props {
  current: string;
  onSelect: (view: TabView) => void;
  amritaHint: boolean; // "Amrita is your AI wellness companion." under Ask Amrita
  onAmritaHover: (over: boolean) => void;
}

export default function TabBar({ current, onSelect, amritaHint, onAmritaHover }: Props) {
  const tab = (view: TabView, label: string, extra = '') => (
    <button
      onClick={() => onSelect(view)}
      aria-current={current === view ? 'page' : undefined}
      className={`sm:flex-none py-2 px-1.5 sm:px-5 rounded-xl text-[11px] sm:text-[14px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer ${tone(current === view)} ${extra}`}
    >
      {label}
    </button>
  );

  // The hint shows under Ask Amrita from sm up; on a phone, under the whole
  // grid, so it doesn't sit on the second row of tabs.
  const hint = (className: string) => (
    <AnimatePresence>
      {amritaHint && (
        <motion.p
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.4, ease: 'easeInOut' }}
          className={`absolute top-full mt-2 whitespace-nowrap text-[12px] sm:text-[14px] font-sans text-[#8A79A5] pointer-events-none ${className}`}
        >
          Amrita is your AI wellness companion.
        </motion.p>
      )}
    </AnimatePresence>
  );

  return (
    <div className="relative w-full sm:w-auto">
      <nav
        aria-label="Main"
        className="grid grid-cols-3 gap-1 sm:flex sm:items-center sm:gap-2 bg-white/40 p-1 rounded-2xl border border-white/60 shadow-xs w-full sm:w-auto max-w-full sm:max-w-none sm:overflow-x-auto"
      >
        <div className="relative" onMouseEnter={() => onAmritaHover(true)} onMouseLeave={() => onAmritaHover(false)}>
          {tab('coach', 'Ask Amrita', 'w-full h-full sm:w-auto sm:h-auto')}
          {hint('hidden sm:block left-0')}
        </div>
        {TABS.slice(1).map((t) => (
          <React.Fragment key={t.view}>{tab(t.view, t.label)}</React.Fragment>
        ))}
        <ProfileButton current={current} onSelect={onSelect} className="hidden sm:flex" />
      </nav>
      {hint('sm:hidden left-1')}
    </div>
  );
}
