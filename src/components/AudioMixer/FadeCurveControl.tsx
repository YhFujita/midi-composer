import React from 'react';
import {
  FadeCurveType,
  FADE_CURVE_OPTIONS,
  evaluateFadeGain,
} from '../../core/audio/audioMixer';

/**
 * SVG 用のフェード湾曲線パス（線分 d と 上部シェード塗りつぶし d）を生成する
 */
export function buildFadeSvgPaths(
  width: number,
  height: number,
  direction: 'in' | 'out',
  curve: FadeCurveType,
  strength: number,
  samples = 24
): { linePath: string; shadePath: string } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const n = Math.max(2, samples);

  const points: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const p = i / n;
    const gain = evaluateFadeGain(p, direction, curve, strength);
    const x = p * w;
    const y = (1 - gain) * h;
    points.push([x, y]);
  }

  const linePath = points
    .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(' ');

  // 減衰される領域（カーブの上側）をシェードで塗りつぶす閉パス
  const shadePath = `M0,0 L${w.toFixed(2)},0 ${points
    .slice()
    .reverse()
    .map(([x, y]) => `L${x.toFixed(2)},${y.toFixed(2)}`)
    .join(' ')} Z`;

  return { linePath, shadePath };
}

interface FadeCurvePreviewProps {
  direction: 'in' | 'out';
  curve: FadeCurveType;
  strength: number;
  accentColor?: string;
  width?: number;
  height?: number;
}

/**
 * フェード湾曲線の形状をひと目で確認できるミニSVGプレビュー
 */
export const FadeCurvePreview: React.FC<FadeCurvePreviewProps> = ({
  direction,
  curve,
  strength,
  accentColor = '#4f46e5',
  width = 34,
  height = 20,
}) => {
  const pad = 2;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const { linePath, shadePath } = buildFadeSvgPaths(
    innerW,
    innerH,
    direction,
    curve,
    strength,
    18
  );

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 rounded border border-slate-300 bg-white"
      aria-hidden="true"
    >
      <g transform={`translate(${pad}, ${pad})`}>
        <path d={shadePath} fill={accentColor} fillOpacity="0.14" />
        <path
          d={linePath}
          fill="none"
          stroke={accentColor}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
};

interface FadeCurveControlProps {
  label: string;
  direction: 'in' | 'out';
  sec: number;
  maxSec: number;
  curve: FadeCurveType;
  strength: number;
  accentColor?: string;
  compact?: boolean;
  onChangeSec: (sec: number) => void;
  onChangeCurve: (curve: FadeCurveType) => void;
  onChangeStrength: (strength: number) => void;
}

/**
 * フェード秒数 + 湾曲線タイプ + 湾曲度 + 視覚プレビューをまとめたコントロール
 */
export const FadeCurveControl: React.FC<FadeCurveControlProps> = ({
  label,
  direction,
  sec,
  maxSec,
  curve,
  strength,
  accentColor = '#4f46e5',
  compact = false,
  onChangeSec,
  onChangeCurve,
  onChangeStrength,
}) => {
  const safeMax = Math.max(0, maxSec);

  if (compact) {
    return (
      <div className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <FadeCurvePreview
              direction={direction}
              curve={curve}
              strength={strength}
              accentColor={accentColor}
              width={28}
              height={18}
            />
            <span className="text-[11px] font-bold text-slate-800 truncate">{label}</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <input
              type="number"
              min={0}
              max={Number(safeMax.toFixed(2))}
              step={0.1}
              value={Number(sec.toFixed(2))}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) {
                  onChangeSec(Math.max(0, Math.min(safeMax, Math.round(v * 100) / 100)));
                }
              }}
              className="w-14 px-1 py-0.5 text-[11px] font-mono text-slate-900 bg-white border border-slate-300 rounded text-right"
            />
            <span className="text-[10px] text-slate-500">秒</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={curve}
            onChange={(e) => onChangeCurve(e.target.value as FadeCurveType)}
            className="flex-1 min-w-0 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 bg-white border border-slate-300 rounded cursor-pointer"
            title="フェードの湾曲線を選択"
          >
            {FADE_CURVE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {curve !== 'linear' && (
            <div className="flex items-center gap-1 shrink-0" title={`湾曲度: ${strength.toFixed(1)}`}>
              <span className="text-[9px] text-slate-500">曲率</span>
              <input
                type="range"
                min={1.4}
                max={5.0}
                step={0.1}
                value={strength}
                onChange={(e) => onChangeStrength(parseFloat(e.target.value))}
                className="w-12 h-1.5 accent-indigo-600 cursor-pointer"
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center gap-1.5">
        <FadeCurvePreview
          direction={direction}
          curve={curve}
          strength={strength}
          accentColor={accentColor}
          width={36}
          height={22}
        />
        <span className="text-xs font-bold text-slate-800">{label}</span>
      </div>

      <label className="flex items-center gap-1 text-xs text-slate-700">
        <input
          type="number"
          min={0}
          max={Number(safeMax.toFixed(2))}
          step={0.1}
          value={Number(sec.toFixed(2))}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (!Number.isNaN(v)) {
              onChangeSec(Math.max(0, Math.min(safeMax, Math.round(v * 100) / 100)));
            }
          }}
          className="w-16 px-1.5 py-0.5 text-xs font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
        />
        <span className="text-[11px] text-slate-500">秒</span>
      </label>

      <select
        value={curve}
        onChange={(e) => onChangeCurve(e.target.value as FadeCurveType)}
        className="px-2 py-0.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded cursor-pointer"
        title="フェードの湾曲線を選択"
      >
        {FADE_CURVE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      {curve !== 'linear' && (
        <label className="flex items-center gap-1 text-[11px] text-slate-600">
          <span>湾曲度:</span>
          <input
            type="range"
            min={1.4}
            max={5.0}
            step={0.1}
            value={strength}
            onChange={(e) => onChangeStrength(parseFloat(e.target.value))}
            className="w-16 h-1.5 accent-indigo-600 cursor-pointer"
          />
          <span className="font-mono text-[10px] font-semibold text-slate-800 w-6">
            {strength.toFixed(1)}
          </span>
        </label>
      )}
    </div>
  );
};
