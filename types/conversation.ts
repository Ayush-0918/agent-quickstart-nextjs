import type { RTMClient } from 'agora-rtm';

export interface AgoraTokenData {
  token: string;
  uid: string;
  channel: string;
  agentId?: string; // Kept for backwards compatibility if needed
  agentIds?: string[];
  topic?: string;
  difficulty?: string;
  personality?: string;
  hrPersonality?: string;
  managerPersonality?: string;
}

export interface ClientStartRequest {
  requester_id: string;
  channel_name: string;
  agent_uid?: string;
  agent_type?: 'PRO' | 'CONTRA' | 'JUDGE' | 'INTERVIEWER' | 'COACH' | 'CHALLENGER' | 'ANALYST';
  topic?: string;
  difficulty?: string;
  personality?: string;
  hrPersonality?: string;
  managerPersonality?: string;
  verdict?: string;
  remote_uids?: string[];
}

export type AgentMood = 
  | 'CALM' 
  | 'CURIOUS' 
  | 'IMPRESSED' 
  | 'SKEPTICAL' 
  | 'CONFUSED' 
  | 'PRESSURING' 
  | 'FRUSTRATED' 
  | 'ENCOURAGING';

export interface StopConversationRequest {
  agent_id: string;
}

export interface AgentResponse {
  agent_id: string;
  create_ts: number;
  state: string;
}

export interface AgoraRenewalTokens {
  rtcToken: string;
  rtmToken: string;
}

export interface ConversationComponentProps {
  agoraData: AgoraTokenData;
  rtmClient: RTMClient;
  onTokenWillExpire: (uid: string) => Promise<AgoraRenewalTokens>;
  onEndConversation: () => void;
  appMode?: 'DEBATE' | 'ROUNDTABLE';
}

export interface EvaluateInterruptionRequest {
  topic: string;
  speakingAgent: 'PRO' | 'CONTRA';
  partialTranscript: string;
}

export interface EvaluateInterruptionResponse {
  shouldInterrupt: boolean;
  reason?: string;
  injectText?: string;
}

export interface AgentCommandRequest {
  action: 'INTERRUPT_AND_SPEAK' | 'MODERATOR_COMMAND' | 'RETRY_QUESTION' | 'CHAT_AND_REPLY';
  activeAgentId?: string;
  listeningAgentId?: string;
  text?: string;
  loopNumber?: number;
  previousMistake?: string;
}

export interface AgentScore {
  Logic: number;
  Evidence: number;
  Relevance: number;
  Counterarguments: number;
  Clarity: number;
  Persuasiveness: number;
}

export interface EvaluateJudgeRequest {
  topic: string;
  transcript: string;
}

export interface EvaluateJudgeResponse {
  proScore: AgentScore;
  contraScore: AgentScore;
  winner: 'PRO' | 'CONTRA' | 'TIE';
  spoken_verdict: string;
}

export interface EvaluateInterviewRequest {
  topic: string;
  difficulty: string;
  transcript: string; // The full history
  latestAnswer: string; // The candidate's last answer to evaluate
}

export interface EvaluateInterviewScore {
  technical: number;
  completeness: number;
  reasoning: number;
  communication: number;
  relevance: number;
}

export interface EvaluateInterviewResponse {
  score: EvaluateInterviewScore;
  shouldIntervene: boolean; // Retained for fallback UI coach logic, but now action is preferred
  action?: 'CONTINUE' | 'FOLLOW_UP' | 'INTERRUPT' | 'CHALLENGE';
  mood?: AgentMood;
  confidence?: number;
  reason?: string;
  severity?: 'low' | 'medium' | 'high' | 'critical';
  feedback?: string;
  strengths: string[];
  weaknesses: string[];
  followUpDirection?: string;
  interventionText?: string;
  privateNotes?: string;
}

export interface TimeLoopStep {
  loopNumber: number;
  score: number;
  feedback?: string;
  mistakeFixed?: string;
}

export interface EvaluateFinalResultRequest {
  topic: string;
  difficulty: string;
  transcript: string;
  evaluations: EvaluateInterviewResponse[];
  company?: string | null;
  loopHistory?: TimeLoopStep[];
}

export interface EvaluateFinalResultResponse {
  overallScore: number;
  categoryScores: EvaluateInterviewScore;
  verdict: 'PASS' | 'FAIL';
  strengths: string[];
  weaknesses: string[];
  recommendation: string;
  timeLoopProgress?: TimeLoopStep[];
  compiledPrivateNotes?: string[];
}

export interface InterviewDirectorRequest {
  currentPhase: 'OPENING' | 'AI_DISCUSSION' | 'USER_INVITED' | 'WAITING_FOR_COMPANY' | 'COMPANY_RECEIVED' | 'COMPANY_CONTEXT' | 'INTERVIEW_READY' | 'INTERVIEW_ACTIVE';
  transcript: string;
  role: string;
  targetCompany?: string | null;
  latestUserSpeech?: string;
}

export interface InterviewDirectorResponse {
  nextPhase: 'OPENING' | 'AI_DISCUSSION' | 'USER_INVITED' | 'WAITING_FOR_COMPANY' | 'COMPANY_RECEIVED' | 'COMPANY_CONTEXT' | 'INTERVIEW_READY' | 'INTERVIEW_ACTIVE';
  action?: 'INVITE_USER' | 'COMPANY_REACTION' | 'CONTINUE_AI_CONVERSATION' | 'NONE';
  text?: string;
  company?: string | null;
  companyDetected?: boolean;
  agentId?: string;
}
