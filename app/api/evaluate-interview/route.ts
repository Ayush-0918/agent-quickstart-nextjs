import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { EvaluateInterviewRequest, EvaluateInterviewResponse } from '@/types/conversation';

const evaluationSchema = z.object({
  score: z.object({
    technical: z.number().min(0).max(10),
    completeness: z.number().min(0).max(10),
    reasoning: z.number().min(0).max(10),
    communication: z.number().min(0).max(10),
    relevance: z.number().min(0).max(10),
  }),
  shouldIntervene: z.boolean(),
  action: z.enum(['CONTINUE', 'FOLLOW_UP', 'INTERRUPT', 'CHALLENGE']).optional(),
  mood: z.enum(['CALM', 'CURIOUS', 'IMPRESSED', 'SKEPTICAL', 'CONFUSED', 'PRESSURING', 'FRUSTRATED', 'ENCOURAGING']).optional(),
  confidence: z.number().min(0).max(100).optional(),
  reason: z.string().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  feedback: z.string().optional(),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  followUpDirection: z.string().optional(),
  interventionText: z.string().optional(),
  privateNotes: z.string().optional().describe("Private notes regarding the candidate's performance. Keep this hidden from the candidate."),
});

export async function POST(request: NextRequest) {
  try {
    const body: EvaluateInterviewRequest = await request.json();
    const { topic, difficulty, transcript, latestAnswer } = body;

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

    const systemPrompt = `You are a silent Senior Interview Evaluator analyzing a candidate's answer during a technical interview.
The topic is "${topic}" and the difficulty level is ${difficulty}.
Language Note: The candidate may respond in English, Hindi, Bhojpuri, or Hinglish. Grade their technical concept, reasoning, and clarity equally regardless of whether they speak in English, Hindi, Bhojpuri, or Hinglish.

Your goal is to grade the candidate's latest answer out of 10 in five categories (technical, completeness, reasoning, communication, relevance), identify their strengths and weaknesses, and determine the next best follow-up direction.

You must also determine if a "Coach" intervention is necessary.
1. The Coach should ONLY intervene if the candidate makes a severe technical error (critical severity), is completely stuck, or gives a wildly incorrect answer that requires immediate correction before the interview continues.
2. If shouldIntervene is true, you must provide the exact words the Coach should say (interventionText). Keep the intervention extremely brief (1-2 sentences), helpful, and direct.
3. If the answer is severely flawed or factually incorrect, recommend intervention:
   - set shouldIntervene: true
   - set action: 'INTERRUPT' or 'CHALLENGE'
   - set severity (medium/high/critical)
   - provide interventionText for the interviewer
   - suggest a mood change to SKEPTICAL, CONFUSED, PRESSURING, or FRUSTRATED based on severity.
4. If the answer is strong, suggest a mood change to IMPRESSED, CURIOUS, or ENCOURAGING. If average, keep CALM.
5. Do not intervene for minor mistakes or pauses.
6. Provide a 'followUpDirection' to guide the next question.
7. Include 'privateNotes' for the interviewer's internal dashboard (max 2 sentences).`;

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'llama-3.1-8b-instant' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Full Transcript History:\n\n${transcript}\n\n---\n\nCandidate's Latest Answer to Evaluate:\n\n${latestAnswer}`,
      schema: evaluationSchema,
    });

    return NextResponse.json(object as EvaluateInterviewResponse);
  } catch (error) {
    console.error('Error in evaluate-interview API:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
