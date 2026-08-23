'use client';

import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

type QuickstartPreCallCardProps = {
  isLoading: boolean;
  error: string | null;
  onStartConversation: () => void;
};

export function QuickstartPreCallCard({
  isLoading,
  error,
  onStartConversation,
}: QuickstartPreCallCardProps) {
  return (
    <div className="liquid-panel relative mx-auto flex w-[min(92vw,28rem)] animate-fade-up flex-col items-center overflow-hidden rounded-3xl border border-white/12 px-7 py-8 text-center shadow-[0_28px_90px_rgba(0,0,0,0.42)] sm:px-10 sm:py-10">
      <div className="absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent" />
      <div className="relative mb-7 flex h-20 w-20 items-center justify-center rounded-full border border-cyan-200/25 bg-cyan-200/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.36),0_0_58px_rgba(34,211,238,0.22)]">
        <div className="absolute inset-2 rounded-full border border-violet-200/20" />
        <div className="h-9 w-9 rounded-full bg-[radial-gradient(circle_at_35%_25%,rgba(255,255,255,0.95),rgba(103,232,249,0.7)_28%,rgba(124,58,237,0.38)_62%,rgba(15,23,42,0.2))] shadow-[0_0_34px_rgba(34,211,238,0.38)]" />
      </div>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.26em] text-cyan-100/70">
        Agora Conversational AI
      </p>
      <h1 className="max-w-sm text-[2rem] font-semibold leading-[1.05] text-white sm:text-[2.35rem]">
        Enter the live voice arena
      </h1>
      <p className="mt-4 max-w-[22rem] text-sm font-medium leading-6 text-slate-300">
        Premium real-time agents, spatial transcript, and a focused interview
        room built on Agora&apos;s voice engine.
      </p>

      <Button
        onClick={onStartConversation}
        disabled={isLoading}
        className="mt-10 h-12 w-full rounded-2xl border border-cyan-200/35 bg-cyan-300 text-sm font-semibold text-slate-950 shadow-[0_0_40px_rgba(34,211,238,0.22),inset_0_1px_0_rgba(255,255,255,0.55)] transition-all hover:border-white hover:bg-white hover:shadow-[0_0_52px_rgba(255,255,255,0.24)] disabled:hover:border-cyan-200/35 disabled:hover:bg-cyan-300"
        aria-label={
          isLoading
            ? 'Starting conversation with AI agent'
            : 'Start conversation with AI agent'
        }
      >
        {isLoading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Starting...
          </>
        ) : (
          'Start Conversation'
        )}
      </Button>
      {error && <p className="mt-4 text-xs font-medium text-red-200">{error}</p>}
    </div>
  );
}
