import React, { useRef, useState } from "react";
import { FileUp, FileText, Trash2 } from "lucide-react";
import type { CaptionCue, SrtSyncMode } from "../types/narration";
import { formatTimecode } from "../utils/captions";

interface SrtUploaderPanelProps {
  srtContent: string;
  srtFileName: string | null;
  parsedCues: CaptionCue[];
  syncMode: SrtSyncMode;
  onSyncModeChange: (mode: SrtSyncMode) => void;
  onSrtChange: (content: string, fileName: string | null) => void;
  onLoadSampleSrt: () => void;
}

export function SrtUploaderPanel({
  srtContent,
  srtFileName,
  parsedCues,
  syncMode,
  onSyncModeChange,
  onSrtChange,
  onLoadSampleSrt,
}: SrtUploaderPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [viewMode, setViewMode] = useState<"cues" | "raw">("cues");
  const [fileError, setFileError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setFileError(null);
    if (
      !file.name.toLowerCase().endsWith(".srt") &&
      file.type &&
      !file.type.includes("text") &&
      !file.type.includes("subrip")
    ) {
      setFileError("Please select a valid .srt subtitle file.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFileError("Subtitle file is too large (maximum 5 MB).");
      return;
    }
    const text = await file.text();
    onSrtChange(text, file.name);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const totalTimelineSec =
    parsedCues.length > 0 ? parsedCues[parsedCues.length - 1].endSec : 0;
  const wordCount = parsedCues
    .map((c) => c.text)
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            SRT Subtitle File to MP3
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Upload an .srt subtitle file to synthesize a timed MP3 voiceover
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onLoadSampleSrt}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5 text-blue-600" />
            <span>Load Sample SRT</span>
          </button>

          {srtContent && (
            <button
              type="button"
              onClick={() => {
                setFileError(null);
                onSrtChange("", null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragActive(true);
        }}
        onDragLeave={() => setIsDragActive(false)}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
          isDragActive
            ? "border-blue-600 bg-blue-50/60"
            : "border-slate-300 bg-slate-50/50"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".srt,text/plain"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = "";
          }}
        />

        <div className="mx-auto w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600">
          <FileUp className="w-4 h-4" />
        </div>
        <p className="mt-2.5 text-sm font-medium text-slate-900">
          {srtFileName
            ? `Loaded: ${srtFileName}`
            : "Drop your .srt subtitle file here"}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Supports standard SubRip (.srt) timestamps with unlimited cues
        </p>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-3.5 inline-flex items-center justify-center px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          Choose .SRT File
        </button>

        {fileError && (
          <p className="mt-2.5 text-xs font-medium text-red-600" role="alert">
            {fileError}
          </p>
        )}
      </div>

      {/* Timing Sync Mode */}
      <div>
        <span className="block text-xs font-semibold text-slate-700 mb-2">
          Audio Timing Mode
        </span>
        <div
          className="grid grid-cols-1 sm:grid-cols-2 gap-2"
          role="group"
          aria-label="SRT audio timing mode"
        >
          <button
            type="button"
            onClick={() => onSyncModeChange("timeline")}
            aria-pressed={syncMode === "timeline"}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              syncMode === "timeline"
                ? "border-blue-600 bg-blue-50/60"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <div className="text-sm font-semibold text-slate-900">
              Sync to SRT Timestamps
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Places each spoken line at its exact cue start time with silence
              gaps preserved.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onSyncModeChange("continuous")}
            aria-pressed={syncMode === "continuous"}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              syncMode === "continuous"
                ? "border-blue-600 bg-blue-50/60"
                : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <div className="text-sm font-semibold text-slate-900">
              Continuous Voiceover
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              Reads all subtitle cues seamlessly in one natural flow without
              timestamp pauses.
            </p>
          </button>
        </div>
      </div>

      {/* Cue Inspector / Raw SRT Editor */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div className="text-xs font-mono text-slate-500 tabular-nums">
            {parsedCues.length} cues · {wordCount} words ·{" "}
            {formatTimecode(totalTimelineSec)} timeline
          </div>

          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="group"
            aria-label="SRT view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode("cues")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === "cues"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Cue Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode("raw")}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === "raw"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Raw .SRT
            </button>
          </div>
        </div>

        {viewMode === "raw" ? (
          <textarea
            rows={8}
            value={srtContent}
            onChange={(e) => onSrtChange(e.target.value, srtFileName)}
            placeholder={`1\n00:00:00,000 --> 00:00:02,200\nCrows can remember your face.`}
            className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-3 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors resize-y"
          />
        ) : parsedCues.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-8 text-center text-xs text-slate-500">
            Upload an .srt file, switch to Raw .SRT to paste subtitle text, or
            click Load Sample SRT above.
          </div>
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="py-2 pl-3 pr-2 w-10">#</th>
                  <th className="py-2 px-2 w-36">Timestamp</th>
                  <th className="py-2 pl-2 pr-3">Subtitle Text</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {parsedCues.map((cue) => (
                  <tr key={cue.index} className="hover:bg-slate-50/80">
                    <td className="py-2 pl-3 pr-2 font-mono text-slate-400 tabular-nums align-top">
                      {cue.index}
                    </td>
                    <td className="py-2 px-2 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap align-top">
                      {formatTimecode(cue.startSec)} –{" "}
                      {formatTimecode(cue.endSec)}
                    </td>
                    <td className="py-2 pl-2 pr-3 text-slate-800 leading-relaxed">
                      {cue.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
