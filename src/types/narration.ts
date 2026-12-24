export type VoiceName =
  | "Charon"
  | "Fenrir"
  | "Enceladus"
  | "Rasalgethi"
  | "Kore"
  | "Puck"
  | "Zephyr";

export type TtsModelId = "gemini-3.8-flash-lite-tts" | "gemini-3.8-flash-tts";

export type BitrateKbps = 128 | 192 | 320;

export interface VoiceOption {
  id: VoiceName;
  label: string;
  tone: string;
  bestFor: string;
  defaultStylePresetId?: string;
  recommendedModel?: TtsModelId;
}

export interface StylePreset {
  id: string;
  label: string;
  prompt: string;
}

export interface CaptionCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export type SrtSyncMode = "timeline" | "continuous";

export interface GeneratedTake {
  id: string;
  createdAt: string;
  sourceType: "script" | "srt";
  sourceLabel: string;
  text: string;
  voiceName: VoiceName;
  styleLabel: string;
  stylePrompt: string;
  model: TtsModelId;
  bitrateKbps: BitrateKbps;
  sampleRate: number;
  durationSeconds: number;
  fileSizeBytes: number;
  waveformPeaks: number[];
  mp3Url: string;
  fileNameSlug: string;
  cues: CaptionCue[];
}
