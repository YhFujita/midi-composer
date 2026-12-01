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
  Scissors,
} from 'lucide-react';
import {
  MixerTrack,
  DEFAULT_FADE_CURVE_STRENGTH,
  getTrackClipDuration,
  getSafeFadeDurations,
  evaluateFadeGain,
  formatTimeSec,
} from '../../core/audio/audioMixer';
import { FadeCurveControl, buildFadeSvgPaths } from './FadeCurveControl';

export interface TimeRangeSelection {
  startSec: number;
  endSec: number;
}

export type TimelineToolMode = 'move' | 'range';

interface WaveformTrackRowProps {
  track: MixerTrack;
  index: number;
  isAudible: boolean;
  isSelected: boolean;
  isRangeTarget: boolean;
  toolMode: TimelineToolMode;
  selectionRange: TimeRangeSelection | null;
  pixelsPerSec: number;
  timelineWidthPx: number;
  currentTimeSec: number;
  snapPointsSec: number[];
  onSelect: (trackId: string) => void;
  onChange: (trackId: string, patch: Partial<MixerTrack>) => void;
  onDuplicate: (trackId: string) => void;
  onDelete: (trackId: string) => void;
  onSplitAtPlayhead: (trackId: string) => void;
  onSeek: (sec: number) => void;
  onChangeSelectionRange: (range: TimeRangeSelection | null) => void;
}

type DragMode = 'move' | 'trim-left' | 'trim-right' | 'range-create' | 'range-left' | 'range-right';

/**
 * 1トラック分の操作パネル＋波形クリップ行
 */
