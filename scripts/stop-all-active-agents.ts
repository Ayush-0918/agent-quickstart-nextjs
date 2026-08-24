import { AgoraClient, Area, generateConvoAIToken } from 'agora-agents';

// Use dynamic require for @next/env to bypass typescript module resolution check
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { loadEnvConfig } = require('@next/env');

// Load local environment variables
loadEnvConfig(process.cwd());

const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID as string;
const appCertificate = process.env.NEXT_AGORA_APP_CERTIFICATE as string;

if (!appId || !appCertificate) {
  console.error('Error: NEXT_PUBLIC_AGORA_APP_ID or NEXT_AGORA_APP_CERTIFICATE is not defined in .env.local');
  process.exit(1);
}

async function stopAllAgents() {
  console.log('Connecting to Agora to list active agent sessions...');

  const client = new AgoraClient({
    area: Area.US,
    appId,
    appCertificate,
  });

  const token = generateConvoAIToken({
    appId,
    appCertificate,
    channelName: 'list',
    uid: 0,
  });

  const requestOptions = {
    headers: { Authorization: `agora token=${token}` },
  };

  try {
    const page = await client.agents.list({ appid: appId }, requestOptions);
    const activeAgents: any[] = [];
    
    // Iterate over the pageable response
    for await (const item of page) {
      activeAgents.push(item);
    }

    console.log(`Found ${activeAgents.length} active agent session(s).`);

    for (const agent of activeAgents) {
      const agentId = agent.agent_id || agent.agentId || agent.instanceId;
      if (!agentId) {
        console.log('Skipping agent item with missing ID:', agent);
        continue;
      }
      console.log(`Stopping agent session: ${agentId}...`);
      try {
        await client.stopAgent(agentId);
        console.log(`Successfully stopped agent: ${agentId}`);
      } catch (err) {
        console.error(`Failed to stop agent ${agentId}:`, err);
      }
    }

    console.log('Clean up finished.');
  } catch (error) {
    console.error('Failed to list or stop agents:', error);
  }
}

stopAllAgents();

