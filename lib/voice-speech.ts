/**
 * Voice Speech Engine for AI Interview Arena & Debate / Roundtable
 * Provides high quality speech synthesis (TTS) and speech recognition (STT)
 * directly in the browser so the candidate hears natural voices from all
 * AI personas: HR, Manager, Challenger, Analyst, Judge, Pro, and Contra.
 */

export type AgentVoiceRole =
  | 'HR'
  | 'MANAGER'
  | 'CHALLENGER'
  | 'ANALYST'
  | 'JUDGE'
  | 'PRO'
  | 'CONTRA';

let synth: SpeechSynthesis | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  synth = window.speechSynthesis;

  const loadVoices = () => {
    try {
      cachedVoices = synth?.getVoices() || [];
    } catch {}
  };

  loadVoices();
  if (typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }
}

export function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!synth) return [];
  if (cachedVoices.length > 0) return cachedVoices;
  try {
    cachedVoices = synth.getVoices() || [];
  } catch {}
  return cachedVoices;
}

/**
 * Prime and unlock browser audio upon user click/interaction
 */
export function unlockSpeechSynthesis(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.resume();
    // Warm up voices
    cachedVoices = window.speechSynthesis.getVoices();
  } catch {}
}

let activeUtteranceTimeout: NodeJS.Timeout | null = null;

