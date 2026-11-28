'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usePublish, useClientEvent, RemoteUser } from 'agora-rtc-react';
import { AgentState } from 'agora-agent-client-toolkit';
import { AgentVisualizer } from 'agora-agent-uikit';
import { MicButtonWithVisualizer } from 'agora-agent-uikit/rtc';
import { DEFAULT_AGENT_UID } from '@/lib/agora';
import { mapAgentVisualizerState } from '@/lib/conversation';
import { MicrophoneSelector } from './MicrophoneSelector';
import { useAgoraConversation } from '@/hooks/useAgoraConversation';
import {
  speakAgentVoice,
  stopAllSpeech,
  createSpeechRecognizer,
  type AgentVoiceRole,
} from '@/lib/voice-speech';
import type {
  EvaluateInterruptionRequest,
  EvaluateInterruptionResponse,
  AgentCommandRequest,
  EvaluateJudgeResponse,
} from '@/types/conversation';
import {
  getConversationIssueSeverity,
  type ConnectionIssue,
} from './ConversationErrorCard';
import { ConnectionStatusPanel } from './ConnectionStatusPanel';
import { QuickstartConversationLayout } from './QuickstartConversationLayout';
import {
  QuickstartPipelineMetrics,
  type QuickstartAgentMetric,
} from './QuickstartPipelineMetrics';
import { QuickstartTranscriptPanel } from './QuickstartTranscriptPanel';
import type { ConversationComponentProps } from '@/types/conversation';

