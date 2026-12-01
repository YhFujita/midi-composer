import { Mp3Encoder } from '@breezystack/lamejs';

/**
 * フェードイン・フェードアウトの湾曲線タイプ
 * - linear: 直線（均等変化）
 * - exponential: 下に凸（指数：ゆっくり立ち上がる／急激に落ちて余韻を残す）
 * - logarithmic: 上に凸（対数：素早く立ち上がる／音量を保ち終盤でスッと消える）
 * - sCurve: S字（始まりも終わりも滑らか）
 */
export type FadeCurveType = 'linear' | 'exponential' | 'logarithmic' | 'sCurve';

export const FADE_CURVE_OPTIONS: { value: FadeCurveType; label: string; shortLabel: string }[] = [
  { value: 'linear', label: '直線', shortLabel: '直線' },
  { value: 'exponential', label: '下に凸 (指数)', shortLabel: '下に凸' },
  { value: 'logarithmic', label: '上に凸 (対数)', shortLabel: '上に凸' },
  { value: 'sCurve', label: 'S字 (滑らか)', shortLabel: 'S字' },
];

export const DEFAULT_FADE_CURVE_STRENGTH = 2.5;

/**
 * 全体（マスター）のフェードイン・フェードアウト設定
 */
export interface MasterFadeSettings {
  fadeInSec: number;
  fadeInCurve: FadeCurveType;
  fadeInCurveStrength: number;
  fadeOutSec: number;
  fadeOutCurve: FadeCurveType;
  fadeOutCurveStrength: number;
}

export const DEFAULT_MASTER_FADE: MasterFadeSettings = {
  fadeInSec: 0,
  fadeInCurve: 'linear',
  fadeInCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
  fadeOutSec: 0,
  fadeOutCurve: 'linear',
  fadeOutCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
};

/**
 * オーディオミキサー上の1トラックを表すデータモデル
 */
export interface MixerTrack {
  id: string;
  name: string;
  sourceType: 'file' | 'mml';
  buffer: AudioBuffer;
  /** 波形描画用の正規化ピーク配列 (0.0 〜 1.0) */
  peaks: Float32Array;
  /** 元音声の全長 (秒) */
  duration: number;
  /** タイムライン上の開始位置 (秒) */
  offsetSec: number;
  /** 元音声からの再生開始トリム位置 (秒) */
  trimStartSec: number;
  /** 元音声からの再生終了トリム位置 (秒) */
  trimEndSec: number;
  /** 音量倍率 (0.0 〜 2.0, 1.0 = 100%) */
  volume: number;
  /** パン (-1.0 = 左, 0.0 = 中央, 1.0 = 右) */
  pan: number;
  /** フェードイン時間 (秒) */
  fadeInSec: number;
  /** フェードイン湾曲線タイプ */
  fadeInCurve: FadeCurveType;
  /** フェードイン湾曲強度 (1.2 〜 5.0, デフォルト 2.5) */
  fadeInCurveStrength: number;
  /** フェードアウト時間 (秒) */
  fadeOutSec: number;
  /** フェードアウト湾曲線タイプ */
  fadeOutCurve: FadeCurveType;
  /** フェードアウト湾曲強度 (1.2 〜 5.0, デフォルト 2.5) */
  fadeOutCurveStrength: number;
  muted: boolean;
  solo: boolean;
  /** トラック識別用のテーマカラー */
  color: MixerTrackColor;
}

export interface MixerTrackColor {
  id: string;
  accent: string;
  wave: string;
  bg: string;
  border: string;
  badgeBg: string;
  badgeText: string;
}

export const TRACK_COLORS: MixerTrackColor[] = [
  {
    id: 'indigo',
    accent: '#4f46e5',
    wave: '#4338ca',
    bg: '#eef2ff',
    border: '#a5b4fc',
    badgeBg: '#e0e7ff',
    badgeText: '#3730a3',
  },
  {
    id: 'emerald',
    accent: '#059669',
    wave: '#047857',
    bg: '#ecfdf5',
    border: '#6ee7b7',
    badgeBg: '#d1fae5',
    badgeText: '#065f46',
  },
  {
    id: 'rose',
    accent: '#e11d48',
    wave: '#be123c',
    bg: '#fff1f2',
    border: '#fda4af',
    badgeBg: '#ffe4e6',
    badgeText: '#9f1239',
  },
  {
    id: 'amber',
    accent: '#d97706',
    wave: '#b45309',
    bg: '#fffbeb',
    border: '#fcd34d',
    badgeBg: '#fef3c7',
    badgeText: '#92400e',
  },
  {
    id: 'sky',
    accent: '#0284c7',
    wave: '#0369a1',
    bg: '#f0f9ff',
    border: '#7dd3fc',
    badgeBg: '#e0f2fe',
    badgeText: '#075985',
  },
  {
    id: 'violet',
    accent: '#7c3aed',
    wave: '#6d28d9',
    bg: '#f5f3ff',
    border: '#c4b5fd',
    badgeBg: '#ede9fe',
    badgeText: '#5b21b6',
  },
];

/**
 * 新規トラック用のユニークIDを生成する
 */