export function speakAgentVoice({
  text,
  agentRole,
  onStart,
  onEnd,
}: {
  text: string;
  agentRole: AgentVoiceRole;
  onStart?: () => void;
  onEnd?: () => void;
}): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !synth || !text) {
    onStart?.();
    const fallbackTimer = setTimeout(() => onEnd?.(), 1200);
    return () => clearTimeout(fallbackTimer);
  }

  // Clear previous pending speak timers
  if (activeUtteranceTimeout) {
    clearTimeout(activeUtteranceTimeout);
    activeUtteranceTimeout = null;
  }

  // Cancel any ongoing speech and ensure synthesis is unpaused
  try {
    synth.cancel();
    if (synth.paused) {
      synth.resume();
    }
  } catch {}

  // Strip system tags like [SYSTEM: ...] or [MODERATOR: ...] from spoken text
  const cleanText = text
    .replace(/\[SYSTEM:[^\]]*\]/gi, '')
    .replace(/\[MODERATOR:[^\]]*\]/gi, '')
    .replace(/[\*\#\_\[\]]/g, '')
    .trim();

  if (!cleanText) {
    onEnd?.();
    return () => {};
  }

  const voices = getAvailableVoices();
  const utterance = new SpeechSynthesisUtterance(cleanText);

  // Check if text has Devanagari (Hindi) characters
  const isHindiText = /[\u0900-\u097F]/.test(cleanText);

  if (isHindiText) {
    const hindiVoice = voices.find((v) => v.lang.startsWith('hi') || v.lang.includes('IN'));
    if (hindiVoice) utterance.voice = hindiVoice;
    utterance.lang = 'hi-IN';
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
  } else {
    // English role selection with clear persona distinction
    if (agentRole === 'HR') {
      // Warm, professional female voice
      const femaleVoice =
        voices.find(
          (v) =>
            (v.name.includes('Female') ||
              v.name.includes('Samantha') ||
              v.name.includes('Victoria') ||
              v.name.includes('Karen') ||
              v.name.includes('Google UK English Female') ||
              v.name.includes('Zira') ||
              v.name.includes('Sangeeta') ||
              v.name.includes('Veena')) &&
            (v.lang.startsWith('en') || v.lang.startsWith('hi')),
        ) || voices.find((v) => v.lang.startsWith('en'));

      if (femaleVoice) utterance.voice = femaleVoice;
      utterance.pitch = 1.05;
      utterance.rate = 1.0;
    } else if (agentRole === 'CHALLENGER' || agentRole === 'PRO') {
      // Agent A (PRO / CHALLENGER): Energetic, confident, crisp voice
      const proVoice =
        voices.find(
          (v) =>
            (v.name.includes('Samantha') ||
              v.name.includes('Karen') ||
              v.name.includes('Google US English') ||
              v.name.includes('Alex') ||
              v.name.includes('Victoria')) &&
            v.lang.startsWith('en'),
        ) || voices.find((v) => v.lang.startsWith('en'));

      if (proVoice) utterance.voice = proVoice;
      utterance.pitch = 1.08;
      utterance.rate = 1.04;
    } else if (agentRole === 'ANALYST' || agentRole === 'CONTRA') {
      // Agent B (CONTRA / ANALYST): Deep, methodical, analytical voice
      const analystVoice =
        voices.find(
          (v) =>
            (v.name.includes('David') ||
              v.name.includes('Daniel') ||
              v.name.includes('Google UK English Male') ||
              v.name.includes('Arthur') ||
              v.name.includes('Male')) &&
            v.lang.startsWith('en'),
        ) ||
        voices.find(
          (v) =>
            v.name !== utterance.voice?.name &&
            v.lang.startsWith('en'),
        ) ||
        voices.find((v) => v.lang.startsWith('en'));

      if (analystVoice) utterance.voice = analystVoice;
      utterance.pitch = 0.88;
      utterance.rate = 0.98;
    } else if (agentRole === 'JUDGE') {
      // Authoritative, formal, resonant verdict voice
      const judgeVoice =
        voices.find(
          (v) =>
            (v.name.includes('David') ||
              v.name.includes('Arthur') ||
              v.name.includes('Google UK English Male')) &&
            v.lang.startsWith('en'),
        ) || voices.find((v) => v.lang.startsWith('en'));

      if (judgeVoice) utterance.voice = judgeVoice;
      utterance.pitch = 0.85;
      utterance.rate = 0.94;
    } else {
      // Manager Persona: Deeper, authoritative technical voice
      const maleVoice =
        voices.find(
          (v) =>
            (v.name.includes('Male') ||
              v.name.includes('Daniel') ||
              v.name.includes('David') ||
              v.name.includes('Google UK English Male') ||
              v.name.includes('Alex') ||
              v.name.includes('Arthur')) &&
            v.lang.startsWith('en'),
        ) || voices.find((v) => v.lang.startsWith('en'));

      if (maleVoice) utterance.voice = maleVoice;
      utterance.pitch = 0.92;
      utterance.rate = 0.98;
    }
  }

  utterance.volume = 1.0;

  let hasEnded = false;
  const safeEnd = () => {
    if (hasEnded) return;
    hasEnded = true;
    onEnd?.();
  };

  utterance.onstart = () => {
    onStart?.();
  };

  utterance.onend = () => {
    safeEnd();
  };

  utterance.onerror = (e) => {
    // If error is just 'interrupted' or 'canceled', don't treat as fatal error
    if (e.error === 'interrupted' || e.error === 'canceled') {
      console.log('[Voice Engine] Speech turn transition:', e.error);
    } else {
      console.warn('[Voice Engine] Speech synthesis notice:', e.error || e);
    }
    safeEnd();
  };

  // Chromium bug workaround: dispatch speech with a 50ms buffer after cancel
  activeUtteranceTimeout = setTimeout(() => {
    try {
      if (synth) {
        if (synth.paused) synth.resume();
        synth.speak(utterance);
      } else {
        safeEnd();
      }
    } catch (err) {
      console.warn('[Voice Engine] Speak invoke notice:', err);
      safeEnd();
    }
  }, 50);

  return () => {
    try {
      if (activeUtteranceTimeout) clearTimeout(activeUtteranceTimeout);
      synth?.cancel();
    } catch {}
  };
}

export function stopAllSpeech() {
  if (synth) {
    try {
      if (activeUtteranceTimeout) clearTimeout(activeUtteranceTimeout);
      synth.cancel();
      if (synth.paused) synth.resume();
    } catch {}
  }
}

export function createSpeechRecognizer({
  onTranscript,
  onError,
}: {
  onTranscript: (text: string, isFinal: boolean) => void;
  onError?: (err: any) => void;
}) {
  if (typeof window === 'undefined') return null;
  const SpeechRecognition =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SpeechRecognition) return null;

  try {
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event: any) => {
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript;
        } else {
          interim += event.results[i][0].transcript;
        }
      }
      if (final) {
        onTranscript(final.trim(), true);
      } else if (interim) {
        onTranscript(interim.trim(), false);
      }
    };

    recognition.onerror = (e: any) => {
      onError?.(e);
    };

    return recognition;
  } catch (err) {
    console.warn('[Voice Engine] SpeechRecognition notice:', err);
    return null;
  }
}
