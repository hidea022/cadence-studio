import type { CaptionCue } from "../types/narration";

/**
 * Strips expressive SSML-like cue tokens (<breath>, <gasp>, <laugh>) for clean
 * caption display and word-count estimation.
 */
export function stripVocalCues(text: string): string {
  return text
    .replace(/<(breath|gasp|laugh|sigh)>/gi, " ")
    .replace(/\|[^|]+\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitIntoSentences(text: string): string[] {
  const cleaned = stripVocalCues(text);
  if (!cleaned) return [];
  const matches = cleaned.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
  if (!matches) return [cleaned];
  return matches.map((s) => s.trim()).filter(Boolean);
}

export function buildCaptionCues(
  text: string,
  totalDurationSec: number
): CaptionCue[] {
  const sentences = splitIntoSentences(text);
  if (sentences.length === 0 || totalDurationSec <= 0) return [];

  // Weight duration by character/word count plus a slight pause weight per sentence
  const weights = sentences.map((s) => Math.max(4, s.length + 6));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  let cursor = 0;
  return sentences.map((sentence, idx) => {
    const share = (weights[idx] / totalWeight) * totalDurationSec;
    const startSec = Number(cursor.toFixed(2));
    const endSec =
      idx === sentences.length - 1
        ? Number(totalDurationSec.toFixed(2))
        : Number((cursor + share).toFixed(2));
    cursor += share;
    return {
      index: idx + 1,
      startSec,
      endSec,
      text: sentence,
    };
  });
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);

  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad3 = (n: number) => String(n).padStart(3, "0");

  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(ms)}`;
}

export function buildSrtString(cues: CaptionCue[]): string {
  return cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${cue.text}\n`
    )
    .join("\n");
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function createFileNameSlug(text: string, voiceName: string): string {
  const words = stripVocalCues(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
    .join("-");
  const base = words || "narration";
  return `${base}-${voiceName.toLowerCase()}`;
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

export function parseSrtContent(rawSrt: string): CaptionCue[] {
  const normalized = rawSrt.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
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

