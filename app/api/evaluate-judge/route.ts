import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { EvaluateJudgeRequest, EvaluateJudgeResponse } from '@/types/conversation';

const scoreSchema = z.object({
  Logic: z.number().min(0).max(100),
  Evidence: z.number().min(0).max(100),
  Relevance: z.number().min(0).max(100),
  Counterarguments: z.number().min(0).max(100),
  Clarity: z.number().min(0).max(100),
  Persuasiveness: z.number().min(0).max(100),
});

const evaluationSchema = z.object({
  proScore: scoreSchema,
  contraScore: scoreSchema,
  winner: z.enum(['PRO', 'CONTRA', 'TIE']),
  spoken_verdict: z.string(),
});

export async function POST(request: NextRequest) {
  try {
    const body: EvaluateJudgeRequest = await request.json();
    const { topic, transcript } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        { error: 'LLM API key is missing' },
        { status: 500 },
      );
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    const systemPrompt = `You are an impartial Judge evaluating a debate/discussion between Agent A (PRO / CHALLENGER) and Agent B (CONTRA / ANALYST) on the topic: "${topic}".
Read the full transcript of their conversation.
Score each agent out of 100 for Logic, Evidence, Relevance, Counterarguments, Clarity, and Persuasiveness.
Based on the scores, determine the overall winner.
Finally, write a very short, spoken verdict (max 3 sentences) announcing the winner and briefly explaining why they won. Keep it concise, natural, and definitive. Start by announcing the winner immediately.`;

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'openai/gpt-oss-120b' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Here is the transcript:\n\n${transcript}`,
      schema: evaluationSchema,
    });

    return NextResponse.json(object as EvaluateJudgeResponse);
  } catch (error) {
    console.error('Error in evaluate-judge API:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
