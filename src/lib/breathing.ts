// The coming soon page's breathe-along (src/components/BreathingBloom.tsx).
// Each visit picks a random look and rhythm; a session is about a minute of
// whole breaths.

export type PhaseKind = 'in' | 'hold-full' | 'out' | 'hold-empty';

export interface Phase {
  kind: PhaseKind;
  seconds: number;
}

export interface BreathPattern {
  id: string;
  name: string;
  about: string;
  phases: Phase[];
}

export const PATTERNS: BreathPattern[] = [
  {
    id: 'box',
    name: 'Box breathing',
    about: 'In, hold, out, hold. Four counts each.',
    phases: [
      { kind: 'in', seconds: 4 },
      { kind: 'hold-full', seconds: 4 },
      { kind: 'out', seconds: 4 },
      { kind: 'hold-empty', seconds: 4 },
    ],
  },
  {
    id: '478',
    name: '4-7-8 breath',
    about: 'In for 4, hold for 7, out for 8.',
    phases: [
      { kind: 'in', seconds: 4 },
      { kind: 'hold-full', seconds: 7 },
      { kind: 'out', seconds: 8 },
    ],
  },
  {
    id: 'coherent',
    name: 'Even breath',
    about: 'In for 5, out for 5.',
    phases: [
      { kind: 'in', seconds: 5 },
      { kind: 'out', seconds: 5 },
    ],
  },
  {
    id: 'long-exhale',
    name: 'Long exhale',
    about: 'In for 4, out for 6.',
    phases: [
      { kind: 'in', seconds: 4 },
      { kind: 'out', seconds: 6 },
    ],
  },
];

export const LOOKS = ['rings', 'petals'] as const;
export type Look = (typeof LOOKS)[number];

export const PHASE_LABEL: Record<PhaseKind, string> = {
  in: 'Breathe in',
  'hold-full': 'Hold',
  out: 'Breathe out',
  'hold-empty': 'Hold',
};

export function pick<T>(items: readonly T[], random: () => number = Math.random, not?: T): T {
  const choices = items.length > 1 && not !== undefined ? items.filter((i) => i !== not) : items;
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))];
}

const cycleSeconds = (p: BreathPattern) => p.phases.reduce((s, ph) => s + ph.seconds, 0);

// Whole breaths, at least `seconds` long.
export function sessionPhases(pattern: BreathPattern, seconds = 60): Phase[] {
  const cycles = Math.max(1, Math.ceil(seconds / cycleSeconds(pattern)));
  return Array.from({ length: cycles }, () => pattern.phases).flat();
}

// How open the shape is at the end of a phase: 1 after breathing in, 0 after
// breathing out, unchanged while holding.
export function openness(kind: PhaseKind, before: number): number {
  if (kind === 'in') return 1;
  if (kind === 'out') return 0;
  return before;
}
