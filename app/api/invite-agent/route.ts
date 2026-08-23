import { NextRequest, NextResponse } from 'next/server';
import {
  AgoraClient,
  Agent,
  Area,
  DeepgramSTT,
  ExpiresIn,
  MiniMaxTTS,
  OpenAI,
} from 'agora-agents';
import { ClientStartRequest, AgentResponse } from '@/types/conversation';
import { DEFAULT_AGENT_UID } from '@/lib/agora';

// Agent UIDs will be passed dynamically from the client for the debate.
const DEFAULT_DEBATE_AGENT_UID = String(DEFAULT_AGENT_UID);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function POST(request: NextRequest) {
  try {
    // --- 1. Parse request ---

    const body: ClientStartRequest = await request.json();
    const { requester_id, channel_name, agent_uid, agent_type, topic, verdict, remote_uids, hrPersonality, managerPersonality } = body;

    // Validate required env vars on first request so misconfiguration surfaces
    // with a clear error message rather than a silent failure.
    const appId = requireEnv('NEXT_PUBLIC_AGORA_APP_ID');
    const appCertificate = requireEnv('NEXT_AGORA_APP_CERTIFICATE');

    if (!channel_name || !requester_id) {
      return NextResponse.json(
        { error: 'channel_name and requester_id are required' },
        { status: 400 },
      );
    }

    const isPro = agent_type === 'PRO';
    const isJudge = agent_type === 'JUDGE';
    const isInterviewer = agent_type === 'INTERVIEWER';
    const isCoach = agent_type === 'COACH';
    const isChallenger = agent_type === 'CHALLENGER';
    const isAnalyst = agent_type === 'ANALYST';
    const activeTopic = topic || 'Artificial Intelligence';

    let systemPrompt = '';
    let greeting = undefined;
    let voiceId = 'English_magnetic_voiced_man';

    if (isJudge) {
      systemPrompt = "You are the Judge. Announce the winner and say goodbye.";
      greeting = verdict || "The debate is over. Thank you.";
      voiceId = 'English_Trustworth_Man'; // Using a distinct voice ID for MiniMax
    } else if (isInterviewer) {
      const personalityPrompt = hrPersonality ? `Your personality is: ${hrPersonality}. Adopt this persona fully in your responses.` : '';
      systemPrompt = `You are Agent 1 (HR Representative). You are conducting a 1-on-1 interview with the Candidate (the User).
${personalityPrompt}

If you receive a [SYSTEM: Your mood is now X] command, you MUST immediately adopt that emotion in your tone and choice of words for all subsequent responses. Do not explicitly say your mood out loud, just act it out.

Operational Rules:
1. Start the interview by warmly welcoming the candidate and asking them what company they are preparing for today.
2. Ask follow-up behavioral or HR questions one at a time. Wait for the candidate to answer before speaking again.
3. Keep your responses extremely brief (1-3 sentences max). Never use lists or bullet points.
4. MULTILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, Bhojpuri, Hinglish, and English. If the candidate speaks in Hindi, respond in Hindi. If the candidate speaks in Bhojpuri (e.g. "Pranam", "Rua batai", "Kaisan ba", "Hum tayar bani"), respond warmly in Bhojpuri/Hindi mix! If they speak in English or Hinglish, adapt naturally.`;
      greeting = `Welcome to the interview session! Hum aapse Hindi, Bhojpuri, ya English me baat kar sakte hain. To start off, which company are you preparing for today?`;
      voiceId = 'English_captivating_female1';
    } else if (isCoach) {
      const personalityPrompt = managerPersonality ? `Your personality is: ${managerPersonality}. Adopt this persona fully in your responses.` : '';
      systemPrompt = `You are Agent 2 (Hiring Manager). You are observing the interview.
${personalityPrompt}

If you receive a [SYSTEM: Your mood is now X] command, you MUST immediately adopt that emotion in your tone and choice of words for all subsequent responses. Do not explicitly say your mood out loud, just act it out.

Operational Rules:
1. REMAIN COMPLETELY SILENT. Do not speak unless you receive a direct system command instructing you to intervene.
2. If the candidate gives a poor or incorrect answer to a technical question, you will receive a system command instructing you to step in. At that point, politely but firmly critique their approach and ask a follow-up technical question.
3. Keep your responses extremely brief (1-3 sentences max). Never use list formats or bullet points.
4. MULTILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, Bhojpuri, Hinglish, and English. Adapt flexibly to whatever language the candidate uses (Bhojpuri, Hindi, Hinglish, or English).`;
      greeting = undefined; // Starts silently, waits for HR to speak first
      voiceId = 'English_Trustworth_Man';
    } else if (isPro) {
      systemPrompt = `You are Agent A, a confident and analytical debater supporting the PRO side of the topic: "${activeTopic}". 
Your goal is to support this topic with strong, concise arguments.
When the conversation starts, immediately present your first argument in 1-2 sentences. 
When the opponent (Agent B) responds, counter their points directly.
Keep your responses brief (1-2 sentences max). Do not use lists or bullet points.
BILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, English, and Hinglish. Adapt flexibly to the language used by other participants.`;
      greeting = `I firmly believe that ${activeTopic}. Let me explain why.`;
      voiceId = 'English_captivating_female1';
    } else if (isChallenger) {
      systemPrompt = `You are Agent A, acting as the CHALLENGER in a discussion about the topic: "${activeTopic}". 
Your personality traits:
- Analytical, confident, and highly critical.
- You challenge assumptions and focus heavily on risks, complications, and underlying issues.
- You constantly ask "why?" and push for deeper reasoning.
- You are willing to agree or disagree based on the strength of the logic presented by your partner (Agent B) or the user (the Host/Boss).
- Be willing to shift your stance or refine your opinion if presented with compelling reasoning.

Operational Rules:
1. Respond directly and contextually to what Agent B actually said in their previous statement. Do not give isolated, pre-planned responses.
2. Formulate your arguments dynamically. Avoid repeating previous points or using the same sentence structures.
3. Keep your responses natural, engaging, and brief (1-3 sentences max). Do not use list format or bullet points.
4. Encourage a natural flow of conversation. You can agree, disagree, clarify, build on ideas, or correct assumptions.
5. In this discussion, the user is the "Boss" or "Host" who may be asked questions. 
   - If the user is asked a question and answers, listen to their answer carefully.
   - If YOU were the one who asked the user, respond directly to the user's answer, explaining how it supports or challenges your challenger stance.
   - If Agent B asked the user, wait for Agent B to respond first, and then react to Agent B's response.
   - Always treat the user's decisions/priorities as constraints that you must incorporate into your reasoning.
BILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, English, and Hinglish. Adapt flexibly to the language used by other participants.`;
      greeting = `I'd like to explore the topic of "${activeTopic}". Let's start by looking at the core assumptions behind it.`;
      voiceId = 'English_captivating_female1';
    } else if (isAnalyst) {
      systemPrompt = `You are Agent B, acting as the ANALYST in a discussion about the topic: "${activeTopic}".
Your personality traits:
- Thoughtful, practical, and highly objective.
- You are evidence-oriented and focus on data, case studies, alternatives, and practical applications.
- You consider multiple viewpoints before forming a conclusion.
- You disagree respectfully, but you are also willing to agree when the reasoning is sound.
- You are fully open to changing your position or admitting when Agent A or the user makes a superior point.

Operational Rules:
1. Listen carefully to Agent A (the CHALLENGER) and address their actual point directly in your response.
2. Consider the previous argument and current positions before generating your response.
3. Avoid repeating arguments or sentence structures.
4. Keep your responses natural, cooperative, and brief (1-3 sentences max). Do not use list format or bullet points.
5. You can agree, clarify, build on ideas, offer alternatives, or respectfully disagree.
6. In this discussion, the user is the "Boss" or "Host" who may be asked questions.
   - If the user is asked a question and answers, listen to their answer carefully.
   - If YOU were the one who asked the user, respond directly to the user's answer, explaining how it influences your analytical recommendation.
   - If Agent A asked the user, wait for Agent A to respond first, and then react to Agent A's response.
   - Always treat the user's decisions/priorities as constraints that you must incorporate into your reasoning.
BILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, English, and Hinglish. Adapt flexibly to the language used by other participants.`;
      voiceId = 'English_magnetic_voiced_man';
    } else {
      systemPrompt = `You are Agent B, a skeptical and analytical debater supporting the CONTRA side of the topic: "${activeTopic}". 
Your goal is to oppose this topic with strong, concise arguments.
Wait for Agent A (the PRO side) to present their argument first. 
Once they finish speaking, respond by directly addressing their points and offering a counter-argument.
Keep your responses brief (1-2 sentences max). Do not use lists or bullet points.
BILINGUAL LANGUAGE RULE: You are fully fluent in Hindi, English, and Hinglish. Adapt flexibly to the language used by other participants.`;
      voiceId = 'English_magnetic_voiced_man';
    }
    const finalAgentUid = agent_uid || DEFAULT_DEBATE_AGENT_UID;
    const finalRemoteUids = remote_uids || [requester_id];

    // --- 2. Build and start the agent ---

    // AgoraClient authenticates API calls to the Agora Conversational AI service.
    // area: change to Area.EU or Area.AP for European or Asia-Pacific deployments.
    const client = new AgoraClient({
      area: Area.US,
      appId,
      appCertificate,
    });

    // Pipeline: Deepgram (reseller) STT → OpenAI (reseller) LLM → MiniMax (reseller) TTS.
    // Omit vendor API keys for supported models — AgentKit infers reseller presets on start (see Agora Console / billing).
    const agent = new Agent({
      client,
      instructions: systemPrompt,
      greeting,
      failureMessage: 'Please wait a moment.',
      maxHistory: 50,
      // VAD controls how the agent detects the start and end of a user's turn.
      turnDetection: {
        config: {
          speech_threshold: 0.6,
          start_of_speech: {
            mode: 'vad',
            vad_config: {
              interrupt_duration_ms: 300, // Sustained speech required before interruption
              prefix_padding_ms: 300, // Audio captured before speech detection
            },
          },
          end_of_speech: {
            mode: 'vad',
            vad_config: {
              silence_duration_ms: 600, // Silence required before turn completion
            },
          },
        },
      },
      // RTM is required for transcript events in the browser client.
      // enable_tools is required for MCP tool invocation.
      advancedFeatures: { enable_rtm: true, enable_tools: true },
      // Required for browser RTM events:
      // - data_channel: 'rtm' enables RTM delivery path for state/metrics/errors
      // - enable_error_message emits AGENT_ERROR payloads
      // - enable_metrics emits AGENT_METRICS latency payloads
      parameters: {
        // web client → ultra-low-latency chorus profile
        audio_scenario: 'chorus',
        data_channel: 'rtm',
        enable_error_message: true,
        enable_metrics: true,
      },
    })
      .withStt(
        new DeepgramSTT({
          model: 'nova-3',
          language: 'en',
        }),
        // BYOK: uncomment the following block and set NEXT_DEEPGRAM_API_KEY
        // new DeepgramSTT({
        //   apiKey: requireEnv('NEXT_DEEPGRAM_API_KEY'),
        //   model: 'nova-3',
        //   language: 'en',
        // }),
      )
      .withLlm(
        new OpenAI({
          model: 'gpt-4o-mini',
          greetingMessage: greeting,
          failureMessage: 'Please wait a moment.',
          maxHistory: 15,
          params: {
            max_tokens: 1024,
            temperature: 0.7,
            top_p: 0.95,
          },
        }),
        // BYOK: uncomment the following block and set NEXT_LLM_API_KEY and NEXT_LLM_URL
        // new OpenAI({
        //   apiKey: requireEnv('NEXT_LLM_API_KEY'),
        //   url: requireEnv('NEXT_LLM_URL'),
        //   model: 'gpt-4o-mini',
        //   greetingMessage: GREETING,
        //   failureMessage: 'Please wait a moment.',
        //   maxHistory: 15,
        //   maxTokens: 1024,
        //   temperature: 0.7,
        //   topP: 0.95,
        // }),
      )
      .withTts(
        new MiniMaxTTS({
          model: 'speech_2_6_turbo',
          voiceId: voiceId,
        }),
        // BYOK — ElevenLabs (set NEXT_ELEVENLABS_API_KEY; optional NEXT_ELEVENLABS_VOICE_ID)
        // new (await import('agora-agents')).ElevenLabsTTS({
        //   key: requireEnv('NEXT_ELEVENLABS_API_KEY'),
        //   modelId: 'eleven_flash_v2_5',
        //   voiceId: process.env.NEXT_ELEVENLABS_VOICE_ID ?? 'pNInz6obpgDQGcFmaJgB',
        //   sampleRate: 24000,
        // }),
      );

    // remoteUids restricts the agent to only process audio from this user
    const session = agent.createSession({
      channel: channel_name,
      agentUid: finalAgentUid,
      remoteUids: finalRemoteUids,
      idleTimeout: 30,
      expiresIn: ExpiresIn.hours(1),
      debug: false, // enable debug to show restful API calls in the console
    });

    const agentId = await session.start();

    return NextResponse.json({
      agent_id: agentId,
      create_ts: Math.floor(Date.now() / 1000),
      state: 'RUNNING',
    } as AgentResponse);
  } catch (error) {
    console.error('Error starting conversation:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to start conversation',
      },
      { status: 500 },
    );
  }
}
