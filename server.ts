import "dotenv/config";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { Mp3Encoder } from "@breezystack/lamejs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

// Standard Gemini client for text/script refinement
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Dedicated v1beta client for Gemini 3.8 TTS (speechMetadata & speechConfig require v1beta)
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ALLOWED_VOICES = new Set([
  "Puck",
  "Charon",
  "Enceladus",
  "Rasalgethi",
  "Kore",
  "Fenrir",
  "Zephyr",
]);
const ALLOWED_MODELS = new Set([
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
]);
const ALLOWED_BITRATES = new Set([128, 192, 320]);

interface ParsedWav {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  pcm: Int16Array;
}

function parseWavBuffer(wavBuffer: Buffer): ParsedWav {
  if (
    wavBuffer.length < 44 ||
    wavBuffer.toString("ascii", 0, 4) !== "RIFF" ||
    wavBuffer.toString("ascii", 8, 12) !== "WAVE"
  ) {
    // Fallback: treat as 24kHz mono 16-bit LE raw PCM if RIFF header is absent
    const alignedLen = wavBuffer.length - (wavBuffer.length % 2);
    const pcm = new Int16Array(alignedLen / 2);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = wavBuffer.readInt16LE(i * 2);
    }
    return { sampleRate: 24000, numChannels: 1, bitsPerSample: 16, pcm };
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = 44;
  let dataSize = wavBuffer.length - 44;

  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString("ascii", offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === "fmt " && chunkDataStart + 16 <= wavBuffer.length) {
      numChannels = wavBuffer.readUInt16LE(chunkDataStart + 2);
      sampleRate = wavBuffer.readUInt32LE(chunkDataStart + 4);
      bitsPerSample = wavBuffer.readUInt16LE(chunkDataStart + 14);
    } else if (chunkId === "data") {
      dataOffset = chunkDataStart;
      dataSize = Math.min(chunkSize, wavBuffer.length - chunkDataStart);
      break;
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  const sampleCount = Math.floor(dataSize / 2);
  const pcm = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    pcm[i] = wavBuffer.readInt16LE(dataOffset + i * 2);
  }

  return { sampleRate, numChannels, bitsPerSample, pcm };
}

function trimEdgeSilence(
  pcm: Int16Array,
  sampleRate: number,
  numChannels: number
): Int16Array {
  const threshold = 220;
  const step = Math.max(1, numChannels);
  let firstActive = 0;
  let lastActive = pcm.length - 1;

  while (firstActive < pcm.length && Math.abs(pcm[firstActive]) < threshold) {
    firstActive += step;
  }
  while (lastActive > firstActive && Math.abs(pcm[lastActive]) < threshold) {
    lastActive -= step;
  }

  if (firstActive >= lastActive) {
    return pcm;
  }

  const leadPad = Math.floor(sampleRate * 0.06) * step;
  const tailPad = Math.floor(sampleRate * 0.14) * step;
  const start = Math.max(0, firstActive - leadPad);
  const end = Math.min(pcm.length, lastActive + tailPad);

  return pcm.slice(start, end);
}

function normalizePcm(pcm: Int16Array): Int16Array {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const abs = Math.abs(pcm[i]);
    if (abs > peak) peak = abs;
  }
  if (peak === 0) return pcm;

  // Target -1.0 dBFS (~29204 / 32767) for punchy short-video narration
  const targetPeak = 29204;
  const gain = targetPeak / peak;
  if (Math.abs(gain - 1) < 0.03) return pcm;

  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const scaled = Math.round(pcm[i] * gain);
    out[i] = Math.max(-32768, Math.min(32767, scaled));
  }
  return out;
}

function computeWaveformPeaks(pcm: Int16Array, bars = 88): number[] {
  if (pcm.length === 0) return new Array(bars).fill(0.1);
  const blockSize = Math.max(1, Math.floor(pcm.length / bars));
  const peaks: number[] = [];
  let maxPeak = 1;

  for (let b = 0; b < bars; b++) {
    const start = b * blockSize;
    const end = Math.min(pcm.length, start + blockSize);
    let blockMax = 0;
    for (let i = start; i < end; i++) {
      const val = Math.abs(pcm[i]);
      if (val > blockMax) blockMax = val;
    }
    if (blockMax > maxPeak) maxPeak = blockMax;
    peaks.push(blockMax);
  }

  return peaks.map((p) => Number(Math.max(0.06, p / maxPeak).toFixed(3)));
}

