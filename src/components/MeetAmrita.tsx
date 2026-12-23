import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Keyboard, Mic, Play } from 'lucide-react';
import type { MeetingStart } from '../lib/meeting';

// The home screen for someone new (KAN-85): who Amrita is, what the first
// conversation is like, and the ways to begin.

const SIZE = 168;
const PETALS = ['#FFFFFF', '#FBEDE9', '#E8E1F2', '#DFE8FA', '#DDF5EE', '#FFFFFF'];

// Six soft petals that open and close at the pace of a slow breath.
function AmritaBloom() {
  const still = useReducedMotion() ?? false;
  const [open, setOpen] = useState(0.6);
  useEffect(() => {
    if (still) return;
    setOpen(1);
    const t = window.setInterval(() => setOpen((o) => (o > 0.7 ? 0.45 : 1)), 5000);
    return () => window.clearInterval(t);
  }, [still]);
  const petal = SIZE * 0.5;
  return (
    <div className="relative" style={{ width: SIZE, height: SIZE }} aria-hidden="true">
      {PETALS.map((tint, i) => {
        const angle = (i / PETALS.length) * Math.PI * 2;
        return (
          <motion.div
            key={i}
            className="absolute rounded-full mix-blend-multiply"
            style={{
              width: petal,
              height: petal,
              left: (SIZE - petal) / 2,
              top: (SIZE - petal) / 2,
              background: `radial-gradient(circle at 50% 40%, ${tint}, #C4B4DC)`,
              opacity: 0.6,
            }}
            initial={false}
            animate={{ x: Math.cos(angle) * SIZE * 0.22 * open, y: Math.sin(angle) * SIZE * 0.22 * open, scale: 0.8 + 0.2 * open }}
            transition={{ duration: still ? 0 : 5, ease: [0.45, 0, 0.55, 1] }}
          />
        );
      })}
    </div>
  );
}

const EXPECT = [
  ['A few questions', "What brings you here, how you've been feeling, and anything about your health she should keep in mind."],
  ['At your pace', 'It takes about 5 minutes. Skip any question, or stop whenever you like.'],
  ['Then a first practice', 'A short, gentle practice chosen from what you shared.'],
];

export default function MeetAmrita({ onStart }: { onStart: (start: MeetingStart) => void }) {
  return (
    <section aria-labelledby="meet-amrita" className="flex flex-col items-center w-full max-w-3xl text-center pt-2 sm:pt-6 pb-10">
      <AmritaBloom />

      <h1 id="meet-amrita" className="mt-6 text-[44px] sm:text-[60px] font-serif font-normal text-[#2D3436] tracking-tight leading-tight">
        Meet Amrita
      </h1>
      <p className="mt-1 text-lg sm:text-xl font-serif italic text-[#71608E]">Your personal Yoga and Ayurveda companion</p>
      <p className="mt-5 text-base sm:text-lg text-stone-700 font-sans leading-relaxed max-w-xl text-balance">
        Before we begin, I&rsquo;d love to get to know you: what you&rsquo;re looking for, how you&rsquo;re feeling, and what wellness means to you.
      </p>

      <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 w-full max-w-sm sm:max-w-none">
        <button
          onClick={() => onStart('voice')}
          className="flex items-center justify-center gap-2.5 min-h-[52px] px-8 rounded-full bg-[#71608E] hover:bg-[#5F5079] text-white text-base font-sans font-semibold shadow-[0_10px_28px_rgba(113,96,142,0.28)] transition-colors cursor-pointer"
        >
          <Mic className="w-[18px] h-[18px]" aria-hidden /> Talk to Amrita
        </button>
        <button
          onClick={() => onStart('text')}
          className="flex items-center justify-center gap-2.5 min-h-[52px] px-8 rounded-full bg-white/70 hover:bg-white border border-[#8A79A5]/35 text-[#2D3436] text-base font-sans font-semibold transition-colors cursor-pointer"
        >
          <Keyboard className="w-[18px] h-[18px] text-[#71608E]" aria-hidden /> I&rsquo;d prefer to type
        </button>
      </div>
      <button
        onClick={() => onStart('quick')}
        className="mt-3 min-h-[44px] px-3 inline-flex items-center gap-1.5 text-[15px] font-sans text-[#71608E] hover:text-[#2D3436] underline underline-offset-4 decoration-[#8A79A5]/50 transition-colors cursor-pointer"
      >
        Short on time? Try a 5-minute practice <ArrowRight className="w-3.5 h-3.5" aria-hidden />
      </button>

      <dl className="mt-10 grid gap-6 sm:gap-8 sm:grid-cols-3 text-left w-full border-t border-[#8A79A5]/20 pt-8">
        {EXPECT.map(([title, text]) => (
          <div key={title}>
            <dt className="font-serif text-lg text-[#2D3436]">{title}</dt>
            <dd className="mt-1 text-[14px] leading-relaxed text-stone-600 font-sans">{text}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-8 text-[13px] leading-relaxed text-stone-600 font-sans max-w-xl">
        Amrita is an AI companion, not a doctor. We don&rsquo;t keep your conversation: it stays in this browser and is sent only so she can reply.{' '}
        <a href="/privacy" className="text-[#71608E] underline underline-offset-2">
          Privacy policy
        </a>
      </p>
    </section>
  );
}

/** The way in from the Shop, where shared links land. */
export function MeetAmritaBar({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 mb-5">
      <button
        onClick={onOpen}
        className="w-full flex items-center justify-between gap-4 text-left rounded-2xl bg-white/60 hover:bg-white/90 border border-white/80 px-5 py-3.5 transition-colors cursor-pointer"
      >
        <span className="text-[14px] font-sans text-stone-700 leading-snug">
          <span className="font-serif text-[17px] text-[#2D3436] mr-2">Meet Amrita</span>
          Your yoga and Ayurveda companion. Get a short practice chosen for you.
        </span>
        <ArrowRight className="w-4 h-4 flex-shrink-0 text-[#71608E]" aria-hidden />
      </button>
    </div>
  );
}

/** Back on a later day, early on: the last practice, ready to pick up. */
export function PickUpPractice({ title, minutes, onRepeat, onCheckIn }: { title: string; minutes: number; onRepeat: () => void; onCheckIn: () => void }) {
  return (
    <section aria-label="Your last practice" className="w-full max-w-2xl rounded-2xl bg-white/60 border border-white/80 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-left">
      <p className="font-sans text-[14px] text-stone-600">
        Last time you did
        <span className="block font-serif text-lg leading-snug text-[#2D3436]">{title}</span>
        {minutes} min
      </p>
      <div className="flex flex-wrap gap-2">
        <button onClick={onRepeat} className="flex items-center gap-2 min-h-[44px] px-5 rounded-full bg-[#71608E] hover:bg-[#5F5079] text-white text-[14px] font-sans font-semibold transition-colors cursor-pointer">
          <Play className="w-3.5 h-3.5" aria-hidden /> Do it again
        </button>
        <button onClick={onCheckIn} className="min-h-[44px] px-5 rounded-full bg-white/70 hover:bg-white border border-[#8A79A5]/35 text-[#2D3436] text-[14px] font-sans font-semibold transition-colors cursor-pointer">
          Try something new
        </button>
      </div>
    </section>
  );
}
