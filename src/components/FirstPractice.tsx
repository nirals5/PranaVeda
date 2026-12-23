import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import type { Feeling, RecommendationResult, YogaPose } from '../types';
import type { NewPracticeLogEntry } from '../hooks/usePracticeLog';
import { useSpeech } from '../hooks/useSpeech';
import { usage } from '../lib/usage';
import { at, jump, tick, timeline, totalMinutes, type BreathPhase } from '../lib/guidedPractice';
import { fallbackToFlatImage, poseFlatUrl, posePictureUrl } from '../lib/poseImages';
import Bloom from './Bloom';
import CautionNote, { cautionSpeech } from './CautionNote';
import FeelingCheck from './FeelingCheck';

// The first practice (KAN-85): one thing on screen at a time, spoken by
// Amrita, from "ready?" to "how do you feel now?". No tabs, no dosha.

const PHASE: Record<BreathPhase, { label: string; open: number }> = {
  in: { label: 'Breathe in', open: 1 },
  full: { label: 'Hold', open: 1 },
  out: { label: 'Breathe out', open: 0.15 },
  empty: { label: 'Rest', open: 0.15 },
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);

// The short breathing cues are fetched once and replayed, so each lands on its
// breath. If one can't be had, the screen still leads.
function useCues() {
  const urls = useRef(new Map<string, string>());
  const player = useRef<HTMLAudioElement | null>(null);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    const store = urls.current;
    return () => {
      closed.current = true;
      player.current?.pause();
      store.forEach((url) => URL.revokeObjectURL(url));
      store.clear();
    };
  }, []);
  return {
    async load(texts: string[]) {
      for (const text of texts) {
        if (urls.current.has(text)) continue;
        try {
          const res = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
          if (!res.ok) continue;
          const blob = await res.blob();
          if (closed.current) return;
          urls.current.set(text, URL.createObjectURL(blob));
        } catch {
          // The screen still shows the breath.
        }
      }
    },
    play(text: string) {
      const url = urls.current.get(text);
      if (!url) return;
      player.current?.pause();
      player.current = new Audio(url);
      player.current.play()?.catch?.(() => {});
    },
    stop: () => player.current?.pause(),
  };
}

// Keeps a phone's screen on while they follow along.
function useScreenAwake(on: boolean) {
  useEffect(() => {
    const wakeLock = (navigator as any).wakeLock;
    if (!on || !wakeLock) return;
    let lock: any = null;
    let ended = false;
    const hold = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const got = await wakeLock.request('screen');
        if (ended) void got.release();
        else lock = got;
      } catch {
        // Low battery or not allowed: the practice carries on.
      }
    };
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      ended = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release?.();
    };
  }, [on]);
}

function PosePhoto({ pose, className }: { pose: YogaPose; className: string }) {
  return <img key={pose.poseId ?? pose.nameEnglish} src={posePictureUrl(pose)} onError={(e) => fallbackToFlatImage(e, poseFlatUrl(pose))} alt="" className={className} />;
}

interface Props {
  result: RecommendationResult;
  first: boolean;
  startMuted: boolean;
  isSaved: boolean;
  onToggleSave: () => void;
  onComplete: (entry: NewPracticeLogEntry) => string | void;
  onRateFeeling: (id: string, feeling: Feeling) => void;
  onLeave: () => void;
}

const PRIMARY =
  'inline-flex items-center justify-center gap-2.5 min-h-[52px] px-8 rounded-full bg-[#71608E] hover:bg-[#5F5079] text-white text-base font-sans font-semibold transition-colors cursor-pointer';
const ROUND =
  'inline-flex items-center justify-center w-[52px] h-[52px] rounded-full bg-white/80 hover:bg-white border border-[#8A79A5]/30 text-[#2D3436] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-default';

