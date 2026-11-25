import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  Sliders,
  Upload,
  Music,
  Play,
  Pause,
  Square,
  ZoomIn,
  ZoomOut,
  Download,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Link2,
  AlignStartVertical,
  Trash2,
  Info,
  Maximize2,
} from 'lucide-react';
import { ParsedScore } from '../../types/mml';
import { audioEngine } from '../../core/audio/soundFontPlayer';
import { downloadBlob } from '../../utils/fileSystem';
import {
  MixerTrack,
  AudioMixerPlayer,
  decodeAudioFile,
  createMixerTrackFromBuffer,
  calculateTotalDuration,
  getTrackClipDuration,
  isTrackAudible,
  mixTracksOffline,
  encodeAudioBufferToMp3,
  encodeAudioBufferToWav,
  formatTimeSec,
} from '../../core/audio/audioMixer';
import { WaveformTrackRow } from './WaveformTrackRow';

interface AudioMixerModalProps {
  isOpen: boolean;
  onClose: () => void;
  parsedScore: ParsedScore;
  currentFilename: string;
}

/**
 * 複数トラック音声合成・波形タイミング調整用 簡易ミキサーモーダル
 * モーダルUI設計規約(.agents/rules/ui-modal-design.md)準拠:
 * 完全不透明な白地背景(#ffffff / opacity: 1)および backdrop-blur 禁止を徹底
 */
