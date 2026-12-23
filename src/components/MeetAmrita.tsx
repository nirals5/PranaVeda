import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { ArrowRight, Mic, Play } from 'lucide-react';
import type { MeetingStart } from '../lib/meeting';
import Bloom from './Bloom';

// The home screen for someone new (KAN-85): a welcome from Amrita with one
// clear thing to do, then how she can help and what will happen.

// Opens and closes at the pace of a slow breath.
function Breathing({ size }: { size: number }) {
  const still = useReducedMotion() ?? false;
  const [open, setOpen] = useState(0.7);
  useEffect(() => {
    if (still) return;
    setOpen(1);
    const t = window.setInterval(() => setOpen((o) => (o > 0.7 ? 0.45 : 1)), 5000);
    return () => window.clearInterval(t);
  }, [still]);
  return <Bloom size={size} open={open} seconds={5} />;
}

const HELPS = [
  {
    pose: 'legs_up_the_wall',
    say: "“I can’t switch off at night.”",
    get: 'A few slow, resting poses and an easy breath to end the day with.',
  },
  {
    pose: 'cat_cow',
    say: '“My back is stiff from sitting.”',
    get: 'Gentle movement for your back, chosen around any injury you mention.',
  },
  {
    pose: 'accomplished_pose',
    say: '“I do yoga, but I keep skipping days.”',
    get: 'A practice that fits the time you really have, and a companion who picks up where you left off.',
  },
];

const STEPS = [
  ['You talk', "Amrita asks what brings you here, how you've been, and anything about your health to keep in mind. Skip any question."],
  ['You practice', 'She chooses something short and gentle and guides you through it, pose by pose, with her voice.'],
  ['She remembers', 'Tell her how it felt. Next time, she starts from what she knows about you.'],
];

function TalkButton({ onStart }: { onStart: (start: MeetingStart) => void }) {
  return (
    <button
      onClick={() => onStart('voice')}
      className="flex items-center justify-center gap-3 min-h-[58px] w-full sm:w-auto px-10 rounded-full bg-[#71608E] hover:bg-[#5F5079] text-white text-[18px] font-sans font-semibold shadow-[0_10px_28px_rgba(113,96,142,0.28)] transition-colors cursor-pointer"
    >
      <Mic className="w-5 h-5" aria-hidden /> Talk to Amrita
    </button>
  );
}

const LINK =
  'min-h-[44px] px-3 inline-flex items-center gap-1.5 text-[15px] font-sans text-[#71608E] hover:text-[#2D3436] underline underline-offset-4 decoration-[#8A79A5]/50 transition-colors cursor-pointer';

export default function MeetAmrita({ onStart }: { onStart: (start: MeetingStart) => void }) {
  return (
    <div className="flex flex-col items-center w-full max-w-5xl pb-10">
      <section aria-labelledby="meet-amrita" className="flex flex-col items-center text-center w-full pt-1 sm:pt-4">
        <Breathing size={136} />
        <h1 id="meet-amrita" className="mt-3 text-[44px] sm:text-[60px] font-serif font-normal text-[#2D3436] tracking-tight leading-tight">
          Meet Amrita
        </h1>
        <p className="mt-1 text-lg sm:text-xl font-serif italic text-[#71608E]">Your personal Yoga and Ayurveda companion</p>
        <p className="mt-4 text-[17px] sm:text-xl text-stone-700 font-sans leading-relaxed max-w-xl text-balance">
          Tell me how you&rsquo;ve been feeling. I&rsquo;ll listen, get to know you, and guide you through a short practice that suits you today.
        </p>
        <div className="mt-6 flex flex-col items-center w-full max-w-sm sm:max-w-none">
          <TalkButton onStart={onStart} />
          <button onClick={() => onStart('text')} className={`${LINK} mt-1.5`}>
            I&rsquo;d prefer to type
          </button>
          <p className="text-[14px] text-stone-600 font-sans">About 5 minutes to get to know you. No account needed.</p>
        </div>
      </section>

      <section aria-labelledby="how-she-helps" className="w-full mt-14 sm:mt-20">
        <h2 id="how-she-helps" className="font-serif text-[28px] sm:text-[36px] leading-tight text-[#2D3436] text-center text-balance">
          Come as you are
        </h2>
        <ul className="mt-6 sm:mt-8 grid gap-8 sm:gap-6 sm:grid-cols-3">
          {HELPS.map(({ pose, say, get }) => (
            <li key={pose}>
              <img src={`/poses_with_background/web/${pose}.webp`} alt="" loading="lazy" className="w-full aspect-[3/2] object-cover rounded-2xl bg-[#E8E1F2]" />
              <p className="mt-3 font-serif text-[20px] leading-snug text-[#2D3436]">{say}</p>
              <p className="mt-1 text-[15px] leading-relaxed text-stone-600 font-sans">{get}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="what-to-expect" className="w-full mt-14 sm:mt-20 border-t border-[#8A79A5]/20 pt-10 sm:grid sm:grid-cols-[1fr_2fr] sm:gap-12">
        <h2 id="what-to-expect" className="font-serif text-[28px] sm:text-[36px] leading-tight text-[#2D3436] text-balance">
          Your first visit
        </h2>
        <ol className="mt-5 sm:mt-1 space-y-6">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="flex gap-4">
              <span aria-hidden className="font-serif text-[22px] leading-7 text-[#71608E] w-5 flex-shrink-0">
                {i + 1}
              </span>
              <div>
                <h3 className="font-sans font-semibold text-[17px] leading-7 text-[#2D3436]">{title}</h3>
                <p className="text-[15px] leading-relaxed text-stone-600 font-sans max-w-md">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-12 flex flex-col items-center w-full max-w-sm sm:max-w-none">
        <TalkButton onStart={onStart} />
        <button onClick={() => onStart('quick')} className={`${LINK} mt-1.5`}>
          Short on time? Go straight to a 5-minute practice
        </button>
      </div>

      <p className="mt-8 text-[13px] leading-relaxed text-stone-600 font-sans max-w-xl text-center">
        Amrita is an AI companion, not a doctor. We don&rsquo;t keep your conversation: it stays in this browser and is sent only so she can reply.{' '}
        <a href="/privacy" className="text-[#71608E] underline underline-offset-2">
          Privacy policy
        </a>
      </p>
    </div>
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