export default function ConversationComponent({
  agoraData,
  rtmClient,
  onTokenWillExpire,
  onEndConversation,
  appMode = 'DEBATE',
}: ConversationComponentProps) {
  const {
    client,
    remoteUsers,
    joinedUID,
    localMicrophoneTrack,
    messageList,
    currentInProgressMessage,
    agentStates,
    agentMetrics,
    connectionIssues,
    connectionState,
  } = useAgoraConversation({ agoraData, rtmClient });

  const [isEnabled, setIsEnabled] = useState(true);
  const [isAgentConnected, setIsAgentConnected] = useState(true);
  const [isConnectionDetailsOpen, setIsConnectionDetailsOpen] = useState(false);

  const agentA_UID = '1001';
  const agentB_UID = '1002';
  const agentC_UID = '1003';

  // Real-time Voice & Active Speaker State
  const [activeSpeaker, setActiveSpeaker] = useState<'1001' | '1002' | '1003' | null>(null);
  const [localMessages, setLocalMessages] = useState<any[]>([]);
  const effectiveMessageList = useMemo(() => {
    return [...localMessages, ...messageList];
  }, [localMessages, messageList]);

  // Debate & Roundtable State
  const [debateStatus, setDebateStatus] = useState<
    | 'DEBATING'
    | 'EVALUATING'
    | 'JUDGE_SPEAKING'
    | 'FINISHED'
    | 'ROUNDTABLE_FINAL_DECISION'
    | 'ROUNDTABLE_REACTION'
    | 'ROUNDTABLE_SUMMARY'
  >('DEBATING');
  const [judgeScores, setJudgeScores] = useState<EvaluateJudgeResponse | null>(null);
  const [roundtableSummary, setRoundtableSummary] = useState<any>(null);
  const [finalDecisionText, setFinalDecisionText] = useState<string>('');
  const [isSummaryGenerating, setIsSummaryGenerating] = useState(false);

  // Director & Interruption State
  const [interruptingAgent, setInterruptingAgent] = useState<string | null>(null);
  const [isAskingUser, setIsAskingUser] = useState(false);
  const [directorQuestion, setDirectorQuestion] = useState<string | null>(null);
  const [directorStatus, setDirectorStatus] = useState<string>('Standby');

  // Chatbot & Moderator State
  const [chatInput, setChatInput] = useState('');
  const [isUserInterrupting, setIsUserInterrupting] = useState(false);
  const [localChatMessages, setLocalChatMessages] = useState<{ text: string; ts: number }[]>([]);
  const [chatError, setChatError] = useState<string | null>(null);

  const turnTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hasInitializedRef = useRef(false);
  const isLoopActiveRef = useRef(true);
  const lastSpeakerRef = useRef<'1001' | '1002'>('1001');
  const effectiveMessageListRef = useRef(effectiveMessageList);

  useEffect(() => {
    effectiveMessageListRef.current = effectiveMessageList;
  }, [effectiveMessageList]);

  // Agent turns count based on effective message list
  const agentTurnsCount = useMemo(() => {
    return effectiveMessageList.filter((m) => m.uid === 1001 || m.uid === 1002).length;
  }, [effectiveMessageList]);

  // Speak function with real audible voice and visual state
  const speakAgent = useCallback(
    (uid: '1001' | '1002' | '1003', text: string, onDone?: () => void) => {
      let role: AgentVoiceRole = 'CHALLENGER';
      if (appMode === 'DEBATE') {
        role = uid === '1001' ? 'PRO' : uid === '1002' ? 'CONTRA' : 'JUDGE';
      } else {
        role = uid === '1001' ? 'CHALLENGER' : uid === '1002' ? 'ANALYST' : 'JUDGE';
      }

      if (uid === '1001' || uid === '1002') {
        lastSpeakerRef.current = uid;
      }

      setActiveSpeaker(uid);

      const msg = {
        turn_id: Date.now() + Math.random(),
        uid: parseInt(uid, 10),
        text,
        createdAt: Date.now(),
        status: 'COMPLETED',
      };
      setLocalMessages((prev) => [...prev, msg]);

      speakAgentVoice({
        text,
        agentRole: role,
        onStart: () => {
          setActiveSpeaker(uid);
        },
        onEnd: () => {
          setActiveSpeaker(null);
          onDone?.();
        },
      });
    },
    [appMode],
  );

  // Evaluate Debate when completed
  const handleEvaluateDebate = useCallback(async () => {
    if (debateStatus !== 'DEBATING') return;
    setDebateStatus('EVALUATING');
    stopAllSpeech();
    setActiveSpeaker(null);

    try {
      const currentList = effectiveMessageListRef.current;
      const textTranscript = currentList
        .map((m) => `${m.uid === 1001 ? 'PRO' : 'CONTRA'}: ${m.text}`)
        .join('\n');

      const res = await fetch('/api/evaluate-judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: agoraData.topic, transcript: textTranscript }),
      });

      if (!res.ok) {
        throw new Error('Evaluation request failed');
      }

      const scores = (await res.json()) as EvaluateJudgeResponse;
      setJudgeScores(scores);
      setDebateStatus('JUDGE_SPEAKING');

      const verdictText =
        scores.spoken_verdict ||
        `The debate on ${agoraData.topic} is concluded. After evaluating logic, evidence, and persuasiveness, the winner is ${scores.winner}.`;

      speakAgent('1003', verdictText, () => {
        setDebateStatus('FINISHED');
      });
    } catch (error) {
      console.error('Debate evaluation notice:', error);
      setDebateStatus('FINISHED');
    }
  }, [debateStatus, agoraData.topic, speakAgent]);

  // Turn scheduler
  const scheduleNextTurn = useCallback(
    (nextUid: '1001' | '1002', promptOverride?: string) => {
      if (!isLoopActiveRef.current) return;
      if (debateStatus !== 'DEBATING' && debateStatus !== 'ROUNDTABLE_REACTION') return;

      if (turnTimeoutRef.current) clearTimeout(turnTimeoutRef.current);
      turnTimeoutRef.current = setTimeout(async () => {
        try {
          if (!isLoopActiveRef.current) return;
          const currentList = effectiveMessageListRef.current;
          const currentTurns = currentList.filter(
            (m) => m.uid === 1001 || m.uid === 1002,
          ).length;

          // Check if debate limit reached
          if (appMode === 'DEBATE' && currentTurns >= 10) {
            handleEvaluateDebate();
            return;
          }

          // Check if roundtable final decision should be triggered
          if (appMode === 'ROUNDTABLE' && currentTurns >= 8 && debateStatus === 'DEBATING') {
            setDebateStatus('ROUNDTABLE_FINAL_DECISION');
            setIsAskingUser(true);
            const promptHostText = `Boss, you have heard both perspectives on ${agoraData.topic}. As the Host, what is your final architecture decision?`;
            speakAgent('1002', promptHostText);
            return;
          }

          const textTranscript = currentList
            .map((m) => {
              let role = 'User';
              if (m.uid === 1001) {
                role = appMode === 'DEBATE' ? 'Agent A (PRO)' : 'Agent A (CHALLENGER)';
              }
              if (m.uid === 1002) {
                role = appMode === 'DEBATE' ? 'Agent B (CONTRA)' : 'Agent B (ANALYST)';
              }
              return `${role}: ${m.text}`;
            })
            .join('\n');

          const nextRole =
            appMode === 'DEBATE'
              ? nextUid === '1001'
                ? 'PRO'
                : 'CONTRA'
              : nextUid === '1001'
                ? 'CHALLENGER'
                : 'ANALYST';

          const currentRound = Math.floor(currentTurns / 2) + 1;

          const res = await fetch('/api/debate-turn', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: agoraData.topic,
              mode: appMode,
              agentUid: nextUid,
              agentRole: nextRole,
              round: currentRound,
              transcript: textTranscript,
              userInterruption: promptOverride || null,
            }),
          });

          if (!res.ok || !isLoopActiveRef.current) return;
          const data = await res.json();

          speakAgent(nextUid, data.text, () => {
            if (isLoopActiveRef.current) {
              const otherUid = nextUid === '1001' ? '1002' : '1001';
              scheduleNextTurn(otherUid);
            }
          });
        } catch (err) {
          console.error('Error generating turn:', err);
        }
      }, 1200);
    },
    [debateStatus, appMode, agoraData.topic, speakAgent, handleEvaluateDebate],
  );

  // Bootstrap initial conversation turn on mount
  useEffect(() => {
    let isMounted = true;
    isLoopActiveRef.current = true;
    setIsAgentConnected(true);

    // If messages already exist (state preserved), do not re-bootstrap
    if (hasInitializedRef.current && localMessages.length > 0) return;
    hasInitializedRef.current = true;

    const initTimer = setTimeout(async () => {
      if (!isMounted || !isLoopActiveRef.current) return;
      try {
        const openingRole = appMode === 'DEBATE' ? 'PRO' : 'CHALLENGER';
        const res = await fetch('/api/debate-turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: agoraData.topic,
            mode: appMode,
            agentUid: '1001',
            agentRole: openingRole,
            round: 1,
            transcript: '',
          }),
        });

        if (!isMounted || !isLoopActiveRef.current) return;

        let openingText = '';
        if (res.ok) {
          const data = await res.json();
          openingText = data.text;
        } else {
          openingText =
            appMode === 'DEBATE'
              ? `Welcome to the debate on ${agoraData.topic}. I strongly advocate for modern, modular, distributed architecture.`
              : `Welcome to the engineering roundtable on ${agoraData.topic}. As Challenger, I push for cutting-edge paradigms and decoupling.`;
        }

        speakAgent('1001', openingText, () => {
          if (isMounted && isLoopActiveRef.current) {
            scheduleNextTurn('1002');
          }
        });
      } catch (err) {
        console.error('Initial speaker bootstrap notice:', err);
        if (!isMounted || !isLoopActiveRef.current) return;
        const fallbackOpening =
          appMode === 'DEBATE'
            ? `Welcome to the debate on ${agoraData.topic}. Let's examine both perspectives.`
            : `Welcome to the roundtable on ${agoraData.topic}. Let us begin our technical review.`;
        speakAgent('1001', fallbackOpening, () => {
          if (isMounted && isLoopActiveRef.current) {
            scheduleNextTurn('1002');
          }
        });
      }
    }, 600);

    return () => {
      isMounted = false;
      clearTimeout(initTimer);
      if (turnTimeoutRef.current) clearTimeout(turnTimeoutRef.current);
      isLoopActiveRef.current = false;
      stopAllSpeech();
    };
  }, [appMode, agoraData.topic, speakAgent, scheduleNextTurn, localMessages.length]);

  // Moderator Command (preset buttons: Give Example, Challenge, Change Topic, Summarize)
  const sendModeratorCommand = useCallback(
    async (command: string) => {
      stopAllSpeech();
      setActiveSpeaker(null);
      if (turnTimeoutRef.current) clearTimeout(turnTimeoutRef.current);

      const userMsg = {
        turn_id: Date.now() + Math.random(),
        uid: typeof joinedUID === 'number' ? joinedUID : 9999,
        text: `[Moderator Command]: ${command}`,
        createdAt: Date.now(),
        status: 'COMPLETED',
      };
      setLocalMessages((prev) => [...prev, userMsg]);
      effectiveMessageListRef.current = [...effectiveMessageListRef.current, userMsg];

      // Call agent-command in background for telemetry
      if (agoraData.agentIds && agoraData.agentIds.length >= 2) {
        fetch('/api/agent-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'MODERATOR_COMMAND',
            activeAgentId: agoraData.agentIds[0],
            text: command,
          } as AgentCommandRequest),
        }).catch(() => {});
      }

      const targetUid = lastSpeakerRef.current === '1001' ? '1002' : '1001';
      scheduleNextTurn(targetUid, `The Moderator requested: "${command}"`);
    },
    [joinedUID, agoraData.agentIds, scheduleNextTurn],
  );

  // Chat Interrupt: user types in input box or speaks
  const sendChatInterrupt = useCallback(
    async (message: string) => {
      if (!message.trim()) return;
      stopAllSpeech();
      setActiveSpeaker(null);
      if (turnTimeoutRef.current) clearTimeout(turnTimeoutRef.current);

      setLocalChatMessages((prev) => [...prev, { text: message, ts: Date.now() }]);
      setIsUserInterrupting(true);

      const userUid = typeof joinedUID === 'number' ? joinedUID : 9999;
      const userMsg = {
        turn_id: Date.now() + Math.random(),
        uid: userUid,
        text: message,
        createdAt: Date.now(),
        status: 'COMPLETED',
      };
      setLocalMessages((prev) => [...prev, userMsg]);
      effectiveMessageListRef.current = [...effectiveMessageListRef.current, userMsg];

      // Check if host answered final decision in Roundtable mode
      if (debateStatus === 'ROUNDTABLE_FINAL_DECISION') {
        setFinalDecisionText(message);
        setDebateStatus('ROUNDTABLE_REACTION');
        setIsAskingUser(false);

        // Agents react to final decision
        const reactionPrompt = `The Host announced their final decision: "${message}". React directly to this decision based on your persona.`;
        scheduleNextTurn('1001', reactionPrompt);
        return;
      }

      // In regular debate, the other agent answers the user directly
      const respondingUid = lastSpeakerRef.current === '1001' ? '1002' : '1001';
      scheduleNextTurn(respondingUid, message);

      setTimeout(() => {
        setIsUserInterrupting(false);
      }, 4000);
    },
    [joinedUID, debateStatus, scheduleNextTurn],
  );

  // Generate Roundtable Summary after reactions
  useEffect(() => {
    if (
      appMode === 'ROUNDTABLE' &&
      debateStatus === 'ROUNDTABLE_REACTION' &&
      agentTurnsCount >= 10 &&
      !isSummaryGenerating
    ) {
      setIsSummaryGenerating(true);
      stopAllSpeech();

      const fetchSummary = async () => {
        try {
          const textTranscript = effectiveMessageList
            .map((m) => {
              let role = 'User';
              if (m.uid === 1001) role = 'Agent A (CHALLENGER)';
              if (m.uid === 1002) role = 'Agent B (ANALYST)';
              return `${role}: ${m.text}`;
            })
            .join('\n');

          const res = await fetch('/api/evaluate-roundtable-summary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: agoraData.topic || 'Roundtable Topic',
              transcript: textTranscript,
              finalDecision: finalDecisionText || 'Architecture balanced between velocity and stability.',
            }),
          });

          if (res.ok) {
            const data = await res.json();
            setRoundtableSummary(data);
          }
          setDebateStatus('ROUNDTABLE_SUMMARY');
        } catch (error) {
          console.error('Summary generation notice:', error);
          setDebateStatus('FINISHED');
        } finally {
          setIsSummaryGenerating(false);
        }
      };

      fetchSummary();
    }
  }, [
    appMode,
    debateStatus,
    agentTurnsCount,
    isSummaryGenerating,
    effectiveMessageList,
    agoraData.topic,
    finalDecisionText,
  ]);

  // Speech Recognition listener when mic is active
  useEffect(() => {
    if (!isEnabled || typeof window === 'undefined') return;
    const recognizer = createSpeechRecognizer({
      onTranscript: (spokenText, isFinal) => {
        if (isFinal && spokenText.trim().length > 3) {
          sendChatInterrupt(spokenText.trim());
        }
      },
    });
    try {
      recognizer?.start();
    } catch {}
    return () => {
      try {
        recognizer?.stop();
      } catch {}
    };
  }, [isEnabled, sendChatInterrupt]);

  // Publish mic track via usePublish
  usePublish([localMicrophoneTrack], isEnabled && Boolean(localMicrophoneTrack?.enabled));

  useClientEvent(client, 'user-joined', (user) => {
    if (
      user.uid.toString() === agentA_UID ||
      user.uid.toString() === agentB_UID ||
      user.uid.toString() === agentC_UID
    ) {
      setIsAgentConnected(true);
    }
  });

  const connectionSeverity = useMemo<'normal' | 'warning' | 'error'>(() => {
    if (connectionState === 'DISCONNECTED' || connectionState === 'DISCONNECTING') return 'error';
    if (connectionState === 'CONNECTING' || connectionState === 'RECONNECTING') return 'warning';
    if (connectionIssues.length === 0) return 'normal';
    return connectionIssues.some((issue) => getConversationIssueSeverity(issue) === 'error')
      ? 'error'
      : 'warning';
  }, [connectionState, connectionIssues]);

  // Dynamic visualizer states with voice pulse animation
  const visualizerStateA = useMemo<
    'not-joined' | 'joining' | 'listening' | 'talking' | 'analyzing' | 'ambient' | 'disconnected'
  >(() => {
    if (activeSpeaker === agentA_UID) return 'talking';
    if (activeSpeaker === agentB_UID || activeSpeaker === agentC_UID) return 'listening';
    return isEnabled ? 'listening' : 'ambient';
  }, [activeSpeaker, agentA_UID, agentB_UID, agentC_UID, isEnabled]);

  const visualizerStateB = useMemo<
    'not-joined' | 'joining' | 'listening' | 'talking' | 'analyzing' | 'ambient' | 'disconnected'
  >(() => {
    if (activeSpeaker === agentB_UID) return 'talking';
    if (activeSpeaker === agentA_UID || activeSpeaker === agentC_UID) return 'listening';
    return isEnabled ? 'listening' : 'ambient';
  }, [activeSpeaker, agentA_UID, agentB_UID, agentC_UID, isEnabled]);

  const visualizerStateC = useMemo<
    'not-joined' | 'joining' | 'listening' | 'talking' | 'analyzing' | 'ambient' | 'disconnected'
  >(() => {
    if (activeSpeaker === agentC_UID) return 'talking';
    return 'ambient';
  }, [activeSpeaker, agentC_UID]);

  const handleMicToggle = useCallback(async () => {
    const next = !isEnabled;
    const track = localMicrophoneTrack;
    if (!track) {
      setIsEnabled(next);
      return;
    }
    try {
      await track.setEnabled(next);
      setIsEnabled(next);
    } catch (error) {
      console.warn('Microphone toggle notice:', error);
      setIsEnabled(next);
    }
  }, [isEnabled, localMicrophoneTrack]);

  const handleTokenWillExpire = useCallback(async () => {
    if (!onTokenWillExpire || !joinedUID) return;
    try {
      const { rtcToken, rtmToken } = await onTokenWillExpire(joinedUID.toString());
      await client?.renewToken(rtcToken);
      await rtmClient?.renewToken?.(rtmToken);
    } catch (error) {
      console.warn('Token renewal notice:', error);
    }
  }, [client, onTokenWillExpire, joinedUID, rtmClient]);

  useClientEvent(client, 'token-privilege-will-expire', handleTokenWillExpire);

  const handleEndConversation = useCallback(async () => {
    stopAllSpeech();
    onEndConversation();
  }, [onEndConversation]);

  return (
    <QuickstartConversationLayout
      statusPanel={
        <ConnectionStatusPanel
          connectionState={connectionState}
          connectionSeverity={connectionSeverity}
          connectionIssues={connectionIssues}
          isOpen={isConnectionDetailsOpen}
          onToggle={() => setIsConnectionDetailsOpen((open) => !open)}
        />
      }
      pipelineMetrics={<QuickstartPipelineMetrics metrics={agentMetrics} />}
      transcriptPanel={
        <QuickstartTranscriptPanel
          messageList={effectiveMessageList}
          currentInProgressMessage={currentInProgressMessage}
        />
      }
      visualizer={
        appMode === 'ROUNDTABLE' ? (
          <div className="flex w-full flex-col gap-6 max-w-4xl pt-4 items-center">
            {/* Header */}
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-wider uppercase text-cyan-100">
                AI Roundtable
              </h2>
              <p className="text-sm text-slate-400 mt-1">
                Topic: <span className="font-semibold text-white">{agoraData.topic}</span>
              </p>
            </div>

            {/* Conversation Director Panel / Alerts */}
            {debateStatus === 'DEBATING' && (
              <div className="flex flex-wrap items-center justify-center gap-3">
                {isUserInterrupting ? (
                  <div className="glass-chip border-amber-200/35 bg-amber-300/15 text-amber-50 shadow-[0_0_30px_rgba(251,191,36,0.14)] animate-pulse">
                    <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
                    Host Interrupting
                  </div>
                ) : isAskingUser ? (
                  <div className="glass-chip border-amber-200/35 bg-amber-300/15 text-amber-50 shadow-[0_0_30px_rgba(251,191,36,0.14)]">
                    <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
                    Your Opinion Needed
                  </div>
                ) : (
                  <div className="glass-chip border-blue-200/25 bg-blue-300/10 text-blue-100">
                    <span className="h-2 w-2 rounded-full bg-blue-400" />
                    AI Discussion Active
                  </div>
                )}
                <div className="glass-chip border-white/10 bg-white/[0.055] text-slate-300">
                  Round {Math.min(5, Math.floor(agentTurnsCount / 2) + 1)} / 5
                </div>
              </div>
            )}

            {/* Host Final Decision Prompt Banner */}
            {debateStatus === 'ROUNDTABLE_FINAL_DECISION' && (
              <div className="w-full max-w-xl mx-auto rounded-2xl border border-amber-300/40 bg-amber-400/10 p-4 text-center backdrop-blur-xl animate-fade-up">
                <p className="text-xs uppercase tracking-widest text-amber-300 font-bold mb-1">
                  Decisive Moment
                </p>
                <p className="text-sm font-semibold text-white">
                  The agents have presented their proposals. Speak or type your decision below!
                </p>
              </div>
            )}

            {/* Roundtable Executive Summary */}
            {debateStatus === 'ROUNDTABLE_SUMMARY' && (
              <div className="w-full max-w-2xl bg-card/90 border border-border p-6 rounded-2xl backdrop-blur-xl animate-fade-up space-y-4">
                <div className="text-center">
                  <span className="text-xs font-bold uppercase tracking-wider text-primary">
                    Consensus Reached
                  </span>
                  <h3 className="text-xl font-bold text-white mt-1">Executive Architecture Brief</h3>
                </div>
                {roundtableSummary ? (
                  <div className="space-y-3 text-sm">
                    <div className="rounded-xl bg-white/[0.04] p-3 border border-white/10">
                      <p className="text-xs font-semibold text-blue-300 uppercase">Final Decision</p>
                      <p className="text-slate-100 mt-1">
                        {roundtableSummary.decisionSummary || finalDecisionText}
                      </p>
                    </div>
                    {roundtableSummary.keyTakeaways && (
                      <div className="rounded-xl bg-white/[0.04] p-3 border border-white/10">
                        <p className="text-xs font-semibold text-emerald-300 uppercase">
                          Key Architectural Takeaways
                        </p>
                        <p className="text-slate-200 mt-1">{roundtableSummary.keyTakeaways}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-center text-slate-300 text-sm">
                    Roundtable session successfully concluded with all technical stakeholders aligned.
                  </p>
                )}
              </div>
            )}

            {/* Roundtable Participant Visualizers */}
            {debateStatus !== 'ROUNDTABLE_SUMMARY' && !isSummaryGenerating && (
              <div
                className="relative flex w-full justify-center gap-8 items-end mt-4 animate-in fade-in"
                role="region"
                aria-label="Roundtable participants"
              >
                <div className="flex flex-col items-center gap-2 relative transition-all duration-500 scale-105">
                  <div className="font-bold text-blue-300 flex items-center gap-1">
                    <span>🎙️ Agent A</span>
                    <span className="text-[10px] bg-blue-400/15 text-blue-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">
                      Challenger
                    </span>
                  </div>
                  <div className="h-28 w-28 relative">
                    <AgentVisualizer state={visualizerStateA} size="sm" />
                    {visualizerStateA === 'talking' && (
                      <span className="absolute -top-1 -right-1 flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2 relative transition-all duration-500 scale-105">
                  <div className="font-bold text-rose-300 flex items-center gap-1">
                    <span>🎙️ Agent B</span>
                    <span className="text-[10px] bg-rose-400/15 text-rose-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">
                      Analyst
                    </span>
                  </div>
                  <div className="h-28 w-28 relative">
                    <AgentVisualizer state={visualizerStateB} size="sm" />
                    {visualizerStateB === 'talking' && (
                      <span className="absolute -top-1 -right-1 flex h-3 w-3">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-center gap-2 relative transition-all duration-500">
                  <div className="font-bold text-amber-300 flex items-center gap-1">
                    <span>👤 You</span>
                    <span className="text-[10px] bg-amber-400/15 text-amber-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">
                      Host
                    </span>
                  </div>
                  <div className="h-24 w-24 rounded-full border-2 border-dashed border-amber-500/30 flex items-center justify-center bg-amber-500/5 mb-2">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="32"
                      height="32"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={`${
                        isAskingUser || debateStatus === 'ROUNDTABLE_FINAL_DECISION'
                          ? 'text-amber-500 animate-pulse scale-110'
                          : 'text-muted-foreground opacity-60'
                      }`}
                    >
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                      <circle cx="12" cy="7" r="4" />
                    </svg>
                  </div>
                  {finalDecisionText && (
                    <div className="text-[10px] text-muted-foreground font-semibold max-w-[120px] text-center truncate">
                      Decision: {finalDecisionText}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex w-full flex-col gap-8 max-w-4xl pt-4 items-center">
            {debateStatus === 'DEBATING' && (
              <div className="glass-chip border-white/10 bg-white/[0.055] text-slate-300">
                Round {Math.min(5, Math.floor(agentTurnsCount / 2) + 1)} / 5
              </div>
            )}

            {(debateStatus === 'EVALUATING' ||
              debateStatus === 'JUDGE_SPEAKING' ||
              debateStatus === 'FINISHED') && (
              <div className="w-full flex flex-col items-center gap-4">
                <h2 className="text-xl font-bold text-primary">
                  {debateStatus === 'EVALUATING' ? 'Evaluating Debate...' : 'Final Verdict'}
                </h2>
                {judgeScores && (
                  <div className="flex flex-col gap-4 w-full bg-card p-6 rounded-2xl border border-border">
                    <div className="text-center font-black text-2xl uppercase tracking-widest text-primary mb-2">
                      🏆 Winner: {judgeScores.winner}
                    </div>
                    <div className="grid grid-cols-2 gap-8">
                      {/* Agent A (PRO) */}
                      <div>
                        <h3 className="font-bold text-blue-500 mb-2 border-b border-border pb-1">
                          Agent A (PRO)
                        </h3>
                        <ul className="space-y-1 text-sm">
                          <li className="flex justify-between">
                            <span>Logic:</span> <strong>{judgeScores.proScore.Logic}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Evidence:</span> <strong>{judgeScores.proScore.Evidence}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Relevance:</span> <strong>{judgeScores.proScore.Relevance}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Counterarguments:</span>{' '}
                            <strong>{judgeScores.proScore.Counterarguments}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Clarity:</span> <strong>{judgeScores.proScore.Clarity}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Persuasiveness:</span>{' '}
                            <strong>{judgeScores.proScore.Persuasiveness}</strong>
                          </li>
                        </ul>
                      </div>
                      {/* Agent B (CONTRA) */}
                      <div>
                        <h3 className="font-bold text-red-500 mb-2 border-b border-border pb-1">
                          Agent B (CONTRA)
                        </h3>
                        <ul className="space-y-1 text-sm">
                          <li className="flex justify-between">
                            <span>Logic:</span> <strong>{judgeScores.contraScore.Logic}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Evidence:</span>{' '}
                            <strong>{judgeScores.contraScore.Evidence}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Relevance:</span>{' '}
                            <strong>{judgeScores.contraScore.Relevance}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Counterarguments:</span>{' '}
                            <strong>{judgeScores.contraScore.Counterarguments}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Clarity:</span>{' '}
                            <strong>{judgeScores.contraScore.Clarity}</strong>
                          </li>
                          <li className="flex justify-between">
                            <span>Persuasiveness:</span>{' '}
                            <strong>{judgeScores.contraScore.Persuasiveness}</strong>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div
              className="relative flex w-full justify-center gap-12"
              role="region"
              aria-label="AI agents status visualization"
            >
              {(debateStatus === 'DEBATING' || debateStatus === 'EVALUATING') && (
                <>
                  <div className="flex flex-col items-center gap-2 relative transition-all duration-500">
                    <div className="font-bold text-blue-500">
                      {appMode === 'DEBATE' ? 'Agent A (PRO)' : 'Agent A (Challenger)'}{' '}
                      {interruptingAgent === agentA_UID && (
                        <span className="text-yellow-500 ml-1">⚡</span>
                      )}
                    </div>
                    <div className="h-32 w-32 relative">
                      <AgentVisualizer state={visualizerStateA} size="sm" />
                      {interruptingAgent === agentA_UID && (
                        <div className="absolute top-0 left-0 w-full h-full bg-yellow-500/20 rounded-full animate-pulse pointer-events-none" />
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-center gap-2 relative transition-all duration-500">
                    <div className="font-bold text-red-500">
                      {appMode === 'DEBATE' ? 'Agent B (CONTRA)' : 'Agent B (Analyst)'}{' '}
                      {interruptingAgent === agentB_UID && (
                        <span className="text-yellow-500 ml-1">⚡</span>
                      )}
                    </div>
                    <div className="h-32 w-32 relative">
                      <AgentVisualizer state={visualizerStateB} size="sm" />
                      {interruptingAgent === agentB_UID && (
                        <div className="absolute top-0 left-0 w-full h-full bg-yellow-500/20 rounded-full animate-pulse pointer-events-none" />
                      )}
                    </div>
                  </div>
                </>
              )}

              {(debateStatus === 'JUDGE_SPEAKING' || debateStatus === 'FINISHED') && (
                <div className="flex flex-col items-center gap-2 relative transition-all duration-500 scale-110 mt-4">
                  <div className="font-bold text-green-500">⚖️ JUDGE</div>
                  <div className="h-32 w-32 relative">
                    <AgentVisualizer state={visualizerStateC} size="sm" />
                  </div>
                </div>
              )}

              {/* Audio sinks for remote audio tracks */}
              {remoteUsers.map((user) => (
                <div
                  key={user.uid}
                  className="absolute opacity-0 pointer-events-none"
                  aria-hidden="true"
                >
                  <RemoteUser user={user} playAudio={true} playVideo={false} />
                </div>
              ))}
            </div>
          </div>
        )
      }
      controls={
        <div className="flex flex-col gap-4 w-full">
          {/* Preset Moderator Intervention Buttons */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-sm opacity-50 flex items-center mr-2">Moderator:</span>
            <button
              onClick={() => sendModeratorCommand('Give me a concrete example to back that up.')}
              className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80 transition-colors"
            >
              Give Example
            </button>
            <button
              onClick={() => sendModeratorCommand('Challenge that assumption directly.')}
              className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80 transition-colors"
            >
              Challenge
            </button>
            <button
              onClick={() =>
                sendModeratorCommand(
                  'Let us pivot slightly. What about scalability and operational cost?',
                )
              }
              className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80 transition-colors"
            >
              Change Topic
            </button>
            <button
              onClick={() =>
                sendModeratorCommand('Stop, please summarize your main point in one sentence.')
              }
              className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80 transition-colors"
            >
              Summarize
            </button>
          </div>

          {/* Local chat message bubbles */}
          {localChatMessages.length > 0 && (
            <div className="w-full max-w-md mx-auto flex flex-col gap-1 max-h-24 overflow-y-auto">
              {localChatMessages.slice(-3).map((msg) => (
                <div key={msg.ts} className="flex items-end justify-end gap-2 animate-fade-up">
                  <div className="max-w-[80%] rounded-2xl rounded-br-sm border border-amber-200/25 bg-amber-300/15 px-3 py-1.5 text-sm text-amber-50 backdrop-blur-xl">
                    {msg.text}
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {new Date(msg.ts).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Chat input form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (chatInput.trim()) {
                sendChatInterrupt(chatInput.trim());
                setChatInput('');
              }
            }}
            className="flex items-center gap-2 w-full max-w-md mx-auto"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={
                isUserInterrupting
                  ? 'Agents responding — speak or type another point...'
                  : 'Type to interrupt the debate or roundtable...'
              }
              className="chat-input"
              aria-label="Send a message to interrupt the debate"
            />
            <button
              type="submit"
              disabled={!chatInput.trim()}
              className="shrink-0 rounded-full border border-cyan-200/35 bg-cyan-300/90 px-4 py-2 text-sm font-semibold text-slate-950 shadow-[0_0_22px_rgba(34,211,238,0.18)] transition-all hover:bg-white hover:shadow-[0_0_30px_rgba(255,255,255,0.18)] disabled:opacity-40 disabled:pointer-events-none"
            >
              Send
            </button>
          </form>

          {/* Audio Controls */}
          <div
            className="mx-auto flex w-fit items-center gap-3 rounded-full border border-border bg-card/80 px-4 py-2 backdrop-blur-md"
            role="group"
            aria-label="Audio controls"
          >
            <div className="conversation-mic-host flex items-center justify-center mr-2">
              <MicButtonWithVisualizer
                isEnabled={isEnabled}
                setIsEnabled={setIsEnabled}
                track={localMicrophoneTrack}
                onToggle={handleMicToggle}
                className="overflow-visible"
                aria-label={isEnabled ? 'Mute microphone' : 'Unmute microphone'}
                enabledColor="hsl(var(--primary))"
                disabledColor="hsl(var(--destructive))"
              />
            </div>
            <button
              onClick={handleEndConversation}
              className={`${
                debateStatus === 'FINISHED' ||
                debateStatus === 'JUDGE_SPEAKING' ||
                debateStatus === 'ROUNDTABLE_SUMMARY'
                  ? 'bg-primary text-primary-foreground hover:bg-primary/90'
                  : 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
              } px-4 py-1.5 rounded-full text-sm font-medium transition-colors`}
            >
              {debateStatus === 'FINISHED' ||
              debateStatus === 'JUDGE_SPEAKING' ||
              debateStatus === 'ROUNDTABLE_SUMMARY'
                ? 'Start New Discussion'
                : 'End Discussion'}
            </button>
          </div>
        </div>
      }
      onEndConversation={handleEndConversation}
    />
  );
}
