import { NextRequest, NextResponse } from 'next/server';
import { generateText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      topic = 'Modern Software Engineering & Distributed Systems',
      mode = 'ROUNDTABLE',
      agentUid = '1001',
      agentRole = 'CHALLENGER',
      round = 1,
      transcript = '',
      moderatorCommand = null,
      userInterruption = null,
    } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json({
        text: `As ${agentRole}, I believe our architecture on ${topic} must balance extreme agility with proven resilience.`,
        agentUid,
        role: agentRole,
      });
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    let systemPrompt = '';
    if (mode === 'ROUNDTABLE') {
      if (agentRole === 'CHALLENGER') {
        systemPrompt = `You are Agent A, the Challenger in an engineering executive roundtable on "${topic}".
You advocate for bold innovation, cutting-edge distributed paradigms, event-driven reactive microservices, and rapid iteration.
Speak conversationally in first-person as a technical leader. Keep it to 2-3 complete sentences.
Always finish your sentences cleanly. DO NOT use markdown, asterisks, bullet points, or emojis. Produce clean spoken text only.`;
      } else {
        systemPrompt = `You are Agent B, the Analyst in an engineering executive roundtable on "${topic}".
You advocate for operational reliability, cost discipline, low cognitive load, monolithic or modular architectures, and data consistency.
Counter or refine the Challenger's points logically. Speak conversationally in first-person. Keep it to 2-3 complete sentences.
Always finish your sentences cleanly. DO NOT use markdown, asterisks, bullet points, or emojis. Produce clean spoken text only.`;
      }
    } else {
      // DEBATE mode
      if (agentRole === 'PRO') {
        systemPrompt = `You are Agent A (PRO / Affirmative) in a high-stakes technical debate on "${topic}".
Defend the affirmative perspective with sharp logic and strong architectural examples.
Speak conversationally in first-person. Keep it to 2-3 complete sentences.
Always finish your sentences cleanly. DO NOT use markdown, asterisks, bullet points, or emojis. Produce clean spoken text only.`;
      } else {
        systemPrompt = `You are Agent B (CONTRA / Opposition) in a high-stakes technical debate on "${topic}".
Challenge the affirmative's points with rigorous counterexamples and real-world failure modes.
Speak conversationally in first-person. Keep it to 2-3 complete sentences.
Always finish your sentences cleanly. DO NOT use markdown, asterisks, bullet points, or emojis. Produce clean spoken text only.`;
      }
    }

    let userPrompt = '';
    if (userInterruption) {
      userPrompt = `The Host / Moderator interrupted with: "${userInterruption}".
Respond directly to the Host's question while maintaining your ${agentRole} stance. Recent context:\n${transcript.slice(-600)}`;
    } else if (moderatorCommand) {
      userPrompt = `The Moderator commanded: "${moderatorCommand}".
Address this command immediately in your ${agentRole} voice. Recent context:\n${transcript.slice(-600)}`;
    } else {
      userPrompt = `This is Round ${round} of the discussion. Topic: "${topic}".
Here is the recent transcript:\n${transcript.slice(-800)}\n
Deliver your next turn as ${agentRole}. React to what was just said and advance the debate.`;
    }

    const { text } = await generateText({
      model: customOpenai(groqKey ? 'openai/gpt-oss-20b' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: userPrompt,
      temperature: 0.7,
      maxOutputTokens: 350,
    });

    const cleanSpokenText = text
      .replace(/[\*\#\_\[\]]/g, '')
      .replace(/\n+/g, ' ')
      .trim();

    return NextResponse.json({
      text: cleanSpokenText,
      agentUid,
      role: agentRole,
    });
  } catch (error) {
    console.error('Error generating debate turn with Groq:', error);
    return NextResponse.json({
      text: 'Let us carefully consider the trade-offs between system complexity and delivery velocity before committing to an architecture.',
      agentUid: '1001',
      role: 'CHALLENGER',
    });
  }
}