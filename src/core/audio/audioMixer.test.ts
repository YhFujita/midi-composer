import { describe, it, expect } from 'vitest';
import {
  extractWaveformPeaks,
  createMixerTrackFromBuffer,
  getTrackClipDuration,
  isTrackAudible,
  calculateTotalDuration,
  applyTrackEnvelope,
  encodeAudioBufferToMp3,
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

  it('applyTrackEnvelope がフェードなし時にクリップ先頭から規定音量を設定する（無音にならない）', () => {
    const events: { type: string; value: number; time: number }[] = [];
    const mockGainParam = {
      setValueAtTime: (value: number, time: number) => events.push({ type: 'set', value, time }),
      linearRampToValueAtTime: (value: number, time: number) => events.push({ type: 'ramp', value, time }),
    } as unknown as AudioParam;

    // 開始位置 0秒・フェードなし
    applyTrackEnvelope(mockGainParam, 0.85, 0, 10, 0, 0, 0);
    expect(events).toEqual([{ type: 'set', value: 0.85, time: 0 }]);

    // 開始位置 2.5秒・フェードなし
    events.length = 0;
    applyTrackEnvelope(mockGainParam, 1.0, 2.5, 5, 0, 0, 0);
    expect(events).toEqual([{ type: 'set', value: 1.0, time: 2.5 }]);
  });

  it('applyTrackEnvelope がフェードイン・フェードアウトおよび途中開始を正しくスケジュールする', () => {
    const events: { type: string; value: number; time: number }[] = [];
    const mockGainParam = {
      setValueAtTime: (value: number, time: number) => events.push({ type: 'set', value, time }),
      linearRampToValueAtTime: (value: number, time: number) => events.push({ type: 'ramp', value, time }),
    } as unknown as AudioParam;

    // 0秒から10秒間、FadeIn 2秒・FadeOut 2秒
    applyTrackEnvelope(mockGainParam, 0.8, 0, 10, 2, 2, 0);
    expect(events).toEqual([
      { type: 'set', value: 0, time: 0 },
      { type: 'ramp', value: 0.8, time: 2 },
      { type: 'set', value: 0.8, time: 8 },
      { type: 'ramp', value: 0, time: 10 },
    ]);

    // フェードイン途中（1秒経過位置）から再生
    events.length = 0;
    applyTrackEnvelope(mockGainParam, 0.8, 5, 10, 2, 2, 1);
    expect(events[0].type).toBe('set');
    expect(events[0].value).toBeCloseTo(0.4, 5);
    expect(events[0].time).toBe(5);
    expect(events[1]).toEqual({ type: 'ramp', value: 0.8, time: 6 });
    expect(events[2]).toEqual({ type: 'set', value: 0.8, time: 12 });
    expect(events[3]).toEqual({ type: 'ramp', value: 0, time: 14 });
  });

  it('encodeAudioBufferToMp3 が有効な MP3 フレームを含む Blob を生成する', async () => {
    const sampleRate = 44100;
    const length = sampleRate; // 1秒分のサイン波
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const s = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
      left[i] = s;
      right[i] = s;
    }
    const buf = createMockAudioBuffer([left, right], sampleRate);

    const blob = await encodeAudioBufferToMp3(buf);
    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBeGreaterThan(1000);

    // 先頭2バイトが MP3 フレーム同期ワード (0xFF, 上位3ビットが 0xE0) であることを検証
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1] & 0xe0).toBe(0xe0);
  });
});
