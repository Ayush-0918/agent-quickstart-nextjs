'use client';

import { useState, useRef, Suspense, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import type { RTMClient } from 'agora-rtm';
import type {
  AgoraTokenData,
  ClientStartRequest,
  AgentResponse,
  AgoraRenewalTokens,
} from '../types/conversation';
import { ErrorBoundary } from './ErrorBoundary';
import { LoadingSkeleton } from './LoadingSkeleton';
import { QuickstartPreCallCard } from './QuickstartPreCallCard';
import { unlockSpeechSynthesis } from '@/lib/voice-speech';

// Dynamically import the ConversationComponent with ssr disabled
const ConversationComponent = dynamic(() => import('./ConversationComponent'), {
  ssr: false,
});
const InterviewConversationComponent = dynamic(() => import('./InterviewConversationComponent'), {
  ssr: false,
});

// Dynamically import AgoraRTCProvider (browser-only).
// The AgoraVoiceAI toolkit is initialized inside ConversationComponent after
// the RTC join succeeds, so this wrapper only needs to provide the RTC client.
const AgoraProvider = dynamic(
  async () => {
    const { AgoraRTCProvider, default: AgoraRTC } =
      await import('agora-rtc-react');
    return {
      default: function AgoraProviders({
        children,
      }: {
        children: React.ReactNode;
      }) {
        // useRef persists across StrictMode's simulated unmount/remount, so only
        // one RTC client is ever created per session (useMemo creates two in StrictMode).
        const clientRef = useRef<ReturnType<
          typeof AgoraRTC.createClient
        > | null>(null);
        if (!clientRef.current) {
          try {
            if (typeof AgoraRTC?.setLogLevel === 'function') {
              AgoraRTC.setLogLevel(4);
            }
          } catch {}
          clientRef.current = AgoraRTC.createClient({
            mode: 'rtc',
            codec: 'vp8',
          });
        }
        return (
          <AgoraRTCProvider client={clientRef.current}>
            {children}
          </AgoraRTCProvider>
        );
      },
    };
  },
  { ssr: false },
);

export default function LandingPage() {
  const [showConversation, setShowConversation] = useState(false);

  // Filter out known Agora RTM & RTC connection errors from dev overlay
  useEffect(() => {
    const origError = console.error;
    console.error = (...args: any[]) => {
      const msg = args
        .map((a) => {
          try {
            if (typeof a === 'string') return a;
            if (a instanceof Error) return a.message + ' ' + (a.stack || '');
            return JSON.stringify(a) || '';
          } catch {
            return String(a);
          }
        })
        .join(' ');
      if (
        msg.includes('APP_ID_NO_ACTIVATED') ||
        msg.includes('CAN_NOT_GET_GATEWAY_SERVER') ||
        msg.includes('no active status') ||
        msg.includes('Error Code -10003') ||
        msg.includes('-10003') ||
        msg.includes('Joining channel failed') ||
        msg.includes('AgoraRTCError') ||
        msg.includes('Agora-SDK') ||
        msg.includes('The vendor is not activated') ||
        msg.includes('get edge info error') ||
        msg.includes('AgoraVoiceAI') ||
        msg.includes('rollback')
      ) {
        console.warn(
          '[Resilient Notice] Agora backend status notice filtered:',
          msg,
        );
        return;
      }
      origError(...args);
    };
    return () => {
      console.error = origError;
    };
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  const [appMode, setAppMode] = useState<'DEBATE' | 'INTERVIEW' | 'ROUNDTABLE'>('INTERVIEW');
  const [topic, setTopic] = useState<string>('Software Engineer (Full-Stack & System Design)');
  const [difficulty, setDifficulty] = useState<string>('Medium');
  const [hrPersonality, setHrPersonality] = useState<string>('Professional');
  const [managerPersonality, setManagerPersonality] = useState<string>('Strict');
  
  const [agoraData, setAgoraData] = useState<AgoraTokenData | null>(null);
  const [rtmClient, setRtmClient] = useState<RTMClient | null>(null);
  const [agentJoinError, setAgentJoinError] = useState(false);

  const handleStartConversation = async () => {
    unlockSpeechSynthesis();
    setIsLoading(true);
    setError(null);
    setAgentJoinError(false);

    try {
      // 1. Fetch RTC token + channel
      // console.log('Fetching Agora token...');
      const agoraResponse = await fetch('/api/generate-agora-token');
      const responseData = await agoraResponse.json();
      // console.log('Agora token response: uid =', responseData.uid, 'channel =', responseData.channel);

      if (!agoraResponse.ok) {
        throw new Error(
          `Failed to generate Agora token: ${JSON.stringify(responseData)}`,
        );
      }

      // 2. Resilient RTM setup — uses FallbackRtmClient directly to prevent -10003 unactivated vendor crashes
      const rtmPromise = (async () => {
        const { FallbackRtmClient } = await import('@/lib/fallback-rtm');
        return new FallbackRtmClient() as unknown as RTMClient;
      })();

      let agentAData, agentBData;

      if (appMode === 'DEBATE') {
        [agentAData, agentBData] = await Promise.all([
          // 2a. Start PRO Agent (Agent A)
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '1001',
              agent_type: 'PRO',
              topic: topic,
              remote_uids: ['1002', responseData.uid], // Listens to Agent B and User
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
  
          // 2b. Start CONTRA Agent (Agent B)
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '1002',
              agent_type: 'CONTRA',
              topic: topic,
              remote_uids: ['1001', responseData.uid], // Listens to Agent A and User
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
        ]);
      } else if (appMode === 'ROUNDTABLE') {
        [agentAData, agentBData] = await Promise.all([
          // 2a. Start CHALLENGER Agent (Agent A)
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '1001',
              agent_type: 'CHALLENGER',
              topic: topic,
              remote_uids: ['1002', responseData.uid], // Listens to Agent B and User
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
  
          // 2b. Start ANALYST Agent (Agent B)
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '1002',
              agent_type: 'ANALYST',
              topic: topic,
              remote_uids: ['1001', responseData.uid], // Listens to Agent A and User
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
        ]);
      } else {
        // INTERVIEW MODE
        [agentAData, agentBData] = await Promise.all([
          // 2a. Start INTERVIEWER
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '2001',
              agent_type: 'INTERVIEWER',
              topic: topic,
              difficulty: difficulty,
              hrPersonality: hrPersonality,
              remote_uids: [responseData.uid], // Candidate audio only; Manager messages arrive through the text bridge
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
  
          // 2b. Start COACH (Hiring Manager)
          fetch('/api/invite-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requester_id: responseData.uid,
              channel_name: responseData.channel,
              agent_uid: '2002',
              agent_type: 'COACH',
              topic: topic,
              difficulty: difficulty,
              managerPersonality: managerPersonality,
              remote_uids: ['999999'], // Manager is completely silent and ignores VAD. We trigger them explicitly using this dummy uid.
            } as ClientStartRequest),
          }).then(res => res.ok ? res.json() as Promise<AgentResponse> : null),
        ]);
      }

      if (!agentAData || !agentBData) {
        setAgentJoinError(true);
      }

      const rtm = await rtmPromise;

      // 3. All dependencies ready — store state and show conversation
      setRtmClient(rtm);
      setAgoraData({ 
        ...responseData, 
        agentIds: [agentAData?.agent_id, agentBData?.agent_id].filter(Boolean) as string[],
        topic,
        difficulty,
        hrPersonality,
        managerPersonality
      });
      setShowConversation(true);
    } catch (err) {
      setError('Failed to start conversation. Please try again.');
      console.error('Error starting conversation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTokenWillExpire = useCallback(
    async (uid: string): Promise<AgoraRenewalTokens> => {
      try {
        const channel = agoraData?.channel;
        if (!channel) {
          throw new Error('Missing channel for token renewal');
        }

        // RTC and RTM tokens are renewed independently:
        //   - RTC uses the browser client's assigned UID (passed in from ConversationComponent).
        //   - RTM uses the same UID that was used during RTM login (agoraData.uid).
        // Both are fetched in parallel to stay within the token-expiry grace-period window.
        const [rtcResponse, rtmResponse] = await Promise.all([
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${uid}`),
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${agoraData.uid}`),
        ]);
        const [rtcData, rtmData] = await Promise.all([
          rtcResponse.json(),
          rtmResponse.json(),
        ]);

        if (!rtcResponse.ok || !rtmResponse.ok) {
          throw new Error('Failed to generate renewal tokens');
        }

        return {
          rtcToken: rtcData.token,
          rtmToken: rtmData.token,
        };
      } catch (error) {
        console.error('Error renewing token:', error);
        throw error;
      }
    },
    [agoraData],
  );

  const handleEndConversation = async () => {
    // Stop the AI agents
    if (agoraData?.agentIds && agoraData.agentIds.length > 0) {
      try {
        await Promise.all(agoraData.agentIds.map(agentId => 
          fetch('/api/stop-conversation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent_id: agentId }),
          }).then(async res => {
            if (!res.ok) {
              console.error(`Failed to stop agent ${agentId}:`, await res.text());
            }
          })
        ));
      } catch (error) {
        console.error('Error stopping agents:', error);
      }
    }

    // Tear down RTM — owned here since we created it here
    rtmClient?.logout().catch((err) => console.error('RTM logout error:', err));
    setRtmClient(null);
    setShowConversation(false);
  };

  return (
    <div className="interview-shell relative flex min-h-screen flex-col overflow-y-auto bg-background text-foreground">
      <div className="arena-ambient" aria-hidden="true" />
      {/* Hero shell: either shows the pre-call CTA or swaps in the live conversation experience. */}
      <div
        className={`flex min-h-0 flex-1 flex-col ${
          showConversation
            ? 'items-stretch justify-start'
            : 'items-center justify-center'
        }`}
      >
        <div
          className={`z-10 flex min-h-0 flex-1 flex-col ${
            showConversation
              ? 'h-full w-full max-w-none items-stretch gap-0 px-0 text-left'
              : 'w-full max-w-none items-center justify-center px-4 text-center'
          }`}
        >
          {!showConversation ? (
            <div className="relative z-10 mx-auto flex w-full max-w-5xl flex-col items-center gap-5 px-4 py-8 md:gap-6">
              {/* App Mode Switcher */}
              <div className="liquid-panel flex w-full max-w-2xl items-center gap-1 rounded-2xl p-1.5">
                <button 
                  onClick={() => setAppMode('DEBATE')}
                  className={`min-h-11 flex-1 rounded-xl px-3 py-2 text-xs font-semibold uppercase tracking-[0.12em] transition-all sm:text-sm ${appMode === 'DEBATE' ? 'bg-white/12 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_12px_30px_rgba(0,0,0,0.22)]' : 'text-slate-400 hover:bg-white/[0.055] hover:text-slate-100'}`}
                >
                  DEBATE
                </button>
                <button 
                  onClick={() => setAppMode('ROUNDTABLE')}
                  className={`min-h-11 flex-1 rounded-xl px-3 py-2 text-xs font-semibold uppercase tracking-[0.12em] transition-all sm:text-sm ${appMode === 'ROUNDTABLE' ? 'bg-white/12 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_12px_30px_rgba(0,0,0,0.22)]' : 'text-slate-400 hover:bg-white/[0.055] hover:text-slate-100'}`}
                >
                  AI ROUNDTABLE
                </button>
                <button 
                  onClick={() => setAppMode('INTERVIEW')}
                  className={`min-h-11 flex-1 rounded-xl px-3 py-2 text-xs font-semibold uppercase tracking-[0.12em] transition-all sm:text-sm ${appMode === 'INTERVIEW' ? 'bg-white/12 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_12px_30px_rgba(0,0,0,0.22)]' : 'text-slate-400 hover:bg-white/[0.055] hover:text-slate-100'}`}
                >
                  AI INTERVIEW ARENA
                </button>
              </div>

              <div className="max-w-3xl text-center">
                <p className="mb-3 text-xs font-semibold uppercase tracking-[0.28em] text-cyan-100/65">
                  Live multi-agent voice lab
                </p>
                <h1 className="text-4xl font-semibold leading-[1.02] text-white md:text-6xl">
                  {appMode === 'DEBATE' && 'AI Debate Arena'}
                  {appMode === 'ROUNDTABLE' && 'AI Roundtable'}
                  {appMode === 'INTERVIEW' && 'AI Interview Arena'}
                </h1>
                <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-slate-300 md:text-lg">
                  {appMode === 'DEBATE' && 'Watch two AI agents pressure-test any topic in a polished voice arena.'}
                  {appMode === 'ROUNDTABLE' && 'Host a focused AI roundtable with a challenger and an analyst.'}
                  {appMode === 'INTERVIEW' && 'Practice technical interviews inside a premium AI room with HR, manager, mood, notes, scoring, and Time Loop.'}
                </p>
              </div>
              
              <div className="grid w-full max-w-4xl gap-4 text-left md:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <label htmlFor="topic" className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">Topic</label>
                  <input 
                    id="topic"
                    type="text" 
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="h-12 w-full rounded-2xl border border-white/10 bg-white/[0.065] px-4 text-sm text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/45"
                    placeholder="Enter a topic..."
                  />
                </div>
                
                {appMode === 'INTERVIEW' && (
                  <>
                    <div className="flex flex-col gap-2">
                      <label htmlFor="difficulty" className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">Difficulty</label>
                      <select 
                        id="difficulty"
                        value={difficulty}
                        onChange={(e) => setDifficulty(e.target.value)}
                        className="h-12 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 text-sm text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/45"
                      >
                        <option value="Easy">Easy</option>
                        <option value="Medium">Medium</option>
                        <option value="Hard">Hard</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-2">
                      <label htmlFor="hrPersonality" className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">HR Personality</label>
                      <select 
                        id="hrPersonality"
                        value={hrPersonality}
                        onChange={(e) => setHrPersonality(e.target.value)}
                        className="h-12 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 text-sm text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/45"
                      >
                        <option value="Professional">Professional & Polite</option>
                        <option value="Friendly">Friendly & Encouraging</option>
                        <option value="Observational">Observational & Quiet</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-2">
                      <label htmlFor="managerPersonality" className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">Manager Personality</label>
                      <select 
                        id="managerPersonality"
                        value={managerPersonality}
                        onChange={(e) => setManagerPersonality(e.target.value)}
                        className="h-12 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 text-sm text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/45"
                      >
                        <option value="Strict">Strict & Demanding</option>
                        <option value="Skeptical">Skeptical & Probing</option>
                        <option value="Supportive">Supportive & Technical</option>
                      </select>
                    </div>
                  </>
                )}
              </div>

              <QuickstartPreCallCard
                isLoading={isLoading}
                error={error}
                onStartConversation={handleStartConversation}
              />
            </div>
          ) : agoraData && rtmClient ? (
            <>
              {/* Non-fatal invite warning: the browser session can still render even if agent start failed. */}
              {agentJoinError && (
                <div className="agent-error-banner animate-fade-up max-w-sm">
                  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  Failed to connect with AI agent — the session may be limited. Reload to retry.
                </div>
              )}
              {/* Browser-only conversation mount: RTC provider, error boundary, and lazy-loaded call UI. */}
              <Suspense fallback={<LoadingSkeleton />}>
                <ErrorBoundary>
                  <AgoraProvider>
                    {appMode === 'DEBATE' || appMode === 'ROUNDTABLE' ? (
                      <ConversationComponent
                        agoraData={agoraData}
                        rtmClient={rtmClient}
                        onTokenWillExpire={handleTokenWillExpire}
                        onEndConversation={handleEndConversation}
                        appMode={appMode}
                      />
                    ) : (
                      <InterviewConversationComponent
                        agoraData={agoraData}
                        rtmClient={rtmClient}
                        onTokenWillExpire={handleTokenWillExpire}
                        onEndConversation={handleEndConversation}
                      />
                    )}
                  </AgoraProvider>
                </ErrorBoundary>
              </Suspense>
            </>
          ) : (
            /* Fallback if session bootstrap partially succeeded but required state is missing. */
            <p className="text-sm text-muted-foreground">
              Failed to load conversation data.
            </p>
          )}
        </div>
      </div>

      {/* Persistent attribution footer for the pre-call and in-call views. */}
      <footer className="fixed bottom-0 right-0 z-40 py-4 pr-4 md:py-6 md:pr-6">
        <div className="flex items-center justify-end gap-2 text-muted-foreground">
          <span className="text-xs font-medium tracking-wide uppercase">
            Powered by
          </span>
          <a
            href="https://agora.io/en/"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-primary transition-colors"
            aria-label="Visit Agora's website"
          >
            <Image
              src="/agora-logo-rgb-blue.svg"
              alt="Agora"
              width={86}
              height={24}
              priority
              className="h-6 w-auto hover:opacity-80 transition-opacity translate-y-1"
            />
            <span className="sr-only">Agora</span>
          </a>
        </div>
      </footer>
    </div>
  );
}
