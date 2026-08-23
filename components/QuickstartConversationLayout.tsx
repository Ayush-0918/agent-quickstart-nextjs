'use client';

import type { ReactNode } from 'react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';

type QuickstartConversationLayoutProps = {
  statusPanel: ReactNode;
  pipelineMetrics: ReactNode;
  transcriptPanel: ReactNode;
  visualizer: ReactNode;
  controls: ReactNode;
  onEndConversation: () => void;
};

export function QuickstartConversationLayout({
  statusPanel,
  pipelineMetrics,
  transcriptPanel,
  visualizer,
  controls,
  onEndConversation,
}: QuickstartConversationLayoutProps) {
  return (
    <div className="interview-shell relative flex min-h-0 flex-1 flex-col overflow-hidden text-left">
      <div className="arena-ambient" aria-hidden="true" />
      <header className="relative z-20 m-3 flex shrink-0 flex-col gap-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.055] px-4 py-4 shadow-[0_18px_70px_rgba(0,0,0,0.36)] backdrop-blur-2xl md:m-5 md:h-[76px] md:flex-row md:items-center md:justify-between md:px-5 md:py-0">
        {/* Prism top-edge highlight */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent" />
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-cyan-300/25 bg-cyan-300/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_0_34px_rgba(34,211,238,0.18)]">
            <Image
              src="/agora-logo-mark.svg"
              alt="Agora"
              width={30}
              height={30}
              className="h-7 w-7 object-contain"
            />
          </div>
          <div className="flex min-w-0 flex-col justify-center gap-1">
            <span className="truncate text-base font-semibold leading-none text-white md:text-lg">
              Agora Conversational AI
            </span>
            {pipelineMetrics}
          </div>
        </div>

        <div className="flex items-center gap-2 md:pr-1">
          {statusPanel}
          <Button
            variant="destructive"
            size="sm"
            className="h-9 rounded-full border border-red-300/30 bg-red-500/15 px-5 text-xs font-semibold uppercase tracking-[0.14em] text-red-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-all hover:border-red-300/50 hover:bg-red-500/25 hover:text-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/40"
            onClick={onEndConversation}
            aria-label="End conversation with AI agent"
            title="End conversation"
          >
            End Conversation
          </Button>
        </div>
      </header>

      <div className="relative z-10 flex min-h-0 w-full flex-1 flex-col gap-4 px-3 pb-3 pt-0 md:px-5 md:pb-5 lg:flex-row">
        <aside className="order-2 h-72 min-h-0 w-full shrink-0 lg:order-1 lg:h-full lg:w-[27rem] xl:w-[30rem]">
          {transcriptPanel}
        </aside>

        <main className="order-1 flex min-h-0 flex-1 flex-col lg:order-2">
          <div className="flex min-h-0 flex-1 flex-col rounded-3xl border border-white/[0.08] bg-black/25 px-3 pb-3 pt-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),inset_0_0_0_1px_rgba(255,255,255,0.03),0_28px_90px_rgba(0,0,0,0.28)] backdrop-blur-2xl md:px-5 md:pb-5">
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
              {visualizer}
            </div>
            <div className="shrink-0 border-t border-white/[0.07] pt-4">{controls}</div>
          </div>
        </main>
      </div>
    </div>
  );
}
