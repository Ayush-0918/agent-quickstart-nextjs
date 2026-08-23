import { NextRequest, NextResponse } from 'next/server';
import { generateObject } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { InterviewDirectorRequest, InterviewDirectorResponse } from '@/types/conversation';

const directorSchema = z.object({
  nextPhase: z.enum([
    'OPENING',
    'AI_DISCUSSION',
    'USER_INVITED',
    'WAITING_FOR_COMPANY',
    'COMPANY_RECEIVED',
    'COMPANY_CONTEXT',
    'INTERVIEW_READY',
    'INTERVIEW_ACTIVE',
  ]),
  action: z.enum(['INVITE_USER', 'COMPANY_REACTION', 'CONTINUE_AI_CONVERSATION', 'NONE']),
  text: z.string().optional().describe('The generated natural, dynamic conversational text for the agent to speak.'),
  company: z.string().optional().describe('The extracted company name (or "Undecided" if candidate explicitly says they don\'t know/haven\'t decided).'),
  companyDetected: z.boolean().optional().describe('True if a company name or "Undecided" was successfully extracted.'),
  agentId: z.string().optional().describe("The UID of the agent who should say this: '2001' (HR) or '2002' (Hiring Manager)."),
});

export async function POST(request: NextRequest) {
  try {
    const body: InterviewDirectorRequest = await request.json();
    const { currentPhase, transcript, role, targetCompany, latestUserSpeech } = body;

    const groqKey = process.env.GROQ_API_KEY;
    const apiKey = groqKey || process.env.NEXT_LLM_API_KEY || process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json({ error: 'API key is missing' }, { status: 500 });
    }

    const customOpenai = createOpenAI({
      apiKey,
      baseURL: groqKey ? 'https://api.groq.com/openai/v1' : process.env.NEXT_LLM_URL,
    });

    let systemPrompt = '';
    let userPrompt = '';

    if (currentPhase === 'AI_DISCUSSION') {
      systemPrompt = `You are the Conversation Director for the opening of a job interview.
Two AI agents: Agent 2001 (HR) and Agent 2002 (Hiring Manager) are having a casual discussion about the "${role}" role.
You must now transition the conversation by generating a natural, dynamic conversational question where HR (Agent 2001) interrupts their discussion and invites the candidate (the user) in.
HR should ask the candidate what company they are preparing for today.
Do NOT use scripted templates. Keep it extremely natural, friendly, and brief (1-2 sentences). You are fluent in English, Hindi, Bhojpuri, and Hinglish.`;

      userPrompt = `Discussion Transcript:\n\n${transcript}\n\nGenerate the next phase (USER_INVITED), action (INVITE_USER), the text for HR, and agentId ('2001').`;
    } 
    
    else if (currentPhase === 'WAITING_FOR_COMPANY') {
      systemPrompt = `You are a helpful NLP assistant. Your job is to extract the target company name from the candidate's spoken response (in English, Hindi, Bhojpuri, or Hinglish).
If the candidate mentions a specific company (e.g. Google, Microsoft, Amazon, Stripe), extract that name.
If the candidate says they haven't decided yet, don't know, or similar (even in Hindi/Bhojpuri like "patani", "abhi socha nahi", "kono pata naikhe"), extract the value "Undecided".
Do NOT hallucinate company names. If no clear company is mentioned and it's not "Undecided", set companyDetected to false.`;

      userPrompt = `Candidate Response: "${latestUserSpeech || ''}"\n\nExtract the company name. If detected, set nextPhase to 'COMPANY_RECEIVED', companyDetected to true, and company to the name. otherwise set companyDetected to false.`;
    } 
    
    else if (currentPhase === 'COMPANY_RECEIVED') {
      systemPrompt = `You are the Conversation Director. The candidate has revealed they are preparing for the company: "${targetCompany || 'Undecided'}".
Generate a natural, dynamic response from the Hiring Manager (Agent 2002) reacting to this company name in the context of the "${role}" role.
If the company is "Undecided", Hiring Manager should say something encouraging and keep the focus general.
If the company is a real one (e.g., Google, Microsoft), acknowledge it contextually (e.g., "Google? Nice. For a company like Google, let's emphasize strong problem solving and fundamentals rather than just syntax.").
Do NOT invent company-specific facts. Do NOT say "Google always asks X". Use safe, contextual language.
Keep it extremely natural and brief (1-2 sentences).`;

      userPrompt = `Target Company: ${targetCompany || 'Undecided'}\n\nGenerate the reaction text for the Hiring Manager (Agent 2002), nextPhase (COMPANY_CONTEXT), action (COMPANY_REACTION), and agentId ('2002').`;
    } 
    
    else {
      return NextResponse.json({ error: 'Invalid or unhandled phase' }, { status: 400 });
    }

    const { object } = await generateObject({
      model: customOpenai(groqKey ? 'llama-3.1-8b-instant' : 'gpt-4o-mini'),
      system: systemPrompt,
      prompt: userPrompt,
      schema: directorSchema,
    });

    return NextResponse.json(object as InterviewDirectorResponse);
  } catch (error) {
    console.error('Error in interview-director API:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 },
    );
  }
}