function encodePcmToMp3(
  pcm: Int16Array,
  sampleRate: number,
  numChannels: number,
  bitrateKbps: number
): Buffer {
  const channels = numChannels === 2 ? 2 : 1;
  const encoder = new Mp3Encoder(channels, sampleRate, bitrateKbps);
  const mp3Chunks: Buffer[] = [];
  const blockSize = 1152;

  if (channels === 1) {
    for (let i = 0; i < pcm.length; i += blockSize) {
      const slice = pcm.subarray(i, i + blockSize);
      const mp3buf = encoder.encodeBuffer(slice);
      if (mp3buf.length > 0) {
        mp3Chunks.push(Buffer.from(mp3buf));
      }
    }
  } else {
    const halfLen = Math.floor(pcm.length / 2);
    const left = new Int16Array(halfLen);
    const right = new Int16Array(halfLen);
    for (let i = 0; i < halfLen; i++) {
      left[i] = pcm[i * 2];
      right[i] = pcm[i * 2 + 1];
    }
    for (let i = 0; i < halfLen; i += blockSize) {
      const leftSlice = left.subarray(i, i + blockSize);
      const rightSlice = right.subarray(i, i + blockSize);
      const mp3buf = encoder.encodeBuffer(leftSlice, rightSlice);
      if (mp3buf.length > 0) {
        mp3Chunks.push(Buffer.from(mp3buf));
      }
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(Buffer.from(flushed));
  }

  return Buffer.concat(mp3Chunks);
}

interface SrtCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

function parseSrtTimestamp(raw: string): number | null {
  const match = raw
    .trim()
    .match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!match) return null;
  const hrs = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  const ms = Number(match[4].padEnd(3, "0"));
  return hrs * 3600 + mins * 60 + secs + ms / 1000;
}

function cleanSrtCueText(raw: string): string {
  return raw
    .replace(/\{\\[^}]+\}/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseSrtContent(rawSrt: string): SrtCue[] {
  const normalized = rawSrt.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    let timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const [rawStart, rawEndPart] = timeLine.split("-->");
    if (!rawStart || !rawEndPart) continue;

    const rawEnd = rawEndPart.trim().split(/\s+/)[0] ?? "";
    const startSec = parseSrtTimestamp(rawStart);
    const endSec = parseSrtTimestamp(rawEnd);
    if (startSec === null || endSec === null) continue;

    const textLines = lines.slice(timeLineIdx + 1);
    const text = cleanSrtCueText(textLines.join(" "));
    if (!text) continue;

    cues.push({
      index: cues.length + 1,
      startSec,
      endSec: Math.max(startSec + 0.2, endSec),
      text,
    });
  }

  cues.sort((a, b) => a.startSec - b.startSec);
  return cues.map((cue, idx) => ({ ...cue, index: idx + 1 }));
}

function resamplePcmToLength(
  pcm: Int16Array,
  targetLength: number
): Int16Array {
  if (targetLength <= 0 || pcm.length === 0) return pcm;
  if (targetLength === pcm.length) return pcm;
  const out = new Int16Array(targetLength);
  const ratio = (pcm.length - 1) / Math.max(1, targetLength - 1);
  for (let i = 0; i < targetLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = pcm[idx] ?? 0;
    const s1 = pcm[Math.min(pcm.length - 1, idx + 1)] ?? s0;
    out[i] = Math.round(s0 + (s1 - s0) * frac);
  }
  return out;
}

function parseRetryDelayMs(msg: string): number | null {
  const retryInMatch = msg.match(/retry\s+in\s+([\d.]+)\s*(ms|s)/i);
  if (retryInMatch) {
    const val = Number(retryInMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return retryInMatch[2].toLowerCase() === "ms" ? val : val * 1000;
    }
  }
  const delayJsonMatch = msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
  if (delayJsonMatch) {
    const val = Number(delayJsonMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return val * 1000;
    }
  }
  return null;
}

function isHardQuotaError(msg: string): boolean {
  return (
    /limit:\s*0\b/i.test(msg) ||
    /PerDay/i.test(msg) ||
    /requests_per_day/i.test(msg) ||
    /quota\s+exceeded.*per\s+day/i.test(msg) ||
    /GenerateRequestsPerDay/i.test(msg)
  );
}

