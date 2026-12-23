import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { Mic, ArrowRight, Sparkles, RotateCcw, Wind, Play, Clock, Volume2, VolumeX, Flame, Droplet } from 'lucide-react';
import { ChatItem, ChatCard, RecommendationResult, BreathworkPattern, DoshaProfileResult, AnswerOption, Principle } from '../types';
import pranavedaIcon from '../assets/pranaveda_icon.svg';
import CautionNote from './CautionNote';
import PrincipleNote from './PrincipleNote';
import { SKIP_QUESTION, SKIP_TO_PRACTICE } from '../lib/meeting';
import { fallbackToFlatImage, poseFlatUrl, posePictureUrl } from '../lib/poseImages';

/** "3 minutes" → "3 min", for the small labels under the pictures. */
const shortDuration = (d: string) => (d || '').replace(/\s*minutes?\b/i, ' min');

interface AmritaChatProps {
  items: ChatItem[];
  isStreaming: boolean;
  onSend: (text: string) => void;
  onOpenRitual: (result: RecommendationResult) => void;
  onOpenVoice: () => void;
  onReset: () => void;
  voiceMuted: boolean;
  onToggleVoiceMuted: () => void;
  /** The first conversation (KAN-85): ways to skip, and a clear way to talk. */
  meeting?: boolean;
  byVoice?: boolean;
}

const markdownComponents = {
  p: (props: any) => <p className="mb-2.5 last:mb-0 leading-relaxed" {...props} />,
  strong: (props: any) => <strong className="font-semibold text-stone-900" {...props} />,
  em: (props: any) => <em className="italic" {...props} />,
  ul: (props: any) => <ul className="list-disc pl-5 mb-2.5 space-y-1" {...props} />,
  ol: (props: any) => <ol className="list-decimal pl-5 mb-2.5 space-y-1" {...props} />,
  li: (props: any) => <li className="leading-relaxed" {...props} />,
};

