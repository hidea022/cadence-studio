import { Download, Play } from "lucide-react";
import type { GeneratedTake } from "../types/narration";
import { formatBytes, formatTimecode } from "../utils/captions";

interface TakeHistoryProps {
  takes: GeneratedTake[];
  activeTakeId: string | null;
  onSelectTake: (take: GeneratedTake) => void;
}

export function TakeHistory({
  takes,
  activeTakeId,
  onSelectTake,
}: TakeHistoryProps) {
  const handleDownload = (take: GeneratedTake) => {
    const a = document.createElement("a");
    a.href = take.mp3Url;
    a.download = `${take.fileNameSlug}-${take.bitrateKbps}kbps.mp3`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <section
      id="export-library"
      className="bg-white border border-slate-200 rounded-xl p-6"
    >
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Session Takes
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Compare voices and download any generated MP3 from this session
          </p>
        </div>
        <span className="text-xs font-mono text-slate-500 tabular-nums">
          {takes.length} {takes.length === 1 ? "take" : "takes"}
        </span>
      </div>

      {takes.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-500">
          Generated MP3 takes will appear here so you can compare voices and
          re-download at any time.
        </div>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-3 pr-4">Take</th>
                <th className="py-3 px-4">Source</th>
                <th className="py-3 px-4">Voice</th>
                <th className="py-3 px-4">Style</th>
                <th className="py-3 px-4 text-right">Duration</th>
                <th className="py-3 px-4 text-right">Size</th>
                <th className="py-3 pl-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {takes.map((take, idx) => {
                const isActive = take.id === activeTakeId;
                return (
                  <tr
                    key={take.id}
                    className={`h-11 transition-colors ${
                      isActive ? "bg-blue-50/50" : "hover:bg-slate-50"
                    }`}
                  >
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      #{takes.length - idx}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {take.sourceLabel}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {take.voiceName}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {take.styleLabel}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {formatTimecode(take.durationSeconds)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatBytes(take.fileSizeBytes)} · {take.bitrateKbps}k
                    </td>
                    <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectTake(take)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                            isActive
                              ? "bg-blue-600 text-white"
                              : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                          }`}
                        >
                          <Play className="w-3 h-3" />
                          <span>{isActive ? "Loaded" : "Load"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(take)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>MP3</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