async function synthesizeSpeechWav(
  text: string,
  voiceName: string,
  stylePrompt: string,
  model: string,
  options?: {
    maxRetries?: number;
    onWait?: (waitSec: number, attempt: number, maxRetries: number) => void;
  }
): Promise<ParsedWav> {
  const maxRetries = options?.maxRetries ?? 4;
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text,
                speechMetadata: {
                  style: stylePrompt,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Wav =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Wav) {
        throw new Error("The speech model did not return audio data.");
      }

      return parseWavBuffer(Buffer.from(base64Wav, "base64"));
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isHardQuotaError(msg)) {
        throw err;
      }
      const isRetryable =
        /\b(429|500|502|503|504)\b/.test(msg) ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("UNAVAILABLE");
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const hintedMs = parseRetryDelayMs(msg);
      const isRateLimit = /\b429\b/.test(msg) || msg.includes("RESOURCE_EXHAUSTED");
      const fallbackMs = isRateLimit
        ? Math.min(62000, 12000 * (attempt + 1))
        : 1200 * Math.pow(2, attempt);
      const delayMs = Math.min(65000, Math.ceil((hintedMs ?? fallbackMs) + 1000));
      options?.onWait?.(Math.ceil(delayMs / 1000), attempt + 1, maxRetries);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to synthesize speech audio.");
}

function concatPcmArrays(chunks: Int16Array[], gapSamples = 0): Int16Array {
  if (chunks.length === 0) return new Int16Array(0);
  if (chunks.length === 1) return chunks[0];
  let totalLen = gapSamples * (chunks.length - 1);
  for (const chunk of chunks) {
    totalLen += chunk.length;
  }
  const merged = new Int16Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].length;
    if (i < chunks.length - 1) {
      offset += gapSamples;
    }
  }
  return merged;
}

function chunkCuesByCharLimit(
  cues: SrtCue[],
  maxChars = 3500,
  maxCues = Number.POSITIVE_INFINITY
): Array<{ cues: SrtCue[]; text: string }> {
  const groups: Array<{ cues: SrtCue[]; text: string }> = [];
  let currentCues: SrtCue[] = [];
  let currentLen = 0;

  for (const cue of cues) {
    const additionLen = cue.text.length + (currentCues.length > 0 ? 1 : 0);
    if (
      currentCues.length > 0 &&
      (currentLen + additionLen > maxChars || currentCues.length >= maxCues)
    ) {
      groups.push({
        cues: currentCues,
        text: currentCues.map((c) => c.text).join(" "),
      });
      currentCues = [];
      currentLen = 0;
    }
    currentCues.push(cue);
    currentLen += cue.text.length + (currentCues.length > 1 ? 1 : 0);
  }

  if (currentCues.length > 0) {
    groups.push({
      cues: currentCues,
      text: currentCues.map((c) => c.text).join(" "),
    });
  }

  return groups;
}

/**
 * Splits a multi-paragraph TTS PCM recording back into N individual cue PCM
 * segments by finding the N-1 most natural silence valleys near proportional
 * text-length boundaries. Falls back cleanly to lowest-RMS frames if needed.
 */
