import { Mp3Encoder } from '@breezystack/lamejs';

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
  /** フェードアウト時間 (秒) */
  fadeOutSec: number;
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
    fadeOutSec: 0,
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
 * ゲインノードに対して音量およびフェードイン・フェードアウトのエンベロープを適用する
 */
export function applyTrackEnvelope(
  gainParam: AudioParam,
  trackVolume: number,
  clipStartInCtx: number,
  clipDurationSec: number,
  fadeInSec: number,
  fadeOutSec: number,
  playbackOffsetInsideClip = 0
) {
  const clampedVol = Math.max(0, trackVolume);
  const fullClipStart = clipStartInCtx - playbackOffsetInsideClip;
  const fullClipEnd = fullClipStart + clipDurationSec;

  // フェード時間がクリップ長を超えないよう安全に補正
  const safeFadeIn = Math.max(0, Math.min(fadeInSec, clipDurationSec * 0.5));
  const safeFadeOut = Math.max(0, Math.min(fadeOutSec, clipDurationSec * 0.5));

  const fadeInEnd = fullClipStart + safeFadeIn;
  const fadeOutStart = fullClipEnd - safeFadeOut;

  // 再生開始時点でのゲイン値を計算してセット
  // t === fullClipStart のときはクリップ先頭なので有効範囲に含める（safeFadeIn === 0 なら clampedVol）
  const calcGainAt = (t: number): number => {
    if (t < fullClipStart || t >= fullClipEnd) return 0;
    let factor = 1;
    if (safeFadeIn > 0 && t < fadeInEnd) {
      factor = Math.min(factor, (t - fullClipStart) / safeFadeIn);
    }
    if (safeFadeOut > 0 && t > fadeOutStart) {
      factor = Math.min(factor, (fullClipEnd - t) / safeFadeOut);
    }
    return clampedVol * Math.max(0, Math.min(1, factor));
  };

  const initialGain = calcGainAt(clipStartInCtx);
  gainParam.setValueAtTime(initialGain, clipStartInCtx);

  if (safeFadeIn > 0 && clipStartInCtx < fadeInEnd) {
    gainParam.linearRampToValueAtTime(clampedVol, fadeInEnd);
  }

  if (safeFadeOut > 0 && fullClipEnd > clipStartInCtx) {
    if (fadeOutStart > clipStartInCtx && fadeOutStart > fadeInEnd) {
      gainParam.setValueAtTime(clampedVol, fadeOutStart);
    }
    gainParam.linearRampToValueAtTime(0, fullClipEnd);
  }
}

export interface MixOfflineOptions {
  /** ピークが 0dB を超える場合に自動で音割れ防止正規化を行うか */
  normalize?: boolean;
  /** 出力サンプリングレート (デフォルト 44100Hz) */
  sampleRate?: number;
}

/**
 * 全トラックを OfflineAudioContext で合成し、単一のステレオ AudioBuffer を生成する
 */
export async function mixTracksOffline(
  tracks: MixerTrack[],
  options: MixOfflineOptions = {}
): Promise<AudioBuffer> {
  const { normalize = true, sampleRate = 44100 } = options;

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
      0
    );

    source.connect(gainNode);

    if (typeof offlineCtx.createStereoPanner === 'function') {
      const panner = offlineCtx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, track.pan)), 0);
      gainNode.connect(panner);
      panner.connect(offlineCtx.destination);
    } else {
      gainNode.connect(offlineCtx.destination);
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
   * 指定秒数から全トラックを同期再生する
   */
  public play(tracks: MixerTrack[], startAtSec = 0) {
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
        panner.connect(ctx.destination);
      } else {
        liveMuteGain.connect(ctx.destination);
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
          0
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
          alreadyElapsed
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
 * 秒数を「MM:SS.d」形式にフォーマットする
 */
export function formatTimeSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