export const WaveformTrackRow: React.FC<WaveformTrackRowProps> = ({
  track,
  index,
  isAudible,
  isSelected,
  isRangeTarget,
  toolMode,
  selectionRange,
  pixelsPerSec,
  timelineWidthPx,
  currentTimeSec,
  snapPointsSec,
  onSelect,
  onChange,
  onDuplicate,
  onDelete,
  onSplitAtPlayhead,
  onSeek,
  onChangeSelectionRange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);
  const [snapIndicatorSec, setSnapIndicatorSec] = useState<number | null>(null);

  const clipDuration = getTrackClipDuration(track);
  const clipLeftPx = track.offsetSec * pixelsPerSec;
  const clipWidthPx = Math.max(16, clipDuration * pixelsPerSec);
  const { safeFadeIn, safeFadeOut } = getSafeFadeDurations(
    track.fadeInSec,
    track.fadeOutSec,
    clipDuration
  );
  const fadeInPx = Math.min(clipWidthPx, safeFadeIn * pixelsPerSec);
  const fadeOutPx = Math.min(clipWidthPx, safeFadeOut * pixelsPerSec);

  // 再生ヘッドがこのクリップの分割可能範囲内にあるか
  const canSplitAtPlayhead =
    currentTimeSec >= track.offsetSec + 0.05 &&
    currentTimeSec <= track.offsetSec + clipDuration - 0.05;

  // Canvas への高精細波形描画（湾曲線フェードを視覚反映）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(16, Math.round(clipWidthPx));
    const height = 60;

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
      const peakStartIdx = Math.floor(
        (startRatio + ratioInClip * (endRatio - startRatio)) * peaks.length
      );
      const peakEndIdx = Math.max(
        peakStartIdx + 1,
        Math.ceil((startRatio + nextRatioInClip * (endRatio - startRatio)) * peaks.length)
      );

      let maxPeak = 0;
      for (let p = peakStartIdx; p < Math.min(peaks.length, peakEndIdx); p++) {
        if (peaks[p] > maxPeak) maxPeak = peaks[p];
      }

      // 湾曲線フェードイン・フェードアウトの視覚反映
      const secInClip = ratioInClip * clipDuration;
      let fadeFactor = 1;
      if (safeFadeIn > 0 && secInClip < safeFadeIn) {
        const p = secInClip / safeFadeIn;
        fadeFactor = Math.min(
          fadeFactor,
          evaluateFadeGain(p, 'in', track.fadeInCurve, track.fadeInCurveStrength)
        );
      }
      if (safeFadeOut > 0 && secInClip > clipDuration - safeFadeOut) {
        const p = (secInClip - (clipDuration - safeFadeOut)) / safeFadeOut;
        fadeFactor = Math.min(
          fadeFactor,
          evaluateFadeGain(p, 'out', track.fadeOutCurve, track.fadeOutCurveStrength)
        );
      }

      const scaled = Math.min(1, maxPeak * ampScale * Math.max(0.04, fadeFactor));
      const barH = Math.max(2, scaled * (height - 8));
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
    track.fadeInCurve,
    track.fadeInCurveStrength,
    track.fadeOutCurve,
    track.fadeOutCurveStrength,
    track.color,
    safeFadeIn,
    safeFadeOut,
    clipWidthPx,
    clipDuration,
    isAudible,
  ]);

  // ドラッグ操作（クリップ移動・左右トリミング）
  const startClipDrag = (e: React.MouseEvent, mode: 'move' | 'trim-left' | 'trim-right') => {
    // 範囲選択モードかつクリップ本体ドラッグ時は範囲選択ドラッグへ委譲
    if (toolMode === 'range' && mode === 'move') {
      startRangeCreateDrag(e);
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    onSelect(track.id);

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

  // 範囲選択ドラッグ作成（範囲選択モード時）
  const startRangeCreateDrag = (e: React.MouseEvent) => {
    const laneEl = laneRef.current;
    if (!laneEl) return;

    e.preventDefault();
    e.stopPropagation();
    onSelect(track.id);

    const rect = laneEl.getBoundingClientRect();
    const startClientX = e.clientX;
    const anchorSec = Math.max(0, (e.clientX - rect.left) / pixelsPerSec);
    let moved = false;

    setDragMode('range-create');

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (Math.abs(moveEvent.clientX - startClientX) > 3) {
        moved = true;
      }
      if (!moved) return;
      const curSec = Math.max(0, (moveEvent.clientX - rect.left) / pixelsPerSec);
      const s = Math.round(Math.min(anchorSec, curSec) * 100) / 100;
      const en = Math.round(Math.max(anchorSec, curSec) * 100) / 100;
      if (en - s >= 0.05) {
        onChangeSelectionRange({ startSec: s, endSec: en });
      }
    };

    const handleMouseUp = () => {
      setDragMode(null);
      if (!moved) {
        onSeek(anchorSec);
      }
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // 選択範囲の左右エッジ微調整ドラッグ
  const startRangeEdgeDrag = (e: React.MouseEvent, edge: 'range-left' | 'range-right') => {
    if (!selectionRange || !laneRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = laneRef.current.getBoundingClientRect();
    const fixedStart = selectionRange.startSec;
    const fixedEnd = selectionRange.endSec;

    setDragMode(edge);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const curSec = Math.max(0, Math.round(((moveEvent.clientX - rect.left) / pixelsPerSec) * 100) / 100);
      if (edge === 'range-left') {
        const clamped = Math.min(fixedEnd - 0.05, curSec);
        onChangeSelectionRange({ startSec: Math.max(0, clamped), endSec: fixedEnd });
      } else {
        const clamped = Math.max(fixedStart + 0.05, curSec);
        onChangeSelectionRange({ startSec: fixedStart, endSec: clamped });
      }
    };

    const handleMouseUp = () => {
      setDragMode(null);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // タイムライン背景マウスダウン（移動モードならシーク、範囲選択モードなら範囲ドラッグ）
  const handleLaneMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (toolMode === 'range') {
      startRangeCreateDrag(e);
      return;
    }
    if (dragMode) return;
    onSelect(track.id);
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

  // フェードイン・フェードアウトの湾曲線SVGパス
  const fadeInPaths =
    fadeInPx > 2
      ? buildFadeSvgPaths(fadeInPx, 60, 'in', track.fadeInCurve, track.fadeInCurveStrength, 24)
      : null;
  const fadeOutPaths =
    fadeOutPx > 2
      ? buildFadeSvgPaths(fadeOutPx, 60, 'out', track.fadeOutCurve, track.fadeOutCurveStrength, 24)
      : null;

  return (
    <div className="flex border-b border-slate-200 bg-white" style={{ backgroundColor: '#ffffff' }}>
      {/* 左側固定: トラックコントロールパネル */}
      <div
        onClick={() => onSelect(track.id)}
        className={`sticky left-0 z-10 w-[280px] shrink-0 border-r border-slate-300 p-2.5 flex flex-col gap-2 cursor-pointer transition-colors ${
          isSelected ? 'bg-blue-50 ring-1 ring-inset ring-blue-400' : 'bg-white hover:bg-slate-50'
        }`}
        style={{ backgroundColor: isSelected ? '#eff6ff' : '#ffffff' }}
      >
        {/* トラック名 & ソースバッジ */}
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
              onClick={(e) => e.stopPropagation()}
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
        <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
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
              max={2.0}
              step={0.01}
              value={track.volume}
              onChange={(e) => onChange(track.id, { volume: parseFloat(e.target.value) })}
              className="w-full h-1.5 accent-blue-600 cursor-pointer"
              title={`音量: ${Math.round(track.volume * 100)}%`}
            />
            <span className="text-[10px] font-mono font-semibold text-slate-700 w-9 text-right shrink-0">
              {Math.round(track.volume * 100)}%
            </span>
          </div>
        </div>

        {/* 開始位置 + 詳細開閉 + 分割・複製・削除 */}
        <div
          className="flex items-center justify-between gap-1 text-[11px]"
          onClick={(e) => e.stopPropagation()}
        >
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
              className="w-14 px-1 py-0.5 text-[11px] font-mono text-slate-900 bg-white border border-slate-300 rounded text-right"
            />
            <span className="text-slate-500">秒</span>
          </label>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[10px] font-semibold transition-colors cursor-pointer ${
                showDetails
                  ? 'bg-blue-600 text-white border-blue-700'
                  : track.fadeInSec > 0 || track.fadeOutSec > 0
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-300 hover:bg-indigo-100'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300'
              }`}
              title="フェード(湾曲線)・パン・トリムの詳細設定を開く"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>フェード/詳細</span>
              {showDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            <button
              type="button"
              disabled={!canSplitAtPlayhead}
              onClick={() => onSplitAtPlayhead(track.id)}
              className={`p-1 rounded transition-colors ${
                canSplitAtPlayhead
                  ? 'text-emerald-700 hover:text-emerald-800 hover:bg-emerald-100 cursor-pointer'
                  : 'text-slate-300 cursor-not-allowed'
              }`}
              title={
                canSplitAtPlayhead
                  ? `再生位置 (${formatTimeSec(currentTimeSec)}) でこのトラックを2つに分割`
                  : '再生ヘッド（赤い線）をこのクリップの途中に移動すると分割できます'
              }
            >
              <Scissors className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(track.id)}
              className="p-1 text-slate-500 hover:text-blue-600 hover:bg-blue-100 rounded transition-colors cursor-pointer"
              title="このトラックを複製"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(track.id)}
              className="p-1 text-slate-500 hover:text-rose-600 hover:bg-rose-100 rounded transition-colors cursor-pointer"
              title="このトラックを削除"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 折りたたみ詳細設定（パン・湾曲線フェード・トリム） */}
        {showDetails && (
          <div
            className="pt-2 border-t border-slate-200 space-y-2 text-[11px] text-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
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

            {/* フェードイン（秒数 + 湾曲線 + 湾曲度） */}
            <FadeCurveControl
              label="フェードイン"
              direction="in"
              sec={track.fadeInSec}
              maxSec={clipDuration}
              curve={track.fadeInCurve}
              strength={track.fadeInCurveStrength}
              accentColor={track.color.accent}
              compact
              onChangeSec={(sec) => onChange(track.id, { fadeInSec: sec })}
              onChangeCurve={(fadeInCurve) => onChange(track.id, { fadeInCurve })}
              onChangeStrength={(fadeInCurveStrength) =>
                onChange(track.id, { fadeInCurveStrength })
              }
            />

            {/* フェードアウト（秒数 + 湾曲線 + 湾曲度） */}
            <FadeCurveControl
              label="フェードアウト"
              direction="out"
              sec={track.fadeOutSec}
              maxSec={clipDuration}
              curve={track.fadeOutCurve}
              strength={track.fadeOutCurveStrength}
              accentColor={track.color.accent}
              compact
              onChangeSec={(sec) => onChange(track.id, { fadeOutSec: sec })}
              onChangeCurve={(fadeOutCurve) => onChange(track.id, { fadeOutCurve })}
              onChangeStrength={(fadeOutCurveStrength) =>
                onChange(track.id, { fadeOutCurveStrength })
              }
            />

            {/* トリム数値調整 */}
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
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-white border border-slate-300 rounded text-right"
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
                  className="w-14 px-1 py-0.5 font-mono text-slate-900 bg-white border border-slate-300 rounded text-right"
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
                    fadeInCurve: 'linear',
                    fadeInCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
                    fadeOutSec: 0,
                    fadeOutCurve: 'linear',
                    fadeOutCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
                    pan: 0,
                    volume: 1.0,
                  })
                }
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded cursor-pointer"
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
        ref={laneRef}
        className={`relative shrink-0 bg-slate-50 select-none ${
          toolMode === 'range' ? 'cursor-crosshair' : ''
        }`}
        style={{
          width: `${timelineWidthPx}px`,
          minHeight: showDetails ? '265px' : '96px',
          backgroundImage: `repeating-linear-gradient(to right, transparent, transparent ${Math.max(
            20,
            pixelsPerSec - 1
          )}px, #e2e8f0 ${Math.max(20, pixelsPerSec - 1)}px, #e2e8f0 ${Math.max(21, pixelsPerSec)}px)`,
        }}
        onMouseDown={handleLaneMouseDown}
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
          onMouseDown={(e) => startClipDrag(e, 'move')}
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-2.5 h-[76px] rounded-lg border-2 overflow-hidden shadow-xs select-none transition-shadow ${
            toolMode === 'range'
              ? 'cursor-crosshair'
              : dragMode === 'move'
              ? 'cursor-grabbing shadow-md ring-2 ring-blue-400'
              : 'cursor-grab hover:shadow-sm'
          } ${isSelected ? 'ring-2 ring-blue-500/70' : ''}`}
          style={{
            left: `${clipLeftPx}px`,
            width: `${clipWidthPx}px`,
            backgroundColor: isAudible ? track.color.bg : '#f1f5f9',
            borderColor: isAudible ? track.color.border : '#cbd5e1',
          }}
          title={
            toolMode === 'range'
              ? 'ドラッグして編集範囲（カット・音量調整・分割）を指定'
              : '左右ドラッグで開始位置を調整 (Shiftキー押下でスナップ解除) / 両端ドラッグでトリミング'
          }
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
            <canvas ref={canvasRef} className="w-full h-full block pointer-events-none" />

            {/* フェードイン湾曲線視覚インジケーター */}
            {fadeInPaths && (
              <svg
                className="absolute top-0 left-0 h-full pointer-events-none"
                width={fadeInPx}
                height="60"
                viewBox={`0 0 ${fadeInPx} 60`}
                preserveAspectRatio="none"
              >
                <path d={fadeInPaths.shadePath} fill="#0f172a" fillOpacity="0.14" />
                <path
                  d={fadeInPaths.linePath}
                  fill="none"
                  stroke={track.color.accent}
                  strokeWidth="1.8"
                />
              </svg>
            )}

            {/* フェードアウト湾曲線視覚インジケーター */}
            {fadeOutPaths && (
              <svg
                className="absolute top-0 right-0 h-full pointer-events-none"
                width={fadeOutPx}
                height="60"
                viewBox={`0 0 ${fadeOutPx} 60`}
                preserveAspectRatio="none"
              >
                <path d={fadeOutPaths.shadePath} fill="#0f172a" fillOpacity="0.14" />
                <path
                  d={fadeOutPaths.linePath}
                  fill="none"
                  stroke={track.color.accent}
                  strokeWidth="1.8"
                />
              </svg>
            )}
          </div>

          {/* 左トリムハンドル（移動モード時） */}
          {toolMode === 'move' && (
            <div
              onMouseDown={(e) => startClipDrag(e, 'trim-left')}
              className="absolute top-0 bottom-0 left-0 w-2 cursor-ew-resize hover:bg-blue-500/40 z-10 flex items-center justify-center group"
              title="左端をドラッグして先頭をトリミング"
            >
              <span className="w-0.5 h-5 bg-slate-500/60 group-hover:bg-blue-700 rounded-full" />
            </div>
          )}

          {/* 右トリムハンドル（移動モード時） */}
          {toolMode === 'move' && (
            <div
              onMouseDown={(e) => startClipDrag(e, 'trim-right')}
              className="absolute top-0 bottom-0 right-0 w-2 cursor-ew-resize hover:bg-blue-500/40 z-10 flex items-center justify-center group"
              title="右端をドラッグして末尾をトリミング"
            >
              <span className="w-0.5 h-5 bg-slate-500/60 group-hover:bg-blue-700 rounded-full" />
            </div>
          )}
        </div>

        {/* 範囲選択ハイライト帯 */}
        {selectionRange && selectionRange.endSec > selectionRange.startSec && (
          <div
            className="absolute top-0 bottom-0 z-10 pointer-events-none"
            style={{
              left: `${selectionRange.startSec * pixelsPerSec}px`,
              width: `${Math.max(4, (selectionRange.endSec - selectionRange.startSec) * pixelsPerSec)}px`,
              backgroundColor: isRangeTarget
                ? 'rgba(37, 99, 235, 0.22)'
                : 'rgba(148, 163, 184, 0.14)',
              borderLeft: isRangeTarget ? '2px solid #2563eb' : '1px dashed #94a3b8',
              borderRight: isRangeTarget ? '2px solid #2563eb' : '1px dashed #94a3b8',
            }}
          >
            {/* 範囲の左右端ドラッグ微調整ハンドル */}
            {isRangeTarget && (
              <>
                <div
                  onMouseDown={(e) => startRangeEdgeDrag(e, 'range-left')}
                  className="absolute top-0 bottom-0 -left-1.5 w-3 cursor-ew-resize pointer-events-auto"
                  title="ドラッグして範囲の開始位置を調整"
                />
                <div
                  onMouseDown={(e) => startRangeEdgeDrag(e, 'range-right')}
                  className="absolute top-0 bottom-0 -right-1.5 w-3 cursor-ew-resize pointer-events-auto"
                  title="ドラッグして範囲の終了位置を調整"
                />
              </>
            )}
          </div>
        )}

        {/* 再生ヘッド (赤縦線) */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-rose-600 z-20 pointer-events-none"
          style={{ left: `${currentTimeSec * pixelsPerSec}px` }}
        />
      </div>
    </div>
  );
};
