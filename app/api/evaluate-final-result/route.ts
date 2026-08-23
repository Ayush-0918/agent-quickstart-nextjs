import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { EvaluateFinalResultRequest, EvaluateFinalResultResponse } from '@/types/conversation';

const finalEvaluationSchema = z.object({
  overallScore: z.number().min(0).max(100),
  categoryScores: z.object({
    technical: z.number().min(0).max(10),
    completeness: z.number().min(0).max(10),
    reasoning: z.number().min(0).max(10),
    communication: z.number().min(0).max(10),
    relevance: z.number().min(0).max(10),
  }),
  verdict: z.enum(['PASS', 'FAIL']),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  recommendation: z.string(),
  compiledPrivateNotes: z.array(z.string()).optional(),
  timeLoopProgress: z.array(z.object({
    loopNumber: z.number(),
    score: z.number(),
    feedback: z.string().optional(),
    mistakeFixed: z.string().optional()
  })).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body: EvaluateFinalResultRequest = await request.json();
    const { topic, difficulty, transcript, evaluations, company } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        { error: 'API key is missing' },
        { status: 500 },
      );
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    const systemPrompt = `You are an Expert Technical Interviewer. You have just concluded an interview on the topic of "${topic}" at ${difficulty} difficulty for the target company "${company || 'Undecided'}".
You must provide a final evaluation of the candidate based on the complete transcript and the collected per-answer evaluations (which include private notes from the interviewer).
Provide an overall score out of 100, category scores out of 10, a final PASS/FAIL verdict, and a constructive recommendation. Ensure you incorporate insights from the private notes.`;

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'llama-3.1-8b-instant' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Full Transcript History:\n\n${transcript}\n\n---\n\nIndividual Answer Evaluations:\n\n${JSON.stringify(evaluations, null, 2)}\n\n---\n\nTime Loop History (if any):\n\n${JSON.stringify(body.loopHistory || [], null, 2)}`,
      schema: finalEvaluationSchema,
    });

    return NextResponse.json(object as EvaluateFinalResultResponse);
  } catch (error) {
    console.error('Error in evaluate-final-result API:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
