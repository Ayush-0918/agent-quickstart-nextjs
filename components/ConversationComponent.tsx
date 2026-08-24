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
import type { EvaluateInterruptionRequest, EvaluateInterruptionResponse, AgentCommandRequest, EvaluateJudgeResponse } from '@/types/conversation';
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
  const [isAgentConnected, setIsAgentConnected] = useState(false);
  const [isConnectionDetailsOpen, setIsConnectionDetailsOpen] = useState(false);

  const agentA_UID = '1001';
  const agentB_UID = '1002';
  const agentC_UID = '1003';

  // Debate State
  const [debateStatus, setDebateStatus] = useState<
    'DEBATING' | 'EVALUATING' | 'JUDGE_SPEAKING' | 'FINISHED' | 
    'ROUNDTABLE_FINAL_DECISION' | 'ROUNDTABLE_REACTION' | 'ROUNDTABLE_SUMMARY'
  >('DEBATING');
  const [judgeScores, setJudgeScores] = useState<EvaluateJudgeResponse | null>(null);



  const [interruptingAgent, setInterruptingAgent] = useState<string | null>(null);
  const lastInterruptionTimeRef = useRef<number>(0);
  const interruptionsThisRoundRef = useRef<number>(0);
  const evaluationDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const lastEvaluatedTextRef = useRef<string>('');

  // --- CONVERSATION DIRECTOR STATE ---
  const lastDirectorEvaluatedTurnIdRef = useRef<string | number | null>(null);
  const [turnsSinceLastQuestion, setTurnsSinceLastQuestion] = useState(0);
  const [isAskingUser, setIsAskingUser] = useState(false);
  const [directorQuestion, setDirectorQuestion] = useState<string | null>(null);
  const [directorStatus, setDirectorStatus] = useState<string>('Standby');

  // Chatbot State
  const [chatInput, setChatInput] = useState('');
  const [isUserInterrupting, setIsUserInterrupting] = useState(false);
  const [localChatMessages, setLocalChatMessages] = useState<{text: string; ts: number}[]>([]);
  const [chatError, setChatError] = useState<string | null>(null);
  const userSilenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const chatInterruptAgentRef = useRef<string | null>(null);


  // Round Tracking: 1 round = Agent A + Agent B speak. 
  // We can just count the number of completed turns by Agents.
  const agentTurnsCount = useMemo(() => {
    return messageList.filter(m => m.uid === 1001 || m.uid === 1002).length;
  }, [messageList]);

  const handleEvaluateDebate = useCallback(async () => {
    if (debateStatus !== 'DEBATING') return;
    setDebateStatus('EVALUATING');

    try {
      // 1. Stop PRO and CONTRA
      if (agoraData.agentIds) {
        await Promise.all(
          agoraData.agentIds.map(id => fetch('/api/stop-conversation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent_id: id })
          }).catch(e => console.error(e)))
        );
      }

      // 2. Format transcript
      const textTranscript = messageList.map(m => `${m.uid === 1001 ? 'PRO' : 'CONTRA'}: ${m.text}`).join('\n');

      // 3. Evaluate
      const res = await fetch('/api/evaluate-judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: agoraData.topic, transcript: textTranscript })
      });
      const scores = await res.json() as EvaluateJudgeResponse;
      setJudgeScores(scores);

      // 4. Invite JUDGE
      setDebateStatus('JUDGE_SPEAKING');
      await fetch('/api/invite-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requester_id: joinedUID.toString(),
          channel_name: agoraData.channel,
          agent_uid: agentC_UID,
          agent_type: 'JUDGE',
          topic: agoraData.topic,
          verdict: scores.spoken_verdict,
          remote_uids: [joinedUID.toString()],
        })
      });
    } catch (error) {
      console.error("Evaluation failed", error);
      setDebateStatus('FINISHED');
    }
  }, [debateStatus, agoraData, messageList, joinedUID]);

  // Auto-end after 10 turns (5 rounds)
  useEffect(() => {
    if (agentTurnsCount >= 10 && debateStatus === 'DEBATING') {
       console.log("Debate limit reached, evaluating...");
       handleEvaluateDebate();
    }
  }, [agentTurnsCount, debateStatus, handleEvaluateDebate]);



  // --- INTERRUPTION ENGINE ---
  useEffect(() => {
    if (!currentInProgressMessage) return;

    const { text, uid } = currentInProgressMessage;
    const speakingAgentId = String(uid);

    // Only agents can be interrupted by this loop, and only during DEBATING phase
    if (speakingAgentId !== agentA_UID && speakingAgentId !== agentB_UID) return;
    if (debateStatus !== 'DEBATING') return;
    
    // Check minimum speaking duration/length (approx 15-20 words)
    if (text.length < 80) return;

    // Check cooldown (10 seconds)
    const now = Date.now();
    if (now - lastInterruptionTimeRef.current < 10000) return;

    // Check max interruptions per round (arbitrary limit to avoid chaos)
    if (interruptionsThisRoundRef.current >= 2) return;

    // Don't evaluate the same text twice
    if (lastEvaluatedTextRef.current === text) return;

    // Debounce the evaluation request (e.g. evaluate every 1.5s of speaking)
    if (evaluationDebounceRef.current) clearTimeout(evaluationDebounceRef.current);
    evaluationDebounceRef.current = setTimeout(async () => {
      lastEvaluatedTextRef.current = text;
      
      const speakingRole = speakingAgentId === agentA_UID ? 'PRO' : 'CONTRA';
      const listeningAgentId = speakingAgentId === agentA_UID ? agentB_UID : agentA_UID;
      
      if (!agoraData.agentIds || agoraData.agentIds.length < 2) return;
      
      try {
        const res = await fetch('/api/evaluate-interruption', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: agoraData.topic || 'Unknown Topic',
            speakingAgent: speakingRole,
            partialTranscript: text,
          } as EvaluateInterruptionRequest),
        });

        if (!res.ok) return;
        const data = await res.json() as EvaluateInterruptionResponse;

        if (data.shouldInterrupt && data.injectText) {
          console.log(`⚡ Interruption triggered by ${listeningAgentId}! Reason: ${data.reason}`);
          
          lastInterruptionTimeRef.current = Date.now();
          interruptionsThisRoundRef.current += 1;
          setInterruptingAgent(listeningAgentId);

          // Give UI time to show the interruption state
          setTimeout(() => setInterruptingAgent(null), 3000);

          await fetch('/api/agent-command', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'INTERRUPT_AND_SPEAK',
              activeAgentId: speakingAgentId === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1],
              listeningAgentId: listeningAgentId === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1],
              text: data.injectText,
            } as AgentCommandRequest),
          });
        }
      } catch (err) {
        console.error('Error in interruption evaluation loop:', err);
      }
    }, 1500);
    
    return () => {
      if (evaluationDebounceRef.current) clearTimeout(evaluationDebounceRef.current);
    };
  }, [currentInProgressMessage, agoraData.topic]);

  // --- CONVERSATION DIRECTOR EFFECT LOOP ---
  useEffect(() => {
    if (debateStatus !== 'DEBATING') return;
    
    if (isAskingUser) {
      // Monitor if the user has responded. 
      // User speech appears in messageList with uid === joinedUID
      if (messageList.length > 0) {
        const lastMsg = messageList[messageList.length - 1];
        if (String(lastMsg.uid) === String(joinedUID) && lastMsg.text && lastMsg.text.length > 2) {
          console.log("👤 User answered:", lastMsg.text);
          setIsAskingUser(false);
          setDirectorQuestion(null);
          setDirectorStatus('User answered');
        }
      }
      return;
    }

    if (messageList.length === 0) return;
    const lastMsg = messageList[messageList.length - 1];

    // Only evaluate after a completed turn from Agent A (1001) or Agent B (1002)
    if (lastMsg.uid !== 1001 && lastMsg.uid !== 1002) return;
    if (lastDirectorEvaluatedTurnIdRef.current === lastMsg.turn_id) return;

    lastDirectorEvaluatedTurnIdRef.current = lastMsg.turn_id;
    setTurnsSinceLastQuestion(prev => prev + 1);

    const evaluateDirector = async () => {
      try {
        setDirectorStatus('Analyzing flow...');
        const textTranscript = messageList.map(m => {
          let role = 'User';
          if (m.uid === 1001) role = 'Agent A (CHALLENGER)';
          if (m.uid === 1002) role = 'Agent B (ANALYST)';
          return `${role}: ${m.text}`;
        }).join('\n');

        const currentTurnsSince = turnsSinceLastQuestion + 1; // local state update is async

        const res = await fetch('/api/conversation-director', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: agoraData.topic || 'Unknown Topic',
            transcript: textTranscript,
            turnsSinceLastQuestion: currentTurnsSince,
          }),
        });

        if (!res.ok) {
          setDirectorStatus('Standby');
          return;
        }

        const data = await res.json();
        if (data.action === 'ASK_USER' && data.question) {
          console.log(`🎯 Director: ASK_USER! Reason: ${data.reason}. Question: ${data.question}`);
          setDirectorQuestion(data.question);
          setIsAskingUser(true);
          setTurnsSinceLastQuestion(0);
          setDirectorStatus('Asking Host');

          // Make the other agent speak the question (e.g. if A just finished, B asks)
          const speakingAgentId = String(lastMsg.uid);
          const askingAgentUid = speakingAgentId === agentA_UID ? agentB_UID : agentA_UID;

          if (!agoraData.agentIds || agoraData.agentIds.length < 2) return;

          const activeId = speakingAgentId === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1];
          const askingId = askingAgentUid === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1];

          // Short delay for natural conversation transitions
          setTimeout(async () => {
            await fetch('/api/agent-command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'INTERRUPT_AND_SPEAK',
                activeAgentId: activeId,
                listeningAgentId: askingId,
                text: data.question,
              } as AgentCommandRequest),
            });
          }, 1000);
        } else {
          setDirectorStatus('Standby');
        }
      } catch (err) {
        console.error('Error evaluating conversation director:', err);
        setDirectorStatus('Standby');
      }
    };

    evaluateDirector();
  }, [messageList, debateStatus, isAskingUser, joinedUID, turnsSinceLastQuestion, agoraData, agentA_UID, agentB_UID]);

  // --- ROUNDTABLE FLOW CONTROLLER ---
  const [roundtableSummary, setRoundtableSummary] = useState<any>(null);
  const [finalDecisionText, setFinalDecisionText] = useState<string>('');
  const [isSummaryGenerating, setIsSummaryGenerating] = useState(false);
  const recommendationTriggeredRef = useRef(false);
  const finalDecisionTriggeredRef = useRef(false);
  const reactionTriggeredRef = useRef(false);

  useEffect(() => {
    if (appMode !== 'ROUNDTABLE') return;

    // 1. Trigger final recommendations at 6 completed turns
    if (agentTurnsCount === 6 && !recommendationTriggeredRef.current && debateStatus === 'DEBATING') {
      recommendationTriggeredRef.current = true;
      console.log("Roundtable reaching 6 turns: Triggering final recommendations...");
      sendModeratorCommand("Please present your final recommendations to the Host now.");
    }

    // 2. Trigger Final Decision at 8 completed turns
    if (agentTurnsCount === 8 && !finalDecisionTriggeredRef.current && debateStatus === 'DEBATING') {
      finalDecisionTriggeredRef.current = true;
      setDebateStatus('ROUNDTABLE_FINAL_DECISION');
      console.log("Recommendations complete. Prompting Host for final decision...");

      if (agoraData.agentIds && agoraData.agentIds.length >= 2) {
        // Force Agent B to ask the final question
        fetch('/api/agent-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'INTERRUPT_AND_SPEAK',
            activeAgentId: agoraData.agentIds[0], // Agent A
            listeningAgentId: agoraData.agentIds[1], // Agent B
            text: "Boss, you've heard both of our recommendations. What is your final decision?",
          } as AgentCommandRequest),
        });
      }
    }

    // 3. Monitor if the user has answered the final decision
    if (debateStatus === 'ROUNDTABLE_FINAL_DECISION') {
      if (messageList.length > 0) {
        const lastMsg = messageList[messageList.length - 1];
        if (String(lastMsg.uid) === String(joinedUID) && lastMsg.text && lastMsg.text.length > 2) {
          const decision = lastMsg.text;
          console.log("👤 Host final decision:", decision);
          setFinalDecisionText(decision);
          setDebateStatus('ROUNDTABLE_REACTION');
        }
      }
    }

    // 4. In ROUNDTABLE_REACTION state, make agents react to the final decision
    if (debateStatus === 'ROUNDTABLE_REACTION' && !reactionTriggeredRef.current) {
      reactionTriggeredRef.current = true;
      console.log("Host decision received. Instructing agents to react...");
      
      if (agoraData.agentIds && agoraData.agentIds.length >= 2) {
        const agentAId = agoraData.agentIds[0];
        const agentBId = agoraData.agentIds[1];

        // Inject reaction directive to Agent A first, then let them follow prompts
        fetch('/api/agent-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'MODERATOR_COMMAND',
            activeAgentId: agentAId,
            text: `[SYSTEM: The Host's final decision is: "${finalDecisionText}". React to this decision directly based on your Challenger persona. Explain why you agree, disagree, or partially agree. Keep it under 2 sentences.]`,
          } as AgentCommandRequest),
        }).then(() => {
          // Trigger Agent B after a short delay so they don't overlap
          setTimeout(() => {
            fetch('/api/agent-command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'MODERATOR_COMMAND',
                activeAgentId: agentBId,
                text: `[SYSTEM: The Host's final decision is: "${finalDecisionText}". React to this decision directly based on your Analyst persona. Explain why you agree, disagree, or partially agree. Keep it under 2 sentences.]`,
              } as AgentCommandRequest),
            });
          }, 6000);
        });
      }
    }

    // 5. Conclude at 10 completed turns (after reactions) and show summary
    if (agentTurnsCount >= 10 && debateStatus === 'ROUNDTABLE_REACTION' && !isSummaryGenerating) {
      setIsSummaryGenerating(true);
      console.log("Roundtable reactions complete. Generating summary...");
      
      const fetchSummary = async () => {
        try {
          // Stop both agents
          if (agoraData.agentIds) {
            await Promise.all(
              agoraData.agentIds.map(id => fetch('/api/stop-conversation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ agent_id: id })
              }).catch(e => console.error(e)))
            );
          }

          const textTranscript = messageList.map(m => {
            let role = 'User';
            if (m.uid === 1001) role = 'Agent A (CHALLENGER)';
            if (m.uid === 1002) role = 'Agent B (ANALYST)';
            return `${role}: ${m.text}`;
          }).join('\n');

          const res = await fetch('/api/evaluate-roundtable-summary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: agoraData.topic || 'Roundtable Topic',
              transcript: textTranscript,
              finalDecision: finalDecisionText || 'No decision recorded',
            }),
          });

          if (!res.ok) throw new Error("Failed to fetch summary");
          const data = await res.json();
          setRoundtableSummary(data);
          setDebateStatus('ROUNDTABLE_SUMMARY');
        } catch (error) {
          console.error("Summary generation failed", error);
          setDebateStatus('FINISHED');
        } finally {
          setIsSummaryGenerating(false);
        }
      };

      fetchSummary();
    }
  }, [agentTurnsCount, debateStatus, appMode, messageList, joinedUID, finalDecisionText, agoraData, isSummaryGenerating]);

  // Moderator Command (quick inject to active agent, used by preset buttons)
  const sendModeratorCommand = useCallback(async (command: string) => {
    // Find who is currently active (or pick Agent A by default)
    let activeAgent = agentA_UID;
    if (currentInProgressMessage) {
      const uid = String(currentInProgressMessage.uid);
      if (uid === agentA_UID || uid === agentB_UID) activeAgent = uid;
    } else {
       if (agentStates[agentB_UID] === 'speaking' || agentStates[agentB_UID] === 'thinking') {
         activeAgent = agentB_UID;
       }
    }
    
    if (!agoraData.agentIds || agoraData.agentIds.length < 2) return;

    try {
      await fetch('/api/agent-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'MODERATOR_COMMAND',
          activeAgentId: activeAgent === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1],
          text: command,
        } as AgentCommandRequest),
      });
    } catch (err) {
      console.error('Failed to send moderator command', err);
    }
  }, [currentInProgressMessage, agentStates]);

  // Chat Interrupt: stops the speaking agent, makes the OTHER reply, resumes after 5s silence
  const sendChatInterrupt = useCallback(async (message: string) => {
    if (!agoraData.agentIds || agoraData.agentIds.length < 2) {
      setChatError('Agents not ready yet. Please wait a moment.');
      return;
    }

    // Show user message immediately as a local bubble
    setLocalChatMessages(prev => [...prev, { text: message, ts: Date.now() }]);
    setChatError(null);
    setIsUserInterrupting(true);

    // Detect who is speaking. If we can't tell, interrupt Agent A and use Agent B to reply.
    let speakingAgentUID = agentA_UID;
    if (currentInProgressMessage) {
      const uid = String(currentInProgressMessage.uid);
      if (uid === agentB_UID) speakingAgentUID = agentB_UID;
    } else if (agentStates[agentB_UID] === 'speaking' || agentStates[agentB_UID] === 'thinking') {
      speakingAgentUID = agentB_UID;
    }
    const listeningAgentUID = speakingAgentUID === agentA_UID ? agentB_UID : agentA_UID;

    const speakingAgentId  = speakingAgentUID  === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1];
    const listeningAgentId = listeningAgentUID === agentA_UID ? agoraData.agentIds[0] : agoraData.agentIds[1];

    chatInterruptAgentRef.current = speakingAgentUID;

    // Step 1: Interrupt the speaking agent
    try {
      await fetch('/api/agent-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'MODERATOR_COMMAND',
          activeAgentId: speakingAgentId,
          text: '[SYSTEM: Stop speaking immediately. The host has a question.]',
        } as AgentCommandRequest),
      });
    } catch (err) {
      console.error('Failed to interrupt speaking agent', err);
    }

    // Step 2: Force the OTHER agent to reply to the user's question (all action states set to interrupt/inject)
    try {
      const res = await fetch('/api/agent-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CHAT_AND_REPLY',
          activeAgentId: listeningAgentId,
          text: message,
        } as AgentCommandRequest),
      });
      if (!res.ok) {
        const err = await res.json();
        setChatError(`Reply failed: ${err.error || 'Unknown error'}`);
      }
    } catch (err) {
      console.error('Failed to inject host question', err);
      setChatError('Failed to reach agent. Check console.');
    }

    // Clear any existing silence timer
    if (userSilenceTimerRef.current) clearTimeout(userSilenceTimerRef.current);

    // After 5s, resume the debate from the interrupted agent
    userSilenceTimerRef.current = setTimeout(async () => {
      setIsUserInterrupting(false);
      chatInterruptAgentRef.current = null;
      if (!agoraData.agentIds || agoraData.agentIds.length < 2) return;
      try {
        await fetch('/api/agent-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'MODERATOR_COMMAND',
            activeAgentId: speakingAgentId,
            text: '[SYSTEM: The host has finished. Re-enter the debate naturally. Continue from where the discussion left off.]',
          } as AgentCommandRequest),
        });
      } catch (err) {
        console.error('Failed to resume debate', err);
      }
    }, 5000);
  }, [currentInProgressMessage, agentStates, agoraData.agentIds]);

  // Publish local mic once the track exists; usePublish waits for RTC connection.
  usePublish([localMicrophoneTrack], isEnabled && Boolean(localMicrophoneTrack?.enabled));

  useClientEvent(client, 'user-joined', (user) => {
    // If any agent joins, we consider the agent connection established
    if (user.uid.toString() === agentA_UID || user.uid.toString() === agentB_UID || user.uid.toString() === agentC_UID) setIsAgentConnected(true);
  });

  useClientEvent(client, 'user-left', (user) => {
    // Basic check
    if (user.uid.toString() === agentA_UID || user.uid.toString() === agentB_UID || user.uid.toString() === agentC_UID) {
      if (user.uid.toString() === agentC_UID) setDebateStatus('FINISHED');
    }
  });

  // Sync isAgentConnected with remoteUsers
  useEffect(() => {
    const isAgentInRemoteUsers = remoteUsers.some(
      (user) => user.uid.toString() === agentA_UID || user.uid.toString() === agentB_UID || user.uid.toString() === agentC_UID,
    );
    setIsAgentConnected(isAgentInRemoteUsers);
  }, [remoteUsers, agentA_UID, agentB_UID, agentC_UID]);

  // Fallback: Ensure remote audio tracks are played when they are subscribed
  useEffect(() => {
    remoteUsers.forEach((user) => {
      if (user.audioTrack) {
        user.audioTrack.play();
        console.log(`Fallback playback triggered for user: ${user.uid}`);
      }
    });
  }, [remoteUsers]);

  // Clean up timeouts on unmount to prevent memory leaks and dangling fetch calls
  useEffect(() => {
    return () => {
      if (userSilenceTimerRef.current) clearTimeout(userSilenceTimerRef.current);
      if (evaluationDebounceRef.current) clearTimeout(evaluationDebounceRef.current);
    };
  }, []);



  const connectionSeverity = useMemo<'normal' | 'warning' | 'error'>(() => {
    // RTC transport problems take precedence; otherwise derive severity from captured issues.
    if (
      connectionState === 'DISCONNECTED' ||
      connectionState === 'DISCONNECTING'
    ) {
      return 'error';
    }
    if (
      connectionState === 'CONNECTING' ||
      connectionState === 'RECONNECTING'
    ) {
      return 'warning';
    }
    if (connectionIssues.length === 0) {
      return 'normal';
    }
    return connectionIssues.some(
      (issue) => getConversationIssueSeverity(issue) === 'error',
    )
      ? 'error'
      : 'warning';
  }, [connectionState, connectionIssues]);

  const visualizerStateA = useMemo(
    () => mapAgentVisualizerState(agentStates[agentA_UID] || null, isAgentConnected, connectionState),
    [agentStates, isAgentConnected, connectionState, agentA_UID],
  );

  const visualizerStateB = useMemo(
    () => mapAgentVisualizerState(agentStates[agentB_UID] || null, isAgentConnected, connectionState),
    [agentStates, isAgentConnected, connectionState, agentB_UID],
  );

  const visualizerStateC = useMemo(
    () => mapAgentVisualizerState(agentStates[agentC_UID] || null, isAgentConnected, connectionState),
    [agentStates, isAgentConnected, connectionState, agentC_UID],
  );

  /**
   * Mute/unmute via track.setEnabled() only — usePublish owns publish state.
   * If we also unpublish in the toggle, usePublish and the button fight each other
   * and break the MicButtonWithVisualizer Web Audio graph.
   */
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
      console.error('Failed to toggle microphone:', error);
    }
  }, [isEnabled, localMicrophoneTrack]);

  const handleTokenWillExpire = useCallback(async () => {
    if (!onTokenWillExpire || !joinedUID) return;
    try {
      // RTC and RTM renew independently, but the quickstart fetches both in one request.
      const { rtcToken, rtmToken } = await onTokenWillExpire(
        joinedUID.toString(),
      );
      await client?.renewToken(rtcToken);
      await rtmClient.renewToken(rtmToken);
    } catch (error) {
      console.error('Failed to renew Agora token:', error);
    }
  }, [client, onTokenWillExpire, joinedUID, rtmClient]);

  useClientEvent(client, 'token-privilege-will-expire', handleTokenWillExpire);

  const handleEndConversation = useCallback(async () => {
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
          messageList={messageList}
          currentInProgressMessage={currentInProgressMessage}
        />
      }
      visualizer={
        appMode === 'ROUNDTABLE' ? (
          <div className="flex w-full flex-col gap-6 max-w-4xl pt-4 items-center">
            {/* Header */}
            <div className="text-center">
              <h2 className="text-2xl font-bold tracking-wider uppercase text-cyan-100">AI Roundtable</h2>
              <p className="text-sm text-slate-400 mt-1">Topic: <span className="font-semibold text-white">{agoraData.topic}</span></p>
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
                  Director: {directorStatus}
                </div>
              </div>
            )}

            {/* Roundtable Questions/Decisions Alert Cards */}
            {isAskingUser && directorQuestion && (
              <div className="w-full max-w-md bg-card border border-amber-500/30 rounded-xl p-4 shadow-lg animate-in fade-in slide-in-from-top-4 text-center">
                <div className="flex items-center gap-2 mb-2 justify-center text-amber-500 font-semibold text-sm uppercase tracking-wider">
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                  <span>Host Choice Requested</span>
                </div>
                <div className="text-sm font-medium text-foreground italic mb-2">"{directorQuestion}"</div>
                <div className="text-xs text-muted-foreground animate-pulse">🎤 Speak your answer now...</div>
              </div>
            )}

            {debateStatus === 'ROUNDTABLE_FINAL_DECISION' && (
              <div className="w-full max-w-md bg-card border border-primary/30 rounded-xl p-6 shadow-xl text-center animate-in fade-in slide-in-from-top-4">
                <div className="flex items-center gap-2 mb-3 justify-center text-primary font-bold text-sm uppercase tracking-wider">
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                  <span>Final Decision Required</span>
                </div>
                <div className="text-base font-bold text-foreground mb-3">
                  "Boss, you've heard both sides. What's your final decision?"
                </div>
                <div className="text-xs text-muted-foreground animate-pulse">
                  🎤 Speak your final decision now...
                </div>
              </div>
            )}

            {debateStatus === 'ROUNDTABLE_REACTION' && (
              <div className="w-full max-w-md bg-card border border-border rounded-xl p-4 shadow-lg text-center animate-pulse">
                <h3 className="font-semibold text-sm uppercase tracking-wider mb-2">Host Decision Received</h3>
                <p className="text-xs text-muted-foreground italic mb-1">"{finalDecisionText}"</p>
                <p className="text-sm font-bold text-primary">Agents are reacting to your final decision...</p>
              </div>
            )}

            {isSummaryGenerating && (
              <div className="w-full max-w-md bg-card border border-border rounded-xl p-8 shadow-lg text-center animate-pulse">
                <h2 className="text-xl font-bold mb-2">Generating Roundtable Summary...</h2>
                <p className="text-sm text-muted-foreground font-semibold">Recapitulating positions and key turning points...</p>
              </div>
            )}

            {/* Roundtable Summary Dashboard */}
            {debateStatus === 'ROUNDTABLE_SUMMARY' && roundtableSummary && (
              <div className="w-full max-w-2xl bg-card border border-border rounded-2xl p-6 shadow-2xl animate-in zoom-in-95 overflow-hidden text-left">
                <div className="text-center mb-6 border-b border-border pb-4">
                  <h2 className="text-2xl font-black tracking-wider uppercase text-primary">AI Roundtable Summary</h2>
                  <p className="text-sm text-muted-foreground mt-1">Topic: <span className="font-semibold text-foreground">{roundtableSummary.topic}</span></p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
                  <div className="bg-secondary/15 p-4 rounded-xl border border-border/30">
                    <h3 className="font-bold text-blue-500 mb-1 flex items-center gap-1.5">
                      <span>🎙️ Agent A (CHALLENGER)</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${roundtableSummary.challengerReaction === 'Agrees' ? 'bg-green-500/20 text-green-500' : roundtableSummary.challengerReaction === 'Disagrees' ? 'bg-destructive/20 text-destructive' : 'bg-amber-500/20 text-amber-500'}`}>
                        {roundtableSummary.challengerReaction}
                      </span>
                    </h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">{roundtableSummary.challengerPosition}</p>
                  </div>

                  <div className="bg-secondary/15 p-4 rounded-xl border border-border/30">
                    <h3 className="font-bold text-red-500 mb-1 flex items-center gap-1.5">
                      <span>🎙️ Agent B (ANALYST)</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${roundtableSummary.analystReaction === 'Agrees' ? 'bg-green-500/20 text-green-500' : roundtableSummary.analystReaction === 'Disagrees' ? 'bg-destructive/20 text-destructive' : 'bg-amber-500/20 text-amber-500'}`}>
                        {roundtableSummary.analystReaction}
                      </span>
                    </h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">{roundtableSummary.analystPosition}</p>
                  </div>
                </div>

                <div className="space-y-4 text-sm border-t border-border pt-4">
                  <div>
                    <h4 className="font-bold text-foreground mb-1">Your Stances & Preferences</h4>
                    <p className="text-xs text-muted-foreground bg-secondary/10 p-2.5 rounded-lg italic">"{roundtableSummary.hostPosition}"</p>
                  </div>
                  <div>
                    <h4 className="font-bold text-foreground mb-1">Key Arguments</h4>
                    <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1.5">
                      {roundtableSummary.keyArguments.map((arg: string, i: number) => <li key={i}>{arg}</li>)}
                    </ul>
                  </div>
                  <div>
                    <h4 className="font-bold text-foreground mb-1">Key Turning Point</h4>
                    <p className="text-xs text-muted-foreground leading-relaxed">{roundtableSummary.keyTurningPoint}</p>
                  </div>
                  <div className="bg-primary/5 p-4 rounded-xl border border-primary/20">
                    <h4 className="font-bold text-primary mb-1 flex items-center gap-1.5">
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                      <span>Final Decision</span>
                    </h4>
                    <p className="text-sm font-semibold text-foreground italic">"{roundtableSummary.finalDecision}"</p>
                  </div>
                </div>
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
                    <span className="text-[10px] bg-blue-400/15 text-blue-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">Challenger</span>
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
                    <span className="text-[10px] bg-rose-400/15 text-rose-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">Analyst</span>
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
                    <span className="text-[10px] bg-amber-400/15 text-amber-200 px-1.5 py-0.5 rounded font-semibold tracking-wide">Host</span>
                  </div>
                  <div className="h-24 w-24 rounded-full border-2 border-dashed border-amber-500/30 flex items-center justify-center bg-amber-500/5 mb-2">
                    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`${isAskingUser || debateStatus === 'ROUNDTABLE_FINAL_DECISION' ? 'text-amber-500 animate-pulse scale-110' : 'text-muted-foreground opacity-60'}`}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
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
                Round {Math.floor(agentTurnsCount / 2)} / 5
              </div>
            )}
            
            {(debateStatus === 'EVALUATING' || debateStatus === 'JUDGE_SPEAKING' || debateStatus === 'FINISHED') && (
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
                      {/* Agent A (CHALLENGER) */}
                      <div>
                        <h3 className="font-bold text-blue-500 mb-2 border-b border-border pb-1">Agent A (CHALLENGER)</h3>
                        <ul className="space-y-1 text-sm">
                          <li className="flex justify-between"><span>Logic:</span> <strong>{judgeScores.proScore.Logic}</strong></li>
                          <li className="flex justify-between"><span>Evidence:</span> <strong>{judgeScores.proScore.Evidence}</strong></li>
                          <li className="flex justify-between"><span>Relevance:</span> <strong>{judgeScores.proScore.Relevance}</strong></li>
                          <li className="flex justify-between"><span>Counterarguments:</span> <strong>{judgeScores.proScore.Counterarguments}</strong></li>
                          <li className="flex justify-between"><span>Clarity:</span> <strong>{judgeScores.proScore.Clarity}</strong></li>
                          <li className="flex justify-between"><span>Persuasiveness:</span> <strong>{judgeScores.proScore.Persuasiveness}</strong></li>
                        </ul>
                      </div>
                      {/* Agent B (ANALYST) */}
                      <div>
                        <h3 className="font-bold text-red-500 mb-2 border-b border-border pb-1">Agent B (ANALYST)</h3>
                        <ul className="space-y-1 text-sm">
                          <li className="flex justify-between"><span>Logic:</span> <strong>{judgeScores.contraScore.Logic}</strong></li>
                          <li className="flex justify-between"><span>Evidence:</span> <strong>{judgeScores.contraScore.Evidence}</strong></li>
                          <li className="flex justify-between"><span>Relevance:</span> <strong>{judgeScores.contraScore.Relevance}</strong></li>
                          <li className="flex justify-between"><span>Counterarguments:</span> <strong>{judgeScores.contraScore.Counterarguments}</strong></li>
                          <li className="flex justify-between"><span>Clarity:</span> <strong>{judgeScores.contraScore.Clarity}</strong></li>
                          <li className="flex justify-between"><span>Persuasiveness:</span> <strong>{judgeScores.contraScore.Persuasiveness}</strong></li>
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Conversation Director Panel */}
            {debateStatus === 'DEBATING' && (
              <div className="flex items-center gap-4 mb-4 bg-secondary/20 border border-border/50 px-4 py-2 rounded-full text-xs font-medium uppercase tracking-wider text-muted-foreground animate-in fade-in">
                <span className="flex h-2 w-2 relative">
                  <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isAskingUser ? 'bg-amber-400' : 'bg-green-400'}`}></span>
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${isAskingUser ? 'bg-amber-500' : 'bg-green-500'}`}></span>
                </span>
                <span>Director: {directorStatus}</span>
                {turnsSinceLastQuestion > 0 && (
                  <span className="opacity-55">• Turns: {turnsSinceLastQuestion}</span>
                )}
              </div>
            )}

            {/* Director Question Alert Card */}
            {isAskingUser && directorQuestion && (
              <div className="w-full max-w-md bg-card border border-amber-500/30 rounded-xl p-4 shadow-lg mb-6 animate-in fade-in slide-in-from-top-4 text-center">
                <div className="flex items-center gap-2 mb-3 justify-center">
                  <div className="bg-amber-500/20 text-amber-500 p-1.5 rounded-lg">
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                  </div>
                  <h3 className="font-semibold text-sm uppercase tracking-wider text-amber-500">Boss Input Needed</h3>
                  <span className="text-xs bg-amber-500/20 text-amber-500 px-2 py-0.5 rounded-full font-bold">Decision Stance</span>
                </div>
                <div className="text-sm font-medium text-foreground italic mb-2">
                  "{directorQuestion}"
                </div>
                <div className="text-xs text-muted-foreground animate-pulse font-semibold">
                  🎤 Speak your answer now...
                </div>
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
                      Agent A (CHALLENGER) {interruptingAgent === agentA_UID && <span className="text-yellow-500 ml-1">⚡</span>}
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
                      Agent B (ANALYST) {interruptingAgent === agentB_UID && <span className="text-yellow-500 ml-1">⚡</span>}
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
                  <div className="font-bold text-green-500">
                    ⚖️ JUDGE
                  </div>
                  <div className="h-32 w-32 relative">
                    <AgentVisualizer state={visualizerStateC} size="sm" />
                  </div>
                </div>
              )}
              
              {/* Audio sinks — visually hidden but NOT display:none so browser autoplay works */}
              {remoteUsers.map((user) => (
                <div key={user.uid} className="absolute opacity-0 pointer-events-none" aria-hidden="true">
                  <RemoteUser user={user} playAudio={true} playVideo={false} />
                </div>
              ))}
            </div>
          </div>
        )
      }
      controls={
        <div className="flex flex-col gap-4 items-center w-full">
          {/* Moderator Commands */}
          <div className="flex flex-wrap gap-2 justify-center max-w-2xl px-4">
            <span className="text-sm opacity-50 flex items-center mr-2">Moderator:</span>
            <button onClick={() => sendModeratorCommand("Give me a concrete example to back that up.")} className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80">Give Example</button>
            <button onClick={() => sendModeratorCommand("Challenge that assumption directly.")} className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80">Challenge</button>
            <button onClick={() => sendModeratorCommand("Let's change the topic slightly. What about the economic impact?")} className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80">Change Topic</button>
            <button onClick={() => sendModeratorCommand("Stop, please summarize your main point in one sentence.")} className="px-3 py-1 bg-secondary text-secondary-foreground text-xs rounded-full hover:bg-secondary/80">Summarize</button>
          </div>

          {/* Local chat message bubbles — show user's typed messages immediately */}
          {localChatMessages.length > 0 && (
            <div className="w-full max-w-md mx-auto flex flex-col gap-1 max-h-24 overflow-y-auto">
              {localChatMessages.slice(-3).map((msg) => (
                <div key={msg.ts} className="flex items-end justify-end gap-2 animate-fade-up">
                  <div className="max-w-[80%] rounded-2xl rounded-br-sm border border-amber-200/25 bg-amber-300/15 px-3 py-1.5 text-sm text-amber-50 backdrop-blur-xl">
                    {msg.text}
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {new Date(msg.ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Error feedback */}
          {chatError && (
            <p className="text-xs text-red-300/80 text-center animate-fade-up">{chatError}</p>
          )}

          <form 
            onSubmit={(e) => {
              e.preventDefault();
              if (chatInput.trim()) {
                sendChatInterrupt(chatInput);
                setChatInput('');
              }
            }}
            className="flex items-center gap-2 w-full max-w-md mx-auto"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={isUserInterrupting ? 'Agents paused — type another question...' : 'Type to interrupt the debate...'}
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
              className={`${debateStatus === 'FINISHED' || debateStatus === 'JUDGE_SPEAKING' ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'bg-destructive text-destructive-foreground hover:bg-destructive/90'} px-4 py-1.5 rounded-full text-sm font-medium transition-colors`}
            >
              {(debateStatus === 'FINISHED' || debateStatus === 'JUDGE_SPEAKING' || debateStatus === 'EVALUATING') ? 'Start New Debate' : 'End Debate'}
            </button>
          </div>
        </div>
      }
      onEndConversation={handleEndConversation}
    />
  );
}
