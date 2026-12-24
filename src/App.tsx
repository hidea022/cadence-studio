import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Loader2,
  Mic,
  RotateCcw,
  SlidersHorizontal,
  Wand2,
} from "lucide-react";
import { SrtUploaderPanel } from "./components/SrtUploaderPanel";
import { TakeHistory } from "./components/TakeHistory";
import { WaveformPlayer } from "./components/WaveformPlayer";
import type {
  BitrateKbps,
  GeneratedTake,
  SrtSyncMode,
  StylePreset,
  TtsModelId,
  VoiceName,
  VoiceOption,
} from "./types/narration";
import {
  buildCaptionCues,
  buildSrtString,
  createFileNameSlug,
  formatTimecode,
  parseSrtContent,
  splitIntoSentences,
  stripVocalCues,
} from "./utils/captions";

const INITIAL_CROW_SCRIPT =
  "Crows can remember your face. In 2006, researchers in Seattle wore a scary mask and briefly trapped seven crows. Then they let them go. Years later, crows that were never trapped still scolded that mask. They'd learned it from their parents and their friends. The grudge was passed on for 17 years. So be nice to crows. They remember.";

const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: "Charon",
    label: "Charon",
    tone: "Deep, grounded narrator",
    bestFor: "Science & mystery shorts",
  },
  {
    id: "Fenrir",
    label: "Fenrir",
    tone: "Textured, dramatic voice",
    bestFor: "Suspense & storytelling",
  },
  {
    id: "Enceladus",
    label: "Enceladus",
    tone: "Male, breathy & emotional",
    bestFor: "Heartfelt drama & sad stories",
    defaultStylePresetId: "emotional_drama",
  },
  {
    id: "Rasalgethi",
    label: "Rasalgethi",
    tone: "Male narrator, lighter mid-tone",
    bestFor: "Emotional storytelling & shorts",
    defaultStylePresetId: "emotional_narrator",
  },
  {
    id: "Kore",
    label: "Kore",
    tone: "Crisp, clear diction",
    bestFor: "Explainers & facts",
  },
  {
    id: "Puck",
    label: "Puck",
    tone: "Bright, energetic delivery",
    bestFor: "Fast hooks & trivia",
  },
  {
    id: "Zephyr",
    label: "Zephyr",
    tone: "Calm, modern editorial",
    bestFor: "Essays & commentary",
  },
];

const STYLE_PRESETS: StylePreset[] = [
  {
    id: "doc_hook",
    label: "Documentary Hook",
    prompt:
      "Intriguing, crisp short-video documentary narrator with measured pauses and clear emphasis on surprising facts.",
  },
  {
    id: "mystery",
    label: "Mystery & Suspense",
    prompt:
      "Hushed, cinematic storyteller with deliberate pacing and subtle tension between sentences for vertical shorts.",
  },
  {
    id: "emotional_drama",
    label: "Emotional Drama",
    prompt:
      "Deeply emotional, heartfelt male narrator with warm, slightly breathy intimacy, sincere vulnerability, expressive rises on key moments, and reflective pauses.",
  },
  {
    id: "emotional_narrator",
    label: "Emotional Narrator",
    prompt:
      "Clear, natural middle-register male narrator with a lighter, non-heavy voice. Warm, heartfelt, and genuinely emotional storytelling with expressive intonation and gentle pauses.",
  },
  {
    id: "viral",
    label: "Viral Explainer",
    prompt:
      "Punchy, confident short-form creator voice with brisk momentum and sharp articulation.",
  },
  {
    id: "calm_essay",
    label: "Calm Essay",
    prompt:
      "Warm, conversational, steady editorial narrator with natural breathing room.",
  },
];

const BITRATES: BitrateKbps[] = [128, 192, 320];

