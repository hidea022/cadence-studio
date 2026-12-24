import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  FileText,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
} from "lucide-react";
import type { CaptionCue, GeneratedTake } from "../types/narration";
import {
  buildSrtString,
  formatBytes,
  formatTimecode,
} from "../utils/captions";

interface WaveformPlayerProps {
  activeTake: GeneratedTake | null;
  isGenerating: boolean;
  generationStatus?: string | null;
  canGenerate?: boolean;
  generateLabel?: string;
  onGenerate: () => void;
  previewSentences: string[];
  previewCues?: CaptionCue[];
  autoPlaySignal: number;
}

const SPEED_OPTIONS = [1, 1.1, 1.25] as const;

export function WaveformPlayer({
  activeTake,
  isGenerating,
  generationStatus,
  canGenerate = true,
  generateLabel = "Generate MP3 Narration",
  onGenerate,
  previewSentences,
  previewCues,
  autoPlaySignal,
}: WaveformPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isLooping, setIsLooping] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const effectiveDuration =
    audioDuration > 0 ? audioDuration : activeTake?.durationSeconds ?? 0;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
  }, [playbackRate, activeTake?.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.loop = isLooping;
  }, [isLooping, activeTake?.id]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioDuration(activeTake?.durationSeconds ?? 0);

    const audio = audioRef.current;
    if (!audio || !activeTake) return;

    audio.pause();
    audio.src = activeTake.mp3Url;
    audio.load();
    audio.playbackRate = playbackRate;
    audio.loop = isLooping;

    if (autoPlaySignal > 0) {
      audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    }
  }, [activeTake?.id, autoPlaySignal]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !activeTake) return;

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleRestart = () => {
    const audio = audioRef.current;
    if (!audio || !activeTake) return;
    audio.currentTime = 0;
    setCurrentTime(0);
  };

  const seekFromClientX = (clientX: number) => {
    const track = trackRef.current;
    const audio = audioRef.current;
    if (!track || !audio || effectiveDuration <= 0) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const nextTime = ratio * effectiveDuration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeTake) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    setIsDragging(false);
  };

  const handleWaveformKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !activeTake || effectiveDuration <= 0) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const next = Math.min(effectiveDuration, audio.currentTime + 1);
      audio.currentTime = next;
      setCurrentTime(next);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const next = Math.max(0, audio.currentTime - 1);
      audio.currentTime = next;
      setCurrentTime(next);
    } else if (e.key === " ") {
      e.preventDefault();
      void togglePlay();
    }
  };

  const handleDownloadMp3 = () => {
    if (!activeTake) return;
    const a = document.createElement("a");
    a.href = activeTake.mp3Url;
    a.download = `${activeTake.fileNameSlug}-${activeTake.bitrateKbps}kbps.mp3`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadSrt = () => {
    if (!activeTake) return;
    const srtContent = buildSrtString(activeTake.cues);
    const blob = new Blob([srtContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeTake.fileNameSlug}.srt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const progressRatio =
    effectiveDuration > 0
      ? Math.max(0, Math.min(1, currentTime / effectiveDuration))
      : 0;

  const activeCue = activeTake
    ? activeTake.cues.find(
        (cue) => currentTime >= cue.startSec && currentTime <= cue.endSec
      ) ?? (currentTime === 0 ? activeTake.cues[0] ?? null : null)
    : null;

  const displayCues: CaptionCue[] =
    activeTake?.cues ??
    (previewCues && previewCues.length > 0
      ? previewCues
      : previewSentences.map((text, idx) => ({
          index: idx + 1,
          startSec: 0,
          endSec: 0,
          text,
        })));

  const hasTimestamps =
    activeTake !== null || (previewCues !== undefined && previewCues.length > 0);

  return (
    <div className="space-y-6">
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
          if (audioRef.current && !isDragging) {
            setCurrentTime(audioRef.current.currentTime);
          }
        }}
        onLoadedMetadata={() => {
          if (audioRef.current && Number.isFinite(audioRef.current.duration)) {
            setAudioDuration(audioRef.current.duration);
          }
        }}
        onEnded={() => {
          if (!isLooping) {
            setIsPlaying(false);
          }
        }}
      />

      {/* Audio Waveform & MP3 Export Surface */}
      <section
        id="waveform-player"
        className="bg-white border border-slate-200 rounded-xl p-6"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Master MP3 Output
            </h2>
            {activeTake ? (
              <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {activeTake.voiceName} · {activeTake.bitrateKbps} kbps MP3 ·{" "}
                {(activeTake.sampleRate / 1000).toFixed(0)} kHz ·{" "}
                {formatBytes(activeTake.fileSizeBytes)}
              </p>
            ) : (
              <p className="mt-1 text-xs text-slate-500">
                Studio WAV synthesized then encoded to MP3 on demand
              </p>
            )}
          </div>
          {activeTake && (
            <div className="text-right font-mono text-sm font-medium text-slate-900 tabular-nums whitespace-nowrap shrink-0">
              {formatTimecode(currentTime)}{" "}
              <span className="text-slate-400">
                / {formatTimecode(effectiveDuration)}
              </span>
            </div>
          )}
        </div>

        {/* Waveform Stage */}
        {isGenerating ? (
          <div className="py-6">
            <div className="h-24 flex items-center justify-between gap-1 px-1">
              {Array.from({ length: 44 }).map((_, idx) => (
                <div
                  key={idx}
                  className="flex-1 bg-slate-200 rounded-sm animate-pulse"
                  style={{
                    height: `${24 + ((idx * 19) % 58)}%`,
                  }}
                />
              ))}
            </div>
            <p className="mt-3 text-center text-sm text-slate-600">
              {generationStatus || "Synthesizing speech and encoding MP3 audio..."}
            </p>
          </div>
        ) : activeTake ? (
          <div className="pt-5">
            <div
              ref={trackRef}
              role="slider"
              tabIndex={0}
              aria-label="Audio playback scrubber"
              aria-valuemin={0}
              aria-valuemax={Math.round(effectiveDuration)}
              aria-valuenow={Math.round(currentTime)}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onKeyDown={handleWaveformKeyDown}
              className="relative h-24 flex items-center gap-[3px] cursor-pointer select-none rounded-lg px-2 bg-slate-50 border border-slate-200 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              {activeTake.waveformPeaks.map((peak, idx) => {
                const barRatio = idx / activeTake.waveformPeaks.length;
                const isPlayed = barRatio <= progressRatio;
                return (
                  <div
                    key={idx}
                    className={`flex-1 rounded-full transition-colors duration-100 ${
                      isPlayed ? "bg-blue-600" : "bg-slate-300"
                    }`}
                    style={{
                      height: `${Math.max(12, Math.round(peak * 86))}%`,
                    }}
                  />
                );
              })}

              {/* Playhead marker */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1.5 bottom-1.5 w-0.5 bg-slate-900"
                style={{ left: `${progressRatio * 100}%` }}
              />
            </div>

            {/* Transport Row */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  aria-label={isPlaying ? "Pause narration" : "Play narration"}
                  className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4" />
                      <span>Play</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleRestart}
                  aria-label="Restart from beginning"
                  title="Restart"
                  className="inline-flex items-center justify-center w-11 h-11 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsLooping((prev) => !prev)}
                  aria-pressed={isLooping}
                  aria-label="Toggle loop playback"
                  title="Loop playback"
                  className={`inline-flex items-center justify-center w-11 h-11 rounded-lg border transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isLooping
                      ? "border-blue-600 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Repeat className="w-4 h-4" />
                </button>
              </div>

              {/* Speed preview tabs */}
              <div
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                role="group"
                aria-label="Preview playback speed"
              >
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setPlaybackRate(rate)}
                    className={`px-2.5 py-1.5 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      playbackRate === rate
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>

            {/* Export Actions */}
            <div className="mt-5 pt-5 border-t border-slate-100 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleDownloadMp3}
                className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <Download className="w-4 h-4" />
                <span>Download MP3</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSrt}
                className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg border border-slate-200 bg-white text-slate-800 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <FileText className="w-4 h-4 text-slate-500" />
                <span>Export SRT</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="py-8 text-center">
            <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center text-slate-600">
              <Volume2 className="w-5 h-5" />
            </div>
            <h3 className="mt-3 font-display text-base font-semibold text-slate-900">
              Ready to synthesize MP3 narration
            </h3>
            <p className="mt-1.5 text-sm text-slate-600 max-w-sm mx-auto">
              {displayCues.length > 0
                ? `${displayCues.length} ${
                    displayCues.length === 1 ? "cue" : "cues"
                  } loaded. Synthesize the voiceover to preview the waveform and download the MP3 file.`
                : "Add narration text or upload an .srt file to synthesize and download your MP3."}
            </p>
            <button
              type="button"
              disabled={!canGenerate}
              onClick={onGenerate}
              className="mt-5 inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {generateLabel}
            </button>
          </div>
        )}
      </section>

      {/* Live 9:16 Vertical Short-Video Caption Preview */}
      <section
        id="shorts-preview"
        className="bg-white border border-slate-200 rounded-xl p-6"
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Vertical 9:16 Caption Sync
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Safe-zone preview for Reels, TikTok, and YouTube Shorts
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {activeCue
              ? `Beat ${activeCue.index} of ${activeTake?.cues.length ?? 0}`
              : `${displayCues.length} beats`}
          </span>
        </div>

        <div className="mt-5 flex flex-col sm:flex-row items-center gap-6">
          {/* 9:16 Viewport Mock */}
          <div className="relative w-[196px] aspect-[9/16] rounded-xl bg-slate-900 text-white overflow-hidden shrink-0 border border-slate-800 flex flex-col justify-between p-4">
            {/* Safe-zone top guide */}
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>9:16 FRAME</span>
              <span className="tabular-nums">
                {activeTake
                  ? formatTimecode(currentTime)
                  : "00:00.0"}
              </span>
            </div>

            {/* Active Caption Area (center-lower safe zone) */}
            <div className="my-auto px-1 text-center">
              <p className="text-sm font-semibold leading-snug text-white text-balance">
                {activeTake
                  ? activeCue?.text ?? "…"
                  : displayCues[0]?.text ?? "Upload .srt or enter text"}
              </p>
            </div>

            {/* Safe-zone bottom guide */}
            <div className="pt-2 border-t border-dashed border-slate-700/80 text-[11px] text-slate-400 text-center">
              Caption safe zone
            </div>
          </div>

          {/* Beat List */}
          <div className="flex-1 w-full space-y-2 max-h-[340px] overflow-y-auto pr-1">
            {displayCues.map((cue) => {
              const isCurrent =
                activeTake !== null &&
                activeCue?.index === cue.index;

              return (
                <button
                  key={cue.index}
                  type="button"
                  disabled={!activeTake}
                  onClick={() => {
                    if (!activeTake || !audioRef.current) return;
                    audioRef.current.currentTime = cue.startSec;
                    setCurrentTime(cue.startSec);
                    if (!isPlaying) {
                      void audioRef.current.play().then(() => setIsPlaying(true));
                    }
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-lg border transition-colors ${
                    isCurrent
                      ? "bg-blue-50 border-blue-200 text-slate-900"
                      : "bg-slate-50/60 border-slate-200/80 text-slate-700 hover:bg-slate-100/70"
                  } ${activeTake ? "cursor-pointer" : "cursor-default"}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
                    <span>Beat {String(cue.index).padStart(2, "0")}</span>
                    {hasTimestamps && (
                      <span>
                        {formatTimecode(cue.startSec)} –{" "}
                        {formatTimecode(cue.endSec)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-800">
                    {cue.text}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
