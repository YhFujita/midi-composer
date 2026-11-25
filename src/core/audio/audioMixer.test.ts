import { describe, it, expect } from 'vitest';
import {
  extractWaveformPeaks,
  createMixerTrackFromBuffer,
  getTrackClipDuration,
  isTrackAudible,
  calculateTotalDuration,
  encodeAudioBufferToWav,
  formatTimeSec,
} from './audioMixer';

/** テスト用の簡易モック AudioBuffer を生成する */
function createMockAudioBuffer(channels: Float32Array[], sampleRate = 44100): AudioBuffer {
  const length = channels[0]?.length ?? 0;
  return {
    sampleRate,
    length,
    duration: length / sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (ch: number) => channels[ch],
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

describe('audioMixer core utilities', () => {
  it('extractWaveformPeaks が最大振幅ピークを正しく抽出する', () => {
    const ch0 = new Float32Array([0, 0.25, -0.5, 0.1, 0.8, -0.9, 0.2, 0]);
    const buf = createMockAudioBuffer([ch0], 8);
    const peaks = extractWaveformPeaks(buf, 2);

    expect(peaks.length).toBe(2);
    expect(peaks[0]).toBeCloseTo(0.5, 4);
    expect(peaks[1]).toBeCloseTo(0.9, 4);
  });

  it('ソロ・ミュート判定 (isTrackAudible) が仕様通り動作する', () => {
    const buf = createMockAudioBuffer([new Float32Array(44100)], 44100);
    const t1 = createMixerTrackFromBuffer(buf, 'Track 1', 'file', 0, 0);
    const t2 = createMixerTrackFromBuffer(buf, 'Track 2', 'mml', 1, 2);

    // 初期状態: 両方有効
    expect(isTrackAudible(t1, [t1, t2])).toBe(true);
    expect(isTrackAudible(t2, [t1, t2])).toBe(true);

    // t1 をミュート
    t1.muted = true;
    expect(isTrackAudible(t1, [t1, t2])).toBe(false);
    expect(isTrackAudible(t2, [t1, t2])).toBe(true);

    // t2 をソロ
    t1.muted = false;
    t2.solo = true;
    expect(isTrackAudible(t1, [t1, t2])).toBe(false);
    expect(isTrackAudible(t2, [t1, t2])).toBe(true);
  });

  it('トリムとオフセットを考慮した合計時間 (calculateTotalDuration) を算出する', () => {
    const buf = createMockAudioBuffer([new Float32Array(44100 * 4)], 44100); // 4秒
    const t1 = createMixerTrackFromBuffer(buf, 'A', 'file', 0, 1.5);
    t1.trimStartSec = 0.5;
    t1.trimEndSec = 3.0; // クリップ長 2.5秒 -> 終了 4.0秒

    const t2 = createMixerTrackFromBuffer(buf, 'B', 'mml', 1, 3.0); // クリップ長 4.0秒 -> 終了 7.0秒

    expect(getTrackClipDuration(t1)).toBeCloseTo(2.5, 4);
    expect(calculateTotalDuration([t1, t2])).toBeCloseTo(7.0, 4);
  });

  it('encodeAudioBufferToWav が有効な RIFF/WAVE ヘッダ付き Blob を生成する', async () => {
    const samples = new Float32Array(100);
    samples[0] = 0.5;
    samples[1] = -0.5;
    const buf = createMockAudioBuffer([samples, samples], 44100);

    const blob = encodeAudioBufferToWav(buf);
    expect(blob.type).toBe('audio/wav');
    // 44バイトヘッダ + 100フレーム * 2ch * 2bytes = 444バイト
    expect(blob.size).toBe(44 + 100 * 2 * 2);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    expect(header).toBe('RIFF');
    expect(wave).toBe('WAVE');
  });

  it('formatTimeSec が MM:SS.d 形式で整形する', () => {
    expect(formatTimeSec(0)).toBe('00:00.0');
    expect(formatTimeSec(65.34)).toBe('01:05.3');
    expect(formatTimeSec(-2)).toBe('00:00.0');
  });
});