export default function App() {
  const [inputMode, setInputMode] = useState<"script" | "srt">("script");
  const [scriptText, setScriptText] = useState(INITIAL_CROW_SCRIPT);
  const [srtContent, setSrtContent] = useState<string>("");
  const [srtFileName, setSrtFileName] = useState<string | null>(null);
  const [srtSyncMode, setSrtSyncMode] = useState<SrtSyncMode>("timeline");

  const [voiceName, setVoiceName] = useState<VoiceName>("Charon");
  const [selectedPresetId, setSelectedPresetId] = useState<string>("doc_hook");
  const [stylePrompt, setStylePrompt] = useState<string>(
    STYLE_PRESETS[0].prompt
  );
  const [model, setModel] = useState<TtsModelId>("gemini-3.8-flash-lite-tts");
  const [bitrateKbps, setBitrateKbps] = useState<BitrateKbps>(192);
  const [normalizeAudio, setNormalizeAudio] = useState(true);
  const [trimSilence, setTrimSilence] = useState(true);

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStatus, setGenerationStatus] = useState<string | null>(null);
  const [isOptimizing, setIsOptimizing] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [takes, setTakes] = useState<GeneratedTake[]>([]);
  const [activeTakeId, setActiveTakeId] = useState<string | null>(null);
  const [autoPlaySignal, setAutoPlaySignal] = useState(0);

  const objectUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      for (const url of objectUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  const stats = useMemo(() => {
    const clean = stripVocalCues(scriptText);
    const words = clean ? clean.split(/\s+/).filter(Boolean).length : 0;
    const sentences = splitIntoSentences(scriptText);
    // Short-video documentary narration averages ~150 WPM (2.5 words/sec)
    const estSeconds = Math.max(1, Math.round(words / 2.5));
    return {
      words,
      chars: scriptText.length,
      sentences,
      estSeconds,
    };
  }, [scriptText]);

  const parsedSrtCues = useMemo(
    () => (srtContent.trim() ? parseSrtContent(srtContent) : []),
    [srtContent]
  );

  const srtStats = useMemo(() => {
    const combined = parsedSrtCues.map((c) => c.text).join(" ");
    const words = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
    const timelineSec =
      parsedSrtCues.length > 0
        ? parsedSrtCues[parsedSrtCues.length - 1].endSec
        : 0;
    return { words, timelineSec };
  }, [parsedSrtCues]);

  const activeTake = useMemo(
    () => takes.find((t) => t.id === activeTakeId) ?? null,
    [takes, activeTakeId]
  );

  const selectedPreset = useMemo(
    () => STYLE_PRESETS.find((p) => p.id === selectedPresetId),
    [selectedPresetId]
  );

  const handleSelectPreset = (preset: StylePreset) => {
    setSelectedPresetId(preset.id);
    setStylePrompt(preset.prompt);
  };

  const handleGenerateMp3 = async (overrideModel?: TtsModelId) => {
    const activeModel = overrideModel ?? model;
    if (!scriptText.trim() || isGenerating) return;
    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: scriptText,
          voiceName,
          stylePrompt,
          model: activeModel,
          bitrateKbps,
          normalizeAudio,
          trimSilence,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data?.error || "Failed to generate narration MP3. Please try again."
        );
      }

      // Decode base64 MP3 into a real audio/mpeg Blob URL
      const binary = atob(data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const mp3Blob = new Blob([bytes], { type: "audio/mpeg" });
      const mp3Url = URL.createObjectURL(mp3Blob);
      objectUrlsRef.current.push(mp3Url);

      const durationSeconds = Number(data.durationSeconds) || stats.estSeconds;
      const take: GeneratedTake = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
        sourceType: "script",
        sourceLabel: "Script",
        text: scriptText,
        voiceName,
        styleLabel:
          selectedPreset && selectedPreset.prompt === stylePrompt
            ? selectedPreset.label
            : "Custom Direction",
        stylePrompt,
        model: activeModel,
        bitrateKbps,
        sampleRate: Number(data.sampleRate) || 24000,
        durationSeconds,
        fileSizeBytes: Number(data.fileSizeBytes) || mp3Blob.size,
        waveformPeaks: Array.isArray(data.waveformPeaks)
          ? data.waveformPeaks
          : [],
        mp3Url,
        fileNameSlug: createFileNameSlug(scriptText, voiceName),
        cues: buildCaptionCues(scriptText, durationSeconds),
      };

      setTakes((prev) => [take, ...prev]);
      setActiveTakeId(take.id);
      setAutoPlaySignal((n) => n + 1);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to synthesize MP3 audio right now."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleConvertSrtToMp3 = async (overrideModel?: TtsModelId) => {
    const activeModel = overrideModel ?? model;
    if (parsedSrtCues.length === 0 || isGenerating) return;
    setErrorMsg(null);
    setGenerationStatus(
      srtSyncMode === "continuous"
        ? `Preparing ${parsedSrtCues.length} cues for continuous synthesis...`
        : `Batching ${parsedSrtCues.length} cues into fewer API requests...`
    );
    setIsGenerating(true);

    try {
      const response = await fetch("/api/srt-to-mp3", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          srtContent,
          voiceName,
          stylePrompt,
          model: activeModel,
          bitrateKbps,
          syncMode: srtSyncMode,
          normalizeAudio,
          stream: true,
        }),
      });

      const contentType = response.headers.get("content-type") || "";
      let data: Record<string, any> | null = null;

      if (contentType.includes("text/event-stream") && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";

          for (const rawEvent of events) {
            const lines = rawEvent.split("\n");
            let eventName = "message";
            let dataLine = "";
            for (const line of lines) {
              if (line.startsWith("event:")) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith("data:")) {
                dataLine += line.slice(5).trim();
              }
            }
            if (!dataLine) continue;
            const parsed = JSON.parse(dataLine);
            if (eventName === "progress") {
              if (typeof parsed?.message === "string") {
                setGenerationStatus(parsed.message);
              }
            } else if (eventName === "error") {
              throw new Error(
                parsed?.error || "Failed to convert .srt file to MP3."
              );
            } else if (eventName === "done") {
              data = parsed;
            }
          }
        }
      } else {
        const json = await response.json();
        if (!response.ok) {
          throw new Error(
            json?.error || "Failed to convert .srt file to MP3. Please try again."
          );
        }
        data = json;
      }

      if (!data?.audioBase64) {
        throw new Error(
          "No MP3 audio data returned from server. Please try again."
        );
      }

      const binary = atob(data.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const mp3Blob = new Blob([bytes], { type: "audio/mpeg" });
      const mp3Url = URL.createObjectURL(mp3Blob);
      objectUrlsRef.current.push(mp3Url);

      const durationSeconds =
        Number(data.durationSeconds) || srtStats.timelineSec;
      const baseSlug = srtFileName
        ? srtFileName.replace(/\.srt$/i, "").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()
        : createFileNameSlug(data.combinedText || "srt-narration", voiceName);

      const take: GeneratedTake = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
        sourceType: "srt",
        sourceLabel:
          srtSyncMode === "timeline" ? "SRT · Synced" : "SRT · Continuous",
        text: data.combinedText || "",
        voiceName,
        styleLabel:
          selectedPreset && selectedPreset.prompt === stylePrompt
            ? selectedPreset.label
            : "Custom Direction",
        stylePrompt,
        model: activeModel,
        bitrateKbps,
        sampleRate: Number(data.sampleRate) || 24000,
        durationSeconds,
        fileSizeBytes: Number(data.fileSizeBytes) || mp3Blob.size,
        waveformPeaks: Array.isArray(data.waveformPeaks)
          ? data.waveformPeaks
          : [],
        mp3Url,
        fileNameSlug: srtFileName
          ? `${baseSlug}-${voiceName.toLowerCase()}`
          : baseSlug,
        cues: Array.isArray(data.cues) ? data.cues : parsedSrtCues,
      };

      setTakes((prev) => [take, ...prev]);
      setActiveTakeId(take.id);
      setAutoPlaySignal((n) => n + 1);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to convert .srt subtitle file to MP3."
      );
    } finally {
      setIsGenerating(false);
      setGenerationStatus(null);
    }
  };

  const handleLoadSampleSrt = () => {
    const sampleCues = buildCaptionCues(INITIAL_CROW_SCRIPT, 22);
    setSrtContent(buildSrtString(sampleCues));
    setSrtFileName("crows-remember-sample.srt");
  };

  const canGenerateActive =
    inputMode === "script"
      ? scriptText.trim().length > 0
      : parsedSrtCues.length > 0;

  const triggerActiveGenerate = () => {
    if (inputMode === "script") {
      void handleGenerateMp3();
    } else {
      void handleConvertSrtToMp3();
    }
  };

  const handleOptimizeScript = async (
    mode: "shorts_pacing" | "translate_id" | "expressive_cues"
  ) => {
    if (!scriptText.trim() || isOptimizing) return;
    setErrorMsg(null);
    setIsOptimizing(mode);

    try {
      const response = await fetch("/api/optimize-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: scriptText, mode }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || "Unable to optimize script.");
      }

      if (typeof data.text === "string" && data.text.trim()) {
        setScriptText(data.text.trim());
        if (mode === "expressive_cues") {
          setModel("gemini-3.8-flash-tts");
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to refine narration text."
      );
    } finally {
      setIsOptimizing(null);
    }
  };

  const handleEditorKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleGenerateMp3();
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Cadence Studio
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a
              href="#script-voice"
              onClick={() => setInputMode("script")}
              className={`hover:text-slate-900 underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                inputMode === "script"
                  ? "text-slate-900 underline"
                  : "hover:underline"
              }`}
            >
              Script to MP3
            </a>
            <a
              href="#script-voice"
              onClick={() => setInputMode("srt")}
              className={`hover:text-slate-900 underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                inputMode === "srt"
                  ? "text-slate-900 underline"
                  : "hover:underline"
              }`}
            >
              SRT to MP3
            </a>
            <a
              href="#waveform-player"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Waveform Player
            </a>
            <a
              href="#export-library"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Session Takes
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              disabled={isGenerating || !canGenerateActive}
              onClick={triggerActiveGenerate}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Encoding MP3...</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  <span>
                    {inputMode === "srt" ? "Convert SRT to MP3" : "Generate MP3"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-8">
        {/* Studio Header & Mode Switcher */}
        <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-slate-200">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 text-balance">
              Short-Video Narration & MP3 Studio
            </h1>
            <p className="mt-2 text-base text-slate-600 max-w-2xl">
              {inputMode === "srt"
                ? "Upload an .srt subtitle file, preserve cue timestamps or read continuously, and export a mastered MP3 voiceover."
                : "Shape your short-form script, select a documentary or creator voice, preview live 9:16 caption timing, and export a mastered MP3 track."}
            </p>
            <div
              className="mt-4 inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg"
              role="tablist"
              aria-label="Input source mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === "script"}
                onClick={() => setInputMode("script")}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  inputMode === "script"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Script to MP3
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={inputMode === "srt"}
                onClick={() => setInputMode("srt")}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  inputMode === "srt"
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                SRT File to MP3
              </button>
            </div>
          </div>
          <div className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {inputMode === "srt"
              ? `${parsedSrtCues.length} cues · ${srtStats.words} words · ${formatTimecode(
                  srtStats.timelineSec
                )} timeline`
              : `${stats.words} words · ${stats.sentences.length} beats · ~${stats.estSeconds}s Shorts runtime`}
          </div>
        </div>

        {/* Accessible Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-start gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm"
          >
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-[220px]">
              <p className="font-semibold">Audio synthesis error</p>
              <p className="mt-0.5 text-red-800">{errorMsg}</p>
              {/quota|rate limit/i.test(errorMsg) && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    const nextModel: TtsModelId =
                      model === "gemini-3.8-flash-lite-tts"
                        ? "gemini-3.8-flash-tts"
                        : "gemini-3.8-flash-lite-tts";
                    setModel(nextModel);
                    if (inputMode === "script") {
                      void handleGenerateMp3(nextModel);
                    } else {
                      void handleConvertSrtToMp3(nextModel);
                    }
                  }}
                  className="mt-2.5 inline-flex items-center px-3 py-1.5 rounded-lg bg-red-700 text-white text-xs font-semibold hover:bg-red-800 transition-colors cursor-pointer"
                >
                  {model === "gemini-3.8-flash-lite-tts"
                    ? "Retry with Expressive Engine"
                    : "Retry with Fast Standard Engine"}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-xs font-medium text-red-700 hover:text-red-900 underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Primary 12-Column Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Script / SRT Upload & Voice Direction */}
          <div id="script-voice" className="lg:col-span-7 space-y-6">
            {inputMode === "srt" ? (
              <SrtUploaderPanel
                srtContent={srtContent}
                srtFileName={srtFileName}
                parsedCues={parsedSrtCues}
                syncMode={srtSyncMode}
                onSyncModeChange={setSrtSyncMode}
                onSrtChange={(content, fileName) => {
                  setSrtContent(content);
                  setSrtFileName(fileName);
                }}
                onLoadSampleSrt={handleLoadSampleSrt}
              />
            ) : (
              /* Script Editor */
              <section className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900">
                      Narration Script
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Press Ctrl/Cmd + Enter to synthesize MP3 immediately
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!!isOptimizing || !scriptText.trim()}
                      onClick={() => void handleOptimizeScript("shorts_pacing")}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isOptimizing === "shorts_pacing" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    <span>Tighten Pacing</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!isOptimizing || !scriptText.trim()}
                    onClick={() => void handleOptimizeScript("translate_id")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isOptimizing === "translate_id" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    <span>Adapt to Indonesian</span>
                  </button>

                  <button
                    type="button"
                    disabled={!!isOptimizing || !scriptText.trim()}
                    onClick={() => void handleOptimizeScript("expressive_cues")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isOptimizing === "expressive_cues" ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    <span>Add Breath Cues</span>
                  </button>

                  {scriptText !== INITIAL_CROW_SCRIPT && (
                    <button
                      type="button"
                      onClick={() => setScriptText(INITIAL_CROW_SCRIPT)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <label htmlFor="narration-textarea" className="sr-only">
                  Narration script text
                </label>
                <textarea
                  id="narration-textarea"
                  rows={6}
                  value={scriptText}
                  onChange={(e) => setScriptText(e.target.value)}
                  onKeyDown={handleEditorKeyDown}
                  placeholder="Paste or write your short-video narration script..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-3.5 text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors resize-y"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                <span>
                  {stats.words} words · {stats.chars} / 5,000 chars ·{" "}
                  {stats.sentences.length} sentences
                </span>
                <span>Target Shorts window: 15s – 45s</span>
              </div>
            </section>
            )}

            {/* Voice & Delivery Direction */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Voice & Delivery Direction
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Choose the voice talent and pacing tone for your short video
                  </p>
                </div>
                <SlidersHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
              </div>

              {/* Voice Talent Selector */}
              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-2.5">
                  Voice Talent
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                  {VOICE_OPTIONS.map((voice) => {
                    const selected = voice.id === voiceName;
                    return (
                      <button
                        key={voice.id}
                        type="button"
                        onClick={() => {
                          setVoiceName(voice.id);
                          if (voice.defaultStylePresetId) {
                            const preset = STYLE_PRESETS.find(
                              (p) => p.id === voice.defaultStylePresetId
                            );
                            if (preset) {
                              setSelectedPresetId(preset.id);
                              setStylePrompt(preset.prompt);
                            }
                          }
                          if (voice.recommendedModel) {
                            setModel(voice.recommendedModel);
                          }
                        }}
                        aria-pressed={selected}
                        className={`text-left p-3 rounded-lg border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          selected
                            ? "border-blue-600 bg-blue-50/60"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {voice.label}
                          </span>
                          {selected && (
                            <span className="text-[11px] font-medium text-blue-700">
                              Selected
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          {voice.tone}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {voice.bestFor}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Short-Video Delivery Presets */}
              <div>
                <span className="block text-xs font-semibold text-slate-700 mb-2.5">
                  Short-Video Delivery Style
                </span>
                <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-lg">
                  {STYLE_PRESETS.map((preset) => {
                    const active =
                      preset.id === selectedPresetId &&
                      preset.prompt === stylePrompt;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        className={`flex-1 min-w-[120px] px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3">
                  <label
                    htmlFor="style-direction-input"
                    className="block text-xs text-slate-500 mb-1.5"
                  >
                    Custom delivery instruction sent to the speech synthesizer
                  </label>
                  <input
                    id="style-direction-input"
                    type="text"
                    value={stylePrompt}
                    onChange={(e) => setStylePrompt(e.target.value)}
                    placeholder="e.g., Intriguing documentary narrator with dramatic pauses"
                    className="w-full h-10 rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 text-sm text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Mastering & MP3 Options */}
              <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-2">
                    MP3 Export Bitrate
                  </span>
                  <div
                    className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                    role="group"
                    aria-label="MP3 bitrate"
                  >
                    {BITRATES.map((kbps) => (
                      <button
                        key={kbps}
                        type="button"
                        onClick={() => setBitrateKbps(kbps)}
                        className={`flex-1 px-3 py-1.5 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          bitrateKbps === kbps
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {kbps} kbps
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700 mb-2">
                    Speech Engine
                  </span>
                  <div
                    className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                    role="group"
                    aria-label="Speech model engine"
                  >
                    <button
                      type="button"
                      onClick={() => setModel("gemini-3.8-flash-lite-tts")}
                      className={`flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        model === "gemini-3.8-flash-lite-tts"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Fast Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => setModel("gemini-3.8-flash-tts")}
                      className={`flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        model === "gemini-3.8-flash-tts"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Expressive
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={normalizeAudio}
                    onChange={(e) => setNormalizeAudio(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>Normalize Shorts loudness (-1 dBFS)</span>
                </label>

                {inputMode === "script" && (
                  <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={trimSilence}
                      onChange={(e) => setTrimSilence(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Trim leading & trailing silence</span>
                  </label>
                )}
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  disabled={isGenerating || !canGenerateActive}
                  onClick={triggerActiveGenerate}
                  className="w-full inline-flex items-center justify-center gap-2 h-11 px-5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span className="truncate">
                        {generationStatus || "Synthesizing & Encoding MP3..."}
                      </span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" />
                      <span>
                        {inputMode === "srt"
                          ? "Convert .SRT to MP3"
                          : "Generate MP3 Narration"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Waveform Player, Export & 9:16 Preview */}
          <div className="lg:col-span-5">
            <WaveformPlayer
              activeTake={activeTake}
              isGenerating={isGenerating}
              generationStatus={generationStatus}
              canGenerate={canGenerateActive}
              generateLabel={
                inputMode === "srt"
                  ? "Convert .SRT to MP3"
                  : "Generate MP3 Narration"
              }
              onGenerate={triggerActiveGenerate}
              previewSentences={stats.sentences}
              previewCues={inputMode === "srt" ? parsedSrtCues : undefined}
              autoPlaySignal={autoPlaySignal}
            />
          </div>
        </div>

        {/* Full-Width Take History */}
        <div className="mt-6">
          <TakeHistory
            takes={takes}
            activeTakeId={activeTakeId}
            onSelectTake={(take) => {
              setActiveTakeId(take.id);
              setAutoPlaySignal((n) => n + 1);
            }}
          />
        </div>
      </main>
    </div>
  );
}
