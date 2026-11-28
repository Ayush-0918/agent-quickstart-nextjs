import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';

const summarySchema = z.object({
  topic: z.string(),
  challengerPosition: z.string().describe('Agent A\'s overall core argument and position.'),
  analystPosition: z.string().describe('Agent B\'s overall core argument and position.'),
  hostPosition: z.string().describe('Summary of the Host\'s (user\'s) preferences and answers during the call.'),
  challengerReaction: z.enum(['Agrees', 'Disagrees', 'Partial']).describe('How Agent A reacts to the Host\'s final decision.'),
  analystReaction: z.enum(['Agrees', 'Disagrees', 'Partial']).describe('How Agent B reacts to the Host\'s final decision.'),
  keyArguments: z.array(z.string()).describe('3-4 key arguments made during the discussion.'),
  keyTurningPoint: z.string().describe('The moment or decision that redirected the flow of the discussion.'),
  finalDecision: z.string().describe('The Host\'s final decision.'),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { topic, transcript, finalDecision } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Missing API key' }, { status: 500 });
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    const systemPrompt = `You are a silent Roundtable Recorder. Your job is to read the full conversation transcript of an AI Roundtable discussion (Agent A CHALLENGER, Agent B ANALYST, and the Host / User) and summarize the session based on the Host's final decision: "${finalDecision}".
Extract the core positions, reactions of both agents to the final decision, key arguments, and the key turning point. Make it professional and concise.`;

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'openai/gpt-oss-120b' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Transcript:\n\n${transcript}\n\nHost's Final Decision: "${finalDecision}"`,
      schema: summarySchema,
    });

    return NextResponse.json(object);
  } catch (error) {
    console.error('Error generating roundtable summary:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