export default function FirstPractice({ result, first, startMuted, isSaved, onToggleSave, onComplete, onRateFeeling, onLeave }: Props) {
  const segments = useMemo(() => timeline(result), [result]);
  const steps = result.yogaPractice.poses.length + 1;
  const minutes = totalMinutes(segments);
  const [begun, setBegun] = useState(false);
  const [paused, setPaused] = useState(false);
  const [quiet, setQuiet] = useState(startMuted);
  const [position, setPosition] = useState(() => at(segments, 0));
  const [logged, setLogged] = useState<{ id: string | null; feeling?: Feeling } | null>(null);
  const { speak, stop, pause, resume } = useSpeech();
  const cues = useCues();
  const heading = useRef<HTMLHeadingElement | null>(null);

  const now = segments[position.index];
  const done = begun && !now;
  const running = begun && !done && !paused;
  useScreenAwake(running);

  // The page behind stays put and out of reach, and silent once they leave.
  useEffect(() => {
    const before = document.body.style.overflow;
    const app = document.getElementById('root');
    document.body.style.overflow = 'hidden';
    app?.setAttribute('inert', '');
    return () => {
      document.body.style.overflow = before;
      app?.removeAttribute('inert');
      stop();
    };
  }, [stop]);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setPosition((p) => tick(segments, p)), 1000);
    return () => window.clearInterval(t);
  }, [running, segments]);

  useEffect(() => heading.current?.focus(), [begun, done, now?.step]);

  // What Amrita says as each part begins.
  useEffect(() => {
    if (!begun || quiet) return;
    if (!now) {
      speak(`That's your practice done. <break time="0.8s" /> Take a moment, and notice how you feel.`);
    } else if (now.kind === 'ready') {
      speak(`${now.pose.nameEnglish}. <break time="1s" /> ${cautionSpeech(now.pose.caution)}${now.pose.instructions.replace(/\.\s+/g, '. <break time="1.4s" /> ')}`);
    } else if (now.kind === 'settle') {
      speak(`Now, sit or lie comfortably, and we'll finish with a few slow breaths. ${cautionSpeech(now.breath.caution)}`);
    } else if (now.kind === 'breath') {
      if (!paused) cues.play(PHASE[now.phase].label);
    }
    // Only when a part begins, or the sound is turned back on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [begun, position.index, quiet]);

  // Written once, as the last breath ends.
  const wasLogged = useRef(false);
  useEffect(() => {
    if (!done || wasLogged.current) return;
    wasLogged.current = true;
    usage.track('practice_finished');
    const id = onComplete({ kind: 'ritual', title: result.yogaPractice.title, durationMinutes: minutes, result });
    setLogged({ id: id || null });
  }, [done, minutes, onComplete, result]);

  const begin = () => {
    usage.track('practice_started');
    setBegun(true);
    if (!quiet) void cues.load([...new Set(segments.flatMap((s) => (s.kind === 'breath' ? [PHASE[s.phase].label] : [])))]);
  };
  const togglePause = () => {
    if (paused) resume();
    else {
      pause();
      cues.stop();
    }
    setPaused(!paused);
  };
  const toggleQuiet = () => {
    if (!quiet) {
      stop();
      cues.stop();
    } else if (begun) {
      void cues.load([...new Set(segments.flatMap((s) => (s.kind === 'breath' ? [PHASE[s.phase].label] : [])))]);
    }
    setQuiet(!quiet);
  };
  const move = (by: 1 | -1) => {
    stop();
    cues.stop();
    if (paused) {
      resume();
      setPaused(false);
    }
    setPosition((p) => jump(segments, p, by));
  };

  const pose = now && 'pose' in now ? now.pose : null;
  const breath = now && 'breath' in now ? now.breath : null;
  const next = now && result.yogaPractice.poses[now.step + 1];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={result.yogaPractice.title}
      onKeyDown={(e) => e.key === 'Escape' && onLeave()}
      className="fixed inset-0 z-40 overflow-y-auto font-sans text-[#2D3436]"
      style={{ background: 'radial-gradient(circle at 10% 5%, #FBEDE9 0%, transparent 45%), radial-gradient(circle at 90% 95%, #DFE8FA 0%, transparent 50%), #F8F5FB' }}
    >
      <div className="min-h-full flex flex-col max-w-6xl mx-auto px-5 sm:px-8 py-4 sm:py-6">
        <div className="flex items-center justify-between gap-4">
          <button onClick={onLeave} className="inline-flex items-center gap-2 min-h-[44px] pr-3 text-[15px] text-stone-700 hover:text-[#2D3436] cursor-pointer">
            <X className="w-4 h-4" aria-hidden /> {done || !begun ? 'Close' : 'Stop here'}
          </button>
          {!done && (
            <button onClick={toggleQuiet} aria-pressed={!quiet} className="inline-flex items-center gap-2 min-h-[44px] pl-3 text-[15px] text-stone-700 hover:text-[#2D3436] cursor-pointer">
              {quiet ? <VolumeX className="w-4 h-4" aria-hidden /> : <Volume2 className="w-4 h-4" aria-hidden />} Voice {quiet ? 'off' : 'on'}
            </button>
          )}
        </div>

        {begun && !done && (
          <div role="progressbar" aria-label="Practice" aria-valuemin={1} aria-valuemax={steps} aria-valuenow={now!.step + 1} className="mt-2 flex gap-1.5">
            {Array.from({ length: steps }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= now!.step ? 'bg-[#71608E]' : 'bg-[#8A79A5]/25'}`} />
            ))}
          </div>
        )}

        {/* Ready? */}
        {!begun && (
          <div className="flex-1 flex flex-col justify-center py-6 md:grid md:grid-cols-2 md:items-center md:gap-12">
            <PosePhoto pose={result.yogaPractice.poses[0]} className="w-full aspect-[3/2] max-h-[26vh] md:aspect-[4/5] md:max-h-[70vh] object-cover rounded-2xl bg-[#E8E1F2]" />
            <div className="mt-6 md:mt-0">
              <h1 ref={heading} tabIndex={-1} className="font-serif text-[34px] sm:text-5xl leading-tight text-balance outline-none">
                {result.yogaPractice.title}
              </h1>
              <p className="mt-3 text-base sm:text-lg leading-relaxed text-stone-700">{result.summary}</p>
              <p className="mt-4 text-[15px] text-stone-600">
                {minutes} minutes: {result.yogaPractice.poses.map((p) => p.nameEnglish).join(', ')}, then {result.breathwork.name}.
              </p>
              <p className="mt-2 text-[15px] text-stone-600">Find a mat or a soft floor. Amrita will talk you through it. If anything hurts, ease off or stop.</p>
              <button onClick={begin} className={`${PRIMARY} mt-6 w-full sm:w-auto sticky bottom-4 md:static`}>
                <Play className="w-4 h-4" aria-hidden /> {first ? 'Begin my first practice' : 'Begin'}
              </button>
            </div>
          </div>
        )}

        {/* One pose at a time */}
        {begun && pose && (
          <div className="flex-1 flex flex-col justify-center py-5 md:grid md:grid-cols-[3fr_2fr] md:items-center md:gap-12">
            <PosePhoto pose={pose} className="w-full aspect-[3/2] max-h-[30vh] md:max-h-none object-cover rounded-2xl bg-[#E8E1F2]" />
            <div className="mt-5 md:mt-0">
              <h1 ref={heading} tabIndex={-1} className="font-serif text-[32px] sm:text-[42px] leading-tight outline-none">
                {pose.nameEnglish}
              </h1>
              <p className="mt-1 font-serif text-[40px] sm:text-[56px] leading-none tabular-nums text-[#71608E]" role="timer">
                {now!.kind === 'ready' ? <span className="text-[22px] sm:text-[26px]">Get into position</span> : clock(position.left)}
              </p>
              <ul className="mt-4 space-y-1.5 text-base leading-relaxed text-stone-700">
                {sentences(pose.instructions).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <div className="mt-3">
                <CautionNote text={pose.caution} />
              </div>
              <p className="mt-4 text-[14px] text-stone-600">Next: {next ? next.nameEnglish : 'a few slow breaths'}</p>
            </div>
          </div>
        )}

        {/* The breath */}
        {begun && breath && (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-5">
            <h1 ref={heading} tabIndex={-1} className="font-serif text-[28px] sm:text-[36px] leading-tight outline-none">
              {breath.name}
            </h1>
            <div className="my-8">
              <Bloom size={260} open={now!.kind === 'breath' ? PHASE[now!.phase].open : 0.15} seconds={now!.kind === 'breath' ? now!.seconds : 3} />
            </div>
            {now!.kind === 'breath' ? (
              <>
                <p className="font-serif text-[34px] leading-none">{PHASE[now!.phase].label}</p>
                <p className="mt-2 text-2xl tabular-nums text-[#71608E]" role="timer">
                  {position.left}
                </p>
                <p className="mt-3 text-[14px] text-stone-600">
                  Breath {now!.round} of {breath.cycles}
                </p>
              </>
            ) : (
              <p className="text-lg text-stone-700 max-w-md leading-relaxed">Sit or lie comfortably. {breath.description}</p>
            )}
            <div className="mt-3 max-w-md">
              <CautionNote text={breath.caution} />
            </div>
          </div>
        )}

        {begun && !done && (
          <div className="sticky bottom-0 flex items-center justify-center gap-4 py-3 bg-gradient-to-t from-[#F1F0FB] via-[#F1F0FB]/90 to-transparent md:static md:bg-none">
            <button onClick={() => move(-1)} disabled={now!.step === 0} aria-label="Previous" className={ROUND}>
              <ArrowLeft className="w-5 h-5" />
            </button>
            <button onClick={togglePause} className={`${PRIMARY} min-w-[150px]`}>
              {paused ? <Play className="w-4 h-4" aria-hidden /> : <Pause className="w-4 h-4" aria-hidden />} {paused ? 'Resume' : 'Pause'}
            </button>
            <button onClick={() => move(1)} aria-label={now!.step === steps - 1 ? 'Finish' : 'Next'} className={ROUND}>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Afterwards */}
        {done && (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-8">
            <Bloom size={150} open={0.85} seconds={3} />
            <h1 ref={heading} tabIndex={-1} className="mt-5 font-serif text-[34px] sm:text-5xl leading-tight text-balance outline-none">
              {first ? 'You did your first practice' : 'Practice done'}
            </h1>
            <p className="mt-3 text-lg text-stone-700 leading-relaxed max-w-md">Take a moment before you get up. Notice your breath, and how your body feels.</p>
            {logged?.id && (
              <div className="mt-7 w-full max-w-md text-left">
                <FeelingCheck
                  chosen={logged.feeling}
                  onChoose={(feeling) => {
                    onRateFeeling(logged.id!, feeling);
                    setLogged({ ...logged, feeling });
                  }}
                  onDismiss={() => setLogged({ id: null })}
                />
              </div>
            )}
            <button onClick={onLeave} className={`${PRIMARY} mt-7`}>
              {first ? 'Plan my next one with Amrita' : 'Back to Amrita'} <ArrowRight className="w-4 h-4" aria-hidden />
            </button>
            <button onClick={onToggleSave} aria-pressed={isSaved} className="mt-3 inline-flex items-center gap-2 min-h-[44px] px-3 text-[15px] text-[#71608E] hover:text-[#2D3436] cursor-pointer">
              {isSaved ? <BookmarkCheck className="w-4 h-4" aria-hidden /> : <Bookmark className="w-4 h-4" aria-hidden />} {isSaved ? 'Saved' : 'Save this practice'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
