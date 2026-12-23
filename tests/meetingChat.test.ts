import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_CATALOG, meetingRefusal, registerChatRoute, toolsFor } from '../api/index.js';

// KAN-85: the server's side of Meet Amrita. No practice before the health
// question, no dosha result, and only in a first meeting.

const breath = (healthQuestion?: string) => ({
  stop_reason: 'tool_use',
  content: [{ type: 'tool_use', id: 't1', name: 'suggest_breathwork', input: { breathworkId: 'sama_vritti', healthQuestion } }],
});
const done = { stop_reason: 'end_turn', content: [] };

async function run(body: object, turns: any[]) {
  const calls: any[] = [];
  const client = {
    messages: {
      stream: (params: any) => {
        calls.push({ ...params, messages: structuredClone(params.messages) });
        const message = turns.shift()!;
        return { on: () => {}, finalMessage: async () => message };
      },
    },
  } as any;
  const app = express();
  app.use(express.json());
  registerChatRoute(app, client, 'test-key');
  const res = await request(app).post('/api/chat').send({ profile: {}, localTime: 'now', client: 'web', ...body });
  const events = res.text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  return { calls, cards: events.filter((e) => e.type === 'card') };
}

const messages = [
  { role: 'assistant', content: "Hi, I'm Amrita. What brings you to PranaVeda?" },
  { role: 'user', content: 'Better sleep' },
];

describe('a first meeting', () => {
  it('quotes her opening in the prompt and starts the messages with the person', async () => {
    const { calls } = await run({ meeting: true, messages }, [done]);
    expect(calls[0].messages).toEqual([{ role: 'user', content: 'Better sleep' }]);
    expect(calls[0].system).toContain('# First meeting');
    expect(calls[0].system).toContain('What brings you to PranaVeda?');
  });

  it('holds back a practice until the health question has been asked', async () => {
    const early = await run({ meeting: true, messages }, [breath('not_asked'), done]);
    expect(early.cards).toHaveLength(0);
    expect(JSON.stringify(early.calls[1].messages.at(-1))).toContain('have not asked about their health');
    for (const asked of ['answered', 'skipped']) {
      expect((await run({ meeting: true, messages }, [breath(asked), done])).cards).toHaveLength(1);
    }
    expect(meetingRefusal('create_ritual', {})).toBeTruthy();
    expect(meetingRefusal('show_answer_options', {})).toBeUndefined();
  });

  it('has no dosha result to give, and requires the health answer on practice cards', () => {
    const offered = toolsFor(BUILT_IN_CATALOG, true);
    expect(offered.map((t) => t.name)).not.toContain('present_dosha_profile');
    for (const name of ['create_ritual', 'suggest_breathwork']) {
      expect((offered.find((t) => t.name === name)!.input_schema as any).required).toContain('healthQuestion');
    }
  });

  it('leaves principles, which speak of doshas, off a first practice', async () => {
    const cited = (id: string) => ({ ...breath('answered'), content: breath('answered').content.map((c) => ({ ...c, input: { ...c.input, principleId: id } })) });
    // The model hears about an unknown principle only where one was passed on.
    const reply = async (meeting?: boolean) => JSON.stringify((await run({ meeting, messages }, [cited('PR99'), done])).calls[1].messages.at(-1));
    expect(await reply()).toContain('PR99');
    expect(await reply(true)).not.toContain('PR99');
  });

  it('changes nothing in any other conversation', async () => {
    const { calls, cards } = await run({ messages }, [breath(), done]);
    expect(cards).toHaveLength(1);
    expect(calls[0].system).not.toContain('# First meeting');
    expect(calls[0].messages).toHaveLength(2);
    expect(calls[0].tools.map((t: any) => t.name)).toContain('present_dosha_profile');
    expect(JSON.stringify(calls[0].tools)).not.toContain('healthQuestion');
  });
});
