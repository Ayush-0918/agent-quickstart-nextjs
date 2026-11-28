'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Camera, CameraOff, Video, VideoOff, User, Sparkles } from 'lucide-react';

interface CandidateVideoCardProps {
  candidateName?: string;
  isSpeaking?: boolean;
  className?: string;
}

export function CandidateVideoCard({
  candidateName = 'Candidate (You)',
  isSpeaking = false,
  className = '',
}: CandidateVideoCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [isCameraActive, setIsCameraActive] = useState<boolean>(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [hasPermission, setHasPermission] = useState<boolean>(true);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        setCameraError('Camera API is not supported in this browser environment.');
        setIsCameraActive(false);
        setHasPermission(false);
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, min: 640 },
          height: { ideal: 720, min: 480 },
          facingMode: 'user',
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play().catch(() => {});
        };
      }
      setIsCameraActive(true);
      setHasPermission(true);
    } catch (err: any) {
      console.warn('Camera access notice:', err);
      setCameraError(err.name === 'NotAllowedError' ? 'Camera permission was denied. Please allow camera access in browser settings.' : 'Unable to access camera.');
      setIsCameraActive(false);
      setHasPermission(false);
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  }, []);

  const toggleCamera = useCallback(() => {
    if (isCameraActive) {
      stopCamera();
    } else {
      startCamera();
    }
  }, [isCameraActive, startCamera, stopCamera]);

  useEffect(() => {
    startCamera();
    return () => {
      stopCamera();
    };
  }, [startCamera, stopCamera]);

  return (
    <div
      className={`ai-agent-card relative flex flex-col justify-between overflow-hidden rounded-3xl border border-white/10 bg-slate-900/60 p-4 backdrop-blur-xl transition-all duration-300 shadow-2xl ${
        isSpeaking ? 'ring-2 ring-emerald-400/80 shadow-[0_0_35px_rgba(52,211,153,0.35)]' : ''
      } ${className}`}
    >
      {/* Top Header */}
      <div className="z-10 mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-emerald-400">
            <span className="relative flex h-2.5 w-2.5">
              {isCameraActive && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
              )}
              <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${isCameraActive ? 'bg-emerald-500' : 'bg-slate-500'}`}></span>
            </span>
            <span>{isCameraActive ? 'Live Video' : 'Video Off'}</span>
          </div>
          <span className="rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-slate-300">
            HD 720p
          </span>
        </div>

        {/* Camera Toggle Button */}
        <button
          onClick={toggleCamera}
          className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition-all ${
            isCameraActive
              ? 'border-white/15 bg-white/[0.08] text-slate-200 hover:bg-white/15'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
          }`}
          title={isCameraActive ? 'Turn off camera' : 'Turn on camera'}
        >
          {isCameraActive ? (
            <>
              <Video className="h-3.5 w-3.5 text-emerald-400" />
              <span>Camera On</span>
            </>
          ) : (
            <>
              <VideoOff className="h-3.5 w-3.5 text-slate-400" />
              <span>Turn On</span>
            </>
          )}
        </button>
      </div>

      {/* Main Video Viewport */}
      <div className="relative mx-auto flex h-48 w-full items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/40 shadow-inner sm:h-52">
        {/* Live Video Element */}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover transform scale-x-[-1] transition-opacity duration-300 ${
            isCameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none absolute'
          }`}
        />

        {/* Subtle Face Alignment Corner Guides when Camera is Active */}
        {isCameraActive && (
          <div className="pointer-events-none absolute inset-3 flex flex-col justify-between opacity-40">
            <div className="flex justify-between">
              <span className="h-3 w-3 border-l-2 border-t-2 border-white/60"></span>
              <span className="h-3 w-3 border-r-2 border-t-2 border-white/60"></span>
            </div>
            <div className="flex justify-between">
              <span className="h-3 w-3 border-b-2 border-l-2 border-white/60"></span>
              <span className="h-3 w-3 border-b-2 border-r-2 border-white/60"></span>
            </div>
          </div>
        )}

        {/* Fallback View when Camera is Inactive / Denied */}
        {!isCameraActive && (
          <div className="flex flex-col items-center justify-center p-4 text-center">
            <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-400">
              <User className="h-7 w-7" />
            </div>
            <p className="text-xs font-semibold text-slate-300">Camera is paused</p>
            {cameraError ? (
              <p className="mt-1 max-w-xs text-[11px] text-amber-300/80">{cameraError}</p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-400">
                Turn on your camera to allow the interviewers to see you.
              </p>
            )}
            <button
              onClick={startCamera}
              className="mt-3 flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg shadow-cyan-500/20 hover:opacity-90 transition-opacity"
            >
              <Camera className="h-3.5 w-3.5" />
              Enable Camera
            </button>
          </div>
        )}

        {/* Speaking Overlay Wave */}
        {isSpeaking && isCameraActive && (
          <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1 rounded-lg bg-black/60 px-2 py-1 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
            <span className="text-[10px] font-semibold text-emerald-300">You are speaking</span>
          </div>
        )}
      </div>

      {/* Footer Info */}
      <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-white">{candidateName}</span>
          <span className="rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
            Interviewee
          </span>
        </div>
        <span className="text-[11px] text-slate-400">
          {isSpeaking ? '🎤 Active Audio' : '👀 In Frame'}
        </span>
      </div>
    </div>
  );
}
