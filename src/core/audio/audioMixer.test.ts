import { describe, it, expect } from 'vitest';
import {
  extractWaveformPeaks,
  createMixerTrackFromBuffer,
  getTrackClipDuration,
  isTrackAudible,
  calculateTotalDuration,
  evaluateFadeGain,
  buildFadeCurveArray,
  applyTrackEnvelope,
  adjustTrackRangeGain,
  silenceTrackRange,
  cutAndRippleTrackRange,
  splitTrackAtTime,
  splitTrackByRange,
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

  it('evaluateFadeGain / buildFadeCurveArray が各種湾曲線を正しく評価する', () => {
    // 端点チェック (全カーブ共通)
    for (const curve of ['linear', 'exponential', 'logarithmic', 'sCurve'] as const) {
      expect(evaluateFadeGain(0, 'in', curve, 2.5)).toBeCloseTo(0, 5);
      expect(evaluateFadeGain(1, 'in', curve, 2.5)).toBeCloseTo(1, 5);
      expect(evaluateFadeGain(0, 'out', curve, 2.5)).toBeCloseTo(1, 5);
      expect(evaluateFadeGain(1, 'out', curve, 2.5)).toBeCloseTo(0, 5);
    }

    // 中点 (p = 0.5) の湾曲方向チェック
    expect(evaluateFadeGain(0.5, 'in', 'linear', 2.5)).toBeCloseTo(0.5, 5);
    expect(evaluateFadeGain(0.5, 'in', 'exponential', 2.5)).toBeLessThan(0.3); // 下に凸
    expect(evaluateFadeGain(0.5, 'in', 'logarithmic', 2.5)).toBeGreaterThan(0.7); // 上に凸
    expect(evaluateFadeGain(0.5, 'in', 'sCurve', 2.5)).toBeCloseTo(0.5, 5);
    expect(evaluateFadeGain(0.25, 'in', 'sCurve', 2.5)).toBeLessThan(0.2);
    expect(evaluateFadeGain(0.75, 'in', 'sCurve', 2.5)).toBeGreaterThan(0.8);

    const arr = buildFadeCurveArray(0.8, 'in', 'exponential', 2, 0, 1, 5);
    expect(arr.length).toBe(5);
    expect(arr[0]).toBeCloseTo(0, 5);
    expect(arr[2]).toBeCloseTo(0.2, 5); // 0.8 * (0.5^2)
    expect(arr[4]).toBeCloseTo(0.8, 5);
  });

  it('applyTrackEnvelope が湾曲線指定時に setValueCurveAtTime を重複なくスケジュールする', () => {
    const events: {
      type: string;
      time: number;
      duration?: number;
      firstVal?: number;
      lastVal?: number;
    }[] = [];
    const mockGainParam = {
      setValueAtTime: (value: number, time: number) =>
        events.push({ type: 'set', time, firstVal: value }),
      linearRampToValueAtTime: (value: number, time: number) =>
        events.push({ type: 'ramp', time, lastVal: value }),
      setValueCurveAtTime: (values: Float32Array, time: number, duration: number) =>
        events.push({
          type: 'curve',
          time,
          duration,
          firstVal: values[0],
          lastVal: values[values.length - 1],
        }),
    } as unknown as AudioParam;

    applyTrackEnvelope(mockGainParam, 1.0, 0, 10, 2, 3, 0, 'exponential', 'sCurve', 2.5, 3.0);

    expect(events.length).toBe(2);
    expect(events[0].type).toBe('curve');
    expect(events[0].time).toBeCloseTo(0, 5);
    expect(events[0].duration).toBeCloseTo(2, 5);
    expect(events[0].firstVal).toBeCloseTo(0, 5);
    expect(events[0].lastVal).toBeCloseTo(1, 5);

    expect(events[1].type).toBe('curve');
    expect(events[1].time).toBeCloseTo(7, 5);
    expect(events[1].duration).toBeCloseTo(3, 5);
    expect(events[1].firstVal).toBeCloseTo(1, 5);
    expect(events[1].lastVal).toBeCloseTo(0, 5);
  });

  it('adjustTrackRangeGain / silenceTrackRange が指定範囲の音量変更と無音カットを行う', () => {
    const sampleRate = 8000;
    const ch0 = new Float32Array(sampleRate * 4).fill(0.4); // 4秒間、一定振幅 0.4
    const buf = createMockAudioBuffer([ch0], sampleRate);
    const track = createMixerTrackFromBuffer(buf, 'Voice', 'file', 0, 1.0); // タイムライン 1.0〜5.0秒

    // タイムライン 2.0〜3.0秒（バッファ内 1.0〜2.0秒）を 200% (2倍) に音量アップ
    const boosted = adjustTrackRangeGain(track, 2.0, 3.0, 2.0, 0);
    const boostedData = boosted.buffer.getChannelData(0);
    // 範囲外（0.5秒地点）はそのまま 0.4
    expect(boostedData[Math.floor(0.5 * sampleRate)]).toBeCloseTo(0.4, 4);
    // 範囲内（1.5秒地点）は 0.8
    expect(boostedData[Math.floor(1.5 * sampleRate)]).toBeCloseTo(0.8, 4);
    // 範囲外（2.5秒地点）はそのまま 0.4
    expect(boostedData[Math.floor(2.5 * sampleRate)]).toBeCloseTo(0.4, 4);

    // 同じ範囲を無音カット
    const silenced = silenceTrackRange(track, 2.0, 3.0);
    const silencedData = silenced.buffer.getChannelData(0);
    expect(silencedData[Math.floor(0.5 * sampleRate)]).toBeCloseTo(0.4, 4);
    expect(silencedData[Math.floor(1.5 * sampleRate)]).toBeCloseTo(0, 4);
    expect(silencedData[Math.floor(2.5 * sampleRate)]).toBeCloseTo(0.4, 4);
  });

  it('cutAndRippleTrackRange が中間カット連結・前方シフト・全削除を正しく行う', () => {
    const sampleRate = 8000;
    const ch0 = new Float32Array(sampleRate * 4);
    // 前半2秒は 0.2、後半2秒は 0.7
    ch0.fill(0.2, 0, sampleRate * 2);
    ch0.fill(0.7, sampleRate * 2, sampleRate * 4);
    const buf = createMockAudioBuffer([ch0], sampleRate);
    const track = createMixerTrackFromBuffer(buf, 'BGM', 'file', 0, 2.0); // タイムライン 2.0〜6.0秒

    // ケース1: トラックより前の 0.0〜1.0秒 をカット -> offsetSec が 2.0 -> 1.0 に詰まる
    const shifted = cutAndRippleTrackRange(track, 0.0, 1.0);
    expect(shifted).not.toBeNull();
    expect(shifted!.offsetSec).toBeCloseTo(1.0, 3);
    expect(getTrackClipDuration(shifted!)).toBeCloseTo(4.0, 3);

    // ケース2: 中間の 3.0〜5.0秒（クリップ内 1.0〜3.0秒）を削除して詰める -> クリップ長 2.0秒になる
    const cutMid = cutAndRippleTrackRange(track, 3.0, 5.0, 0);
    expect(cutMid).not.toBeNull();
    expect(cutMid!.offsetSec).toBeCloseTo(2.0, 3);
    expect(getTrackClipDuration(cutMid!)).toBeCloseTo(2.0, 3);
    const midData = cutMid!.buffer.getChannelData(0);
    expect(midData[Math.floor(0.5 * sampleRate)]).toBeCloseTo(0.2, 4);
    expect(midData[Math.floor(1.5 * sampleRate)]).toBeCloseTo(0.7, 4);

    // ケース3: トラック全体を包含する 1.0〜7.0秒 をカット -> null（削除）
    expect(cutAndRippleTrackRange(track, 1.0, 7.0)).toBeNull();
  });

  it('splitTrackAtTime / splitTrackByRange がトラックを2分割・3分割する', () => {
    const sampleRate = 8000;
    const buf = createMockAudioBuffer([new Float32Array(sampleRate * 10)], sampleRate); // 10秒
    const track = createMixerTrackFromBuffer(buf, 'Lead', 'mml', 0, 1.0); // 1.0〜11.0秒
    track.fadeInSec = 1.5;
    track.fadeOutSec = 2.0;

    // 範囲外では null
    expect(splitTrackAtTime(track, 0.5)).toBeNull();
    expect(splitTrackAtTime(track, 11.0)).toBeNull();

    // 4.0秒で2分割 -> [1.0〜4.0 (3秒)], [4.0〜11.0 (7秒)]
    const split2 = splitTrackAtTime(track, 4.0);
    expect(split2).not.toBeNull();
    const [p1, p2] = split2!;
    expect(p1.name).toBe('Lead (1)');
    expect(p2.name).toBe('Lead (2)');
    expect(p1.offsetSec).toBeCloseTo(1.0, 3);
    expect(getTrackClipDuration(p1)).toBeCloseTo(3.0, 3);
    expect(p1.fadeInSec).toBeCloseTo(1.5, 3);
    expect(p1.fadeOutSec).toBe(0);

    expect(p2.offsetSec).toBeCloseTo(4.0, 3);
    expect(getTrackClipDuration(p2)).toBeCloseTo(7.0, 3);
    expect(p2.fadeInSec).toBe(0);
    expect(p2.fadeOutSec).toBeCloseTo(2.0, 3);

    // 範囲 [3.0, 7.0] で3分割 -> [1.0〜3.0], [3.0〜7.0], [7.0〜11.0]
    const split3 = splitTrackByRange(track, 3.0, 7.0);
    expect(split3).not.toBeNull();
    expect(split3!.length).toBe(3);
    expect(split3!.map((p) => p.name)).toEqual(['Lead (1)', 'Lead (2)', 'Lead (3)']);
    expect(getTrackClipDuration(split3![0])).toBeCloseTo(2.0, 3);
    expect(getTrackClipDuration(split3![1])).toBeCloseTo(4.0, 3);
    expect(getTrackClipDuration(split3![2])).toBeCloseTo(4.0, 3);
  });
});
