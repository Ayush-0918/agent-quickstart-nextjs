import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';

const directorSchema = z.object({
  action: z.enum(['CONTINUE_AI_CONVERSATION', 'ASK_USER']),
  reason: z.string().describe('The reason for this decision.'),
  question: z.string().nullable().describe('The natural, conversational question to ask the user if action is ASK_USER. Keep it brief and address the user as "Boss" or "decision-maker".'),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { topic, transcript, turnsSinceLastQuestion } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ action: 'CONTINUE_AI_CONVERSATION', reason: 'No API key configured' });
    }

    // Cooldown logic: do not interrupt too frequently.
    // If it's been fewer than 4 turns since the last question, continue AI conversation.
    if (turnsSinceLastQuestion !== undefined && turnsSinceLastQuestion < 4) {
      return NextResponse.json({
        action: 'CONTINUE_AI_CONVERSATION',
        reason: `Cooldown active. Only ${turnsSinceLastQuestion} turns since last question.`,
      });
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    const systemPrompt = `You are the Conversation Director for a natural discussion between Agent A (CHALLENGER) and Agent B (ANALYST) on the topic: "${topic}".
Your job is to monitor the transcript and decide if it is a meaningful moment to involve the user (the Host/Boss/Decision-maker).

You should ONLY ask the user (ASK_USER) if:
1. The agents have reached a strong disagreement or contradiction that needs resolution.
2. There is a major decision or trade-off (e.g., cost vs. reliability, speed vs. quality).
3. The conversation reaches an important turning point where a priority or preference from the user will change the direction of their arguments.

DO NOT ask the user if:
1. The agents are still developing an initial point or the discussion is flowing smoothly without unresolved conflicts.
2. The question is trivial or doesn't influence the reasoning of the agents.

If you choose ASK_USER, formulate a natural, respectful question addressing the user (e.g., using phrases like "Boss, what's your take?", "Boss, which would you prioritize?", "Boss, do you agree with that?"). Keep it to 1 sentence.`;

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'openai/gpt-oss-20b' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Here is the current conversation transcript:\n\n${transcript}\n\nDecide the next action.`,
      schema: directorSchema,
    });

    return NextResponse.json(object);
  } catch (error) {
    console.error('Error in conversation-director API:', error);
    return NextResponse.json({ action: 'CONTINUE_AI_CONVERSATION', reason: 'Internal error' });
  }
}