function splitPcmIntoCueSegments(
  pcm: Int16Array,
  sampleRate: number,
  cues: SrtCue[]
): Int16Array[] {
  if (cues.length <= 1 || pcm.length === 0) {
    return [pcm];
  }

  const frameSize = Math.max(1, Math.round(sampleRate * 0.02)); // 20ms frames
  const numFrames = Math.floor(pcm.length / frameSize);
  if (numFrames < cues.length * 4) {
    // Audio is very short; proportional fallback
    const weights = cues.map((c) => Math.max(4, c.text.length + 6));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const segments: Int16Array[] = [];
    let offset = 0;
    for (let i = 0; i < cues.length; i++) {
      const end =
        i === cues.length - 1
          ? pcm.length
          : Math.min(pcm.length, offset + Math.round((weights[i] / totalW) * pcm.length));
      segments.push(pcm.slice(offset, end));
      offset = end;
    }
    return segments;
  }

  const rms = new Float32Array(numFrames);
  const nonZeroRms: number[] = [];
  for (let f = 0; f < numFrames; f++) {
    const start = f * frameSize;
    let sumSq = 0;
    for (let i = start; i < start + frameSize; i++) {
      const s = pcm[i];
      sumSq += s * s;
    }
    const val = Math.sqrt(sumSq / frameSize);
    rms[f] = val;
    if (val > 80) nonZeroRms.push(val);
  }

  nonZeroRms.sort((a, b) => a - b);
  const medianSpeechRms =
    nonZeroRms.length > 0
      ? nonZeroRms[Math.floor(nonZeroRms.length * 0.5)]
      : 1000;
  const silenceThreshold = Math.max(140, medianSpeechRms * 0.16);

  // Collect silence valleys of at least 120ms (6 frames)
  interface Valley {
    start: number;
    end: number;
    mid: number;
    len: number;
    avgRms: number;
  }
  const valleys: Valley[] = [];
  let inSilence = false;
  let vStart = 0;
  let vRmsSum = 0;
  for (let f = 0; f < numFrames; f++) {
    const isSilent = rms[f] <= silenceThreshold;
    if (isSilent && !inSilence) {
      inSilence = true;
      vStart = f;
      vRmsSum = rms[f];
    } else if (isSilent && inSilence) {
      vRmsSum += rms[f];
    } else if (!isSilent && inSilence) {
      const len = f - vStart;
      if (len >= 6 && vStart > 3 && f < numFrames - 3) {
        valleys.push({
          start: vStart,
          end: f,
          mid: Math.floor((vStart + f) / 2),
          len,
          avgRms: vRmsSum / len,
        });
      }
      inSilence = false;
    }
  }

  // Compute expected cumulative boundary frame positions
  const weights = cues.map((c) => Math.max(4, c.text.length + 8));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const expectedBoundaries: number[] = [];
  let cumW = 0;
  for (let i = 0; i < cues.length - 1; i++) {
    cumW += weights[i];
    expectedBoundaries.push((cumW / totalWeight) * numFrames);
  }

  const numSplits = cues.length - 1;
  const splitFrames: number[] = new Array(numSplits);

  if (valleys.length >= numSplits) {
    // Dynamic programming to pick the globally optimal increasing sequence of valleys
    const V = valleys.length;
    const NEG_INF = -1e15;
    const dp: number[][] = Array.from({ length: numSplits }, () =>
      new Array(V).fill(NEG_INF)
    );
    const parent: number[][] = Array.from({ length: numSplits }, () =>
      new Array(V).fill(-1)
    );

    const scoreValley = (k: number, vIdx: number): number => {
      const v = valleys[vIdx];
      const expected = expectedBoundaries[k];
      const distRatio = Math.abs(v.mid - expected) / numFrames;
      // Favor longer pauses close to the expected proportional offset
      const durationBonus = Math.min(3.5, v.len / 12);
      return durationBonus - distRatio * 10;
    };

    for (let v = 0; v < V; v++) {
      dp[0][v] = scoreValley(0, v);
    }

    for (let k = 1; k < numSplits; k++) {
      let bestPrevScore = NEG_INF;
      let bestPrevIdx = -1;
      for (let v = k; v < V; v++) {
        if (dp[k - 1][v - 1] > bestPrevScore) {
          bestPrevScore = dp[k - 1][v - 1];
          bestPrevIdx = v - 1;
        }
        if (bestPrevIdx >= 0) {
          dp[k][v] = bestPrevScore + scoreValley(k, v);
          parent[k][v] = bestPrevIdx;
        }
      }
    }

    let bestEnd = numSplits - 1;
    for (let v = numSplits; v < V; v++) {
      if (dp[numSplits - 1][v] > dp[numSplits - 1][bestEnd]) {
        bestEnd = v;
      }
    }

    let cur = bestEnd;
    for (let k = numSplits - 1; k >= 0; k--) {
      splitFrames[k] = valleys[cur].mid;
      cur = parent[k][cur];
    }
  } else {
    // Fallback: pick lowest-energy frame within a window around each expected boundary
    let minFrame = 2;
    for (let k = 0; k < numSplits; k++) {
      const expected = expectedBoundaries[k];
      const remaining = numSplits - k;
      const maxFrame = numFrames - remaining * 3;
      const windowHalf = Math.max(8, Math.round((numFrames / cues.length) * 0.4));
      const searchStart = Math.max(minFrame, Math.floor(expected - windowHalf));
      const searchEnd = Math.min(maxFrame, Math.ceil(expected + windowHalf));

      let bestF = Math.max(minFrame, Math.min(maxFrame, Math.round(expected)));
      let bestVal = Infinity;
      for (let f = searchStart; f <= searchEnd; f++) {
        if (rms[f] < bestVal) {
          bestVal = rms[f];
          bestF = f;
        }
      }
      splitFrames[k] = bestF;
      minFrame = bestF + 2;
    }
  }

  const segments: Int16Array[] = [];
  let startSample = 0;
  for (let k = 0; k < numSplits; k++) {
    const endSample = Math.max(
      startSample,
      Math.min(pcm.length, splitFrames[k] * frameSize)
    );
    segments.push(pcm.slice(startSample, endSample));
    startSample = endSample;
  }
  segments.push(pcm.slice(startSample, pcm.length));
  return segments;
}