export const AudioMixerModal: React.FC<AudioMixerModalProps> = ({
  isOpen,
  onClose,
  parsedScore,
  currentFilename,
}) => {
  const [tracks, setTracks] = useState<MixerTrack[]>([]);
  const colorCounterRef = useRef(0);

  // 再生状態
  const playerRef = useRef<AudioMixerPlayer | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);

  // タイムライン表示設定
  const [pixelsPerSec, setPixelsPerSec] = useState(40);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);

  // 出力・処理状態
  const [normalizeOutput, setNormalizeOutput] = useState(true);
  const [exportBaseName, setExportBaseName] = useState('mixed_audio');
  const [isAddingFiles, setIsAddingFiles] = useState(false);
  const [isRenderingMml, setIsRenderingMml] = useState(false);
  const [isExporting, setIsExporting] = useState<'mp3' | 'wav' | null>(null);
  const [exportProgress, setExportProgress] = useState(0);

  // ドラッグ＆ドロップおよびメッセージ
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // プレイヤー初期化
  useEffect(() => {
    const player = new AudioMixerPlayer();
    player.setCallbacks({
      onProgress: (sec) => setCurrentTimeSec(sec),
      onEnded: () => {
        setIsPlaying(false);
      },
    });
    playerRef.current = player;
    return () => {
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  // モーダルを閉じたときに再生を停止
  useEffect(() => {
    if (!isOpen && playerRef.current?.getIsPlaying()) {
      playerRef.current.stop();
      setIsPlaying(false);
    }
  }, [isOpen]);

  // 全体の合計長さ (秒)
  const totalDurationSec = useMemo(() => calculateTotalDuration(tracks), [tracks]);

  // タイムラインの表示長さ (余白を含めて最低20秒)
  const timelineViewSec = useMemo(() => Math.max(20, Math.ceil(totalDurationSec + 6)), [totalDurationSec]);
  const timelineWidthPx = useMemo(
    () => Math.max(640, Math.round(timelineViewSec * pixelsPerSec)),
    [timelineViewSec, pixelsPerSec]
  );

  // ルーラーの目盛り間隔 (ズーム率に応じて 1秒 / 2秒 / 5秒 / 10秒 に自動調整)
  const rulerStepSec = useMemo(() => {
    if (pixelsPerSec >= 70) return 1;
    if (pixelsPerSec >= 35) return 2;
    if (pixelsPerSec >= 18) return 5;
    return 10;
  }, [pixelsPerSec]);

  const rulerTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let s = 0; s <= timelineViewSec; s += rulerStepSec) {
      ticks.push(s);
    }
    return ticks;
  }, [timelineViewSec, rulerStepSec]);

  // トラック変更時に再生中であればライブ反映（音量・パン・ミュート・ソロ）
  useEffect(() => {
    if (isPlaying && playerRef.current) {
      playerRef.current.updateLiveMix(tracks);
    }
  }, [tracks, isPlaying]);

  // 音声ファイル群を読み込んでトラック追加
  const handleAddAudioFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setIsAddingFiles(true);
    setErrorMessage(null);
    setStatusMessage(null);

    const addedTracks: MixerTrack[] = [];
    const failedNames: string[] = [];

    for (const file of files) {
      try {
        const buffer = await decodeAudioFile(file);
        const cleanName = file.name.replace(/\.[^/.]+$/, '') || file.name;
        const colorIdx = colorCounterRef.current++;
        addedTracks.push(createMixerTrackFromBuffer(buffer, cleanName, 'file', colorIdx, 0));
      } catch (err) {
        console.error(`音声デコード失敗 (${file.name}):`, err);
        failedNames.push(file.name);
      }
    }

    if (addedTracks.length > 0) {
      setTracks((prev) => [...prev, ...addedTracks]);
      setStatusMessage(`${addedTracks.length} 件の音声ファイルをトラックに追加しました。`);
    }
    if (failedNames.length > 0) {
      setErrorMessage(
        `以下のファイルを読み込めませんでした（対応形式: MP3 / WAV / OGG / M4A 等）: ${failedNames.join(', ')}`
      );
    }

    setIsAddingFiles(false);
  }, []);

  // 現在の MML 曲をオフラインレンダリングしてトラックに取り込む
  const handleImportCurrentMml = useCallback(async () => {
    const totalNotes = parsedScore.tracks.reduce((sum, t) => sum + t.notes.length, 0);
    if (totalNotes === 0) {
      setErrorMessage('現在の MML エディタに音符がないため取り込めません。');
      return;
    }

    setIsRenderingMml(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const buffer = await audioEngine.renderOffline(parsedScore);
      const baseName = currentFilename.replace(/\.[^/.]+$/, '') || 'MML曲';
      const colorIdx = colorCounterRef.current++;
      const mmlTrack = createMixerTrackFromBuffer(buffer, `${baseName} (MML)`, 'mml', colorIdx, 0);
      setTracks((prev) => [...prev, mmlTrack]);
      setStatusMessage(`現在のMML曲「${baseName}」をトラックとして取り込みました。`);
    } catch (err) {
      console.error('MMLトラック取り込みエラー:', err);
      setErrorMessage(
        `MML曲のレンダリングに失敗しました: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsRenderingMml(false);
    }
  }, [parsedScore, currentFilename]);

  // 再生 / 一時停止 / 停止 / シーク
  const handleTogglePlay = useCallback(() => {
    if (!playerRef.current || tracks.length === 0) return;
    if (isPlaying) {
      const pausedAt = playerRef.current.getCurrentTimeSec();
      playerRef.current.stop();
      setCurrentTimeSec(pausedAt);
      setIsPlaying(false);
    } else {
      const startAt = currentTimeSec >= totalDurationSec - 0.05 ? 0 : currentTimeSec;
      playerRef.current.play(tracks, startAt);
      setIsPlaying(true);
    }
  }, [isPlaying, tracks, currentTimeSec, totalDurationSec]);

  const handleStop = useCallback(() => {
    playerRef.current?.stop();
    setIsPlaying(false);
    setCurrentTimeSec(0);
  }, []);

  const handleSeek = useCallback(
    (sec: number) => {
      const clamped = Math.max(0, Math.min(timelineViewSec, sec));
      setCurrentTimeSec(clamped);
      if (isPlaying && playerRef.current) {
        playerRef.current.play(tracks, clamped);
      }
    },
    [isPlaying, tracks, timelineViewSec]
  );

  // スペースキーで再生/停止（モーダル表示中かつテキスト入力以外）
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleTogglePlay]);

  // トラック操作
  const handleUpdateTrack = useCallback(
    (trackId: string, patch: Partial<MixerTrack>) => {
      setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t)));
      // オフセット・トリム・フェードが変更され再生中なら再同期（少し重い操作なので再生中停止に留めるか即時再スケジュール）
      if (
        isPlaying &&
        playerRef.current &&
        (patch.offsetSec !== undefined ||
          patch.trimStartSec !== undefined ||
          patch.trimEndSec !== undefined ||
          patch.fadeInSec !== undefined ||
          patch.fadeOutSec !== undefined)
      ) {
        const cur = playerRef.current.getCurrentTimeSec();
        playerRef.current.stop();
        setCurrentTimeSec(cur);
        setIsPlaying(false);
      }
    },
    [isPlaying]
  );

  const handleDuplicateTrack = useCallback((trackId: string) => {
    setTracks((prev) => {
      const src = prev.find((t) => t.id === trackId);
      if (!src) return prev;
      const colorIdx = colorCounterRef.current++;
      const copy = createMixerTrackFromBuffer(
        src.buffer,
        `${src.name} (コピー)`,
        src.sourceType,
        colorIdx,
        Math.round((src.offsetSec + getTrackClipDuration(src)) * 100) / 100
      );
      copy.trimStartSec = src.trimStartSec;
      copy.trimEndSec = src.trimEndSec;
      copy.volume = src.volume;
      copy.pan = src.pan;
      copy.fadeInSec = src.fadeInSec;
      copy.fadeOutSec = src.fadeOutSec;
      return [...prev, copy];
    });
  }, []);

  const handleDeleteTrack = useCallback(
    (trackId: string) => {
      if (isPlaying) {
        playerRef.current?.stop();
        setIsPlaying(false);
      }
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
    },
    [isPlaying]
  );

  // クイック配置: 順番につなぐ (直列連結)
  const handleChainSequentially = useCallback(() => {
    if (tracks.length === 0) return;
    if (isPlaying) {
      playerRef.current?.stop();
      setIsPlaying(false);
    }
    let cursor = 0;
    setTracks((prev) =>
      prev.map((t) => {
        const nextOffset = Math.round(cursor * 100) / 100;
        cursor += getTrackClipDuration(t);
        return { ...t, offsetSec: nextOffset };
      })
    );
    setStatusMessage('全トラックを順番に直列連結しました。');
  }, [tracks.length, isPlaying]);

  // クイック配置: すべて 0 秒に揃える (重ね合わせ)
  const handleAlignStart = useCallback(() => {
    if (tracks.length === 0) return;
    if (isPlaying) {
      playerRef.current?.stop();
      setIsPlaying(false);
    }
    setTracks((prev) => prev.map((t) => ({ ...t, offsetSec: 0 })));
    setStatusMessage('全トラックの開始位置を 0.0 秒に揃えました。');
  }, [tracks.length, isPlaying]);

  // タイムライン全体フィットズーム
  const handleFitZoom = useCallback(() => {
    const scroller = timelineScrollRef.current;
    if (!scroller || totalDurationSec <= 0) return;
    const availableWidth = Math.max(400, scroller.clientWidth - 280);
    const ideal = Math.floor(availableWidth / Math.max(5, totalDurationSec + 2));
    setPixelsPerSec(Math.max(10, Math.min(160, ideal)));
  }, [totalDurationSec]);

  // ミックス書き出し (MP3 / WAV)
  const handleExport = useCallback(
    async (format: 'mp3' | 'wav') => {
      if (tracks.length === 0) return;

      setIsExporting(format);
      setExportProgress(5);
      setErrorMessage(null);
      setStatusMessage(null);

      try {
        const mixedBuffer = await mixTracksOffline(tracks, {
          normalize: normalizeOutput,
          sampleRate: 44100,
        });
        setExportProgress(35);

        const safeName = (exportBaseName.trim() || 'mixed_audio').replace(/[\\/:*?"<>|]/g, '_');

        if (format === 'wav') {
          const wavBlob = encodeAudioBufferToWav(mixedBuffer);
          setExportProgress(100);
          downloadBlob(wavBlob, `${safeName}.wav`);
          setStatusMessage(`合成音声「${safeName}.wav」を書き出しました。`);
        } else {
          const mp3Blob = await encodeAudioBufferToMp3(mixedBuffer, (p) => {
            setExportProgress(35 + Math.round(p * 0.65));
          });
          downloadBlob(mp3Blob, `${safeName}.mp3`);
          setStatusMessage(`合成音声「${safeName}.mp3」を書き出しました。`);
        }
      } catch (err) {
        console.error('音声合成エクスポートエラー:', err);
        setErrorMessage(
          `書き出しに失敗しました: ${err instanceof Error ? err.message : String(err)}`
        );
      } finally {
        setIsExporting(null);
        setExportProgress(0);
      }
    },
    [tracks, normalizeOutput, exportBaseName]
  );

  // モーダル全体のファイルドラッグ＆ドロップ
  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleAddAudioFiles(e.dataTransfer.files);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.6)' }}
    >
      {/* モーダル本体: 完全不透明な白地(#ffffff, opacity: 1)を厳守 */}
      <div
        className="border border-slate-300 rounded-2xl shadow-2xl w-full max-w-6xl max-h-[90vh] overflow-hidden flex flex-col text-slate-900 bg-white animate-in fade-in zoom-in-95 duration-150"
        style={{ backgroundColor: '#ffffff', opacity: 1 }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingFiles(true);
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (e.currentTarget === e.target) setIsDraggingFiles(false);
        }}
        onDrop={handleDropFiles}
      >
        {/* ヘッダー */}
        <div
          className="flex items-center justify-between px-6 py-3.5 border-b border-slate-200 bg-white shrink-0"
          style={{ backgroundColor: '#ffffff' }}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-50 text-emerald-700 rounded-xl border border-emerald-200">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                オーディオミキサー（複数トラック音声合成）
              </h2>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                MP3 / WAV などの音声ファイルと現在の MML 曲を波形でタイミング調整して合成・書き出し
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            title="閉じる"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ツールバー: トラック追加・MML取り込み・クイック配置 */}
        <div
          className="px-6 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{ backgroundColor: '#f8fafc' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            {/* 音声ファイル追加 */}
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac,.webm"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleAddAudioFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isAddingFiles || isRenderingMml}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {isAddingFiles ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>音声ファイルを追加 (MP3/WAV等)</span>
            </button>

            {/* 現在の MML 曲を取り込む */}
            <button
              type="button"
              onClick={handleImportCurrentMml}
              disabled={isRenderingMml || isAddingFiles}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-50"
              title="現在のMMLエディタの演奏（移調・歌声設定込み）をオーディオトラックとして取り込みます"
            >
              {isRenderingMml ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>MML レンダリング中...</span>
                </>
              ) : (
                <>
                  <Music className="w-3.5 h-3.5" />
                  <span>現在のMML曲を取り込む</span>
                </>
              )}
            </button>

            {/* 配置補助ボタン */}
            {tracks.length >= 2 && (
              <div className="flex items-center gap-1.5 pl-2 border-l border-slate-300">
                <button
                  type="button"
                  onClick={handleAlignStart}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="全トラックの開始位置を0秒に揃えて重ね合わせます"
                >
                  <AlignStartVertical className="w-3.5 h-3.5 text-slate-600" />
                  <span>先頭に揃える</span>
                </button>
                <button
                  type="button"
                  onClick={handleChainSequentially}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="全トラックを順番に繋げて直列配置します"
                >
                  <Link2 className="w-3.5 h-3.5 text-slate-600" />
                  <span>順番に連結</span>
                </button>
              </div>
            )}
          </div>

          {tracks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('すべてのトラックをクリアしますか？')) {
                  handleStop();
                  setTracks([]);
                  setStatusMessage(null);
                  setErrorMessage(null);
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>全クリア</span>
            </button>
          )}
        </div>

        {/* トランスポート & ズームバー */}
        <div
          className="px-6 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ backgroundColor: '#ffffff' }}
        >
          {/* 再生操作 */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={tracks.length === 0}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-40 ${
                isPlaying
                  ? 'bg-amber-500 hover:bg-amber-600 text-white'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
              title="スペースキーでも再生/一時停止できます"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>一時停止</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>合成プレビュー再生</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleStop}
              disabled={tracks.length === 0 && currentTimeSec === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-slate-200 hover:bg-slate-300 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
              title="停止して先頭に戻る"
            >
              <Square className="w-3.5 h-3.5" />
              <span>停止</span>
            </button>

            <div className="px-3 py-1 bg-slate-100 border border-slate-200 rounded-lg font-mono text-xs font-bold text-slate-900">
              {formatTimeSec(currentTimeSec)}
              <span className="text-slate-400 mx-1">/</span>
              <span className="text-slate-600">{formatTimeSec(totalDurationSec)}</span>
            </div>

            <span className="text-xs text-slate-600 font-medium hidden md:inline">
              ({tracks.length} トラック)
            </span>
          </div>

          {/* ズーム & ノーマライズ */}
          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={normalizeOutput}
                onChange={(e) => setNormalizeOutput(e.target.checked)}
                className="accent-blue-600 w-3.5 h-3.5 cursor-pointer"
              />
              <span>音割れ防止（自動ノーマライズ）</span>
            </label>

            <div className="flex items-center gap-1 pl-3 border-l border-slate-200">
              <button
                type="button"
                onClick={() => setPixelsPerSec((p) => Math.max(10, Math.round(p * 0.75)))}
                className="p-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer"
                title="タイムライン縮小"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono font-semibold text-slate-700 w-14 text-center">
                {pixelsPerSec}px/s
              </span>
              <button
                type="button"
                onClick={() => setPixelsPerSec((p) => Math.min(200, Math.round(p * 1.3)))}
                className="p-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer"
                title="タイムライン拡大"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFitZoom}
                disabled={tracks.length === 0}
                className="p-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer disabled:opacity-40"
                title="全体が収まるように自動ズーム"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* 通知メッセージ領域 */}
        {(statusMessage || errorMessage) && (
          <div className="px-6 pt-3 pb-1 space-y-2 shrink-0 bg-white" style={{ backgroundColor: '#ffffff' }}>
            {statusMessage && (
              <div className="px-3 py-2 bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs rounded-lg flex items-center justify-between gap-2 font-medium">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{statusMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setStatusMessage(null)}
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {errorMessage && (
              <div className="px-3 py-2 bg-rose-50 border border-rose-300 text-rose-900 text-xs rounded-lg flex items-center justify-between gap-2 font-medium">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="text-rose-700 hover:text-rose-900 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* メインエリア: タイムラインまたは空状態のドロップゾーン */}
        <div
          ref={timelineScrollRef}
          className="flex-1 overflow-auto min-h-[280px] max-h-[55vh] bg-white relative"
          style={{ backgroundColor: '#ffffff' }}
        >
          {tracks.length === 0 ? (
            <div className="p-8 h-full flex flex-col items-center justify-center">
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`w-full max-w-2xl border-2 border-dashed rounded-2xl p-8 text-center transition-all cursor-pointer ${
                  isDraggingFiles
                    ? 'border-blue-500 bg-blue-50'
                    : 'border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-slate-100'
                }`}
              >
                <div className="mx-auto w-12 h-12 rounded-full bg-white border border-slate-200 shadow-xs flex items-center justify-center text-blue-600 mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  音声ファイル (MP3 / WAV / OGG / M4A) をここにドラッグ＆ドロップ
                </div>
                <p className="text-xs text-slate-600 mt-1.5 font-medium">
                  またはクリックして複数ファイルを選択できます。上の「現在のMML曲を取り込む」から作曲中の曲を追加することもできます。
                </p>
              </div>

              <div className="mt-4 max-w-2xl w-full p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-start gap-2 text-xs text-blue-900">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>使い方ヒント：</strong>
                  波形クリップを<strong>左右にドラッグ</strong>すると再生タイミングを自由にずらせます（他トラックの端に自動吸着、Shiftキーで自由配置）。
                  クリップの<strong>左右の端をドラッグ</strong>すると前後をトリミングでき、各トラックの「詳細」からフェードイン／フェードアウトや左右パンも調整できます。
                </div>
              </div>
            </div>
          ) : (
            <div className="inline-block min-w-full">
              {/* 時間ルーラーヘッダー (上部固定) */}
              <div
                className="sticky top-0 z-20 flex border-b border-slate-300 bg-slate-100 select-none"
                style={{ backgroundColor: '#f1f5f9' }}
              >
                <div
                  className="sticky left-0 z-30 w-[268px] shrink-0 px-3 py-1.5 border-r border-slate-300 bg-slate-100 flex items-center justify-between text-[11px] font-bold text-slate-700"
                  style={{ backgroundColor: '#f1f5f9' }}
                >
                  <span>トラック一覧</span>
                  <span className="text-[10px] font-normal text-slate-500">ドラッグで位置調整</span>
                </div>

                {/* 目盛り本体 (クリックでシーク) */}
                <div
                  className="relative h-7 shrink-0 cursor-pointer bg-slate-100"
                  style={{ width: `${timelineWidthPx}px`, backgroundColor: '#f1f5f9' }}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.max(0, e.clientX - rect.left);
                    handleSeek(x / pixelsPerSec);
                  }}
                  title="クリックした位置へ再生ヘッドを移動"
                >
                  {rulerTicks.map((sec) => (
                    <div
                      key={sec}
                      className="absolute top-0 bottom-0 border-l border-slate-300 pl-1 flex items-center text-[10px] font-mono font-semibold text-slate-600 pointer-events-none"
                      style={{ left: `${sec * pixelsPerSec}px` }}
                    >
                      {formatTimeSec(sec)}
                    </div>
                  ))}

                  {/* 再生ヘッド上部マーカー */}
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-rose-600 pointer-events-none"
                    style={{ left: `${currentTimeSec * pixelsPerSec}px` }}
                  >
                    <div className="w-2.5 h-2.5 -ml-[4px] bg-rose-600 rounded-b-sm" />
                  </div>
                </div>
              </div>

              {/* トラック行一覧 */}
              {tracks.map((track, idx) => {
                // 他トラックの開始・終了秒と 0秒 をスナップ候補として渡す
                const snapPoints: number[] = [0];
                tracks.forEach((other) => {
                  if (other.id === track.id) return;
                  snapPoints.push(other.offsetSec);
                  snapPoints.push(other.offsetSec + getTrackClipDuration(other));
                });

                return (
                  <WaveformTrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    isAudible={isTrackAudible(track, tracks)}
                    pixelsPerSec={pixelsPerSec}
                    timelineWidthPx={timelineWidthPx}
                    currentTimeSec={currentTimeSec}
                    snapPointsSec={snapPoints}
                    onChange={handleUpdateTrack}
                    onDuplicate={handleDuplicateTrack}
                    onDelete={handleDeleteTrack}
                    onSeek={handleSeek}
                  />
                );
              })}

              {/* ドラッグ中のドロップ案内帯 */}
              {isDraggingFiles && (
                <div className="p-4 m-4 border-2 border-dashed border-blue-500 bg-blue-50 rounded-xl text-center text-xs font-bold text-blue-800">
                  ここにドロップして新しいトラックとして追加
                </div>
              )}
            </div>
          )}
        </div>

        {/* フッター: 出力ファイル名 & WAV / MP3 書き出し & 閉じる */}
        <div
          className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0"
          style={{ backgroundColor: '#f8fafc' }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <span>出力ファイル名:</span>
              <input
                type="text"
                value={exportBaseName}
                onChange={(e) => setExportBaseName(e.target.value)}
                placeholder="mixed_audio"
                className="w-44 px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </label>

            <button
              type="button"
              onClick={() => handleExport('wav')}
              disabled={tracks.length === 0 || isExporting !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold bg-white hover:bg-slate-100 active:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer disabled:opacity-40"
              title="無劣化 16-bit PCM WAV 形式で合成結果を書き出します"
            >
              {isExporting === 'wav' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  <span>WAV生成中 ({exportProgress}%)</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-slate-700" />
                  <span>WAV 書き出し</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleExport('mp3')}
              disabled={tracks.length === 0 || isExporting !== null}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-lg shadow-xs transition-colors cursor-pointer disabled:opacity-40"
              title="高音質 192kbps MP3 形式で合成結果を書き出します"
            >
              {isExporting === 'mp3' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>MP3変換中 ({exportProgress}%)</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>MP3 書き出し</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-1.5 text-xs font-bold bg-slate-200 hover:bg-slate-300 active:bg-slate-400 text-slate-800 rounded-lg transition-colors border border-slate-300 cursor-pointer"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
};
