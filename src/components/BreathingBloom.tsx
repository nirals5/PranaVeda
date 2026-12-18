import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { LOOKS, PATTERNS, PHASE_LABEL, openness, pick, sessionPhases, type BreathPattern, type Look, type Phase } from '../lib/breathing';

// The coming soon page's breathe-along: a random look (soft rings or a petal
// bloom) and rhythm each visit. Tap to breathe along for about a minute.

const SIZE = 260;
const EASE = [0.45, 0, 0.55, 1] as const;

// Lavender, peach, sky and mint from the PranaVeda palette (DESIGN.md).
const RING_COLORS = ['#E8E1F2', '#D9CCEA', '#C4B4DC', '#FBEDE9'];
const PETAL_TINTS = ['#FFFFFF', '#FBEDE9', '#E8E1F2', '#DFE8FA', '#DDF5EE', '#FFFFFF'];

function Rings({ open, seconds, still }: { open: number; seconds: number; still: boolean }) {
  return (
    <div className="relative" style={{ width: SIZE, height: SIZE }} aria-hidden="true">
      {RING_COLORS.map((color, i) => {
        const base = 1 - i * 0.22;
        const scale = base * (0.62 + 0.38 * open) + (i === RING_COLORS.length - 1 ? 0.04 * (1 - open) : 0);
        return (
          <motion.div
            key={i}
            className="absolute inset-0 m-auto"
            style={{ width: SIZE, height: SIZE, background: color, opacity: 0.9 - i * 0.05 }}
            initial={false}
            animate={{
              scale,
              borderRadius: still
                ? '50%'
                : ['47% 53% 51% 49% / 52% 46% 54% 48%', '53% 47% 46% 54% / 48% 55% 45% 52%', '47% 53% 51% 49% / 52% 46% 54% 48%'],
            }}
            transition={{
              scale: { duration: still ? 0 : seconds, ease: EASE },
              borderRadius: { duration: 6 + i * 1.3, repeat: Infinity, ease: 'easeInOut' },
            }}
          />
        );
      })}
    </div>
  );
}

function Petals({ open, seconds, still }: { open: number; seconds: number; still: boolean }) {
  const petal = SIZE * 0.46;
  const reach = SIZE * 0.2;
  return (
    <div
      className="relative rounded-full"
      style={{ width: SIZE, height: SIZE, background: 'radial-gradient(circle, #E8E1F2 0%, rgba(232,225,242,0) 70%)' }}
      aria-hidden="true"
    >
      {PETAL_TINTS.map((tint, i) => {
        const angle = (i / PETAL_TINTS.length) * Math.PI * 2;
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
              opacity: 0.55,
            }}
            initial={false}
            animate={{
              x: Math.cos(angle) * reach * open,
              y: Math.sin(angle) * reach * open,
              scale: 0.75 + 0.35 * open,
              rotate: open * 30,
            }}
            transition={{ duration: still ? 0 : seconds, ease: EASE }}
          />
        );
      })}
    </div>
  );
}

type State = { step: 'idle' } | { step: 'breathing'; phases: Phase[]; index: number; open: number } | { step: 'done' };

export default function BreathingBloom({ random = Math.random }: { random?: () => number }) {
  const reduceMotion = useReducedMotion() ?? false;
  const [look, setLook] = useState<Look>(() => pick(LOOKS, random));
  const [pattern, setPattern] = useState<BreathPattern>(() => pick(PATTERNS, random));
  const [state, setState] = useState<State>({ step: 'idle' });
  const [idleOpen, setIdleOpen] = useState(0.35);
  const timer = useRef<number | undefined>(undefined);

  // At rest the shape breathes slowly on its own, so the page feels alive.
  useEffect(() => {
    if (state.step === 'breathing' || reduceMotion) return;
    const t = window.setInterval(() => setIdleOpen((o) => (o > 0.5 ? 0.3 : 0.7)), 5000);
    return () => window.clearInterval(t);
  }, [state.step, reduceMotion]);

  // Walk through the session's phases.
  useEffect(() => {
    if (state.step !== 'breathing') return;
    const phase = state.phases[state.index];
    timer.current = window.setTimeout(() => {
      setState((s) => {
        if (s.step !== 'breathing') return s;
        const next = s.index + 1;
        if (next >= s.phases.length) return { step: 'done' };
        return { ...s, index: next, open: openness(s.phases[next].kind, s.open) };
      });
    }, phase.seconds * 1000);
    return () => window.clearTimeout(timer.current);
  }, [state]);

  const start = () => {
    const phases = sessionPhases(pattern);
    setState({ step: 'breathing', phases, index: 0, open: openness(phases[0].kind, 0) });
  };
  const stop = () => setState({ step: 'idle' });
  const another = () => {
    setPattern((p) => pick(PATTERNS, random, p));
    setLook((l) => pick(LOOKS, random, l));
    setState({ step: 'idle' });
  };

  const breathing = state.step === 'breathing';
  const phase = breathing ? state.phases[state.index] : null;
  const open = breathing ? state.open : state.step === 'done' ? 0.5 : idleOpen;
  const seconds = phase ? phase.seconds : 5;
  const Shape = look === 'rings' ? Rings : Petals;
  const remaining = breathing ? state.phases.slice(state.index).reduce((s, p) => s + p.seconds, 0) : 0;

  return (
    <section className="flex flex-col items-center gap-6" aria-label="Breathe with us">
      <button
        type="button"
        onClick={breathing ? stop : start}
        className="relative flex items-center justify-center rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#8A79A5] focus-visible:ring-offset-4"
        aria-label={breathing ? 'Stop breathing along' : `Start one minute of ${pattern.name.toLowerCase()}`}
      >
        <Shape open={open} seconds={seconds} still={reduceMotion} />
        <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <span
            className="font-serif text-xl text-[#71608E] text-center px-6"
            aria-live="polite"
            style={{ textShadow: '0 0 12px rgba(255,255,255,0.9)' }}
          >
            {phase ? PHASE_LABEL[phase.kind] : state.step === 'done' ? 'Well done' : 'Tap to begin'}
          </span>
        </span>
      </button>

      <div className="flex flex-col items-center gap-2 min-h-[4.5rem] text-center">
        <p className="font-mono text-[11px] font-bold tracking-[0.18em] uppercase text-stone-500">{pattern.name}</p>
        <p className="text-sm text-stone-600">
          {breathing
            ? `${remaining} seconds to go. Tap the circle to stop.`
            : state.step === 'done'
              ? 'One minute, just for you. Come back any time.'
              : `${pattern.about} About a minute.`}
        </p>
        {!breathing && (
          <button type="button" onClick={another} className="text-sm text-[#71608E] underline underline-offset-4 hover:text-[#2D3436] cursor-pointer">
            Try another rhythm
          </button>
        )}
      </div>
    </section>
  );
}