function extractErrorDetails(err: unknown): { status: number; message: string } {
  const rawMessage =
    err instanceof Error ? err.message : "Unexpected server error.";
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|503)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 500;

  if (status === 403 || rawMessage.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      message:
        "Gemini API permission denied. Please verify your GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (status === 429 || rawMessage.includes("RESOURCE_EXHAUSTED")) {
    if (isHardQuotaError(rawMessage)) {
      const modelMatch = rawMessage.match(/"model"\s*:\s*"([^"]+)"|model:\s*([a-z0-9.-]+)/i);
      const modelName = modelMatch?.[1] || modelMatch?.[2] || "this model";
      const limitMatch = rawMessage.match(/limit:\s*(\d+)|"quotaValue"\s*:\s*"(\d+)"/i);
      const limitVal = limitMatch?.[1] || limitMatch?.[2];
      const resetMatch = rawMessage.match(/retry\s+in\s+([0-9hms.]+)/i);
      const resetText = resetMatch?.[1] ? ` (resets in ~${resetMatch[1].replace(/\.\d+s$/, "s")})` : "";
      const limitText = limitVal ? ` (${limitVal} requests/day)` : "";
      const otherModelLabel =
        modelName.includes("lite") ? "Expressive" : "Fast Standard";

      return {
        status: 429,
        message: `Free Tier daily quota reached on ${modelName}${limitText}${resetText}. Switch Speech Engine to ${otherModelLabel} to use its separate daily quota, or attach a billing-enabled API key in Settings > Secrets.`,
      };
    }
    const retryMs = parseRetryDelayMs(rawMessage);
    const waitHint = retryMs
      ? ` Please wait about ${Math.ceil(retryMs / 1000)} seconds before retrying.`
      : " Wait a minute and try again.";
    return {
      status: 429,
      message: `Rate limit reached on the Gemini API.${waitHint} Continuous Voiceover mode uses fewer API requests.`,
    };
  }
  if (status === 400 && rawMessage.includes("API_KEY_INVALID")) {
    return {
      status: 400,
      message:
        "Invalid Gemini API key. Please check your key in Settings > Secrets.",
    };
  }
  return { status, message: rawMessage };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "10mb" }));

  app.post("/api/tts", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.",
        });
        return;
      }

      const rawText = typeof req.body?.text === "string" ? req.body.text : "";
      const text = rawText.trim();
      if (!text) {
        res.status(400).json({ error: "Narration script cannot be empty." });
        return;
      }
      if (text.length > 5000) {
        res.status(400).json({
          error: "Script exceeds 5,000 characters for a single short-video take.",
        });
        return;
      }

      const voiceName = ALLOWED_VOICES.has(req.body?.voiceName)
        ? String(req.body.voiceName)
        : "Charon";
      const model = ALLOWED_MODELS.has(req.body?.model)
        ? String(req.body.model)
        : "gemini-3.8-flash-lite-tts";
      const bitrateKbps = ALLOWED_BITRATES.has(Number(req.body?.bitrateKbps))
        ? Number(req.body.bitrateKbps)
        : 192;
      const stylePrompt =
        typeof req.body?.stylePrompt === "string" &&
        req.body.stylePrompt.trim().length > 0
          ? req.body.stylePrompt.trim().slice(0, 300)
          : "Intriguing, crisp short-video documentary narrator with clear pacing and dramatic emphasis.";
      const normalizeAudio = req.body?.normalizeAudio !== false;
      const trimSilence = req.body?.trimSilence !== false;

      const parsed = await synthesizeSpeechWav(
        text,
        voiceName,
        stylePrompt,
        model
      );

      let processedPcm = parsed.pcm;
      if (trimSilence) {
        processedPcm = trimEdgeSilence(
          processedPcm,
          parsed.sampleRate,
          parsed.numChannels
        );
      }
      if (normalizeAudio) {
        processedPcm = normalizePcm(processedPcm);
      }

      const mp3Buffer = encodePcmToMp3(
        processedPcm,
        parsed.sampleRate,
        parsed.numChannels,
        bitrateKbps
      );

      const durationSeconds = Number(
        (
          processedPcm.length /
          (parsed.sampleRate * Math.max(1, parsed.numChannels))
        ).toFixed(2)
      );
      const waveformPeaks = computeWaveformPeaks(processedPcm, 88);

      res.json({
        audioBase64: mp3Buffer.toString("base64"),
        mimeType: "audio/mpeg",
        durationSeconds,
        sampleRate: parsed.sampleRate,
        bitrateKbps,
        fileSizeBytes: mp3Buffer.length,
        waveformPeaks,
        voiceName,
        model,
      });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/optimize-script", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.",
        });
        return;
      }

      const rawText = typeof req.body?.text === "string" ? req.body.text : "";
      const text = rawText.trim();
      const mode =
        typeof req.body?.mode === "string" ? req.body.mode : "shorts_pacing";

      if (!text) {
        res.status(400).json({ error: "Please enter narration text first." });
        return;
      }

      let instruction =
        "Refine this short-video voiceover script so it sounds punchy, rhythmic, and natural when spoken aloud for YouTube Shorts, Reels, or TikTok. Keep all core facts intact, preserve short sentences for breath control, and return ONLY the plain narration script text without markdown, stage directions, or commentary.";

      if (mode === "translate_id") {
        instruction =
          "Translate and adapt this short-video voiceover narration into natural, engaging spoken Indonesian suitable for TikTok/Reels/Shorts storytelling. Keep every fact accurate (including 2006, Seattle, seven crows, 17 years). Return ONLY the plain Indonesian narration script without markdown or extra commentary.";
      } else if (mode === "expressive_cues") {
        instruction =
          "Keep the exact wording of this narration script intact, and subtly insert at most 2-3 natural Gemini TTS expressive breath cues (<breath>) only where a short-video narrator would pause for dramatic tension. Return ONLY the plain script text.";
      }

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `${instruction}\n\nScript:\n${text}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const refined = response.text?.trim();
      if (!refined) {
        res.status(502).json({ error: "Unable to refine script." });
        return;
      }

      res.json({ text: refined });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/srt-to-mp3", async (req, res) => {
    const wantsStream = req.body?.stream === true;
    const sendSse = (event: string, data: unknown) => {
      if (!wantsStream || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.",
        });
        return;
      }

      const rawSrt =
        typeof req.body?.srtContent === "string" ? req.body.srtContent : "";
      if (!rawSrt.trim()) {
        res.status(400).json({ error: "Please upload or paste an .srt file." });
        return;
      }

      const parsedCues = parseSrtContent(rawSrt);
      if (parsedCues.length === 0) {
        res.status(400).json({
          error:
            "No valid subtitle cues found. Check that your .srt uses HH:MM:SS,mmm --> HH:MM:SS,mmm timestamps.",
        });
        return;
      }

      if (wantsStream) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
      }

      const voiceName = ALLOWED_VOICES.has(req.body?.voiceName)
        ? String(req.body.voiceName)
        : "Charon";
      const model = ALLOWED_MODELS.has(req.body?.model)
        ? String(req.body.model)
        : "gemini-3.8-flash-lite-tts";
      const bitrateKbps = ALLOWED_BITRATES.has(Number(req.body?.bitrateKbps))
        ? Number(req.body.bitrateKbps)
        : 192;
      const syncMode =
        req.body?.syncMode === "continuous" ? "continuous" : "timeline";
      const stylePrompt =
        typeof req.body?.stylePrompt === "string" &&
        req.body.stylePrompt.trim().length > 0
          ? req.body.stylePrompt.trim().slice(0, 300)
          : "Intriguing, crisp short-video documentary narrator with clear pacing and dramatic emphasis.";
      const normalizeAudio = req.body?.normalizeAudio !== false;

      const combinedText = parsedCues.map((c) => c.text).join(" ");

      if (syncMode === "continuous") {
        // Chunk long SRT scripts automatically so unlimited cues use minimal API calls
        const cueGroups = chunkCuesByCharLimit(parsedCues, 4500);
        const pcmParts: Int16Array[] = [];
        const actualCues: SrtCue[] = [];
        let masterSampleRate = 24000;
        let masterChannels = 1;
        let cursorSec = 0;

        for (let g = 0; g < cueGroups.length; g++) {
          const group = cueGroups[g];
          sendSse("progress", {
            current: g + 1,
            total: cueGroups.length,
            message:
              cueGroups.length === 1
                ? `Synthesizing all ${parsedCues.length} cues in 1 request...`
                : `Synthesizing part ${g + 1} of ${cueGroups.length} (cues ${group.cues[0].index}–${group.cues[group.cues.length - 1].index})...`,
          });

          const parsed = await synthesizeSpeechWav(
            group.text,
            voiceName,
            stylePrompt,
            model,
            {
              onWait: (waitSec, attempt, maxRetries) => {
                sendSse("progress", {
                  current: g + 1,
                  total: cueGroups.length,
                  message: `API rate limit reached — waiting ${waitSec}s (retry ${attempt}/${maxRetries})...`,
                });
              },
            }
          );
          if (g === 0) {
            masterSampleRate = parsed.sampleRate;
            masterChannels = parsed.numChannels;
          }

          let processedPcm = trimEdgeSilence(
            parsed.pcm,
            parsed.sampleRate,
            parsed.numChannels
          );
          if (
            parsed.sampleRate !== masterSampleRate &&
            parsed.sampleRate > 0
          ) {
            const targetLen = Math.round(
              (processedPcm.length * masterSampleRate) / parsed.sampleRate
            );
            processedPcm = resamplePcmToLength(processedPcm, targetLen);
          }
          if (normalizeAudio) {
            processedPcm = normalizePcm(processedPcm);
          }

          const chunkDurationSec =
            processedPcm.length /
            (masterSampleRate * Math.max(1, masterChannels));

          const weights = group.cues.map((c) => Math.max(4, c.text.length + 6));
          const totalWeight = weights.reduce((acc, w) => acc + w, 0);
          let localCursor = cursorSec;
          for (let idx = 0; idx < group.cues.length; idx++) {
            const cue = group.cues[idx];
            const share = (weights[idx] / totalWeight) * chunkDurationSec;
            const startSec = Number(localCursor.toFixed(2));
            const endSec =
              idx === group.cues.length - 1
                ? Number((cursorSec + chunkDurationSec).toFixed(2))
                : Number((localCursor + share).toFixed(2));
            localCursor += share;
            actualCues.push({
              index: cue.index,
              startSec,
              endSec,
              text: cue.text,
            });
          }

          pcmParts.push(processedPcm);
          cursorSec += chunkDurationSec + 0.08;

          if (g < cueGroups.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, 1200));
          }
        }

        sendSse("progress", {
          current: cueGroups.length,
          total: cueGroups.length,
          message: "Encoding MP3 audio...",
        });

        const gapSamples =
          Math.round(masterSampleRate * 0.08) * Math.max(1, masterChannels);
        const mergedPcm = concatPcmArrays(pcmParts, gapSamples);
        const finalPcm = normalizeAudio ? normalizePcm(mergedPcm) : mergedPcm;

        const mp3Buffer = encodePcmToMp3(
          finalPcm,
          masterSampleRate,
          masterChannels,
          bitrateKbps
        );
        const durationSeconds = Number(
          (
            finalPcm.length /
            (masterSampleRate * Math.max(1, masterChannels))
          ).toFixed(2)
        );
        const waveformPeaks = computeWaveformPeaks(finalPcm, 88);

        const payload = {
          audioBase64: mp3Buffer.toString("base64"),
          mimeType: "audio/mpeg",
          durationSeconds,
          sampleRate: masterSampleRate,
          bitrateKbps,
          fileSizeBytes: mp3Buffer.length,
          waveformPeaks,
          voiceName,
          model,
          cues: actualCues,
          combinedText,
        };
        if (wantsStream) {
          sendSse("done", payload);
          res.end();
        } else {
          res.json(payload);
        }
        return;
      }

      // Timeline-synced synthesis: pack up to 80 cues / 3,800 chars into 1 API request
      // to protect strict Free Tier daily quotas, then split cleanly back onto cue timestamps.
      const timelineGroups = chunkCuesByCharLimit(parsedCues, 3800, 80);
      const cueAudios: Array<{
        cue: SrtCue;
        pcm: Int16Array;
        sampleRate: number;
      }> = [];
      const batchStylePrompt = `${stylePrompt} Read each separate paragraph as an independent subtitle cue with a clear 0.9-second silent pause between paragraphs.`;

      for (let g = 0; g < timelineGroups.length; g++) {
        const group = timelineGroups[g];
        sendSse("progress", {
          current: g + 1,
          total: timelineGroups.length,
          message: `Synthesizing group ${g + 1} of ${timelineGroups.length} (cues ${group.cues[0].index}–${group.cues[group.cues.length - 1].index})...`,
        });

        const batchText =
          group.cues.length === 1
            ? group.cues[0].text
            : group.cues.map((c) => c.text).join("\n\n");

        const wav = await synthesizeSpeechWav(
          batchText,
          voiceName,
          group.cues.length === 1 ? stylePrompt : batchStylePrompt,
          model,
          {
            onWait: (waitSec, attempt, maxRetries) => {
              sendSse("progress", {
                current: g + 1,
                total: timelineGroups.length,
                message: `API rate limit reached — waiting ${waitSec}s (retry ${attempt}/${maxRetries})...`,
              });
            },
          }
        );

        const trimmedBatch = trimEdgeSilence(
          wav.pcm,
          wav.sampleRate,
          wav.numChannels
        );
        // Convert to mono Int16Array if stereo
        let monoBatch = trimmedBatch;
        if (wav.numChannels === 2) {
          const monoLen = Math.floor(trimmedBatch.length / 2);
          monoBatch = new Int16Array(monoLen);
          for (let i = 0; i < monoLen; i++) {
            monoBatch[i] = Math.round(
              (trimmedBatch[i * 2] + trimmedBatch[i * 2 + 1]) / 2
            );
          }
        }

        const segments = splitPcmIntoCueSegments(
          monoBatch,
          wav.sampleRate,
          group.cues
        );
        for (let k = 0; k < group.cues.length; k++) {
          let segPcm = trimEdgeSilence(segments[k], wav.sampleRate, 1);
          if (normalizeAudio && segPcm.length > 0) {
            segPcm = normalizePcm(segPcm);
          }
          cueAudios.push({
            cue: group.cues[k],
            pcm: segPcm,
            sampleRate: wav.sampleRate,
          });
        }

        if (g < timelineGroups.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }

      sendSse("progress", {
        current: timelineGroups.length,
        total: timelineGroups.length,
        message: "Aligning cue timestamps and encoding MP3...",
      });

      const masterSampleRate = cueAudios[0]?.sampleRate || 24000;
      const placements: Array<{
        index: number;
        text: string;
        startSample: number;
        pcm: Int16Array;
      }> = [];

      let cursorSample = 0;
      const minGapSamples = Math.round(masterSampleRate * 0.08);

      for (let i = 0; i < cueAudios.length; i++) {
        const item = cueAudios[i];
        const nextItem = cueAudios[i + 1];
        let cuePcm = item.pcm;

        if (item.sampleRate !== masterSampleRate && item.sampleRate > 0) {
          const targetLen = Math.round(
            (cuePcm.length * masterSampleRate) / item.sampleRate
          );
          cuePcm = resamplePcmToLength(cuePcm, targetLen);
        }

        const desiredStartSample = Math.round(
          item.cue.startSec * masterSampleRate
        );
        const startSample = Math.max(cursorSample, desiredStartSample);

        if (nextItem) {
          const nextStartSample = Math.round(
            nextItem.cue.startSec * masterSampleRate
          );
          const availableSamples =
            nextStartSample - startSample - minGapSamples;
          if (
            availableSamples > masterSampleRate * 0.35 &&
            cuePcm.length > availableSamples
          ) {
            // Smoothly tighten up to 1.22x to stay locked to the SRT timeline without harsh pitch shift
            const minResampledLen = Math.round(cuePcm.length / 1.22);
            const targetLen = Math.max(availableSamples, minResampledLen);
            cuePcm = resamplePcmToLength(cuePcm, targetLen);
          }
        }

        placements.push({
          index: item.cue.index,
          text: item.cue.text,
          startSample,
          pcm: cuePcm,
        });
        cursorSample = startSample + cuePcm.length + minGapSamples;
      }

      const lastPlacement = placements[placements.length - 1];
      const srtEndSample = Math.round(
        parsedCues[parsedCues.length - 1].endSec * masterSampleRate
      );
      const totalSamples = Math.max(
        srtEndSample,
        lastPlacement ? lastPlacement.startSample + lastPlacement.pcm.length : 0
      );

      const masterPcm = new Int16Array(totalSamples);
      const actualCues: SrtCue[] = [];

      for (const p of placements) {
        masterPcm.set(p.pcm, p.startSample);
        actualCues.push({
          index: p.index,
          startSec: Number((p.startSample / masterSampleRate).toFixed(2)),
          endSec: Number(
            ((p.startSample + p.pcm.length) / masterSampleRate).toFixed(2)
          ),
          text: p.text,
        });
      }

      const finalPcm = normalizeAudio ? normalizePcm(masterPcm) : masterPcm;
      const mp3Buffer = encodePcmToMp3(
        finalPcm,
        masterSampleRate,
        1,
        bitrateKbps
      );
      const durationSeconds = Number(
        (finalPcm.length / masterSampleRate).toFixed(2)
      );
      const waveformPeaks = computeWaveformPeaks(finalPcm, 88);

      const payload = {
        audioBase64: mp3Buffer.toString("base64"),
        mimeType: "audio/mpeg",
        durationSeconds,
        sampleRate: masterSampleRate,
        bitrateKbps,
        fileSizeBytes: mp3Buffer.length,
        waveformPeaks,
        voiceName,
        model,
        cues: actualCues,
        combinedText,
      };
      if (wantsStream) {
        sendSse("done", payload);
        res.end();
      } else {
        res.json(payload);
      }
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      if (wantsStream && res.headersSent) {
        sendSse("error", { status, error: message });
        res.end();
      } else {
        res.status(status).json({ error: message });
      }
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
