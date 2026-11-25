import React, { useEffect, useRef, useState } from 'react';
import {
  Volume2,
  VolumeX,
  Trash2,
  Copy,
  SlidersHorizontal,
  Music,
  FileAudio,
  ChevronDown,
  ChevronUp,
  RotateCcw,
} from 'lucide-react';
import {
  MixerTrack,
  getTrackClipDuration,
  formatTimeSec,
} from '../../core/audio/audioMixer';

interface WaveformTrackRowProps {
  track: MixerTrack;
  index: number;
  isAudible: boolean;
  pixelsPerSec: number;
  timelineWidthPx: number;
  currentTimeSec: number;
  snapPointsSec: number[];
  onChange: (trackId: string, patch: Partial<MixerTrack>) => void;
  onDuplicate: (trackId: string) => void;
  onDelete: (trackId: string) => void;
  onSeek: (sec: number) => void;
}

type DragMode = 'move' | 'trim-left' | 'trim-right';

/**
 * 1トラック分の操作パネル＋波形クリップ行
 */
export const WaveformTrackRow: React.FC<WaveformTrackRowProps> = ({
  track,
  index,
  isAudible,
  pixelsPerSec,
  timelineWidthPx,
  currentTimeSec,
  snapPointsSec,
  onChange,
  onDuplicate,
  onDelete,
  onSeek,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);
  const [snapIndicatorSec, setSnapIndicatorSec] = useState<number | null>(null);

  const clipDuration = getTrackClipDuration(track);
  const clipLeftPx = track.offsetSec * pixelsPerSec;
  const clipWidthPx = Math.max(16, clipDuration * pixelsPerSec);
  const fadeInPx = Math.min(clipWidthPx * 0.5, track.fadeInSec * pixelsPerSec);
  const fadeOutPx = Math.min(clipWidthPx * 0.5, track.fadeOutSec * pixelsPerSec);

  // Canvas への高精細波形描画
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(16, Math.round(clipWidthPx));
    const height = 64;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, width, height);

    // センターライン
    const midY = height / 2;
    ctx.strokeStyle = track.color.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // トリム範囲に対応するピーク配列の範囲を描画
    const peaks = track.peaks;
    if (peaks.length === 0 || track.duration <= 0) return;

    const startRatio = Math.max(0, Math.min(1, track.trimStartSec / track.duration));
    const endRatio = Math.max(startRatio, Math.min(1, track.trimEndSec / track.duration));

    ctx.fillStyle = isAudible ? track.color.wave : '#94a3b8';

    const barWidth = 2;
    const barGap = 1;
    const stepPx = barWidth + barGap;
    const barCount = Math.max(1, Math.floor(width / stepPx));
    const ampScale = Math.min(1.3, Math.max(0.15, track.volume));

    for (let i = 0; i < barCount; i++) {
      const ratioInClip = i / barCount;
      const nextRatioInClip = (i + 1) / barCount;
      const peakStartIdx = Math.floor((startRatio + ratioInClip * (endRatio - startRatio)) * peaks.length);
      const peakEndIdx = Math.max(
        peakStartIdx + 1,
        Math.ceil((startRatio + nextRatioInClip * (endRatio - startRatio)) * peaks.length)
      );

      let maxPeak = 0;
      for (let p = peakStartIdx; p < Math.min(peaks.length, peakEndIdx); p++) {
        if (peaks[p] > maxPeak) maxPeak = peaks[p];
      }

      // フェードイン・フェードアウトの視覚反映
      const secInClip = ratioInClip * clipDuration;
      let fadeFactor = 1;
      if (track.fadeInSec > 0 && secInClip < track.fadeInSec) {
        fadeFactor = Math.min(fadeFactor, secInClip / track.fadeInSec);
      }
      if (track.fadeOutSec > 0 && secInClip > clipDuration - track.fadeOutSec) {
        fadeFactor = Math.min(fadeFactor, (clipDuration - secInClip) / track.fadeOutSec);
      }

      const scaled = Math.min(1, maxPeak * ampScale * Math.max(0.05, fadeFactor));
      const barH = Math.max(2, scaled * (height - 10));
      const x = i * stepPx;
      const y = midY - barH / 2;
      ctx.fillRect(x, y, barWidth, barH);
    }
  }, [
    track.peaks,
    track.duration,
    track.trimStartSec,
    track.trimEndSec,
    track.volume,
    track.fadeInSec,
    track.fadeOutSec,
    track.color,
    clipWidthPx,
    clipDuration,
    isAudible,
  ]);

  // ドラッグ操作（クリップ移動・左右トリミング）
  const startDrag = (e: React.MouseEvent, mode: DragMode) => {
    e.preventDefault();
    e.stopPropagation();

    const startClientX = e.clientX;
    const initOffset = track.offsetSec;
    const initTrimStart = track.trimStartSec;
    const initTrimEnd = track.trimEndSec;
    const minClipSec = 0.1;
    const snapThresholdSec = 8 / Math.max(10, pixelsPerSec);

    setDragMode(mode);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaPx = moveEvent.clientX - startClientX;
      const deltaSec = deltaPx / pixelsPerSec;

      if (mode === 'move') {
        let nextOffset = Math.max(0, initOffset + deltaSec);
        let snappedSec: number | null = null;

        // Shift キー未押下時は 0秒や他トラックの開始・終了位置に軽く吸着
        if (!moveEvent.shiftKey) {
          const curClipDur = initTrimEnd - initTrimStart;
          const nextEnd = nextOffset + curClipDur;
          let bestDist = snapThresholdSec;

          for (const sp of snapPointsSec) {
            const distStart = Math.abs(nextOffset - sp);
            if (distStart < bestDist) {
              bestDist = distStart;
              nextOffset = sp;
              snappedSec = sp;
            }
            const distEnd = Math.abs(nextEnd - sp);
            if (distEnd < bestDist) {
              bestDist = distEnd;
              nextOffset = Math.max(0, sp - curClipDur);
              snappedSec = sp;
            }
          }
        }

        setSnapIndicatorSec(snappedSec);
        onChange(track.id, { offsetSec: Math.round(nextOffset * 100) / 100 });
      } else if (mode === 'trim-left') {
        const maxDelta = initTrimEnd - initTrimStart - minClipSec;
        const minDelta = -initTrimStart;
        const clampedDelta = Math.max(minDelta, Math.min(maxDelta, deltaSec));
        const nextTrimStart = Math.max(0, initTrimStart + clampedDelta);
        const actualDelta = nextTrimStart - initTrimStart;
        const nextOffset = Math.max(0, initOffset + actualDelta);
        onChange(track.id, {
          trimStartSec: Math.round(nextTrimStart * 100) / 100,
          offsetSec: Math.round(nextOffset * 100) / 100,
        });
      } else if (mode === 'trim-right') {
        const nextTrimEnd = Math.max(
          initTrimStart + minClipSec,
          Math.min(track.duration, initTrimEnd + deltaSec)
        );
        onChange(track.id, {
          trimEndSec: Math.round(nextTrimEnd * 100) / 100,
        });
      }
    };

    const handleMouseUp = () => {
      setDragMode(null);
      setSnapIndicatorSec(null);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // タイムライン背景クリックで再生位置シーク
  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, e.clientX - rect.left);
    onSeek(x / pixelsPerSec);
  };

  const panLabel =
    Math.abs(track.pan) < 0.05
      ? 'C'
      : track.pan < 0
      ? `L${Math.round(Math.abs(track.pan) * 100)}`
      : `R${Math.round(track.pan * 100)}`;

  return (
    <div className="flex border-b border-slate-200 bg-white" style={{ backgroundColor: '#ffffff' }}>
      {/* 左側固定: トラックコントロールパネル */}
      <div
        className="sticky left-0 z-10 w-[268px] shrink-0 border-r border-slate-300 bg-white p-2.5 flex flex-col gap-2"
        style={{ backgroundColor: '#ffffff' }}
      >
        {/* トラック名 & ソースバッジ & アクション */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              className="w-2.5 h-6 rounded-full shrink-0"
              style={{ backgroundColor: track.color.accent }}
            />
            <span className="text-[11px] font-bold text-slate-500 shrink-0">#{index + 1}</span>
            <input
              type="text"
              value={track.name}
              onChange={(e) => onChange(track.id, { name: e.target.value })}
              className="text-xs font-bold text-slate-900 bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-white rounded px-1 py-0.5 min-w-0 flex-1 outline-none truncate"
              title="トラック名を編集"
            />
            <span
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
              style={{
                backgroundColor: track.color.badgeBg,
                color: track.color.badgeText,
              }}
              title={track.sourceType === 'mml' ? 'MMLエディタから取り込み' : '外部音声ファイル'}
            >
              {track.sourceType === 'mml' ? (
                <>
                  <Music className="w-2.5 h-2.5" />
                  MML
                </>
              ) : (
                <>
                  <FileAudio className="w-2.5 h-2.5" />
                  FILE
                </>
              )}
            </span>
          </div>
        </div>

        {/* M/S ボタン + 音量スライダー */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange(track.id, { muted: !track.muted })}
            className={`w-6 h-6 rounded text-[11px] font-bold border transition-colors cursor-pointer shrink-0 ${
              track.muted
                ? 'bg-rose-600 text-white border-rose-700'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
            }`}
            title="ミュート (消音)"
          >
            M
          </button>
          <button
            type="button"
            onClick={() => onChange(track.id, { solo: !track.solo })}
            className={`w-6 h-6 rounded text-[11px] font-bold border transition-colors cursor-pointer shrink-0 ${
              track.solo
                ? 'bg-amber-500 text-white border-amber-600'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
            }`}
            title="ソロ (このトラックのみ試聴)"
          >
            S
          </button>

          <div className="flex items-center gap-1 flex-1 min-w-0">
            {track.muted || track.volume === 0 ? (
              <VolumeX className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            )}
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.01}
              value={track.volume}
              onChange={(e) => onChange(track.id, { volume: parseFloat(e.target.value) })}
              className="w-full h-1.5 accent-blue-600 cursor-pointer"
              title={`音量: ${Math.round(track.volume * 100)}%`}
            />
            <span className="text-[10px] font-mono font-semibold text-slate-700 w-8 text-right shrink-0">
              {Math.round(track.volume * 100)}%
            </span>
          </div>
        </div>

        {/* 開始位置ショートカット + 詳細開閉 + 複製・削除 */}
        <div className="flex items-center justify-between gap-1 text-[11px]">
          <label className="flex items-center gap-1 text-slate-600 font-medium">
            <span>開始:</span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={Number(track.offsetSec.toFixed(2))}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) {
                  onChange(track.id, { offsetSec: Math.max(0, Math.round(v * 100) / 100) });
                }
              }}
              className="w-14 px-1 py-0.5 text-[11px] font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
            />
            <span className="text-slate-500">秒</span>
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition-colors cursor-pointer ${
                showDetails
                  ? 'bg-blue-50 text-blue-700 border-blue-300'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
              }`}
              title="パン・トリム・フェードの詳細設定を開く"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>詳細</span>
              {showDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(track.id)}
              className="p-1 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors cursor-pointer"
              title="このトラックを複製"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(track.id)}
              className="p-1 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
              title="このトラックを削除"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 折りたたみ詳細設定（パン・トリム・フェード） */}
        {showDetails && (
          <div className="pt-2 border-t border-slate-200 space-y-2 text-[11px] text-slate-700">
            {/* 左右パン */}
            <div className="flex items-center gap-1.5">
              <span className="w-10 text-slate-600 font-medium shrink-0">パン:</span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={track.pan}
                onChange={(e) => onChange(track.id, { pan: parseFloat(e.target.value) })}
                className="flex-1 h-1.5 accent-indigo-600 cursor-pointer"
              />
              <span className="w-8 font-mono font-semibold text-right text-slate-800 shrink-0">
                {panLabel}
              </span>
            </div>

            {/* フェードイン / フェードアウト */}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-600 font-medium">FadeIn</span>
                <input
                  type="number"
                  min={0}
                  max={Number((clipDuration * 0.5).toFixed(2))}
                  step={0.1}
                  value={Number(track.fadeInSec.toFixed(2))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) {
                      onChange(track.id, {
                        fadeInSec: Math.max(0, Math.min(clipDuration * 0.5, v)),
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
              </label>
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-600 font-medium">FadeOut</span>
                <input
                  type="number"
                  min={0}
                  max={Number((clipDuration * 0.5).toFixed(2))}
                  step={0.1}
                  value={Number(track.fadeOutSec.toFixed(2))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) {
                      onChange(track.id, {
                        fadeOutSec: Math.max(0, Math.min(clipDuration * 0.5, v)),
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
              </label>
            </div>

            {/* トリム数値調整 & リセット */}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-600 font-medium">切出始</span>
                <input
                  type="number"
                  min={0}
                  max={Number(Math.max(0, track.trimEndSec - 0.1).toFixed(2))}
                  step={0.1}
                  value={Number(track.trimStartSec.toFixed(2))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) {
                      onChange(track.id, {
                        trimStartSec: Math.max(0, Math.min(track.trimEndSec - 0.1, v)),
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
              </label>
              <label className="flex items-center justify-between gap-1">
                <span className="text-slate-600 font-medium">切出終</span>
                <input
                  type="number"
                  min={Number((track.trimStartSec + 0.1).toFixed(2))}
                  max={Number(track.duration.toFixed(2))}
                  step={0.1}
                  value={Number(track.trimEndSec.toFixed(2))}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!Number.isNaN(v)) {
                      onChange(track.id, {
                        trimEndSec: Math.max(track.trimStartSec + 0.1, Math.min(track.duration, v)),
                      });
                    }
                  }}
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[10px] text-slate-500">
                元長: {formatTimeSec(track.duration)} / 長さ: {formatTimeSec(clipDuration)}
              </span>
              <button
                type="button"
                onClick={() =>
                  onChange(track.id, {
                    trimStartSec: 0,
                    trimEndSec: track.duration,
                    fadeInSec: 0,
                    fadeOutSec: 0,
                    pan: 0,
                    volume: 1.0,
                  })
                }
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded cursor-pointer"
                title="トリム・フェード・音量・パンを初期化"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                リセット
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 右側: タイムライン波形レーン */}
      <div
        className="relative shrink-0 bg-slate-50 select-none"
        style={{
          width: `${timelineWidthPx}px`,
          minHeight: showDetails ? '170px' : '96px',
          backgroundImage: `repeating-linear-gradient(to right, transparent, transparent ${Math.max(
            20,
            pixelsPerSec - 1
          )}px, #e2e8f0 ${Math.max(20, pixelsPerSec - 1)}px, #e2e8f0 ${Math.max(21, pixelsPerSec)}px)`,
        }}
        onClick={handleLaneClick}
      >
        {/* スナップガイド線 */}
        {snapIndicatorSec !== null && (
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-blue-500 z-20 pointer-events-none"
            style={{ left: `${snapIndicatorSec * pixelsPerSec}px` }}
          />
        )}

        {/* 波形クリップ本体 */}
        <div
          onMouseDown={(e) => startDrag(e, 'move')}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-2.5 h-[76px] rounded-lg border-2 overflow-hidden shadow-xs select-none transition-shadow ${
            dragMode === 'move' ? 'cursor-grabbing shadow-md ring-2 ring-blue-400' : 'cursor-grab hover:shadow-sm'
          }`}
          style={{
            left: `${clipLeftPx}px`,
            width: `${clipWidthPx}px`,
            backgroundColor: isAudible ? track.color.bg : '#f1f5f9',
            borderColor: isAudible ? track.color.border : '#cbd5e1',
          }}
          title="左右ドラッグで開始位置を調整 (Shiftキー押下でスナップ解除) / 両端ドラッグでトリミング"
        >
          {/* クリップ上部ラベル帯 */}
          <div
            className="h-4 px-2 flex items-center justify-between text-[10px] font-bold text-white leading-none"
            style={{ backgroundColor: isAudible ? track.color.accent : '#94a3b8' }}
          >
            <span className="truncate">{track.name}</span>
            <span className="font-mono ml-2 shrink-0">
              {formatTimeSec(track.offsetSec)} - {formatTimeSec(track.offsetSec + clipDuration)}
            </span>
          </div>

          {/* 波形キャンバス */}
          <div className="relative h-[60px] w-full">
            <canvas
              ref={canvasRef}
              className="w-full h-full block pointer-events-none"
            />

            {/* フェードイン視覚インジケーター */}
            {fadeInPx > 2 && (
              <svg
                className="absolute top-0 left-0 h-full pointer-events-none"
                width={fadeInPx}
                height="60"
                preserveAspectRatio="none"
              >
                <polygon
                  points={`0,0 ${fadeInPx},0 0,60`}
                  fill="#0f172a"
                  fillOpacity="0.14"
                />
                <line
                  x1="0"
                  y1="60"
                  x2={fadeInPx}
                  y2="0"
                  stroke={track.color.accent}
                  strokeWidth="1.5"
                />
              </svg>
            )}

            {/* フェードアウト視覚インジケーター */}
            {fadeOutPx > 2 && (
              <svg
                className="absolute top-0 right-0 h-full pointer-events-none"
                width={fadeOutPx}
                height="60"
                preserveAspectRatio="none"
              >
                <polygon
                  points={`0,0 ${fadeOutPx},0 ${fadeOutPx},60`}
                  fill="#0f172a"
                  fillOpacity="0.14"
                />
                <line
                  x1="0"
                  y1="0"
                  x2={fadeOutPx}
                  y2="60"
                  stroke={track.color.accent}
                  strokeWidth="1.5"
                />
              </svg>
            )}
          </div>

          {/* 左トリムハンドル */}
          <div
            onMouseDown={(e) => startDrag(e, 'trim-left')}
            className="absolute top-0 bottom-0 left-0 w-2 cursor-ew-resize hover:bg-blue-500/40 z-10 flex items-center justify-center group"
            title="左端をドラッグして先頭をトリミング"
          >
            <span className="w-0.5 h-5 bg-slate-500/60 group-hover:bg-blue-700 rounded-full" />
          </div>

          {/* 右トリムハンドル */}
          <div
            onMouseDown={(e) => startDrag(e, 'trim-right')}
            className="absolute top-0 bottom-0 right-0 w-2 cursor-ew-resize hover:bg-blue-500/40 z-10 flex items-center justify-center group"
            title="右端をドラッグして末尾をトリミング"
          >
            <span className="w-0.5 h-5 bg-slate-500/60 group-hover:bg-blue-700 rounded-full" />
          </div>
        </div>

        {/* 再生ヘッド (赤縦線) */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-rose-600 z-20 pointer-events-none"
          style={{ left: `${currentTimeSec * pixelsPerSec}px` }}
        />
      </div>
    </div>
  );
};
