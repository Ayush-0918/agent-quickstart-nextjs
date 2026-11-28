import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { EvaluateInterruptionRequest, EvaluateInterruptionResponse } from '@/types/conversation';

export async function POST(request: NextRequest) {
  try {
    const body: EvaluateInterruptionRequest = await request.json();
    const { topic, speakingAgent, partialTranscript } = body;

    // Use a placeholder key if one is not provided so build doesn't fail, 
    // but in a real scenario we'd want a valid NEXT_LLM_API_KEY. 
    // Agent-quickstart defaults to Agora's built-in models, but for this custom logic we need an OpenAI key.
    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;
    if (!apiKey) {
       // If no key is set, we return false to not break the app for users who didn't set it up
       return NextResponse.json({ shouldInterrupt: false } as EvaluateInterruptionResponse);
    }

    const listeningAgent = speakingAgent === 'PRO' ? 'CONTRA' : 'PRO';
    const listeningAgentName = listeningAgent === 'PRO' ? 'Agent A (CHALLENGER)' : 'Agent B (ANALYST)';
    const speakingAgentName = speakingAgent === 'PRO' ? 'Agent A (CHALLENGER)' : 'Agent B (ANALYST)';

    const systemPrompt = `
      You are an AI moderator managing a natural conversation on the topic: "${topic}".
      Currently, ${speakingAgentName} is speaking.
      ${listeningAgentName} is listening.

      Your job is to decide if ${listeningAgentName} should interrupt ${speakingAgentName} right now.
      ONLY interrupt if ${speakingAgentName} just made a statement that warrants an immediate response, such as:
      1. A strong disagreement or contradiction
      2. An important factual error that needs immediate correction
      3. A major assumption or risk that the CHALLENGER wants to immediately challenge
      4. An alternative viewpoint or evidence the ANALYST wants to immediately introduce
      
      DO NOT interrupt randomly or if they are just making a normal point that can wait.
      If you interrupt, provide a short 1-sentence natural interjection for ${listeningAgentName} to say (e.g. "Wait, that's not necessarily true because...", "Hold on, why do you assume...", "Actually, if you look at the evidence...").
    `;

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'openai/gpt-oss-20b' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: `Here is the current partial transcript of what Agent ${speakingAgent} is saying: "${partialTranscript}".\n\nShould Agent ${listeningAgent} interrupt?`,
      schema: z.object({
        shouldInterrupt: z.boolean().describe('True if the listening agent should interrupt right now.'),
        injectText: z.string().nullable().describe('The 1-sentence counter-argument the listening agent should use to interrupt.'),
        reason: z.string().nullable().describe('Why the interruption was triggered.'),
      }),
    });

    return NextResponse.json({
      shouldInterrupt: object.shouldInterrupt,
      injectText: object.injectText,
      reason: object.reason,
    } as EvaluateInterruptionResponse);
  } catch (error) {
    console.error('Error evaluating interruption:', error);
    return NextResponse.json({ shouldInterrupt: false } as EvaluateInterruptionResponse);
  }
}
