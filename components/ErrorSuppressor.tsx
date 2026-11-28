'use client';

import { useEffect } from 'react';

/**
 * Global Error Suppressor for Agora SDK & Unactivated Vendor Notices.
 * Prevents Next.js development error overlay from popping up on known
 * unactivated Agora project status / edge gateway / RTM -10003 notices.
 */
if (typeof window !== 'undefined') {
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
      console.warn('[Agora Resilient Notice]', msg);
      return;
    }
    origError(...args);
  };

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = String(reason?.message || reason || '');
    if (
      msg.includes('CAN_NOT_GET_GATEWAY_SERVER') ||
      msg.includes('no active status') ||
      msg.includes('APP_ID_NO_ACTIVATED') ||
      msg.includes('AgoraRTCError') ||
      msg.includes('Error Code -10003') ||
      msg.includes('-10003') ||
      msg.includes('Agora')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      console.warn('[Filtered Unhandled Rejection]', msg);
    }
  });

  window.addEventListener('error', (event) => {
    const msg = String(event.message || '');
    if (
      msg.includes('CAN_NOT_GET_GATEWAY_SERVER') ||
      msg.includes('no active status') ||
      msg.includes('APP_ID_NO_ACTIVATED') ||
      msg.includes('AgoraRTCError') ||
      msg.includes('-10003')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      console.warn('[Filtered Window Error]', msg);
    }
  });
}

export default function ErrorSuppressor() {
  useEffect(() => {
    // Also try setting AgoraRTC log level if already loaded or on mount
    import('agora-rtc-sdk-ng')
      .then((pkg) => {
        const AgoraRTC = pkg.default || pkg;
        if (typeof AgoraRTC?.setLogLevel === 'function') {
          AgoraRTC.setLogLevel(4); // 4 = NONE (completely silences internal Agora logger)
        }
      })
      .catch(() => {});
  }, []);

  return null;
}