export function createTrackId(): string {
  return `track_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 音声ファイル (MP3, WAV, OGG, M4A 等) を AudioBuffer にデコードする
 */
export async function decodeAudioFile(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtxClass =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtxClass();
  try {
    // 一部ブラウザでバッファが detach されるためコピーを渡す
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    return decoded;
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * AudioBuffer から波形描画用の正規化ピーク配列を抽出する
 */
export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount = 1200): Float32Array {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  if (length === 0 || numChannels === 0) {
    return new Float32Array(bucketCount);
  }

  const effectiveBuckets = Math.min(bucketCount, length);
  const peaks = new Float32Array(effectiveBuckets);
  const samplesPerBucket = length / effectiveBuckets;

  const channelDatas: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channelDatas.push(buffer.getChannelData(ch));
  }

  // サンプル数が極端に多い場合はストライド間引きして高速化しつつピークを保つ
  const maxStepsPerBucket = 256;

  for (let i = 0; i < effectiveBuckets; i++) {
    const start = Math.floor(i * samplesPerBucket);
    const end = Math.min(length, Math.floor((i + 1) * samplesPerBucket));
    const span = Math.max(1, end - start);
    const step = Math.max(1, Math.floor(span / maxStepsPerBucket));

    let maxVal = 0;
    for (let j = start; j < end; j += step) {
      for (let ch = 0; ch < numChannels; ch++) {
        const v = Math.abs(channelDatas[ch][j]);
        if (v > maxVal) maxVal = v;
      }
    }
    peaks[i] = Math.min(1, maxVal);
  }

  return peaks;
}

/**
 * AudioBuffer から MixerTrack オブジェクトを生成する
 */
export function createMixerTrackFromBuffer(
  buffer: AudioBuffer,
  name: string,
  sourceType: 'file' | 'mml',
  colorIndex: number,
  offsetSec = 0
): MixerTrack {
  const duration = Math.max(0.05, buffer.duration);
  return {
    id: createTrackId(),
    name,
    sourceType,
    buffer,
    peaks: extractWaveformPeaks(buffer),
    duration,
    offsetSec: Math.max(0, offsetSec),
    trimStartSec: 0,
    trimEndSec: duration,
    volume: 1.0,
    pan: 0,
    fadeInSec: 0,
    fadeInCurve: 'linear',
    fadeInCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
    fadeOutSec: 0,
    fadeOutCurve: 'linear',
    fadeOutCurveStrength: DEFAULT_FADE_CURVE_STRENGTH,
    muted: false,
    solo: false,
    color: TRACK_COLORS[colorIndex % TRACK_COLORS.length],
  };
}

/**
 * トラックのトリム後クリップ長 (秒) を取得する
 */
export function getTrackClipDuration(track: MixerTrack): number {
  return Math.max(0.05, track.trimEndSec - track.trimStartSec);
}

/**
 * トラックがソロ・ミュート状態を踏まえて実際に鳴るかどうかを判定する
 */
export function isTrackAudible(track: MixerTrack, allTracks: MixerTrack[]): boolean {
  const hasSolo = allTracks.some((t) => t.solo);
  if (hasSolo) {
    return track.solo && !track.muted;
  }
  return !track.muted;
}

/**
 * 全トラックの終了位置からタイムライン全体の長さ (秒) を算出する
 */
export function calculateTotalDuration(tracks: MixerTrack[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    const end = track.offsetSec + getTrackClipDuration(track);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

/**
 * フェード進行率 (0.0 〜 1.0) に対する音量倍率 (0.0 〜 1.0) を湾曲線に従って算出する
 */
export function evaluateFadeGain(
  progress: number,
  direction: 'in' | 'out',
  curve: FadeCurveType = 'linear',
  strength = DEFAULT_FADE_CURVE_STRENGTH
): number {
  const p = Math.max(0, Math.min(1, progress));
  const k = Math.max(1.0, Math.min(6.0, strength));

  switch (curve) {
    case 'exponential':
      // 下に凸（指数）: FadeInはゆっくり立ち上がり、FadeOutは急激に落ちて余韻を残す
      return direction === 'in' ? Math.pow(p, k) : Math.pow(1 - p, k);
    case 'logarithmic':
      // 上に凸（対数）: FadeInは素早く立ち上がり、FadeOutは音量を保ちつつ終盤でスッと消える
      return direction === 'in' ? 1 - Math.pow(1 - p, k) : 1 - Math.pow(p, k);
    case 'sCurve': {
      // S字: 始端と終端の両方が滑らかに変化する
      const s = p < 0.5 ? 0.5 * Math.pow(2 * p, k) : 1 - 0.5 * Math.pow(2 * (1 - p), k);
      return direction === 'in' ? s : 1 - s;
    }
    case 'linear':
    default:
      return direction === 'in' ? p : 1 - p;
  }
}

/**
 * AudioParam.setValueCurveAtTime 用のカーブ配列を生成する
 */
export function buildFadeCurveArray(
  targetVolume: number,
  direction: 'in' | 'out',
  curve: FadeCurveType,
  strength = DEFAULT_FADE_CURVE_STRENGTH,
  startProgress = 0,
  endProgress = 1,
  steps = 64
): Float32Array {
  const count = Math.max(2, steps);
  const values = new Float32Array(count);
  const vol = Math.max(0, targetVolume);
  const sp = Math.max(0, Math.min(1, startProgress));
  const ep = Math.max(sp, Math.min(1, endProgress));

  for (let i = 0; i < count; i++) {
    const ratio = i / (count - 1);
    const p = sp + (ep - sp) * ratio;
    values[i] = vol * evaluateFadeGain(p, direction, curve, strength);
  }
  return values;
}

/**
 * クリップ長に対してフェードイン・フェードアウト時間が破綻しないよう安全にクランプする
 */
export function getSafeFadeDurations(
  fadeInSec: number,
  fadeOutSec: number,
  clipDurationSec: number
): { safeFadeIn: number; safeFadeOut: number } {
  let safeFadeIn = Math.max(0, Math.min(fadeInSec, clipDurationSec));
  let safeFadeOut = Math.max(0, Math.min(fadeOutSec, clipDurationSec));
  const sum = safeFadeIn + safeFadeOut;
  if (sum > clipDurationSec && sum > 0) {
    const scale = clipDurationSec / sum;
    safeFadeIn *= scale;
    safeFadeOut *= scale;
  }
  return { safeFadeIn, safeFadeOut };
}

/**
 * ゲインノードに対して音量およびフェードイン・フェードアウトの湾曲線エンベロープを適用する
 */
export function applyTrackEnvelope(
  gainParam: AudioParam,
  trackVolume: number,
  clipStartInCtx: number,
  clipDurationSec: number,
  fadeInSec: number,
  fadeOutSec: number,
  playbackOffsetInsideClip = 0,
  fadeInCurve: FadeCurveType = 'linear',
  fadeOutCurve: FadeCurveType = 'linear',
  fadeInStrength = DEFAULT_FADE_CURVE_STRENGTH,
  fadeOutStrength = DEFAULT_FADE_CURVE_STRENGTH
) {
  const clampedVol = Math.max(0, trackVolume);
  const fullClipStart = clipStartInCtx - playbackOffsetInsideClip;
  const fullClipEnd = fullClipStart + clipDurationSec;

  // フェード時間の合計がクリップ長を超えないよう安全に補正
  const { safeFadeIn, safeFadeOut } = getSafeFadeDurations(fadeInSec, fadeOutSec, clipDurationSec);

  const fadeInEnd = fullClipStart + safeFadeIn;
  const fadeOutStart = fullClipEnd - safeFadeOut;

  // 指定時刻 t での理論ゲイン値を計算
  const calcGainAt = (t: number): number => {
    if (t < fullClipStart || t >= fullClipEnd) return 0;
    let factor = 1;
    if (safeFadeIn > 0 && t < fadeInEnd) {
      const p = (t - fullClipStart) / safeFadeIn;
      factor = Math.min(factor, evaluateFadeGain(p, 'in', fadeInCurve, fadeInStrength));
    }
    if (safeFadeOut > 0 && t > fadeOutStart) {
      const p = (t - fadeOutStart) / safeFadeOut;
      factor = Math.min(factor, evaluateFadeGain(p, 'out', fadeOutCurve, fadeOutStrength));
    }
    return clampedVol * Math.max(0, Math.min(1, factor));
  };

  const canUseCurve = typeof gainParam.setValueCurveAtTime === 'function';
  const hasFadeIn = safeFadeIn > 0 && clipStartInCtx < fadeInEnd;
  const hasFadeOut = safeFadeOut > 0 && fullClipEnd > clipStartInCtx;
  const useInCurve = hasFadeIn && fadeInCurve !== 'linear' && canUseCurve;
  const useOutCurve = hasFadeOut && fadeOutCurve !== 'linear' && canUseCurve;

  // ケース1: フェードイン区間から再生開始
  if (hasFadeIn) {
    if (useInCurve) {
      const startProgress = Math.max(0, Math.min(1, (clipStartInCtx - fullClipStart) / safeFadeIn));
      // 後続フェードアウトと開始/終了時刻が衝突しないよう微小マージンを確保
      const effectiveInEnd =
        hasFadeOut && fadeOutStart <= fadeInEnd + 0.001
          ? Math.max(clipStartInCtx + 0.001, fadeInEnd - 0.0005)
          : fadeInEnd;
      const dur = Math.max(0.001, effectiveInEnd - clipStartInCtx);
      const curveArr = buildFadeCurveArray(
        clampedVol,
        'in',
        fadeInCurve,
        fadeInStrength,
        startProgress,
        1,
        64
      );
      gainParam.setValueCurveAtTime(curveArr, clipStartInCtx, dur);
    } else {
      gainParam.setValueAtTime(calcGainAt(clipStartInCtx), clipStartInCtx);
      gainParam.linearRampToValueAtTime(clampedVol, fadeInEnd);
    }
  } else if (hasFadeOut && clipStartInCtx >= fadeOutStart) {
    // ケース2: すでにフェードアウト区間途中から再生開始
    if (useOutCurve) {
      const startProgress = Math.max(0, Math.min(1, (clipStartInCtx - fadeOutStart) / safeFadeOut));
      const dur = Math.max(0.001, fullClipEnd - clipStartInCtx);
      const curveArr = buildFadeCurveArray(
        clampedVol,
        'out',
        fadeOutCurve,
        fadeOutStrength,
        startProgress,
        1,
        64
      );
      gainParam.setValueCurveAtTime(curveArr, clipStartInCtx, dur);
      return;
    } else {
      gainParam.setValueAtTime(calcGainAt(clipStartInCtx), clipStartInCtx);
      gainParam.linearRampToValueAtTime(0, fullClipEnd);
      return;
    }
  } else {
    // ケース3: 平坦区間から再生開始
    gainParam.setValueAtTime(calcGainAt(clipStartInCtx), clipStartInCtx);
  }

  // フェードアウト（再生開始位置より後から始まる場合）
  if (hasFadeOut && clipStartInCtx < fadeOutStart) {
    if (useOutCurve) {
      const dur = Math.max(0.001, fullClipEnd - fadeOutStart);
      const curveArr = buildFadeCurveArray(
        clampedVol,
        'out',
        fadeOutCurve,
        fadeOutStrength,
        0,
        1,
        64
      );
      gainParam.setValueCurveAtTime(curveArr, fadeOutStart, dur);
    } else {
      if (fadeOutStart > clipStartInCtx && fadeOutStart > fadeInEnd) {
        gainParam.setValueAtTime(clampedVol, fadeOutStart);
      }
      gainParam.linearRampToValueAtTime(0, fullClipEnd);
    }
  }
}

export interface MixOfflineOptions {
  /** ピークが 0dB を超える場合に自動で音割れ防止正規化を行うか */
  normalize?: boolean;
  /** 出力サンプリングレート (デフォルト 44100Hz) */
  sampleRate?: number;
  /** 全体（マスター）フェード設定 */
  masterFade?: MasterFadeSettings;
}

/**
 * 全トラックを OfflineAudioContext で合成し、単一のステレオ AudioBuffer を生成する
 */
export async function mixTracksOffline(
  tracks: MixerTrack[],
  options: MixOfflineOptions = {}
): Promise<AudioBuffer> {
  const { normalize = true, sampleRate = 44100, masterFade } = options;

  const audibleTracks = tracks.filter((t) => isTrackAudible(t, tracks));
  if (audibleTracks.length === 0) {
    throw new Error('合成対象の有効なトラックがありません（ミュート・ソロ設定を確認してください）。');
  }

  const totalDurationSec = calculateTotalDuration(audibleTracks);
  if (totalDurationSec <= 0.01) {
    throw new Error('合成後の長さが0秒のため出力できません。');
  }

  const totalSamples = Math.ceil(totalDurationSec * sampleRate);
  const OfflineAudioCtxClass =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!OfflineAudioCtxClass) {
    throw new Error('お使いのブラウザは OfflineAudioContext に対応していません。');
  }

  const offlineCtx = new OfflineAudioCtxClass(2, totalSamples, sampleRate);

  // 全体マスターゲイン（全体フェードイン・フェードアウト適用）
  const masterGain = offlineCtx.createGain();
  if (masterFade && (masterFade.fadeInSec > 0 || masterFade.fadeOutSec > 0)) {
    applyTrackEnvelope(
      masterGain.gain,
      1.0,
      0,
      totalDurationSec,
      masterFade.fadeInSec,
      masterFade.fadeOutSec,
      0,
      masterFade.fadeInCurve,
      masterFade.fadeOutCurve,
      masterFade.fadeInCurveStrength,
      masterFade.fadeOutCurveStrength
    );
  } else {
    masterGain.gain.setValueAtTime(1.0, 0);
  }
  masterGain.connect(offlineCtx.destination);

  for (const track of audibleTracks) {
    const clipDuration = getTrackClipDuration(track);
    const source = offlineCtx.createBufferSource();
    source.buffer = track.buffer;

    const gainNode = offlineCtx.createGain();
    applyTrackEnvelope(
      gainNode.gain,
      track.volume,
      track.offsetSec,
      clipDuration,
      track.fadeInSec,
      track.fadeOutSec,
      0,
      track.fadeInCurve,
      track.fadeOutCurve,
      track.fadeInCurveStrength,
      track.fadeOutCurveStrength
    );

    source.connect(gainNode);

    if (typeof offlineCtx.createStereoPanner === 'function') {
      const panner = offlineCtx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, track.pan)), 0);
      gainNode.connect(panner);
      panner.connect(masterGain);
    } else {
      gainNode.connect(masterGain);
    }

    source.start(track.offsetSec, track.trimStartSec, clipDuration);
  }

  const rendered = await offlineCtx.startRendering();

  // 音割れ防止: 最大ピークが 0.98 を超えている場合に全体スケールダウン
  if (normalize) {
    let maxPeak = 0;
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      const data = rendered.getChannelData(ch);
      for (let i = 0; i < data.length; i++) {
        const abs = Math.abs(data[i]);
        if (abs > maxPeak) maxPeak = abs;
      }
    }

    if (maxPeak > 0.98) {
      const scale = 0.98 / maxPeak;
      for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
        const data = rendered.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          data[i] *= scale;
        }
      }
    }
  }

  return rendered;
}

/**
 * Float32 (-1.0 ~ 1.0) を Int16 (-32768 ~ 32767) に変換する
 */
function convertFloat32ToInt16(buffer: Float32Array): Int16Array {
  const l = buffer.length;
  const out = new Int16Array(l);
  for (let i = 0; i < l; i++) {
    const s = Math.max(-1, Math.min(1, buffer[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/**
 * AudioBuffer を MP3 (192kbps) Blob にエンコードする
 * メインスレッドのフリーズを防ぐため一定チャンクごとにイベントループへ制御を返す
 */
export async function encodeAudioBufferToMp3(
  audioBuffer: AudioBuffer,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const channels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const kbps = 192;

  const mp3Encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const mp3Chunks: Uint8Array[] = [];

  const leftInt16 = convertFloat32ToInt16(audioBuffer.getChannelData(0));
  const rightInt16 =
    channels > 1 ? convertFloat32ToInt16(audioBuffer.getChannelData(1)) : undefined;

  const sampleBlockSize = 1152;
  const numSamples = leftInt16.length;
  let blockCount = 0;

  for (let i = 0; i < numSamples; i += sampleBlockSize) {
    const leftChunk = leftInt16.subarray(i, i + sampleBlockSize);
    const mp3buf =
      channels > 1 && rightInt16
        ? mp3Encoder.encodeBuffer(leftChunk, rightInt16.subarray(i, i + sampleBlockSize))
        : mp3Encoder.encodeBuffer(leftChunk);

    if (mp3buf.length > 0) {
      mp3Chunks.push(new Uint8Array(mp3buf));
    }

    blockCount++;
    if (blockCount % 40 === 0) {
      if (onProgress) {
        onProgress(Math.min(98, Math.round((i / numSamples) * 100)));
      }
      // UI 描画の応答性を確保するために1フレーム譲る
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const endBuf = mp3Encoder.flush();
  if (endBuf.length > 0) {
    mp3Chunks.push(new Uint8Array(endBuf));
  }

  if (onProgress) onProgress(100);
  return new Blob(mp3Chunks as BlobPart[], { type: 'audio/mpeg' });
}

/**
 * AudioBuffer を無劣化 16-bit PCM WAV Blob にエンコードする
 */
export function encodeAudioBufferToWav(audioBuffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sampleRate = audioBuffer.sampleRate;
  const numFrames = audioBuffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM チャンクサイズ
  view.setUint16(20, 1, true); // PCM フォーマット
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // 16-bit
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

interface ActiveTrackNode {
  trackId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  liveMuteGain: GainNode;
  panner: StereoPannerNode | null;
}

export interface MixerPlayerCallbacks {
  onProgress?: (currentTimeSec: number) => void;
  onEnded?: () => void;
}

/**
 * オーディオミキサー用のリアルタイムマルチトラック試聴プレイヤー
 */
export class AudioMixerPlayer {
  private audioCtx: AudioContext | null = null;
  private activeNodes: ActiveTrackNode[] = [];
  private masterGainNode: GainNode | null = null;
  private isPlayingState = false;
  private playStartedCtxTime = 0;
  private playStartOffsetSec = 0;
  private totalDurationSec = 0;
  private rafId: number | null = null;
  private callbacks: MixerPlayerCallbacks = {};

  public setCallbacks(callbacks: MixerPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  public getIsPlaying(): boolean {
    return this.isPlayingState;
  }

  public getCurrentTimeSec(): number {
    if (!this.isPlayingState || !this.audioCtx) {
      return this.playStartOffsetSec;
    }
    return Math.max(0, this.playStartOffsetSec + (this.audioCtx.currentTime - this.playStartedCtxTime));
  }

  /**
   * 指定秒数から全トラックを同期再生する（全体フェード対応）
   */
  public play(tracks: MixerTrack[], startAtSec = 0, masterFade?: MasterFadeSettings) {
    this.stopInternal(false);

    const totalDur = calculateTotalDuration(tracks);
    if (totalDur <= 0.01) {
      this.callbacks.onEnded?.();
      return;
    }

    const safeStart = Math.max(0, Math.min(startAtSec, totalDur));
    const ctx = this.ensureAudioContext();
    const now = ctx.currentTime + 0.03; // 微小な先読みマージンで複数トラックを完全同期

    this.playStartedCtxTime = now;
    this.playStartOffsetSec = safeStart;
    this.totalDurationSec = totalDur;
    this.isPlayingState = true;

    // 全体マスターゲインノードを作成し、全体フェードエンベロープを適用
    const masterGain = ctx.createGain();
    if (masterFade && (masterFade.fadeInSec > 0 || masterFade.fadeOutSec > 0)) {
      applyTrackEnvelope(
        masterGain.gain,
        1.0,
        now,
        totalDur,
        masterFade.fadeInSec,
        masterFade.fadeOutSec,
        safeStart,
        masterFade.fadeInCurve,
        masterFade.fadeOutCurve,
        masterFade.fadeInCurveStrength,
        masterFade.fadeOutCurveStrength
      );
    } else {
      masterGain.gain.setValueAtTime(1.0, now);
    }
    masterGain.connect(ctx.destination);
    this.masterGainNode = masterGain;

    for (const track of tracks) {
      const clipDur = getTrackClipDuration(track);
      const trackEndSec = track.offsetSec + clipDur;

      // 再生開始位置よりすでに終わっているトラックはスケジュール不要
      if (trackEndSec <= safeStart) continue;

      const source = ctx.createBufferSource();
      source.buffer = track.buffer;

      const envGain = ctx.createGain();
      const liveMuteGain = ctx.createGain();
      const audible = isTrackAudible(track, tracks);
      liveMuteGain.gain.setValueAtTime(audible ? 1 : 0, now);

      let panner: StereoPannerNode | null = null;
      source.connect(envGain);
      envGain.connect(liveMuteGain);
      if (typeof ctx.createStereoPanner === 'function') {
        panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-1, Math.min(1, track.pan)), now);
        liveMuteGain.connect(panner);
        panner.connect(masterGain);
      } else {
        liveMuteGain.connect(masterGain);
      }

      if (safeStart <= track.offsetSec) {
        // これから開始するトラック
        const when = now + (track.offsetSec - safeStart);
        applyTrackEnvelope(
          envGain.gain,
          track.volume,
          when,
          clipDur,
          track.fadeInSec,
          track.fadeOutSec,
          0,
          track.fadeInCurve,
          track.fadeOutCurve,
          track.fadeInCurveStrength,
          track.fadeOutCurveStrength
        );
        source.start(when, track.trimStartSec, clipDur);
      } else {
        // 途中から再生するトラック
        const alreadyElapsed = safeStart - track.offsetSec;
        const remainingDur = Math.max(0.01, clipDur - alreadyElapsed);
        applyTrackEnvelope(
          envGain.gain,
          track.volume,
          now,
          clipDur,
          track.fadeInSec,
          track.fadeOutSec,
          alreadyElapsed,
          track.fadeInCurve,
          track.fadeOutCurve,
          track.fadeInCurveStrength,
          track.fadeOutCurveStrength
        );
        source.start(now, track.trimStartSec + alreadyElapsed, remainingDur);
      }

      this.activeNodes.push({
        trackId: track.id,
        source,
        gain: envGain,
        liveMuteGain,
        panner,
      });
    }

    this.startProgressLoop();
  }

  /**
   * 再生中にトラックのミュート・ソロ・音量・パンをリアルタイム反映する
   */
  public updateLiveMix(tracks: MixerTrack[]) {
    if (!this.isPlayingState || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const trackMap = new Map(tracks.map((t) => [t.id, t]));

    for (const node of this.activeNodes) {
      const track = trackMap.get(node.trackId);
      if (!track) {
        node.liveMuteGain.gain.setTargetAtTime(0, now, 0.015);
        continue;
      }
      const audible = isTrackAudible(track, tracks);
      node.liveMuteGain.gain.setTargetAtTime(audible ? 1 : 0, now, 0.015);
      if (node.panner) {
        node.panner.pan.setTargetAtTime(Math.max(-1, Math.min(1, track.pan)), now, 0.015);
      }
      // フェードが設定されていない場合は音量も滑らかに追従
      if (track.fadeInSec === 0 && track.fadeOutSec === 0) {
        node.gain.gain.setTargetAtTime(Math.max(0, track.volume), now, 0.02);
      }
    }
  }

  private startProgressLoop() {
    const tick = () => {
      if (!this.isPlayingState || !this.audioCtx) return;

      const currentSec = this.getCurrentTimeSec();
      if (currentSec >= this.totalDurationSec) {
        this.callbacks.onProgress?.(this.totalDurationSec);
        this.stopInternal(true);
        return;
      }

      this.callbacks.onProgress?.(currentSec);
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stop() {
    this.stopInternal(false);
  }

  private stopInternal(notifyEnded: boolean) {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    for (const node of this.activeNodes) {
      try {
        node.source.stop();
      } catch {
        // すでに終了している場合は無視
      }
      try {
        node.source.disconnect();
        node.gain.disconnect();
        node.liveMuteGain.disconnect();
        node.panner?.disconnect();
      } catch {
        // 無視
      }
    }
    this.activeNodes = [];

    if (this.masterGainNode) {
      try {
        this.masterGainNode.disconnect();
      } catch {
        // 無視
      }
      this.masterGainNode = null;
    }

    this.isPlayingState = false;

    if (notifyEnded) {
      this.callbacks.onEnded?.();
    }
  }

  public dispose() {
    this.stop();
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }
}

/**
 * ブラウザ環境およびテスト環境の両方で AudioBuffer を安全に生成するヘルパー
 */
export function createAudioBufferCompat(
  numberOfChannels: number,
  length: number,
  sampleRate: number
): AudioBuffer {
  const safeChannels = Math.max(1, numberOfChannels);
  const safeLength = Math.max(1, Math.floor(length));
  const safeRate = Math.max(8000, sampleRate);

  if (typeof AudioBuffer === 'function') {
    try {
      return new AudioBuffer({
        numberOfChannels: safeChannels,
        length: safeLength,
        sampleRate: safeRate,
      });
    } catch {
      // 古いブラウザやモック環境ではフォールバック
    }
  }

  if (typeof window !== 'undefined') {
    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    if (typeof OfflineCtx === 'function') {
      try {
        const tmpCtx = new OfflineCtx(safeChannels, 1, safeRate);
        return tmpCtx.createBuffer(safeChannels, safeLength, safeRate);
      } catch {
        // フォールバックへ
      }
    }
  }

  const channelArrays: Float32Array[] = [];
  for (let ch = 0; ch < safeChannels; ch++) {
    channelArrays.push(new Float32Array(safeLength));
  }

  return {
    sampleRate: safeRate,
    length: safeLength,
    duration: safeLength / safeRate,
    numberOfChannels: safeChannels,
    getChannelData: (ch: number) => channelArrays[ch],
    copyFromChannel: (dest: Float32Array, ch: number, startInChannel = 0) => {
      dest.set(channelArrays[ch].subarray(startInChannel, startInChannel + dest.length));
    },
    copyToChannel: (src: Float32Array, ch: number, startInChannel = 0) => {
      channelArrays[ch].set(src, startInChannel);
    },
  } as unknown as AudioBuffer;
}

/**
 * トラックの指定タイムライン範囲 [rangeStartSec, rangeEndSec] の音量を倍率変更する
 * gainMultiplier = 0 で無音カット、1.5 で +50% 音量アップ、2.0 で 2倍音量アップ
 * 境界のクリックノイズを防ぐため微小ランプ(デフォルト8ms)を適用する
 */
export function adjustTrackRangeGain(
  track: MixerTrack,
  rangeStartSec: number,
  rangeEndSec: number,
  gainMultiplier: number,
  rampSec = 0.008
): MixerTrack {
  const rStart = Math.max(0, Math.min(rangeStartSec, rangeEndSec));
  const rEnd = Math.max(rStart, Math.max(rangeStartSec, rangeEndSec));
  if (rEnd - rStart < 0.005) return track;

  const clipDur = getTrackClipDuration(track);
  const trackStart = track.offsetSec;
  const trackEnd = track.offsetSec + clipDur;

  const ovStart = Math.max(trackStart, rStart);
  const ovEnd = Math.min(trackEnd, rEnd);
  if (ovEnd - ovStart < 0.001) return track;

  const srcBuf = track.buffer;
  const sampleRate = srcBuf.sampleRate;
  const numChannels = srcBuf.numberOfChannels;
  const totalFrames = srcBuf.length;

  const bufStartSec = track.trimStartSec + (ovStart - trackStart);
  const bufEndSec = track.trimStartSec + (ovEnd - trackStart);
  const startSample = Math.max(0, Math.min(totalFrames, Math.floor(bufStartSec * sampleRate)));
  const endSample = Math.max(startSample, Math.min(totalFrames, Math.ceil(bufEndSec * sampleRate)));
  const rangeSamples = endSample - startSample;
  if (rangeSamples <= 0) return track;

  const safeGain = Math.max(0, Math.min(5.0, gainMultiplier));
  const rampSamples = Math.min(
    Math.floor(Math.max(0, rampSec) * sampleRate),
    Math.floor(rangeSamples / 4)
  );

  const newBuf = createAudioBufferCompat(numChannels, totalFrames, sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    const src = srcBuf.getChannelData(ch);
    const dst = newBuf.getChannelData(ch);
    dst.set(src);

    for (let i = startSample; i < endSample; i++) {
      let factor = safeGain;
      const distFromStart = i - startSample;
      const distFromEnd = endSample - 1 - i;

      if (rampSamples > 0 && distFromStart < rampSamples) {
        const t = distFromStart / rampSamples;
        factor = 1 + (safeGain - 1) * t;
      } else if (rampSamples > 0 && distFromEnd < rampSamples) {
        const t = distFromEnd / rampSamples;
        factor = 1 + (safeGain - 1) * t;
      }

      dst[i] = src[i] * factor;
    }
  }

  return {
    ...track,
    buffer: newBuf,
    peaks: extractWaveformPeaks(newBuf),
  };
}

/**
 * トラックの指定タイムライン範囲 [rangeStartSec, rangeEndSec] を無音（消音カット）にする
 */
export function silenceTrackRange(
  track: MixerTrack,
  rangeStartSec: number,
  rangeEndSec: number
): MixerTrack {
  return adjustTrackRangeGain(track, rangeStartSec, rangeEndSec, 0);
}

/**
 * トラックの指定タイムライン範囲 [rangeStartSec, rangeEndSec] を削除し、後続の音声を前に詰める（リップルカット）
 * トラック全体が削除された場合は null を返す
 */
export function cutAndRippleTrackRange(
  track: MixerTrack,
  rangeStartSec: number,
  rangeEndSec: number,
  crossfadeSec = 0.008
): MixerTrack | null {
  const rStart = Math.max(0, Math.min(rangeStartSec, rangeEndSec));
  const rEnd = Math.max(rStart, Math.max(rangeStartSec, rangeEndSec));
  const cutDur = rEnd - rStart;
  if (cutDur < 0.005) return track;

  const clipDur = getTrackClipDuration(track);
  const trackStart = track.offsetSec;
  const trackEnd = track.offsetSec + clipDur;

  // 選択範囲がトラック終了より後ろ: 変化なし
  if (rStart >= trackEnd) {
    return track;
  }

  // 選択範囲がトラック開始より前: カット幅だけ前に詰める
  if (rEnd <= trackStart) {
    return {
      ...track,
      offsetSec: Math.max(0, Math.round((track.offsetSec - cutDur) * 1000) / 1000),
    };
  }

  // トラック全体が選択範囲に含まれる: トラック削除
  if (rStart <= trackStart && rEnd >= trackEnd) {
    return null;
  }

  // 先頭部分のみ選択範囲に重なる: 先頭をトリミングして開始位置を rStart に詰める
  if (rStart <= trackStart && rEnd < trackEnd) {
    const removedFront = rEnd - trackStart;
    const nextTrimStart = track.trimStartSec + removedFront;
    const nextClipDur = track.trimEndSec - nextTrimStart;
    if (nextClipDur < 0.05) return null;
    const { safeFadeIn, safeFadeOut } = getSafeFadeDurations(
      track.fadeInSec,
      track.fadeOutSec,
      nextClipDur
    );
    return {
      ...track,
      offsetSec: Math.max(0, Math.round(rStart * 1000) / 1000),
      trimStartSec: Math.round(nextTrimStart * 1000) / 1000,
      fadeInSec: Math.round(safeFadeIn * 100) / 100,
      fadeOutSec: Math.round(safeFadeOut * 100) / 100,
    };
  }

  // 末尾部分のみ選択範囲に重なる: 末尾をトリミング
  if (rStart > trackStart && rEnd >= trackEnd) {
    const removedBack = trackEnd - rStart;
    const nextTrimEnd = track.trimEndSec - removedBack;
    const nextClipDur = nextTrimEnd - track.trimStartSec;
    if (nextClipDur < 0.05) return null;
    const { safeFadeIn, safeFadeOut } = getSafeFadeDurations(
      track.fadeInSec,
      track.fadeOutSec,
      nextClipDur
    );
    return {
      ...track,
      trimEndSec: Math.round(nextTrimEnd * 1000) / 1000,
      fadeInSec: Math.round(safeFadeIn * 100) / 100,
      fadeOutSec: Math.round(safeFadeOut * 100) / 100,
    };
  }

  // クリップの中間部分をくり抜いて前後を連結
  const srcBuf = track.buffer;
  const sampleRate = srcBuf.sampleRate;
  const numChannels = srcBuf.numberOfChannels;

  const clipStartSample = Math.max(0, Math.floor(track.trimStartSec * sampleRate));
  const clipEndSample = Math.min(srcBuf.length, Math.ceil(track.trimEndSec * sampleRate));
  const cutStartSample = Math.max(
    clipStartSample,
    Math.min(clipEndSample, Math.floor((track.trimStartSec + (rStart - trackStart)) * sampleRate))
  );
  const cutEndSample = Math.max(
    cutStartSample,
    Math.min(clipEndSample, Math.ceil((track.trimStartSec + (rEnd - trackStart)) * sampleRate))
  );

  const beforeLen = Math.max(0, cutStartSample - clipStartSample);
  const afterLen = Math.max(0, clipEndSample - cutEndSample);
  const newLen = beforeLen + afterLen;
  if (newLen / sampleRate < 0.05) return null;

  const newBuf = createAudioBufferCompat(numChannels, newLen, sampleRate);
  const xfSamples = Math.min(
    Math.floor(Math.max(0, crossfadeSec) * sampleRate),
    Math.floor(beforeLen / 2),
    Math.floor(afterLen / 2)
  );

  for (let ch = 0; ch < numChannels; ch++) {
    const src = srcBuf.getChannelData(ch);
    const dst = newBuf.getChannelData(ch);

    if (beforeLen > 0) {
      dst.set(src.subarray(clipStartSample, cutStartSample), 0);
    }
    if (afterLen > 0) {
      dst.set(src.subarray(cutEndSample, clipEndSample), beforeLen);
    }

    // 接合点のクリックノイズを抑える微小フェードランプ
    if (xfSamples > 0) {
      for (let i = 0; i < xfSamples; i++) {
        const fadeOutFactor = 1 - i / xfSamples;
        const fadeInFactor = i / xfSamples;
        dst[beforeLen - xfSamples + i] *= fadeOutFactor;
        dst[beforeLen + i] *= fadeInFactor;
      }
    }
  }

  const newDur = newBuf.duration;
  const { safeFadeIn, safeFadeOut } = getSafeFadeDurations(
    track.fadeInSec,
    track.fadeOutSec,
    newDur
  );

  return {
    ...track,
    buffer: newBuf,
    peaks: extractWaveformPeaks(newBuf),
    duration: newDur,
    trimStartSec: 0,
    trimEndSec: newDur,
    fadeInSec: Math.round(safeFadeIn * 100) / 100,
    fadeOutSec: Math.round(safeFadeOut * 100) / 100,
  };
}

/**
 * 分割後のトラック名につける番号サフィックスを綺麗に整形するためのベース名抽出
 */
function stripSplitSuffix(name: string): string {
  return name.replace(/\s*\(\d+\)$/, '').trim() || name;
}

/**
 * トラックを指定タイムライン時刻 (splitTimeSec) で前後2つの独立トラックに分割する
 * 分割位置がクリップ内部にない場合は null を返す
 */
export function splitTrackAtTime(
  track: MixerTrack,
  splitTimeSec: number
): [MixerTrack, MixerTrack] | null {
  const clipDur = getTrackClipDuration(track);
  const localSplit = splitTimeSec - track.offsetSec;
  const minPieceSec = 0.05;

  if (localSplit < minPieceSec || clipDur - localSplit < minPieceSec) {
    return null;
  }

  const sourceSplit = Math.round((track.trimStartSec + localSplit) * 1000) / 1000;
  const firstDur = Math.max(minPieceSec, sourceSplit - track.trimStartSec);
  const secondDur = Math.max(minPieceSec, track.trimEndSec - sourceSplit);
  const baseName = stripSplitSuffix(track.name);

  const firstTrack: MixerTrack = {
    ...track,
    id: createTrackId(),
    name: `${baseName} (1)`,
    trimEndSec: sourceSplit,
    fadeInSec: Math.round(Math.min(track.fadeInSec, firstDur) * 100) / 100,
    fadeOutSec: 0,
  };

  const secondTrack: MixerTrack = {
    ...track,
    id: createTrackId(),
    name: `${baseName} (2)`,
    offsetSec: Math.round(splitTimeSec * 1000) / 1000,
    trimStartSec: sourceSplit,
    fadeInSec: 0,
    fadeOutSec: Math.round(Math.min(track.fadeOutSec, secondDur) * 100) / 100,
  };

  return [firstTrack, secondTrack];
}

/**
 * トラックを指定タイムライン範囲 [rangeStartSec, rangeEndSec] の境界で分割する（2〜3分割）
 * 境界がいずれもクリップ内部に含まれない場合は null を返す
 */
export function splitTrackByRange(
  track: MixerTrack,
  rangeStartSec: number,
  rangeEndSec: number
): MixerTrack[] | null {
  const rStart = Math.max(0, Math.min(rangeStartSec, rangeEndSec));
  const rEnd = Math.max(rStart, Math.max(rangeStartSec, rangeEndSec));
  if (rEnd - rStart < 0.05) return null;

  let pieces: MixerTrack[] = [track];
  let didSplit = false;

  // 始点境界で分割
  const firstSplit = splitTrackAtTime(pieces[0], rStart);
  if (firstSplit) {
    pieces = [firstSplit[0], firstSplit[1]];
    didSplit = true;
  }

  // 終点境界で末尾ピースを分割
  const lastIdx = pieces.length - 1;
  const secondSplit = splitTrackAtTime(pieces[lastIdx], rEnd);
  if (secondSplit) {
    pieces = [...pieces.slice(0, lastIdx), secondSplit[0], secondSplit[1]];
    didSplit = true;
  }

  if (!didSplit) return null;

  // 連番を綺麗に振り直す
  const baseName = stripSplitSuffix(track.name);
  return pieces.map((p, idx) => ({
    ...p,
    name: `${baseName} (${idx + 1})`,
  }));
}

/**
 * 秒数を「MM:SS.d」形式にフォーマットする
 */
export function formatTimeSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
