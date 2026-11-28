'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { usePublish, useClientEvent, RemoteUser } from 'agora-rtc-react';
import {
  BrainCircuit,
  BriefcaseBusiness,
  Building2,
  LockKeyhole,
  Mic2,
  Rewind,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  AgentState,
  AgoraVoiceAI,
  ChatMessagePriority,
  ChatMessageType,
  TurnStatus,
} from 'agora-agent-client-toolkit';
import { AgentVisualizer } from 'agora-agent-uikit';
import { MicButtonWithVisualizer } from 'agora-agent-uikit/rtc';
import { DEFAULT_AGENT_UID } from '@/lib/agora';
import { mapAgentVisualizerState } from '@/lib/conversation';
import { useAgoraConversation } from '@/hooks/useAgoraConversation';
import { speakAgentVoice, stopAllSpeech, createSpeechRecognizer } from '@/lib/voice-speech';
import type { 
  EvaluateInterviewRequest, 
  EvaluateInterviewResponse, 
  AgentMood,
  AgentCommandRequest,
  EvaluateFinalResultRequest,
  EvaluateFinalResultResponse,
  InterviewDirectorRequest,
  InterviewDirectorResponse,
  TimeLoopStep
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
import { CandidateVideoCard } from './CandidateVideoCard';
import type { ConversationComponentProps } from '@/types/conversation';



const MAX_QUESTIONS = 8;
const MAX_INTERVENTIONS = 3;

export default function InterviewConversationComponent({
  agoraData,
  rtmClient,
  onTokenWillExpire,
  onEndConversation,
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

  const [isEnabled, setIsEnabled] = useState(false);
  const [isAgentConnected, setIsAgentConnected] = useState(false);
  const [isConnectionDetailsOpen, setIsConnectionDetailsOpen] = useState(false);

  // Hardcoded for interview mode
  const interviewerUID = '2001';
  const coachUID = '2002';

  const [activeSpeaker, setActiveSpeaker] = useState<'2001' | '2002' | null>(null);
  const [localMessages, setLocalMessages] = useState<any[]>([]);
  const [candidateInputText, setCandidateInputText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const effectiveMessageList = useMemo(() => {
    return [...localMessages, ...messageList];
  }, [localMessages, messageList]);

  const speakAgent = useCallback(
    (uid: string, text: string, onDone?: () => void) => {
      const role = uid === interviewerUID ? 'HR' : 'MANAGER';
      setActiveSpeaker(uid as '2001' | '2002');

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
          setActiveSpeaker(uid as '2001' | '2002');
        },
        onEnd: () => {
          setActiveSpeaker(null);
          onDone?.();
        },
      });
    },
    [interviewerUID],
  );

  const [interviewContext, setInterviewContext] = useState({
    role: agoraData.topic || 'Software Developer',
    targetCompany: null as string | null,
    difficulty: (agoraData as any).difficulty || 'Medium',
    hrPersonality: (agoraData as any).hrPersonality || 'Professional',
    managerPersonality: (agoraData as any).managerPersonality || 'Strict',
    hrMood: 'CALM' as AgentMood,
    managerMood: 'CALM' as AgentMood,
    currentPhase: 'WAITING_FOR_COMPANY' as 'OPENING' | 'AI_DISCUSSION' | 'USER_INVITED' | 'WAITING_FOR_COMPANY' | 'COMPANY_RECEIVED' | 'COMPANY_CONTEXT' | 'INTERVIEW_READY' | 'INTERVIEW_ACTIVE' | 'EVALUATING_FINAL_RESULT' | 'FINISHED',
    conversationHistory: [] as any[],
    interviewHistory: [] as any[],
    previousScores: [] as any[],
    privateNotes: [] as string[],
  });

  // Mic is enabled by default in WAITING_FOR_COMPANY
  useEffect(() => {
    if (localMicrophoneTrack && interviewContext.currentPhase === 'WAITING_FOR_COMPANY') {
      localMicrophoneTrack.setEnabled(true).catch(console.error);
      setIsEnabled(true);
    }
  }, [localMicrophoneTrack, interviewContext.currentPhase]);

  const [finalResult, setFinalResult] = useState<EvaluateFinalResultResponse | null>(null);
  const [isEvaluatorAnalyzing, setIsEvaluatorAnalyzing] = useState(false);
  

  
  const lastEvaluatedUserSpeechIdRef = useRef<number | null>(null);
  
  const [questionCount, setQuestionCount] = useState(0);
  const [interventionsCount, setInterventionsCount] = useState(0);
  const [lastInterventionQuestionIndex, setLastInterventionQuestionIndex] = useState(-1);
  const [allEvaluations, setAllEvaluations] = useState<EvaluateInterviewResponse[]>([]);
  const [coachIntervention, setCoachIntervention] = useState<EvaluateInterviewResponse | null>(null);
  
  const [loopCount, setLoopCount] = useState<number>(0);
  const [loopHistory, setLoopHistory] = useState<TimeLoopStep[]>([]);
  const [showPrivateNotes, setShowPrivateNotes] = useState<boolean>(false);

  const lastInterruptionTimeRef = useRef<number>(0);

  // Initial Greeting from HR with Real Voice
  useEffect(() => {
    setIsAgentConnected(true);
    const greeting = `Welcome to the interview session! Hum aapse Hindi, Bhojpuri, ya English me baat kar sakte hain. To start off, which company or role are you preparing for today?`;
    const t = setTimeout(() => {
      speakAgent(interviewerUID, greeting);
    }, 700);
    return () => {
      clearTimeout(t);
      stopAllSpeech();
    };
  }, [interviewerUID, speakAgent]);

  const handleCandidateAnswer = useCallback(
    async (answerText: string) => {
      if (!answerText.trim() || isSubmitting) return;
      setIsSubmitting(true);
      stopAllSpeech();
      setActiveSpeaker(null);

      const userUid =
        typeof joinedUID === 'number'
          ? joinedUID
          : parseInt(String(joinedUID || 9999), 10);
      const candidateMsg = {
        turn_id: Date.now() + Math.random(),
        uid: userUid,
        text: answerText.trim(),
        createdAt: Date.now(),
        status: 'COMPLETED',
      };
      setLocalMessages((prev) => [...prev, candidateMsg]);
      setCandidateInputText('');

      if (interviewContext.currentPhase === 'WAITING_FOR_COMPANY') {
        try {
          setIsEvaluatorAnalyzing(true);
          const res = await fetch('/api/interview-director', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              currentPhase: 'WAITING_FOR_COMPANY',
              transcript: '',
              role: interviewContext.role,
              latestUserSpeech: answerText.trim(),
            } as InterviewDirectorRequest),
          });
          setIsEvaluatorAnalyzing(false);

          let detectedCompany = 'Undecided';
          if (res.ok) {
            const data = (await res.json()) as InterviewDirectorResponse;
            detectedCompany = data.companyDetected
              ? data.company || 'Undecided'
              : 'Undecided';
          }

          setInterviewContext((prev) => ({
            ...prev,
            targetCompany: detectedCompany,
            currentPhase: 'INTERVIEW_ACTIVE',
          }));

          const managerReaction =
            detectedCompany !== 'Undecided'
              ? `${detectedCompany}? Excellent choice. For ${detectedCompany}, let's focus on deep system architecture, high performance, and fundamental problem-solving.`
              : `Sounds great! Let's focus on foundational system architecture and practical coding fundamentals.`;

          speakAgent(coachUID, managerReaction, () => {
            const q1 = `Let's begin with your first technical question for ${interviewContext.role}: Can you walk us through how you would architect a distributed, highly-scalable backend service that ensures low latency and high availability?`;
            speakAgent(interviewerUID, q1);
          });
        } catch (err) {
          setIsEvaluatorAnalyzing(false);
          console.error('Error in director:', err);
        } finally {
          setIsSubmitting(false);
        }
        return;
      }

      if (interviewContext.currentPhase === 'INTERVIEW_ACTIVE') {
        try {
          setIsEvaluatorAnalyzing(true);
          const allMsgs = [...localMessages, candidateMsg];
          const textTranscript = allMsgs
            .map(
              (m) =>
                `${m.uid === userUid ? 'CANDIDATE' : m.uid === parseInt(interviewerUID) ? 'INTERVIEWER' : 'COACH'}: ${m.text}`,
            )
            .join('\n');

          const res = await fetch('/api/evaluate-interview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: agoraData.topic || interviewContext.role,
              difficulty: interviewContext.difficulty,
              transcript: textTranscript,
              latestAnswer: answerText.trim(),
            } as EvaluateInterviewRequest),
          });
          setIsEvaluatorAnalyzing(false);

          if (!res.ok) {
            setIsSubmitting(false);
            return;
          }

          const data = (await res.json()) as EvaluateInterviewResponse;
          setAllEvaluations((prev) => [...prev, data]);

          const nextQCount = questionCount + 1;
          setQuestionCount(nextQCount);

          if (nextQCount >= MAX_QUESTIONS) {
            setInterviewContext((prev) => ({
              ...prev,
              currentPhase: 'EVALUATING_FINAL_RESULT',
            }));
            speakAgent(
              interviewerUID,
              `Thank you for completing all questions! Your comprehensive interview assessment has been generated.`,
            );
            setIsSubmitting(false);
            return;
          }

          if (data.mood) {
            setInterviewContext((prev) => ({
              ...prev,
              managerMood: data.mood as AgentMood,
            }));
          }

          if (data.shouldIntervene && data.interventionText) {
            setCoachIntervention(data);
            speakAgent(coachUID, data.interventionText, () => {
              const nextQ =
                data.followUpDirection ||
                `Keeping the Manager's critique in mind, how would you optimize your approach?`;
              speakAgent(interviewerUID, nextQ);
            });
          } else {
            const ack = data.feedback ? `${data.feedback} ` : `Understood. `;
            const nextQ =
              data.followUpDirection ||
              `Let's move forward. How would you handle state management and caching across distributed instances?`;
            speakAgent(interviewerUID, `${ack}${nextQ}`);
          }
        } catch (err) {
          setIsEvaluatorAnalyzing(false);
          console.error('Error evaluating interview answer:', err);
        } finally {
          setIsSubmitting(false);
        }
      }
    },
    [
      interviewContext,
      joinedUID,
      interviewerUID,
      coachUID,
      speakAgent,
      localMessages,
      isSubmitting,
      questionCount,
      agoraData,
    ],
  );

  // Speech Recognition listener when mic is enabled
  useEffect(() => {
    if (!isEnabled || typeof window === 'undefined') return;
    const recognizer = createSpeechRecognizer({
      onTranscript: (spokenText, isFinal) => {
        if (isFinal && spokenText.trim().length > 3) {
          handleCandidateAnswer(spokenText.trim());
        } else {
          setCandidateInputText(spokenText);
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
  }, [isEnabled, handleCandidateAnswer]);

  // Refs for State Machine transitions to prevent double triggers
  const openingTriggeredRef = useRef(false);
  const inviteTriggeredRef = useRef(false);
  const companyTriggeredRef = useRef(false);
  const contextTriggeredRef = useRef(false);
  const readyTriggeredRef = useRef(false);

  const agentStatesRef = useRef(agentStates);
  const interviewPhaseRef = useRef(interviewContext.currentPhase);

  useEffect(() => {
    agentStatesRef.current = agentStates;
  }, [agentStates]);

  useEffect(() => {
    interviewPhaseRef.current = interviewContext.currentPhase;
  }, [interviewContext.currentPhase]);

  const getCompanyLabel = () => {
    if (['OPENING', 'AI_DISCUSSION'].includes(interviewContext.currentPhase)) {
      return 'Discovering...';
    }
    if (['USER_INVITED', 'WAITING_FOR_COMPANY'].includes(interviewContext.currentPhase)) {
      return 'Waiting for your answer';
    }
    return interviewContext.targetCompany === 'Undecided' ? 'General Prep' : (interviewContext.targetCompany || 'General Prep');
  };

  const getPhaseLabel = (phase: string) => {
    if (coachIntervention) return 'Manager Intervention';
    switch (phase) {
      case 'OPENING':
      case 'AI_DISCUSSION':
        return 'HR + Manager discussing';
      case 'USER_INVITED':
      case 'WAITING_FOR_COMPANY':
        return 'HR Interview';
      case 'COMPANY_RECEIVED':
      case 'COMPANY_CONTEXT':
      case 'INTERVIEW_READY':
        return 'Preparing test...';
      case 'INTERVIEW_ACTIVE':
        return 'Technical Interview';
      case 'EVALUATING_FINAL_RESULT':
        return 'Final Evaluation';
      case 'FINISHED':
        return 'Interview Complete';
      default:
        return phase;
    }
  };


  // clear coach intervention visually after a while
  useEffect(() => {
    if (coachIntervention) {
      const t = setTimeout(() => {
        setCoachIntervention(null);
      }, 10000);
      return () => clearTimeout(t);
    }
  }, [coachIntervention]);
  


  // --- STATE MACHINE FOR OPENING PHASE ---
  useEffect(() => {
    const handleStateMachine = async () => {
      const phase = interviewContext.currentPhase;
      
      // 1. WAITING_FOR_COMPANY -> INTERVIEW_ACTIVE
      // HR automatically spoke the greeting on start. We just wait for the user to answer.
      const userMessages = messageList.filter(m => m.uid === joinedUID);
      if (phase === 'WAITING_FOR_COMPANY' && !companyTriggeredRef.current) {
        if (userMessages.length > 0) {
          const lastUserMsg = userMessages[userMessages.length - 1];
          if ((lastUserMsg.status as unknown as string) === 'COMPLETED') {
            companyTriggeredRef.current = true;
            try {
              const res = await fetch('/api/interview-director', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  currentPhase: 'WAITING_FOR_COMPANY',
                  transcript: '',
                  role: interviewContext.role,
                  latestUserSpeech: lastUserMsg.text,
                } as InterviewDirectorRequest),
              });
              
              let detectedCompany = 'Undecided';
              if (res.ok) {
                const data = await res.json() as InterviewDirectorResponse;
                detectedCompany = data.companyDetected ? (data.company || 'Undecided') : 'Undecided';
              }
              
              setInterviewContext(prev => ({ 
                ...prev, 
                targetCompany: detectedCompany, 
                currentPhase: 'INTERVIEW_ACTIVE' 
              }));

              // Instruct HR to start the interview!
              if (agoraData.agentIds && agoraData.agentIds.length >= 1) {
                await fetch('/api/agent-command', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    action: 'MODERATOR_COMMAND',
                    activeAgentId: agoraData.agentIds[0], // HR
                    text: `[SYSTEM: The candidate is preparing for ${detectedCompany || 'general prep'}. Acknowledge this briefly, then ask the first technical question about "${interviewContext.role}" at ${interviewContext.difficulty} difficulty.]`,
                  } as AgentCommandRequest),
                });
              }
            } catch (error) {
              console.error('Error extracting company:', error);
            }
          }
        }
      }
    };

    handleStateMachine();
  }, [messageList, interviewContext.currentPhase, interviewContext.targetCompany, joinedUID, interviewContext.role, interviewContext.difficulty]);

  // --- INTERVIEW EVALUATION ENGINE ---
  useEffect(() => {
    if (interviewContext.currentPhase !== 'INTERVIEW_ACTIVE') return;
    
    // Look for the last completed message from the user (uid === joinedUID)
    const userMessages = messageList.filter(m => m.uid === joinedUID);
    if (userMessages.length === 0) return;
    
    const lastUserMessage = userMessages[userMessages.length - 1];
    
    // Skip if we already evaluated this turn or if it's too short
    if (lastEvaluatedUserSpeechIdRef.current === lastUserMessage.turn_id) return;
    if (lastUserMessage.text.length < 10) return; // Skip very brief acknowledgments

    lastEvaluatedUserSpeechIdRef.current = lastUserMessage.turn_id;
    
    const currentQIndex = questionCount;
    setQuestionCount(prev => prev + 1);

    const evaluateAnswer = async () => {
      try {
        setIsEvaluatorAnalyzing(true);
        const textTranscript = messageList.map(m => `${m.uid === joinedUID ? 'CANDIDATE' : (m.uid === parseInt(interviewerUID) ? 'INTERVIEWER' : 'COACH')}: ${m.text}`).join('\n');
        
        const res = await fetch('/api/evaluate-interview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: agoraData.topic || 'Interview',
            difficulty: interviewContext.difficulty,
            transcript: textTranscript,
            latestAnswer: lastUserMessage.text
          } as EvaluateInterviewRequest),
        });

        setIsEvaluatorAnalyzing(false);

        if (!res.ok) return;
        const data = await res.json() as EvaluateInterviewResponse;

        setAllEvaluations(prev => [...prev, data]);

        // Mood and Interruption Logic
        const now = Date.now();
        const canInterrupt = (now - lastInterruptionTimeRef.current) > 20000; // 20s cooldown
        
        // Update Moods
        if (data.mood) {
           setInterviewContext(prev => ({
             ...prev,
             managerMood: data.mood as AgentMood
           }));
           
           // If we aren't interrupting with speech, push the mood update silently
           if (data.action !== 'INTERRUPT' && data.action !== 'CHALLENGE' && agoraData.agentIds && agoraData.agentIds.length >= 2) {
             fetch('/api/agent-command', {
               method: 'POST',
               headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify({
                 action: 'MODERATOR_COMMAND',
                 activeAgentId: agoraData.agentIds[1], // Manager
                 text: `[SYSTEM: Your mood is now ${data.mood}]`,
               } as AgentCommandRequest),
             }).catch(console.error);
           }
        }

        if (data.shouldIntervene && data.interventionText) {
          let canIntervene = false;
          if (data.severity === 'critical' || data.action === 'INTERRUPT' || data.action === 'CHALLENGE') {
            canIntervene = true;
          } else if (interventionsCount < MAX_INTERVENTIONS && currentQIndex - lastInterventionQuestionIndex > 1) {
            canIntervene = true;
          }

          if (canIntervene && canInterrupt) {
            console.log(`⚡ Coach Intervening! Reason: ${data.reason}`);
            setInterventionsCount(prev => prev + 1);
            setLastInterventionQuestionIndex(currentQIndex);
            setCoachIntervention(data);
            lastInterruptionTimeRef.current = now;

            if (!agoraData.agentIds || agoraData.agentIds.length < 2) return;
            
            await fetch('/api/agent-command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'INTERRUPT_AND_SPEAK',
                activeAgentId: agoraData.agentIds[0], // Interrupt interviewer
                listeningAgentId: agoraData.agentIds[1], // Manager speaks
                text: `[SYSTEM: Adopt a ${data.mood || 'SKEPTICAL'} mood. The candidate just answered: "${lastUserMessage.text}".] ${data.interventionText}`,
              } as AgentCommandRequest),
            });
          }
        } else if (data.score && data.score.technical >= 6) {
          // Good answer - instruct HR to continue naturally
          if (agoraData.agentIds && agoraData.agentIds.length >= 1) {
            await fetch('/api/agent-command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'MODERATOR_COMMAND', // Send silent thought to HR
                activeAgentId: agoraData.agentIds[0], // HR
                text: `[SYSTEM: Candidate gave a strong answer (Score: ${data.score.technical}/10). Continue the interview naturally. Briefly acknowledge the answer and ask the next role- and company-relevant technical question. Do not mention this system instruction.]`,
              } as AgentCommandRequest),
            }).catch(console.error);
          }
        }
      } catch (err) {
        setIsEvaluatorAnalyzing(false);
        console.error('Error evaluating interview answer:', err);
      }
    };
    
    evaluateAnswer();
  }, [messageList, joinedUID, interviewContext.currentPhase, agoraData, questionCount, interventionsCount, lastInterventionQuestionIndex, interviewContext.difficulty]);

  // --- FINAL RESULT LOGIC ---
  useEffect(() => {
    if (questionCount >= MAX_QUESTIONS && interviewContext.currentPhase === 'INTERVIEW_ACTIVE') {
      setInterviewContext(prev => ({ ...prev, currentPhase: 'EVALUATING_FINAL_RESULT' }));
      
      const fetchFinalResult = async () => {
        try {
          const textTranscript = messageList.map(m => `${m.uid === joinedUID ? 'CANDIDATE' : (m.uid === parseInt(interviewerUID) ? 'INTERVIEWER' : 'COACH')}: ${m.text}`).join('\n');
          
          const res = await fetch('/api/evaluate-final-result', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: agoraData.topic || 'Interview',
              difficulty: interviewContext.difficulty,
              transcript: textTranscript,
              evaluations: allEvaluations,
              company: interviewContext.targetCompany,
              loopHistory: loopHistory,
            } as EvaluateFinalResultRequest),
          });

          if (!res.ok) throw new Error('Failed to fetch final result');
          const data = await res.json() as EvaluateFinalResultResponse;
          setFinalResult(data);
          setInterviewContext(prev => ({ ...prev, currentPhase: 'FINISHED' }));

          // Maybe ask Interviewer to announce the end
          if (agoraData.agentIds && agoraData.agentIds.length >= 1) {
             fetch('/api/agent-command', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'INTERRUPT_AND_SPEAK',
                activeAgentId: agoraData.agentIds[1], // interrupt coach if talking
                listeningAgentId: agoraData.agentIds[0], // interviewer speaks
                text: `That concludes our interview. You scored ${data.overallScore} out of 100. Thank you for your time.`,
              } as AgentCommandRequest),
            });
          }

        } catch (error) {
          console.error(error);
          setInterviewContext(prev => ({ ...prev, currentPhase: 'FINISHED' }));
        }
      };

      fetchFinalResult();
    }
  }, [questionCount, interviewContext.currentPhase, allEvaluations, messageList, joinedUID, agoraData]);

  usePublish([localMicrophoneTrack], isEnabled && Boolean(localMicrophoneTrack?.enabled));

  useClientEvent(client, 'user-joined', (user) => {
    if (user.uid.toString() === interviewerUID || user.uid.toString() === coachUID) setIsAgentConnected(true);
  });

  useClientEvent(client, 'user-left', (user) => {
    if (user.uid.toString() === interviewerUID || user.uid.toString() === coachUID) {
      // Handle end if needed
    }
  });

  useEffect(() => {
    setIsAgentConnected(true);
  }, [remoteUsers, interviewerUID, coachUID]);

  // Fallback: Ensure remote audio tracks are played when they are subscribed
  useEffect(() => {
    remoteUsers.forEach((user) => {
      if (user.audioTrack) {
        user.audioTrack.play();
        console.log(`Fallback playback triggered for user: ${user.uid}`);
      }
    });
  }, [remoteUsers]);



  const connectionSeverity = useMemo<'normal' | 'warning' | 'error'>(() => {
    if (connectionState === 'DISCONNECTED' || connectionState === 'DISCONNECTING') return 'error';
    if (connectionState === 'CONNECTING' || connectionState === 'RECONNECTING') return 'warning';
    if (connectionIssues.length === 0) return 'normal';
    return connectionIssues.some((issue) => getConversationIssueSeverity(issue) === 'error') ? 'error' : 'warning';
  }, [connectionState, connectionIssues]);

  const visualizerStateInterviewer = useMemo<'not-joined' | 'joining' | 'listening' | 'talking' | 'analyzing' | 'ambient' | 'disconnected'>(() => {
    if (activeSpeaker === interviewerUID) return 'talking';
    if (isEvaluatorAnalyzing) return 'analyzing';
    if (interviewContext.currentPhase === 'FINISHED') return 'ambient';
    return isEnabled ? 'listening' : 'ambient';
  }, [activeSpeaker, interviewerUID, isEvaluatorAnalyzing, interviewContext.currentPhase, isEnabled]);

  const visualizerStateCoach = useMemo<'not-joined' | 'joining' | 'listening' | 'talking' | 'analyzing' | 'ambient' | 'disconnected'>(() => {
    if (activeSpeaker === coachUID) return 'talking';
    if (coachIntervention) return 'talking';
    return 'ambient';
  }, [activeSpeaker, coachUID, coachIntervention]);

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
      const { rtcToken, rtmToken } = await onTokenWillExpire(joinedUID.toString());
      await client?.renewToken(rtcToken);
      await rtmClient?.renewToken?.(rtmToken);
    } catch (error) {
      console.error('Failed to renew Agora token:', error);
    }
  }, [client, onTokenWillExpire, joinedUID, rtmClient]);

  const handleEndConversation = useCallback(async () => {
    onEndConversation();
  }, [onEndConversation]);

  const candidateCanSpeak = [
    'USER_INVITED',
    'WAITING_FOR_COMPANY',
    'INTERVIEW_ACTIVE',
  ].includes(interviewContext.currentPhase);
  const candidateStatus =
    visualizerStateInterviewer === 'talking' || visualizerStateCoach === 'talking'
      ? 'Listening'
      : candidateCanSpeak
        ? 'Your Turn'
        : 'Processing';
  const categoryScore = (score: number) => Math.round(score * 10);
  const renderScoreBar = (label: string, value: number) => (
    <div className="space-y-2" key={label}>
      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-[0.14em] text-slate-300">
        <span>{label}</span>
        <span className="text-white">{categoryScore(value)}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/10">
        <div
          className="score-bar-fill"
          style={{ width: `${Math.min(100, Math.max(0, categoryScore(value)))}%` }}
        />
      </div>
    </div>
  );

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
        <div className="flex w-full max-w-6xl flex-col gap-5 py-2 text-white md:gap-6">
          
          {/* Phase & Company Panel */}
          <div className="grid w-full gap-3 md:grid-cols-3">
            <div className="liquid-panel rounded-2xl p-4">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                <BriefcaseBusiness className="h-3.5 w-3.5 text-cyan-200" />
                Role
              </div>
              <div className="truncate text-sm font-semibold text-white">{interviewContext.role}</div>
            </div>
            <div className="liquid-panel rounded-2xl p-4">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                <Building2 className="h-3.5 w-3.5 text-violet-200" />
                Company
              </div>
              <div className="truncate text-sm font-semibold text-cyan-100 transition-all">
                {getCompanyLabel()}
              </div>
            </div>
            <div className="liquid-panel rounded-2xl p-4">
              <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-slate-400">
                <Sparkles className="h-3.5 w-3.5 text-amber-200" />
                Phase
              </div>
              <div className="truncate text-sm font-semibold text-white">
                {getPhaseLabel(interviewContext.currentPhase)}
              </div>
            </div>
          </div>

          {/* Top Status Indicators */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <div className={`glass-chip ${visualizerStateInterviewer === 'talking' ? 'border-cyan-200/35 bg-cyan-300/15 text-cyan-50 shadow-[0_0_32px_rgba(34,211,238,0.18)]' : 'border-white/10 bg-white/[0.055] text-slate-400'}`}>
              <span className={`h-2 w-2 rounded-full ${visualizerStateInterviewer === 'talking' ? 'animate-pulse bg-cyan-300' : 'bg-slate-500'}`} />
              HR {visualizerStateInterviewer === 'talking' ? 'Speaking' : 'Listening'}
            </div>
            
            <div className={`glass-chip ${isEvaluatorAnalyzing ? 'border-violet-200/35 bg-violet-300/15 text-violet-50 shadow-[0_0_32px_rgba(124,58,237,0.2)]' : 'border-white/10 bg-white/[0.055] text-slate-400'}`}>
              <span className={`h-2 w-2 rounded-full ${isEvaluatorAnalyzing ? 'animate-pulse bg-violet-300' : 'bg-slate-500'}`} />
              Evaluator {isEvaluatorAnalyzing ? 'Analyzing' : 'Standby'}
            </div>
            
            <div className={`glass-chip ${visualizerStateCoach === 'talking' ? 'border-violet-200/35 bg-violet-300/15 text-violet-50 shadow-[0_0_32px_rgba(124,58,237,0.2)]' : 'border-white/10 bg-white/[0.055] text-slate-400'}`}>
              <span className={`h-2 w-2 rounded-full ${visualizerStateCoach === 'talking' ? 'animate-pulse bg-violet-300' : 'bg-slate-500'}`} />
              Hiring Manager: {visualizerStateCoach === 'talking' ? 'Intervening' : 'Observing'}
            </div>

            <div className={`glass-chip ${candidateCanSpeak ? 'border-amber-200/35 bg-amber-300/15 text-amber-50 shadow-[0_0_30px_rgba(251,191,36,0.14)]' : 'border-white/10 bg-white/[0.055] text-slate-400'}`}>
              <span className={`h-2 w-2 rounded-full ${candidateCanSpeak ? 'animate-pulse bg-amber-300' : 'bg-slate-500'}`} />
              Candidate {candidateStatus}
            </div>
          </div>

          {/* Coach Intervention Alert Card */}
          {coachIntervention && (
            <div className="liquid-panel mx-auto w-full max-w-2xl rounded-3xl border-violet-200/25 p-5 shadow-[0_22px_80px_rgba(124,58,237,0.18)] animate-in fade-in slide-in-from-top-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="rounded-xl border border-violet-200/25 bg-violet-300/15 p-2 text-violet-100">
                  <Zap className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-semibold uppercase tracking-[0.16em] text-white">Manager Intervention</h3>
                {coachIntervention.severity === 'critical' && (
                  <span className="ml-auto rounded-full bg-red-400/20 px-2 py-0.5 text-xs font-bold text-red-100">Critical</span>
                )}
              </div>
              <div className="space-y-2 text-sm leading-6 text-slate-300">
                <div><span className="font-semibold text-slate-100">Reason:</span> {coachIntervention.reason}</div>
                <div><span className="font-semibold text-slate-100">Feedback:</span> {coachIntervention.feedback}</div>
              </div>
            </div>
          )}

          {/* Private Interviewer Notes Toggle/Panel */}
          {allEvaluations.some(e => e.privateNotes) && (
            <div className="liquid-panel mx-auto w-full max-w-2xl rounded-3xl p-4 text-sm">
              <button 
                onClick={() => setShowPrivateNotes(!showPrivateNotes)}
                className="flex w-full items-center justify-between gap-3 text-left text-xs font-semibold uppercase tracking-[0.16em] text-slate-300 transition-colors hover:text-white"
              >
                <span className="flex items-center gap-2"><LockKeyhole className="h-4 w-4 text-cyan-100" />Private Interviewer Notes ({allEvaluations.filter(e => e.privateNotes).length})</span>
                <span>{showPrivateNotes ? 'Hide' : 'View'}</span>
              </button>
              {showPrivateNotes && (
                <div className="mt-3 max-h-48 space-y-2 overflow-y-auto border-t border-white/10 pt-3 text-xs text-slate-300">
                  {allEvaluations.filter(e => e.privateNotes).map((evalItem, idx) => (
                    <div key={idx} className="rounded-2xl border border-white/10 bg-black/20 p-3">
                      <span className="font-bold text-white">Turn {idx + 1}:</span> {evalItem.privateNotes}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Final Scorecard */}
          {interviewContext.currentPhase === 'EVALUATING_FINAL_RESULT' && (
            <div className="liquid-panel mx-auto w-full max-w-2xl rounded-3xl p-8 text-center">
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full border border-violet-200/25 bg-violet-300/15 text-violet-100 shadow-[0_0_40px_rgba(124,58,237,0.22)]">
                <BrainCircuit className="h-7 w-7 animate-pulse" />
              </div>
              <h2 className="mb-2 text-xl font-bold">Analyzing Interview...</h2>
              <p className="text-sm text-slate-400">Generating the final scorecard, notes, and recommendation.</p>
            </div>
          )}
          
          {interviewContext.currentPhase === 'FINISHED' && finalResult && (
            <div className="liquid-panel mx-auto w-full max-w-3xl rounded-3xl p-5 shadow-[0_30px_100px_rgba(0,0,0,0.36)] animate-scorecard-in md:p-7">
              <div className="mb-6 grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
                <div>
                  <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-100/70">
                    <ShieldCheck className="h-4 w-4" />
                    Interview Complete
                  </div>
                  <h2 className="text-3xl font-semibold text-white">Final Evaluation Report</h2>
                  <div className="mt-2 text-sm font-medium text-slate-400">
                    {interviewContext.role} · {interviewContext.targetCompany || 'Undecided'} · {interviewContext.difficulty}
                  </div>
                </div>
                <div className="rounded-3xl border border-white/10 bg-white/[0.055] p-5 text-center">
                  <div className={`text-4xl font-black ${finalResult.verdict === 'PASS' ? 'text-emerald-300' : 'text-red-300'}`}>
                  {finalResult.overallScore}/100
                  </div>
                  <div className="mt-1 text-sm font-bold tracking-[0.2em] text-slate-300">{finalResult.verdict}</div>
                </div>
              </div>
              
              <div className="mb-6 grid gap-4 md:grid-cols-2">
                {renderScoreBar('Technical', finalResult.categoryScores.technical)}
                {renderScoreBar('Reasoning', finalResult.categoryScores.reasoning)}
                {renderScoreBar('Communication', finalResult.categoryScores.communication)}
                {renderScoreBar('Completeness', finalResult.categoryScores.completeness)}
              </div>
              
              <div className="space-y-5 text-sm">
                <div className="rounded-2xl border border-emerald-200/15 bg-emerald-300/10 p-4">
                  <h4 className="mb-2 font-semibold text-emerald-200">Key Strengths</h4>
                  <ul className="list-disc space-y-1 pl-4 text-slate-300">
                    {finalResult.strengths.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                </div>
                <div className="rounded-2xl border border-red-200/15 bg-red-300/10 p-4">
                  <h4 className="mb-2 font-semibold text-red-200">Areas To Improve</h4>
                  <ul className="list-disc space-y-1 pl-4 text-slate-300">
                    {finalResult.weaknesses.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>

                {loopHistory.length > 0 && (
                  <div className="rounded-2xl border border-violet-200/15 bg-violet-300/10 p-4">
                    <h4 className="mb-3 font-semibold text-violet-200">Time Loop Progress</h4>
                    <div className="space-y-2 text-xs">
                      {loopHistory.map((step, idx) => (
                        <div key={idx} className="flex items-center justify-between rounded-xl bg-black/20 px-3 py-2">
                          <span className="font-medium">Loop {step.loopNumber}</span>
                          <span className="font-bold text-violet-100">{step.score}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {finalResult.compiledPrivateNotes && finalResult.compiledPrivateNotes.length > 0 && (
                  <div className="rounded-2xl border border-cyan-200/15 bg-cyan-300/10 p-4">
                    <h4 className="mb-2 font-semibold text-cyan-100">Private Interviewer Notes</h4>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
                      {finalResult.compiledPrivateNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="border-t border-white/10 pt-4">
                  <h4 className="mb-1 font-semibold text-white">Recommendation</h4>
                  <p className="leading-6 text-slate-300">{finalResult.recommendation}</p>
                </div>
              </div>
            </div>
          )}

          {/* Agent Visualizers & Live Candidate Video Grid */}
          <div
            className="grid w-full gap-4 md:grid-cols-2 lg:grid-cols-3"
            role="region"
            aria-label="AI agents and candidate status visualization"
          >
            {/* 1. HR Representative */}
            <div className={`ai-agent-card ${visualizerStateInterviewer === 'talking' ? 'is-speaking' : ''} ${interviewContext.currentPhase === 'FINISHED' ? 'opacity-50 blur-sm' : ''}`}>
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold text-white">HR Representative</div>
                  <div className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-100/65">{interviewContext.hrPersonality}</div>
                </div>
                {interviewContext.currentPhase === 'INTERVIEW_ACTIVE' && (
                  <div className="mood-chip" data-mood={interviewContext.hrMood}>◉ {interviewContext.hrMood}</div>
                )}
              </div>
              <div className="ai-orb mx-auto h-36 w-36">
                <AgentVisualizer state={visualizerStateInterviewer} size="sm" />
              </div>
              <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                <span>{visualizerStateInterviewer === 'talking' ? '● Speaking' : '○ Listening'}</span>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-slate-500">HR</span>
              </div>
            </div>
            
            {/* 2. Hiring Manager */}
            <div className={`ai-agent-card ${visualizerStateCoach === 'talking' || coachIntervention ? 'is-speaking is-intervening' : ''} ${interviewContext.currentPhase === 'FINISHED' ? 'opacity-50 blur-sm' : ''}`}>
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-semibold text-white">Hiring Manager</div>
                  <div className="text-xs font-semibold uppercase tracking-[0.16em] text-violet-100/65">{interviewContext.managerPersonality}</div>
                </div>
                {interviewContext.currentPhase === 'INTERVIEW_ACTIVE' && (
                  <div className="mood-chip" data-mood={interviewContext.managerMood}>◉ {interviewContext.managerMood}</div>
                )}
              </div>
              <div className="ai-orb mx-auto h-36 w-36">
                <AgentVisualizer state={visualizerStateCoach} size="sm" />
              </div>
              <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                <span>{visualizerStateCoach === 'talking' ? '● Intervening' : '○ Observing'}</span>
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-slate-500">MGR</span>
              </div>
            </div>

            {/* 3. Candidate Live Laptop Webcam Feed */}
            <CandidateVideoCard
              candidateName="Candidate (You)"
              isSpeaking={candidateStatus === 'Your Turn' || isSubmitting}
              className={`md:col-span-2 lg:col-span-1 ${interviewContext.currentPhase === 'FINISHED' ? 'opacity-50 blur-sm' : ''}`}
            />
            
            {remoteUsers.map((user) => (
              <div key={user.uid} className="hidden">
                <RemoteUser user={user} playAudio={true} playVideo={false} />
              </div>
            ))}
          </div>
        </div>
      }
      controls={
        <div className="flex w-full flex-col items-center gap-3">
          {/* Candidate Voice / Text Response Bar */}
          {candidateCanSpeak && interviewContext.currentPhase !== 'FINISHED' && (
            <div className="flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-white/10 bg-slate-900/80 p-2 shadow-2xl backdrop-blur-xl">
              <input
                type="text"
                value={candidateInputText}
                onChange={(e) => setCandidateInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleCandidateAnswer(candidateInputText);
                  }
                }}
                placeholder={
                  candidateStatus === 'Listening'
                    ? 'Interviewer is speaking... (You can type or speak)'
                    : 'Speak with your mic or type your answer and press Enter...'
                }
                disabled={isSubmitting}
                className="h-10 flex-1 rounded-xl bg-white/[0.06] px-4 text-sm text-white placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-300"
              />
              <button
                onClick={() => handleCandidateAnswer(candidateInputText)}
                disabled={!candidateInputText.trim() || isSubmitting}
                className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-cyan-400 px-4 text-xs font-semibold text-slate-950 transition-all hover:bg-cyan-300 disabled:opacity-40 disabled:hover:bg-cyan-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Send
              </button>
            </div>
          )}
          {interviewContext.currentPhase === 'INTERVIEW_ACTIVE' && (
            <div className="rounded-full border border-white/10 bg-white/[0.055] px-3 py-1 text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
              Question {Math.min(questionCount + 1, MAX_QUESTIONS)} of {MAX_QUESTIONS}
            </div>
          )}
          <div
            className="liquid-panel mx-auto flex w-full max-w-fit flex-wrap items-center justify-center gap-3 rounded-[2rem] px-4 py-3"
            role="group"
            aria-label="Audio controls"
          >
            <div className="conversation-mic-host relative mr-1 flex flex-col items-center justify-center">
              <MicButtonWithVisualizer
                isEnabled={isEnabled}
                setIsEnabled={setIsEnabled}
                track={localMicrophoneTrack}
                onToggle={handleMicToggle}
                className={`overflow-visible shadow-[0_0_36px_rgba(34,211,238,0.2)] ${['OPENING', 'AI_DISCUSSION', 'COMPANY_RECEIVED', 'COMPANY_CONTEXT', 'INTERVIEW_READY'].includes(interviewContext.currentPhase) ? 'opacity-50 pointer-events-none' : ''}`}
                aria-label={isEnabled ? 'Mute microphone' : 'Unmute microphone'}
                enabledColor="hsl(var(--primary))"
                disabledColor="hsl(var(--destructive))"
              />
              {['OPENING', 'AI_DISCUSSION'].includes(interviewContext.currentPhase) && (
                <div className="absolute -bottom-9 whitespace-nowrap rounded-full border border-white/10 bg-black/50 px-3 py-1 text-[10px] font-medium text-slate-300 backdrop-blur-md">
                  Interviewers are discussing...
                </div>
              )}
            </div>
            <div className="hidden h-8 w-px bg-white/10 sm:block" />
            <div className="flex min-w-24 flex-col">
              <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">Mic State</span>
              <span className={`text-sm font-semibold ${candidateCanSpeak && isEnabled ? 'text-amber-100' : 'text-slate-300'}`}>
                {isEnabled ? candidateStatus : 'Muted'}
              </span>
            </div>
            {interviewContext.currentPhase === 'INTERVIEW_ACTIVE' && (
              <button 
                onClick={async () => {
                  if (!agoraData.agentIds || agoraData.agentIds.length === 0) return;
                  if (loopCount >= 3) return;

                  const nextLoop = loopCount + 1;
                  setLoopCount(nextLoop);

                  const lastEval = allEvaluations[allEvaluations.length - 1];
                  const lastScore = lastEval ? Math.round((lastEval.score.technical + lastEval.score.reasoning + lastEval.score.completeness) / 3 * 10) : 50;
                  const lastMistake = lastEval?.weaknesses[0] || lastEval?.reason || 'Clarification needed';

                  setLoopHistory(prev => [...prev, {
                    loopNumber: nextLoop,
                    score: lastScore,
                    feedback: lastEval?.feedback,
                    mistakeFixed: lastMistake
                  }]);

                  await fetch('/api/agent-command', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'RETRY_QUESTION',
                      activeAgentId: agoraData.agentIds[0], // interviewer
                      loopNumber: nextLoop,
                      previousMistake: lastMistake
                    } as AgentCommandRequest),
                  });
                }}
                disabled={loopCount >= 3}
                className={`flex min-h-10 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition-all ${loopCount >= 3 ? 'cursor-not-allowed border-white/10 bg-white/[0.045] text-slate-500' : 'border-violet-200/25 bg-violet-300/15 text-violet-50 shadow-[0_0_30px_rgba(124,58,237,0.16)] hover:bg-violet-300/22'}`}
                title="Rewind time to retry the last question with reframed interviewer guidance (max 3 loops)"
              >
                <Rewind className="h-4 w-4" />
                {loopCount >= 3 ? 'Time Loop Maxed' : `Rewind Time (${loopCount}/3)`}
              </button>
            )}
            <button 
              onClick={handleEndConversation}
              className={`flex min-h-10 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition-all ${interviewContext.currentPhase === 'FINISHED' || interviewContext.currentPhase === 'EVALUATING_FINAL_RESULT' ? 'border-cyan-200/30 bg-cyan-300 text-slate-950 hover:bg-white' : 'border-red-200/25 bg-red-400/15 text-red-100 hover:bg-red-400/22'}`}
            >
              <Mic2 className="h-4 w-4" />
              {(interviewContext.currentPhase === 'FINISHED' || interviewContext.currentPhase === 'EVALUATING_FINAL_RESULT') ? 'Start New Interview' : 'End Interview'}
            </button>
          </div>
        </div>
      }
      onEndConversation={handleEndConversation}
    />
  );
}
