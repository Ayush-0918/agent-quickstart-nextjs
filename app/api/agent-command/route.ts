import { NextRequest, NextResponse } from 'next/server';
import { AgoraClient, Area, generateConvoAIToken } from 'agora-agents';
import { AgentCommandRequest } from '@/types/conversation';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function POST(request: NextRequest) {
  try {
    const body: AgentCommandRequest = await request.json();
    const { action, activeAgentId, listeningAgentId, text, loopNumber, previousMistake } = body;

    const appId = requireEnv('NEXT_PUBLIC_AGORA_APP_ID');
    const appCertificate = requireEnv('NEXT_AGORA_APP_CERTIFICATE');

    const client = new AgoraClient({
      area: Area.US,
      appId,
      appCertificate,
    });

    const token = generateConvoAIToken({
      appId,
      appCertificate,
      channelName: 'command',
      uid: 0,
    });

    const requestOptions = {
      headers: { Authorization: `agora token=${token}` },
    };

    if (action === 'INTERRUPT_AND_SPEAK') {
      if (!activeAgentId || !listeningAgentId || !text) {
        return NextResponse.json({ error: 'Missing parameters for INTERRUPT_AND_SPEAK' }, { status: 400 });
      }

      // 1. Interrupt the currently speaking agent (ignore error if idle)
      try {
        console.log(`Interrupting active agent: ${activeAgentId}`);
        await client.agents.interrupt({
          appid: appId,
          agentId: activeAgentId,
        }, requestOptions);
      } catch (err) {
        console.log(`Agent ${activeAgentId} interrupt skipped (idle):`, err);
      }

      // 2. Force the listening agent to speak the injected text
      console.log(`Injecting thought to listening agent: ${listeningAgentId}`);
      await client.agentManagement.agentThink({
        appid: appId,
        agentId: listeningAgentId,
        text: text,
        on_listening_action: 'inject',
        on_thinking_action: 'interrupt',
        on_speaking_action: 'ignore',
        interruptable: true,
      }, requestOptions);

      return NextResponse.json({ success: true, message: 'Interruption executed' });
    }

    if (action === 'MODERATOR_COMMAND') {
      if (!activeAgentId || !text) {
        return NextResponse.json({ error: 'Missing parameters for MODERATOR_COMMAND' }, { status: 400 });
      }

      // Interrupt the currently speaking agent if speaking; ignore error if idle
      try {
        await client.agents.interrupt({
          appid: appId,
          agentId: activeAgentId,
        }, requestOptions);
      } catch (err) {
        console.log(`Agent ${activeAgentId} interrupt skipped (idle):`, err);
      }

      await client.agentManagement.agentThink({
        appid: appId,
        agentId: activeAgentId,
        text: text.startsWith('[SYSTEM') ? text : `Moderator says: ${text}`,
        on_listening_action: 'inject',
        on_thinking_action: 'interrupt',
        on_speaking_action: 'ignore',
        interruptable: true,
      }, requestOptions);

      return NextResponse.json({ success: true, message: 'Moderator command executed' });
    }

    if (action === 'RETRY_QUESTION') {
      if (!activeAgentId) {
        return NextResponse.json({ error: 'Missing activeAgentId for RETRY_QUESTION' }, { status: 400 });
      }

      const currentLoop = loopNumber || 1;
      const mistakeContext = previousMistake ? ` The candidate struggled with: "${previousMistake}".` : '';

      try {
        await client.agents.interrupt({
          appid: appId,
          agentId: activeAgentId,
        }, requestOptions);
      } catch (err) {
        console.log(`Agent ${activeAgentId} interrupt skipped (idle):`, err);
      }

      await client.agentManagement.agentThink({
        appid: appId,
        agentId: activeAgentId,
        text: `[SYSTEM TIME LOOP REWIND ${currentLoop}/3]: Acknowledge the rewind in a human, conversational way (e.g., "We've been here before. Let's try that question again, but focus on...").${mistakeContext} Reframe your previous technical question focusing on the core concept and asking the candidate to approach it with better clarity.`,
        on_listening_action: 'inject',
        on_thinking_action: 'interrupt',
        on_speaking_action: 'ignore',
        interruptable: true,
      }, requestOptions);

      return NextResponse.json({ success: true, message: 'Time loop retry command executed' });
    }

    if (action === 'CHAT_AND_REPLY') {
      if (!activeAgentId || !text) {
        return NextResponse.json({ error: 'Missing parameters for CHAT_AND_REPLY' }, { status: 400 });
      }

      // First, interrupt whatever the agent is currently doing
      try {
        await client.agents.interrupt({ appid: appId, agentId: activeAgentId }, requestOptions);
      } catch (err) {
        console.log(`Agent ${activeAgentId} interrupt skipped (idle):`, err);
      }

      // Then inject the host's message. Since we interrupted above, the agent
      // should now be idle/listening — on_listening_action: 'inject' triggers a reply.
      await client.agentManagement.agentThink({
        appid: appId,
        agentId: activeAgentId,
        text: `The host sent you a direct message: "${text}". Respond naturally and directly to their question or comment. Keep it conversational.`,
        on_listening_action: 'inject',
        on_thinking_action: 'interrupt',
        on_speaking_action: 'ignore',
        interruptable: true,
      }, requestOptions);

      return NextResponse.json({ success: true, message: 'Chat reply injected' });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });


  } catch (error) {
    console.error('Error executing agent command:', error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to execute command',
      },
      { status: 500 },
    );
  }
}
