// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AmritaChat from '../src/components/AmritaChat';
import MeetAmrita from '../src/components/MeetAmrita';
import { useAmritaChat } from '../src/hooks/useAmritaChat';
import { INTENTIONS, askAboutNextTime, isNewVisitor, nextTimeItem, openingItem, practiceToPickUp } from '../src/lib/meeting';

// KAN-85: who is welcomed by Meet Amrita, how it begins, and when it ends.

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const fresh = { signedOut: true, signedInBefore: false, items: [], hadConversation: false, profile: {}, practices: 0, saved: 0 };

describe('who is new', () => {
  it('welcomes someone with nothing on this browser, also after opening the meeting without answering', () => {
    expect(isNewVisitor(fresh)).toBe(true);
    expect(isNewVisitor({ ...fresh, items: [openingItem('text')] })).toBe(true);
  });

  it('leaves everyone else on the usual home screen', () => {
    const said = { id: 'u', role: 'user' as const, text: 'hi', cards: [] };
    for (const known of [
      { signedOut: false },
      { signedInBefore: true },
      { items: [said] },
      { hadConversation: true },
      { profile: { goals: ['sleep'] } },
      { practices: 1 },
      { saved: 1 },
    ]) {
      expect(isNewVisitor({ ...fresh, ...known }), JSON.stringify(known)).toBe(false);
    }
  });
});

describe('the opening', () => {
  it('asks what brings them, with the six intentions as answers', () => {
    const { text, cards } = openingItem('text');
    expect(text).toContain('What brings you to PranaVeda?');
    expect(cards[0]).toMatchObject({ kind: 'options', options: INTENTIONS.map((label) => ({ label })) });
  });

  it('asks about health first when they are short on time', () => {
    expect(openingItem('quick').text).toMatch(/injury, a health condition or a pregnancy/);
  });
});

describe('the welcome', () => {
  it('offers talking, typing and a short practice', () => {
    const onStart = vi.fn();
    render(createElement(MeetAmrita, { onStart }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Talk to Amrita' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /prefer to type/ }));
    fireEvent.click(screen.getByRole('button', { name: /5-minute practice/ }));
    expect(onStart.mock.calls.map(([s]) => s)).toEqual(['voice', 'text', 'quick']);
  });
});

describe('the conversation', () => {
  const chat = (props: object) =>
    render(
      createElement(AmritaChat, {
        items: [openingItem('text')], isStreaming: false, onSend: vi.fn(), onOpenRitual: vi.fn(), onOpenVoice: vi.fn(), onReset: vi.fn(),
        voiceMuted: false, onToggleVoiceMuted: vi.fn(), ...props,
      })
    );

  it('lets them skip a question or go to a practice, only while meeting', () => {
    const onSend = vi.fn();
    chat({ meeting: true, onSend });
    fireEvent.click(screen.getByRole('button', { name: 'Skip this question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go to a short practice' }));
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Tap to answer' })).toBeNull();
    cleanup();
    chat({});
    expect(screen.queryByRole('button', { name: 'Skip this question' })).toBeNull();
  });

  it('puts talking first for someone who chose to talk', () => {
    const onOpenVoice = vi.fn();
    chat({ meeting: true, byVoice: true, onOpenVoice });
    fireEvent.click(screen.getByRole('button', { name: 'Tap to answer' }));
    expect(onOpenVoice).toHaveBeenCalled();
  });

  const reply = (...events: object[]) =>
    new Response([...events, { type: 'done' }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200 });

  it('tells the server it is a first meeting until she gives a practice; the opening costs no request', async () => {
    const chatBodies: any[] = [];
    const replies = [
      reply({ type: 'text', delta: 'Do you wake in the night?' }),
      reply({ type: 'card', card: { kind: 'breathwork', pattern: {} } }),
      reply({ type: 'text', delta: 'Glad to hear it.' }),
    ];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      if (String(url).includes('/api/chat')) {
        chatBodies.push(JSON.parse(init.body));
        return replies.shift()!;
      }
      return new Response('{}', { status: 500 });
    }));
    const { result } = renderHook(() => useAmritaChat());
    act(() => result.current.startMeeting('text'));
    expect(result.current.items).toHaveLength(1);
    expect(result.current.meeting).toBe(true);
    expect(chatBodies).toHaveLength(0);

    for (const text of ['Better sleep', 'Nothing to mention', 'That felt good']) {
      await act(() => result.current.sendMessage(text));
      await waitFor(() => expect(result.current.isStreaming).toBe(false));
    }
    expect(chatBodies.map((b) => b.meeting)).toEqual([true, true, undefined]);
    expect(chatBodies[0].messages[0]).toMatchObject({ role: 'assistant' });
    expect(result.current.meeting).toBe(false);
  });

  it('starting over before answering leaves them new', () => {
    const { result } = renderHook(() => useAmritaChat());
    act(() => result.current.startMeeting('text'));
    act(() => result.current.resetConversation());
    expect(result.current.hadConversation).toBe(false);
    expect(result.current.meeting).toBe(false);
  });
});

describe('after the first practice', () => {
  const entry = (localDate: string) => ({ id: localDate, kind: 'ritual' as const, title: 'Settle', completedAt: '', localDate, durationMinutes: 5, result: {} as any });
  const items = [{ id: 'u', role: 'user' as const, text: 'hi', cards: [] }];

  it('asks once what they would like next time, on the first day only', () => {
    expect(askAboutNextTime([], items, '2026-12-23')).toBe(false);
    expect(askAboutNextTime([entry('2026-12-23')], items, '2026-12-23')).toBe(true);
    expect(askAboutNextTime([entry('2026-12-23')], [...items, nextTimeItem()], '2026-12-23')).toBe(false);
    expect(askAboutNextTime([entry('2026-12-22'), entry('2026-12-23')], items, '2026-12-23')).toBe(false);
  });

  it('offers the last practice on a later day, for the first few days of practice', () => {
    expect(practiceToPickUp([entry('2026-12-23')], '2026-12-23')).toBeNull();
    expect(practiceToPickUp([entry('2026-12-20'), entry('2026-12-22')], '2026-12-23')?.localDate).toBe('2026-12-22');
    expect(practiceToPickUp(['18', '19', '20', '21'].map((d) => entry(`2026-12-${d}`)), '2026-12-23')).toBeNull();
  });
});