// TODO(Niral): design a dedicated Amrita mark — something fluid, animated
// while she speaks. Until then, the PranaVeda brand icon stands in.
function AmritaMark() {
  return (
    <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-white via-[#FBEDE9] to-[#E8E1F2] border border-white shadow-sm flex items-center justify-center flex-shrink-0">
      <img src={pranavedaIcon} alt="Amrita" className="w-5 h-auto" />
    </div>
  );
}

function RitualCard({ result, onOpen }: { result: RecommendationResult; onOpen: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/60 backdrop-blur-lg border border-white/80 rounded-[24px] p-5 shadow-[0_12px_36px_rgba(138,121,165,0.14)] space-y-4 max-w-md"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="p-1 px-3 rounded-full text-[11px] font-mono tracking-widest font-bold bg-[#E8E1F2] text-stone-700 uppercase flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-[#8A79A5]" /> {result.primaryEnergy}
        </span>
        <span className="flex items-center gap-1 text-[11px] font-mono text-stone-500 uppercase tracking-wider">
          <Clock className="w-3 h-3" /> {result.yogaPractice.durationMinutes} min
        </span>
      </div>

      <div>
        <h4 className="font-serif text-lg text-stone-900 leading-snug">{result.yogaPractice.title}</h4>
        <p className="text-[13px] text-stone-600 font-sans mt-1 leading-relaxed">{result.yogaPractice.description}</p>
      </div>

      <PrincipleNote principle={result.principle} />

      {/* The poses as pictures, scrolling sideways, as in the apps. */}
      {result.yogaPractice.poses.length > 0 && (
        <ul aria-label="Poses in this practice" className="flex gap-3 overflow-x-auto snap-x pb-1 -mx-1 px-1">
          {result.yogaPractice.poses.map((pose, i) => (
            <li key={`${i}-${pose.nameEnglish}`} className="snap-start shrink-0 w-[120px]">
              <img
                src={posePictureUrl(pose)}
                onError={(e) => fallbackToFlatImage(e, poseFlatUrl(pose))}
                alt=""
                loading="lazy"
                className="w-[120px] h-[80px] rounded-xl object-cover bg-[#E8E1F2]"
              />
              <p className="mt-1.5 text-[12px] leading-snug text-stone-800 font-sans line-clamp-2">{pose.nameEnglish}</p>
              <p className="text-[11px] text-stone-500 font-sans">{shortDuration(pose.duration)}</p>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap gap-2">
        <span className="py-1 px-3 rounded-full bg-[#DFE8FA]/60 border border-white text-[12px] text-stone-700 font-sans flex items-center gap-1">
          <Wind className="w-3 h-3 text-[#8A79A5]" /> {result.breathwork.name}
        </span>
      </div>

      {[...result.yogaPractice.poses.map((p) => ({ name: p.nameEnglish, caution: p.caution })), { name: result.breathwork.name, caution: result.breathwork.caution }]
        .filter((x) => x.caution)
        .map((x) => (
          <CautionNote key={x.name} label={x.name} text={x.caution} />
        ))}

      <button
        onClick={onOpen}
        className="w-full py-2.5 bg-[#8A79A5] hover:bg-[#72618F] text-white text-[11px] uppercase tracking-widest font-mono font-bold rounded-xl shadow-[0_8px_20px_rgba(138,121,165,0.3)] transition-all flex items-center justify-center gap-1.5 cursor-pointer hover:translate-y-[-1px]"
      >
        <Play className="w-3.5 h-3.5" /> Begin practice
      </button>
    </motion.div>
  );
}

function BreathworkCard({ pattern, note, principle }: { pattern: BreathworkPattern; note?: string; principle?: Principle }) {
  const phases = [
    { label: 'Inhale', value: pattern.inhale },
    { label: 'Hold', value: pattern.holdActive },
    { label: 'Exhale', value: pattern.exhale },
    { label: 'Rest', value: pattern.holdEmpty },
  ].filter((p) => p.value > 0);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/60 backdrop-blur-lg border border-white/80 rounded-[24px] p-5 shadow-[0_12px_36px_rgba(138,121,165,0.14)] space-y-4 max-w-md"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="p-1 px-3 rounded-full text-[11px] font-mono tracking-widest font-bold bg-[#DFE8FA]/80 text-stone-700 uppercase flex items-center gap-1.5">
          <Wind className="w-3 h-3 text-[#8A79A5]" /> Breathwork
        </span>
        <span className="text-[11px] font-mono text-stone-500 uppercase tracking-wider">{pattern.cycles} cycles</span>
      </div>

      <div>
        <h4 className="font-serif text-lg text-stone-900 leading-snug">
          {pattern.name} <span className="text-stone-500 italic text-base">· {pattern.sanskritName}</span>
        </h4>
        {note && <p className="text-[13px] text-stone-600 font-serif italic mt-1 leading-relaxed">"{note}"</p>}
      </div>

      <PrincipleNote principle={principle} />

      <CautionNote text={pattern.caution} />

      <div className="flex items-center gap-2">
        {phases.map((phase) => (
          <div key={phase.label} className="flex-1 bg-white/70 border border-white rounded-2xl py-2.5 text-center">
            <div className="text-xl font-serif text-[#8A79A5]">{phase.value}</div>
            <div className="text-[12px] font-mono uppercase tracking-wider text-stone-500">{phase.label}</div>
          </div>
        ))}
      </div>

      <p className="text-[12.5px] text-stone-600 font-sans leading-relaxed">{pattern.benefits}</p>
    </motion.div>
  );
}

function DoshaProfileCard({ profile }: { profile: DoshaProfileResult }) {
  const doshas = [
    { name: 'Vata', value: profile.balance.vata, icon: Wind, bar: 'bg-[#B7CFFB]', chip: 'bg-[#DFE8FA]/80 text-[#3B5B95]' },
    { name: 'Pitta', value: profile.balance.pitta, icon: Flame, bar: 'bg-[#F2D0C6]', chip: 'bg-[#FBEDE9]/80 text-[#7E4F41]' },
    { name: 'Kapha', value: profile.balance.kapha, icon: Droplet, bar: 'bg-[#A2E6D4]', chip: 'bg-[#DDF5EE]/80 text-[#2D5A4E]' },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-white/60 backdrop-blur-lg border border-white/80 rounded-[24px] p-5 shadow-[0_12px_36px_rgba(138,121,165,0.14)] space-y-4 max-w-md"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="p-1 px-3 rounded-full text-[11px] font-mono tracking-widest font-bold bg-[#E8E1F2] text-stone-700 uppercase flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-[#8A79A5]" /> Your Prakriti
        </span>
        <span className="text-[11px] font-mono text-stone-500 uppercase tracking-wider">{profile.confidence} confidence</span>
      </div>

      <div>
        <h4 className="font-serif text-lg text-stone-900 leading-snug">
          {profile.primary}
          {profile.secondary ? <span className="text-stone-500"> · {profile.secondary}</span> : null}
        </h4>
        <p className="text-[13px] text-stone-600 font-serif italic mt-1 leading-relaxed">"{profile.essence}"</p>
      </div>

      <div className="space-y-2">
        {doshas.map(({ name, value, icon: Icon, bar, chip }) => (
          <div key={name} className="flex items-center gap-3">
            <span className={`flex items-center gap-1.5 w-20 py-0.5 px-2 rounded-full text-[11px] font-mono uppercase tracking-wider font-bold ${chip}`}>
              <Icon className="w-3 h-3" /> {name}
            </span>
            <div className="flex-1 h-2 rounded-full bg-white/70 border border-white overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${value}%` }}
                transition={{ duration: 1, ease: 'easeOut' }}
                className={`h-full rounded-full ${bar}`}
              />
            </div>
            <span className="w-9 text-right text-[12px] font-mono text-stone-600">{value}%</span>
          </div>
        ))}
      </div>

      <p className="text-[12.5px] text-stone-600 font-sans leading-relaxed">{profile.explanation}</p>

      {profile.guidance.length > 0 && (
        <ul className="space-y-1.5 pt-1 border-t border-stone-200/50">
          {profile.guidance.map((tip) => (
            <li key={tip} className="text-[12.5px] text-stone-700 font-sans leading-relaxed flex gap-2">
              <span className="text-[#8A79A5]">·</span> {tip}
            </li>
          ))}
        </ul>
      )}
    </motion.div>
  );
}

// Visual answer tiles: designed illustrations load from /dosha/{imageId}.png
// when they exist; until then the emoji carries the visual.
function OptionTiles({ options, active, onAnswer }: { options: AnswerOption[]; active: boolean; onAnswer: (label: string) => void }) {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  // Words only: plain chips, with no picture to leave a gap for.
  if (!options.some((o) => o.emoji || o.imageId)) {
    return (
      <div className="flex flex-wrap gap-2 max-w-lg">
        {options.map((opt) => (
          <button
            key={opt.label}
            disabled={!active}
            onClick={() => onAnswer(opt.label)}
            className={`min-h-[44px] px-5 rounded-full bg-white/70 border border-[#8A79A5]/25 text-[14px] font-sans text-stone-800 transition-colors ${active ? 'cursor-pointer hover:bg-white hover:border-[#8A79A5]/60' : 'opacity-55 cursor-default'}`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className={`grid gap-2.5 max-w-md ${options.length <= 2 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-' + Math.min(options.length, 4)}`}>
      {options.map((opt) => (
        <button
          key={opt.label}
          disabled={!active}
          onClick={() => onAnswer(opt.label)}
          className={`flex flex-col items-center text-center gap-1.5 p-3.5 rounded-[20px] bg-white/60 backdrop-blur-md border border-white/80 shadow-[0_8px_24px_rgba(138,121,165,0.10)] transition-all ${
            active
              ? 'cursor-pointer hover:bg-white hover:-translate-y-0.5 hover:shadow-[0_12px_30px_rgba(138,121,165,0.2)]'
              : 'opacity-55 cursor-default'
          }`}
        >
          {opt.imageId && !failedImages[opt.imageId] ? (
            <img
              src={`/dosha/${opt.imageId}.png`}
              alt=""
              className="w-14 h-14 object-contain rounded-xl"
              onError={() => setFailedImages((f) => ({ ...f, [opt.imageId as string]: true }))}
            />
          ) : (
            <span className="text-3xl leading-none py-1.5" aria-hidden>
              {opt.emoji || '·'}
            </span>
          )}
          <span className="text-[13px] font-sans font-medium text-stone-800 leading-snug">{opt.label}</span>
          {opt.description && <span className="text-[11.5px] text-stone-500 leading-snug">{opt.description}</span>}
        </button>
      ))}
    </div>
  );
}

function CardBlock({ card, active, onOpenRitual, onAnswer }: { card: ChatCard; active: boolean; onOpenRitual: (r: RecommendationResult) => void; onAnswer: (label: string) => void }) {
  if (card.kind === 'ritual') return <RitualCard result={card.result} onOpen={() => onOpenRitual(card.result)} />;
  if (card.kind === 'dosha_profile') return <DoshaProfileCard profile={card} />;
  if (card.kind === 'options') return <OptionTiles options={card.options} active={active} onAnswer={onAnswer} />;
  return <BreathworkCard pattern={card.pattern} note={card.note} principle={card.principle} />;
}

export default function AmritaChat({ items, isStreaming, onSend, onOpenRitual, onOpenVoice, onReset, voiceMuted, onToggleVoiceMuted, meeting = false, byVoice = false }: AmritaChatProps) {
  const [draft, setDraft] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    // Her opening alone is read from the top.
    if (el) el.scrollTop = items.length === 1 ? 0 : el.scrollHeight;
  }, [items]);

  const submit = () => {
    if (!draft.trim() || isStreaming) return;
    onSend(draft);
    setDraft('');
  };

  return (
    <div className="w-full max-w-3xl mx-auto px-5 sm:px-6 flex flex-col h-[calc(100dvh-210px)] min-h-[420px]">
      {/* Thread header */}
      <div className="flex items-center justify-between pb-3">
        <span className="p-1 px-3 rounded-full text-[11px] font-mono tracking-widest font-semibold bg-[#E8E1F2]/70 text-stone-600 uppercase flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-[#8A79A5]" /> {meeting ? 'Meeting Amrita' : 'In conversation with Amrita'}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={onToggleVoiceMuted}
            title={voiceMuted ? 'Voice replies are off — click to unmute Amrita' : 'Voice replies are on for spoken messages — click to mute'}
            aria-label={voiceMuted ? 'Unmute voice replies' : 'Mute voice replies'}
            className="flex items-center gap-1.5 py-1.5 px-3 rounded-full text-[11px] font-mono uppercase tracking-wider text-stone-500 hover:text-stone-800 hover:bg-white/60 border border-transparent hover:border-white/80 transition-all cursor-pointer"
          >
            {voiceMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3 text-[#8A79A5]" />}
          </button>
          <button
            onClick={onReset}
            title="Begin a new conversation (your wellness profile is kept)"
            className="flex items-center gap-1.5 py-1.5 px-3 rounded-full text-[11px] font-mono uppercase tracking-wider text-stone-500 hover:text-stone-800 hover:bg-white/60 border border-transparent hover:border-white/80 transition-all cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> New
          </button>
        </div>
      </div>

      {/* Message thread */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-6 pb-4 pr-1 [scrollbar-width:thin]">
        {items.map((item) =>
          item.role === 'user' ? (
            <div key={item.id} className="flex justify-end">
              <div className="bg-[#8A79A5]/90 text-white rounded-[22px] rounded-br-md py-2.5 px-4.5 max-w-[85%] sm:max-w-[70%] text-[15px] font-sans leading-relaxed shadow-[0_8px_20px_rgba(138,121,165,0.2)]">
                {item.text}
              </div>
            </div>
          ) : (
            <div key={item.id} className="flex gap-3 items-start">
              <AmritaMark />
              <div className="space-y-3 max-w-[88%] sm:max-w-[78%] min-w-0 pt-0.5">
                {item.text ? (
                  <div className={`text-[15px] font-sans leading-relaxed ${item.error ? 'text-[#865959]' : 'text-stone-800'}`}>
                    <ReactMarkdown components={markdownComponents}>{item.text}</ReactMarkdown>
                  </div>
                ) : item.streaming ? (
                  <div className="flex items-center gap-2 text-[13px] font-serif italic text-stone-500 py-1">
                    <motion.span
                      animate={{ opacity: [0.3, 1, 0.3] }}
                      transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      Amrita is reflecting…
                    </motion.span>
                  </div>
                ) : null}
                {item.cards.map((card, i) => (
                  <CardBlock
                    key={i}
                    card={card}
                    active={item.id === items[items.length - 1]?.id && !isStreaming}
                    onOpenRitual={onOpenRitual}
                    onAnswer={onSend}
                  />
                ))}
              </div>
            </div>
          )
        )}
      </div>

      {/* Composer */}
      <div className="pt-3 pb-1">
        {meeting && (
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 pb-2">
            {byVoice && (
              <button
                onClick={onOpenVoice}
                disabled={isStreaming}
                className="flex items-center justify-center gap-2 min-h-[48px] w-full sm:w-auto px-8 rounded-full bg-[#71608E] hover:bg-[#5F5079] text-white text-[15px] font-sans font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
              >
                <Mic className="w-4 h-4" aria-hidden /> Tap to answer
              </button>
            )}
            {[
              ['Skip this question', SKIP_QUESTION],
              ['Go to a short practice', SKIP_TO_PRACTICE],
            ].map(([label, message]) => (
              <button
                key={label}
                onClick={() => onSend(message)}
                disabled={isStreaming}
                className="min-h-[44px] text-[13px] font-sans text-[#71608E] hover:text-[#2D3436] underline underline-offset-4 decoration-[#8A79A5]/50 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="relative flex items-center bg-white/60 backdrop-blur-[20px] rounded-[32px] border border-white/80 p-2.5 px-5 shadow-[0_10px_30px_rgba(0,0,0,0.04)] focus-within:border-[#8A79A5]/40 focus-within:shadow-[0_12px_36px_rgba(138,121,165,0.2)] transition-all duration-300">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
            placeholder={isStreaming ? 'Amrita is speaking…' : meeting ? 'Type your answer…' : 'Continue the conversation…'}
            aria-label="Message Amrita"
            className="w-full min-w-0 bg-transparent border-none text-[#2D3436] placeholder-[#2D3436]/30 font-sans text-[15px] focus-visible:outline-none focus-visible:ring-0 mr-3 py-1"
          />
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={onOpenVoice}
              aria-label="Speak to Amrita"
              title="Speak to Amrita"
              className="p-2.5 rounded-full bg-white border border-black/5 hover:bg-[#E8E1F2] text-stone-600 cursor-pointer shadow-sm transition-all"
            >
              <Mic className="w-4 h-4" />
            </button>
            <button
              onClick={submit}
              disabled={isStreaming || !draft.trim()}
              aria-label="Send message"
              className="p-2.5 rounded-full bg-[#2D3436] border border-stone-800 text-white hover:bg-stone-700 transition-all cursor-pointer shadow-sm disabled:opacity-35 disabled:cursor-default flex items-center justify-center"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
