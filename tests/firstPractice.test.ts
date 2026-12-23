// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FirstPractice from '../src/components/FirstPractice';
import { READY_SECONDS, at, jump, tick, timeline, totalMinutes } from '../src/lib/guidedPractice';
import type { RecommendationResult } from '../src/types';

// KAN-85: the guided first practice, from "ready?" to "how do you feel now?".

const pose = (nameEnglish: string, duration: string) => ({ nameEnglish, nameSanskrit: '', duration, instructions: 'Lie down. Rest your arms.', benefits: '' });
const result = {
  summary: 'You said sleep is hard.',
  primaryEnergy: 'Vata',
  yogaPractice: { title: 'Slow evening', durationMinutes: 10, poses: [pose('Legs Up', '1 min'), pose("Child's Pose", '5 breaths')] },
  breathwork: { name: 'Easy breath', description: 'Breathe slowly.', inhale: 4, holdActive: 0, exhale: 6, holdEmpty: 0, cycles: 2 },
} as unknown as RecommendationResult;

const segments = timeline(result);

describe('the timeline', () => {
  it('runs through each pose, then every phase of the breath that has a length', () => {
    expect(segments.map((s) => s.kind)).toEqual(['ready', 'hold', 'ready', 'hold', 'settle', 'breath', 'breath', 'breath', 'breath']);
    expect(segments[1].seconds).toBe(60);
    expect(segments[3].seconds).toBe(30);
    expect(totalMinutes(segments)).toBe(2);
  });

  it('counts down, moves by whole steps, and ends', () => {
    let p = at(segments, 0);
    for (let i = 0; i < READY_SECONDS; i++) p = tick(segments, p);
    expect(p).toEqual({ index: 1, left: 60 });
    expect(jump(segments, p, 1).index).toBe(2);
    expect(jump(segments, p, -1).index).toBe(0);
    expect(jump(segments, at(segments, 6), 1).index).toBe(segments.length);
  });
});

describe('the practice', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const seconds = (n: number) => {
    for (let i = 0; i < n; i++) act(() => void vi.advanceTimersByTime(1000));
  };
  const open = (props = {}) => {
    const onComplete = vi.fn(() => 'log1');
    const onRateFeeling = vi.fn();
    const onLeave = vi.fn();
    render(createElement(FirstPractice, { result, first: true, startMuted: true, isSaved: false, onToggleSave: vi.fn(), onComplete, onRateFeeling, onLeave, ...props }));
    return { onComplete, onRateFeeling, onLeave };
  };

  it('plays through on its own, is logged once at its real length, and asks how it felt', () => {
    const { onComplete, onRateFeeling, onLeave } = open();
    expect(document.body.textContent).toContain('You said sleep is hard.');
    expect(document.body.textContent).toContain('2 minutes');
    expect(document.body.textContent).not.toContain('Vata');
    fireEvent.click(screen.getByRole('button', { name: 'Begin my first practice' }));
    screen.getByRole('heading', { name: 'Legs Up' });
    seconds(READY_SECONDS + 60);
    screen.getByRole('heading', { name: "Child's Pose" });
    seconds(READY_SECONDS + 30 + 10);
    screen.getByText('Breathe in');
    expect(onComplete).not.toHaveBeenCalled();
    seconds(20);
    screen.getByRole('heading', { name: 'You did your first practice' });
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ritual', durationMinutes: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'More settled' }));
    expect(onRateFeeling).toHaveBeenCalledWith('log1', 'more');
    fireEvent.click(screen.getByRole('button', { name: /Plan my next one/ }));
    expect(onLeave).toHaveBeenCalled();
  });

  it('waits while paused, and stopping early logs nothing', () => {
    const { onComplete, onLeave } = open();
    fireEvent.click(screen.getByRole('button', { name: 'Begin my first practice' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    seconds(300);
    screen.getByRole('heading', { name: 'Legs Up' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop here' }));
    expect(onLeave).toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('speaks only when the voice is on', () => {
    const fetched = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetched);
    const spoken = () => fetched.mock.calls.filter(([url]) => url === '/api/tts').map(([, init]) => JSON.parse(String(init!.body)).text as string);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Begin my first practice' }));
    expect(spoken()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Voice off' }));
    expect(spoken().some((t) => t.startsWith('Legs Up'))).toBe(true);
  });
});
