import type { BreathworkPattern, RecommendationResult, YogaPose } from '../types';

// The guided first practice (KAN-85) as one timeline: for each pose, a moment
// to get into position and then the hold; then the breath, phase by phase.

export type BreathPhase = 'in' | 'full' | 'out' | 'empty';

export type Segment =
  | { kind: 'ready' | 'hold'; step: number; seconds: number; pose: YogaPose }
  | { kind: 'settle'; step: number; seconds: number; breath: BreathworkPattern }
  | { kind: 'breath'; step: number; seconds: number; breath: BreathworkPattern; phase: BreathPhase; round: number };

export const READY_SECONDS = 12;
const SETTLE_SECONDS = 10;

const poseSeconds = (duration: string) => {
  const n = parseInt(duration, 10);
  if (!Number.isFinite(n) || n <= 0) return 120;
  return duration.toLowerCase().includes('breath') ? n * 6 : n * 60;
};

export function timeline(result: RecommendationResult): Segment[] {
  const { poses } = result.yogaPractice;
  const breath = result.breathwork;
  const segments: Segment[] = poses.flatMap((pose, step) => [
    { kind: 'ready' as const, step, seconds: READY_SECONDS, pose },
    { kind: 'hold' as const, step, seconds: poseSeconds(pose.duration), pose },
  ]);
  const step = poses.length;
  segments.push({ kind: 'settle', step, seconds: SETTLE_SECONDS, breath });
  const phases: [BreathPhase, number][] = [
    ['in', breath.inhale],
    ['full', breath.holdActive],
    ['out', breath.exhale],
    ['empty', breath.holdEmpty],
  ];
  for (let round = 1; round <= breath.cycles; round++) {
    for (const [phase, seconds] of phases) if (seconds > 0) segments.push({ kind: 'breath', step, seconds, breath, phase, round });
  }
  return segments;
}

export const totalMinutes = (segments: Segment[]) => Math.max(1, Math.round(segments.reduce((s, x) => s + x.seconds, 0) / 60));

export interface Position {
  index: number; // past the last segment: finished
  left: number;
}

export const at = (segments: Segment[], index: number): Position => ({ index, left: segments[index]?.seconds ?? 0 });

export const tick = (segments: Segment[], p: Position): Position => (p.left > 1 ? { ...p, left: p.left - 1 } : at(segments, p.index + 1));

/** The start of the next or previous step. Past the last step: finished. */
export function jump(segments: Segment[], p: Position, by: 1 | -1): Position {
  const step = (segments[p.index]?.step ?? 0) + by;
  const index = segments.findIndex((s) => s.step === Math.max(0, step));
  return at(segments, index === -1 ? segments.length : index);
}
