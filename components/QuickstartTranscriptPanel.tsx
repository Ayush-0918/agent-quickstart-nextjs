'use client';

import { useEffect, useMemo, useRef } from 'react';

type TranscriptMessage = {
  turn_id?: string | number;
  uid: number;
  text?: string;
  createdAt?: number;
  status?: any;
};

type QuickstartTranscriptPanelProps = {
  messageList: TranscriptMessage[];
  currentInProgressMessage: TranscriptMessage | null;
};

function formatMessageTime(createdAt?: number) {
  if (!createdAt) return null;
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(createdAt));
}

export function QuickstartTranscriptPanel({
  messageList,
  currentInProgressMessage,
}: QuickstartTranscriptPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = useMemo(
    () =>
      currentInProgressMessage
        ? [...messageList, currentInProgressMessage]
        : messageList,
    [currentInProgressMessage, messageList],
  );

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [messages]);

  return (
    <section
      className="liquid-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-3xl"
      aria-label="Transcription panel"
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-white/10 px-5">
        <div>
          <h2 className="text-sm font-semibold text-white">Live Transcript</h2>
          <p className="text-xs text-slate-500">Voice turns — real-time</p>
        </div>
        <span className="flex items-center gap-1.5 rounded-full border border-cyan-200/15 bg-cyan-200/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-cyan-100/80">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
          Live
        </span>
      </div>

      <div
        ref={scrollRef}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/10 bg-white/[0.04]">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-slate-500"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            </div>
            <p className="max-w-[16rem] text-sm leading-6 text-slate-500">Transcript will appear here once the conversation begins.</p>
          </div>
        ) : (
          messages.map((message, index) => {
            const uidStr = String(message.uid);
            const isAgentA = uidStr === '1001';
            const isAgentB = uidStr === '1002';
            const isInterviewer = uidStr === '2001';
            const isCoach = uidStr === '2002';
            const isAgent = isAgentA || isAgentB || isInterviewer || isCoach;
            
            let label = 'You';
            if (isAgentA) label = 'Agent A (CHALLENGER)';
            if (isAgentB) label = 'Agent B (ANALYST)';
            if (isInterviewer) label = 'HR';
            if (isCoach) label = 'Manager';
            
            const text = message.text?.trim();
            const time = formatMessageTime(message.createdAt);

            let bubbleColor = 'border-amber-200/25 bg-amber-100/90 text-slate-950 shadow-[0_10px_34px_rgba(251,191,36,0.12)]';
            if (isAgentA) bubbleColor = 'border-blue-300/20 bg-blue-400/10 text-blue-50 shadow-[0_12px_36px_rgba(37,99,235,0.14)]';
            if (isAgentB) bubbleColor = 'border-red-300/20 bg-red-400/10 text-red-50 shadow-[0_12px_36px_rgba(220,38,38,0.12)]';
            if (isInterviewer) bubbleColor = 'border-cyan-200/20 bg-cyan-300/10 text-cyan-50 shadow-[0_12px_36px_rgba(34,211,238,0.12)]';
            if (isCoach) bubbleColor = 'border-violet-200/20 bg-violet-300/10 text-violet-50 shadow-[0_12px_36px_rgba(124,58,237,0.14)]';

            return (
              <article
                key={`${message.turn_id ?? message.uid}-${index}`}
                className={`flex flex-col ${isAgent ? 'items-start' : 'items-end'} animate-fade-up`}
              >
                <div className="mb-1.5 flex items-center gap-2 px-1">
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                      isAgentA ? 'bg-blue-400' :
                      isAgentB ? 'bg-red-400' :
                      isInterviewer ? 'bg-cyan-400' :
                      isCoach ? 'bg-violet-400' :
                      'bg-amber-400'
                    }`}
                  />
                  <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{label}</span>
                  {time && <span className="font-normal normal-case tracking-normal text-slate-500 text-[10px]">{time}</span>}
                </div>
                <div
                  className={`max-w-full whitespace-pre-wrap rounded-2xl border px-4 py-3 text-sm leading-6 backdrop-blur-xl ${bubbleColor}`}
                >
                  {text || '...'}
                  {message.status === 'interrupted' && <span className="ml-2 font-bold text-amber-300">Interrupted</span>}
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
