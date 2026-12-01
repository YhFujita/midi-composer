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
  Scissors,
  Undo2,
  MousePointer2,
  Volume2,
  VolumeX,
  TrendingUp,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { ParsedScore } from '../../types/mml';
import { audioEngine } from '../../core/audio/soundFontPlayer';
import { downloadBlob } from '../../utils/fileSystem';
import {
  MixerTrack,
  MasterFadeSettings,
  DEFAULT_MASTER_FADE,
  AudioMixerPlayer,
  decodeAudioFile,
  createMixerTrackFromBuffer,
  calculateTotalDuration,
  getTrackClipDuration,
  getSafeFadeDurations,
  isTrackAudible,
  mixTracksOffline,
  encodeAudioBufferToMp3,
  encodeAudioBufferToWav,
  adjustTrackRangeGain,
  silenceTrackRange,
  cutAndRippleTrackRange,
  splitTrackAtTime,
  splitTrackByRange,
  formatTimeSec,
} from '../../core/audio/audioMixer';
import {
  WaveformTrackRow,
  TimeRangeSelection,
  TimelineToolMode,
} from './WaveformTrackRow';
import { FadeCurveControl, buildFadeSvgPaths } from './FadeCurveControl';

interface AudioMixerModalProps {
  isOpen: boolean;
  onClose: () => void;
  parsedScore: ParsedScore;
  currentFilename: string;
}

interface MixerHistorySnapshot {
  tracks: MixerTrack[];
  masterFade: MasterFadeSettings;
}

type RangeTargetScope = 'selected' | 'all';

const MAX_UNDO_STEPS = 20;

/**
 * 複数トラック音声合成・波形タイミング調整用 ミキサーモーダル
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
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const colorCounterRef = useRef(0);

  // 全体（マスター）フェード設定
  const [masterFade, setMasterFade] = useState<MasterFadeSettings>({ ...DEFAULT_MASTER_FADE });
  const [showMasterFadePanel, setShowMasterFadePanel] = useState(false);

  // タイムラインツールモード & 範囲選択編集状態
  const [toolMode, setToolMode] = useState<TimelineToolMode>('move');
  const [selectionRange, setSelectionRange] = useState<TimeRangeSelection | null>(null);
  const [rangeTargetScope, setRangeTargetScope] = useState<RangeTargetScope>('selected');
  const [rangeGainPercent, setRangeGainPercent] = useState<number>(150);

  // Undo 履歴スタック
  const [undoStack, setUndoStack] = useState<MixerHistorySnapshot[]>([]);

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

  // 選択中トラックを常に有効な状態に保つ
  const selectedTrack = useMemo(() => {
    if (tracks.length === 0) return null;
    return tracks.find((t) => t.id === selectedTrackId) ?? tracks[0];
  }, [tracks, selectedTrackId]);

  useEffect(() => {
    if (tracks.length === 0) {
      if (selectedTrackId !== null) setSelectedTrackId(null);
      return;
    }
    if (!selectedTrackId || !tracks.some((t) => t.id === selectedTrackId)) {
      setSelectedTrackId(tracks[0].id);
    }
  }, [tracks, selectedTrackId]);

  // Undo 履歴に現在状態を保存
  const pushUndoSnapshot = useCallback(() => {
    setUndoStack((prev) => {
      const next = [...prev, { tracks, masterFade: { ...masterFade } }];
      return next.length > MAX_UNDO_STEPS ? next.slice(next.length - MAX_UNDO_STEPS) : next;
    });
  }, [tracks, masterFade]);

  // プレイヤー停止ヘルパー
  const stopPlaybackIfPlaying = useCallback(() => {
    if (isPlaying && playerRef.current) {
      const cur = playerRef.current.getCurrentTimeSec();
      playerRef.current.stop();
      setCurrentTimeSec(cur);
      setIsPlaying(false);
    }
  }, [isPlaying]);

  // 元に戻す (Undo)
  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    stopPlaybackIfPlaying();
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setTracks(last.tracks);
    setMasterFade(last.masterFade);
    setStatusMessage('直前の編集操作を元に戻しました。');
    setErrorMessage(null);
  }, [undoStack, stopPlaybackIfPlaying]);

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
  const timelineViewSec = useMemo(
    () => Math.max(20, Math.ceil(totalDurationSec + 6)),
    [totalDurationSec]
  );
  const timelineWidthPx = useMemo(
    () => Math.max(640, Math.round(timelineViewSec * pixelsPerSec)),
    [timelineViewSec, pixelsPerSec]
  );

  // 全体フェードの安全な長さ計算（ルーラー可視化用）
  const safeMasterFades = useMemo(
    () => getSafeFadeDurations(masterFade.fadeInSec, masterFade.fadeOutSec, totalDurationSec),
    [masterFade.fadeInSec, masterFade.fadeOutSec, totalDurationSec]
  );

  const hasMasterFade = masterFade.fadeInSec > 0 || masterFade.fadeOutSec > 0;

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

  // 全体フェード変更時に再生中なら停止して次回再生で正確に反映
  const handleUpdateMasterFade = useCallback(
    (patch: Partial<MasterFadeSettings>) => {
      stopPlaybackIfPlaying();
      setMasterFade((prev) => ({ ...prev, ...patch }));
    },
    [stopPlaybackIfPlaying]
  );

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
      setSelectedTrackId(addedTracks[0].id);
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
      setSelectedTrackId(mmlTrack.id);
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
      playerRef.current.play(tracks, startAt, masterFade);
      setIsPlaying(true);
    }
  }, [isPlaying, tracks, currentTimeSec, totalDurationSec, masterFade]);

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
        playerRef.current.play(tracks, clamped, masterFade);
      }
    },
    [isPlaying, tracks, timelineViewSec, masterFade]
  );

  // キーボードショートカット（Space: 再生/停止、Ctrl+Z: 元に戻す）
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleTogglePlay, handleUndo, undoStack.length]);

  // トラック操作
  const handleUpdateTrack = useCallback(
    (trackId: string, patch: Partial<MixerTrack>) => {
      setTracks((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t)));
      // オフセット・トリム・フェード（カーブ含む）が変更され再生中なら停止して次回再生時に再スケジュール
      if (
        isPlaying &&
        playerRef.current &&
        (patch.offsetSec !== undefined ||
          patch.trimStartSec !== undefined ||
          patch.trimEndSec !== undefined ||
          patch.fadeInSec !== undefined ||
          patch.fadeOutSec !== undefined ||
          patch.fadeInCurve !== undefined ||
          patch.fadeOutCurve !== undefined ||
          patch.fadeInCurveStrength !== undefined ||
          patch.fadeOutCurveStrength !== undefined)
      ) {
        const cur = playerRef.current.getCurrentTimeSec();
        playerRef.current.stop();
        setCurrentTimeSec(cur);
        setIsPlaying(false);
      }
    },
    [isPlaying]
  );

  const handleDuplicateTrack = useCallback(
    (trackId: string) => {
      pushUndoSnapshot();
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
        copy.fadeInCurve = src.fadeInCurve;
        copy.fadeInCurveStrength = src.fadeInCurveStrength;
        copy.fadeOutSec = src.fadeOutSec;
        copy.fadeOutCurve = src.fadeOutCurve;
        copy.fadeOutCurveStrength = src.fadeOutCurveStrength;
        return [...prev, copy];
      });
    },
    [pushUndoSnapshot]
  );

  const handleDeleteTrack = useCallback(
    (trackId: string) => {
      pushUndoSnapshot();
      stopPlaybackIfPlaying();
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
    },
    [pushUndoSnapshot, stopPlaybackIfPlaying]
  );

  // 指定トラックを再生ヘッド位置で分割
  const handleSplitTrackAtPlayhead = useCallback(
    (trackId: string) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      const result = splitTrackAtTime(target, currentTimeSec);
      if (!result) {
        setErrorMessage(
          `再生ヘッド (${formatTimeSec(currentTimeSec)}) がトラック「${target.name}」の途中にある状態で実行してください。`
        );
        return;
      }

      pushUndoSnapshot();
      stopPlaybackIfPlaying();
      setTracks((prev) => {
        const idx = prev.findIndex((t) => t.id === trackId);
        if (idx < 0) return prev;
        return [...prev.slice(0, idx), result[0], result[1], ...prev.slice(idx + 1)];
      });
      setSelectedTrackId(result[1].id);
      setErrorMessage(null);
      setStatusMessage(
        `トラック「${target.name}」を ${formatTimeSec(currentTimeSec)} の位置で2つに分割しました。`
      );
    },
    [tracks, currentTimeSec, pushUndoSnapshot, stopPlaybackIfPlaying]
  );

  // 全トラックを再生ヘッド位置で一括分割
  const handleSplitAllAtPlayhead = useCallback(() => {
    let splitCount = 0;
    const nextTracks: MixerTrack[] = [];

    for (const track of tracks) {
      const res = splitTrackAtTime(track, currentTimeSec);
      if (res) {
        nextTracks.push(res[0], res[1]);
        splitCount++;
      } else {
        nextTracks.push(track);
      }
    }

    if (splitCount === 0) {
      setErrorMessage(
        `再生ヘッド (${formatTimeSec(currentTimeSec)}) の位置で分割できるトラックがありません。赤い再生線をクリップの途中に移動してください。`
      );
      return;
    }

    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks(nextTracks);
    setErrorMessage(null);
    setStatusMessage(
      `${splitCount} 件のトラックを ${formatTimeSec(currentTimeSec)} の位置で分割しました。`
    );
  }, [tracks, currentTimeSec, pushUndoSnapshot, stopPlaybackIfPlaying]);

  // 範囲編集の対象チェック
  const isTrackTargetedByRange = useCallback(
    (trackId: string) => {
      if (rangeTargetScope === 'all') return true;
      return selectedTrack?.id === trackId;
    },
    [rangeTargetScope, selectedTrack]
  );

  // 範囲の妥当性検証
  const getValidSelectionRange = useCallback((): TimeRangeSelection | null => {
    if (!selectionRange || selectionRange.endSec - selectionRange.startSec < 0.05) {
      setErrorMessage(
        '先に編集したい範囲（0.05秒以上）を指定してください。「範囲選択」モードでタイムライン上をドラッグするか、開始・終了秒を入力できます。'
      );
      return null;
    }
    return selectionRange;
  }, [selectionRange]);

  // 範囲編集①: 指定範囲の音量を変更（上げる・下げる）
  const handleApplyRangeGain = useCallback(() => {
    const range = getValidSelectionRange();
    if (!range) return;

    const multiplier = Math.max(0, Math.min(5, rangeGainPercent / 100));
    let affected = 0;
    const nextTracks = tracks.map((t) => {
      if (!isTrackTargetedByRange(t.id)) return t;
      const updated = adjustTrackRangeGain(t, range.startSec, range.endSec, multiplier);
      if (updated !== t) affected++;
      return updated;
    });

    if (affected === 0) {
      setErrorMessage('指定した範囲と重なる音声クリップが対象トラックにありません。');
      return;
    }

    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks(nextTracks);
    setErrorMessage(null);
    setStatusMessage(
      `${formatTimeSec(range.startSec)}〜${formatTimeSec(range.endSec)} の音量を ${rangeGainPercent}% に変更しました（${affected} トラック）。`
    );
  }, [
    getValidSelectionRange,
    rangeGainPercent,
    tracks,
    isTrackTargetedByRange,
    pushUndoSnapshot,
    stopPlaybackIfPlaying,
  ]);

  // 範囲編集②: 指定範囲を無音カット（消音・長さ維持）
  const handleSilenceRange = useCallback(() => {
    const range = getValidSelectionRange();
    if (!range) return;

    let affected = 0;
    const nextTracks = tracks.map((t) => {
      if (!isTrackTargetedByRange(t.id)) return t;
      const updated = silenceTrackRange(t, range.startSec, range.endSec);
      if (updated !== t) affected++;
      return updated;
    });

    if (affected === 0) {
      setErrorMessage('指定した範囲と重なる音声クリップが対象トラックにありません。');
      return;
    }

    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks(nextTracks);
    setErrorMessage(null);
    setStatusMessage(
      `${formatTimeSec(range.startSec)}〜${formatTimeSec(range.endSec)} を無音カットしました（${affected} トラック）。`
    );
  }, [
    getValidSelectionRange,
    tracks,
    isTrackTargetedByRange,
    pushUndoSnapshot,
    stopPlaybackIfPlaying,
  ]);

  // 範囲編集③: 指定範囲を削除して後ろを詰める（リップルカット）
  const handleRippleCutRange = useCallback(() => {
    const range = getValidSelectionRange();
    if (!range) return;

    let affected = 0;
    const nextTracks: MixerTrack[] = [];

    for (const t of tracks) {
      if (!isTrackTargetedByRange(t.id)) {
        nextTracks.push(t);
        continue;
      }
      const updated = cutAndRippleTrackRange(t, range.startSec, range.endSec);
      if (updated === null) {
        affected++;
      } else {
        if (updated !== t) affected++;
        nextTracks.push(updated);
      }
    }

    if (affected === 0) {
      setErrorMessage('指定した範囲でカット・詰め替えできる対象トラックがありません。');
      return;
    }

    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks(nextTracks);
    setSelectionRange(null);
    setErrorMessage(null);
    setStatusMessage(
      `${formatTimeSec(range.startSec)}〜${formatTimeSec(range.endSec)} を削除して後続を前に詰めました（${affected} トラック）。`
    );
  }, [
    getValidSelectionRange,
    tracks,
    isTrackTargetedByRange,
    pushUndoSnapshot,
    stopPlaybackIfPlaying,
  ]);

  // 範囲編集④: 指定範囲の境界でトラックを分割（2〜3分割）
  const handleSplitByRange = useCallback(() => {
    const range = getValidSelectionRange();
    if (!range) return;

    let affected = 0;
    const nextTracks: MixerTrack[] = [];

    for (const t of tracks) {
      if (!isTrackTargetedByRange(t.id)) {
        nextTracks.push(t);
        continue;
      }
      const pieces = splitTrackByRange(t, range.startSec, range.endSec);
      if (pieces) {
        nextTracks.push(...pieces);
        affected++;
      } else {
        nextTracks.push(t);
      }
    }

    if (affected === 0) {
      setErrorMessage(
        '指定した範囲の境界が対象トラックのクリップ内部にないため分割できませんでした。'
      );
      return;
    }

    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks(nextTracks);
    setErrorMessage(null);
    setStatusMessage(
      `${formatTimeSec(range.startSec)}〜${formatTimeSec(range.endSec)} の境界で ${affected} トラックを分割しました。`
    );
  }, [
    getValidSelectionRange,
    tracks,
    isTrackTargetedByRange,
    pushUndoSnapshot,
    stopPlaybackIfPlaying,
  ]);

  // クイック配置: 順番につなぐ (直列連結)
  const handleChainSequentially = useCallback(() => {
    if (tracks.length === 0) return;
    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    let cursor = 0;
    setTracks((prev) =>
      prev.map((t) => {
        const nextOffset = Math.round(cursor * 100) / 100;
        cursor += getTrackClipDuration(t);
        return { ...t, offsetSec: nextOffset };
      })
    );
    setStatusMessage('全トラックを順番に直列連結しました。');
  }, [tracks.length, pushUndoSnapshot, stopPlaybackIfPlaying]);

  // クイック配置: すべて 0 秒に揃える (重ね合わせ)
  const handleAlignStart = useCallback(() => {
    if (tracks.length === 0) return;
    pushUndoSnapshot();
    stopPlaybackIfPlaying();
    setTracks((prev) => prev.map((t) => ({ ...t, offsetSec: 0 })));
    setStatusMessage('全トラックの開始位置を 0.0 秒に揃えました。');
  }, [tracks.length, pushUndoSnapshot, stopPlaybackIfPlaying]);

  // タイムライン全体フィットズーム
  const handleFitZoom = useCallback(() => {
    const scroller = timelineScrollRef.current;
    if (!scroller || totalDurationSec <= 0) return;
    const availableWidth = Math.max(400, scroller.clientWidth - 290);
    const ideal = Math.floor(availableWidth / Math.max(5, totalDurationSec + 2));
    setPixelsPerSec(Math.max(10, Math.min(160, ideal)));
  }, [totalDurationSec]);

  // ミックス書き出し (MP3 / WAV) — 全体マスターフェードと各トラック湾曲線フェードを完全適用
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
          masterFade,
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
    [tracks, normalizeOutput, exportBaseName, masterFade]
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

  // ルーラー上の全体フェードイン・アウトSVGパス
  const masterFadeInPx = safeMasterFades.safeFadeIn * pixelsPerSec;
  const masterFadeOutPx = safeMasterFades.safeFadeOut * pixelsPerSec;
  const masterFadeInPaths =
    masterFadeInPx > 2
      ? buildFadeSvgPaths(
          masterFadeInPx,
          28,
          'in',
          masterFade.fadeInCurve,
          masterFade.fadeInCurveStrength,
          20
        )
      : null;
  const masterFadeOutPaths =
    masterFadeOutPx > 2
      ? buildFadeSvgPaths(
          masterFadeOutPx,
          28,
          'out',
          masterFade.fadeOutCurve,
          masterFade.fadeOutCurveStrength,
          20
        )
      : null;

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
          className="flex items-center justify-between px-6 py-3 border-b border-slate-200 bg-white shrink-0"
          style={{ backgroundColor: '#ffffff' }}
        >
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-50 text-emerald-700 rounded-xl border border-emerald-200">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                オーディオミキサー（複数トラック音声合成・編集）
              </h2>
              <p className="text-xs text-slate-600 font-medium mt-0.5">
                トラック別／全体の湾曲線フェード・範囲カット・範囲音量調整・トラック分割を行って合成書き出し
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

        {/* ツールバー: トラック追加・MML取り込み・配置補助・全体フェード・Undo */}
        <div
          className="px-6 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0"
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
              <span>音声ファイルを追加</span>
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

            {/* 全体フェード設定トグル */}
            <button
              type="button"
              onClick={() => setShowMasterFadePanel((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                showMasterFadePanel
                  ? 'bg-violet-600 text-white border-violet-700'
                  : hasMasterFade
                  ? 'bg-violet-50 text-violet-800 border-violet-300 hover:bg-violet-100'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
              }`}
              title="合成後の全体（マスター）にかかるフェードイン・フェードアウトの秒数と湾曲線を設定"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>
                全体フェード
                {hasMasterFade
                  ? ` (IN:${masterFade.fadeInSec.toFixed(1)}s / OUT:${masterFade.fadeOutSec.toFixed(1)}s)`
                  : ''}
              </span>
              {showMasterFadePanel ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {/* 配置補助ボタン */}
            {tracks.length >= 2 && (
              <div className="flex items-center gap-1.5 pl-2 border-l border-slate-300">
                <button
                  type="button"
                  onClick={handleAlignStart}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="全トラックの開始位置を0秒に揃えて重ね合わせます"
                >
                  <AlignStartVertical className="w-3.5 h-3.5 text-slate-600" />
                  <span>先頭揃え</span>
                </button>
                <button
                  type="button"
                  onClick={handleChainSequentially}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="全トラックを順番に繋げて直列配置します"
                >
                  <Link2 className="w-3.5 h-3.5 text-slate-600" />
                  <span>順番連結</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* 元に戻す (Undo) */}
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title="直前の編集（カット・音量調整・分割・削除など）を元に戻す (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>元に戻す{undoStack.length > 0 ? ` (${undoStack.length})` : ''}</span>
            </button>

            {tracks.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm('すべてのトラックをクリアしますか？')) {
                    pushUndoSnapshot();
                    handleStop();
                    setTracks([]);
                    setSelectionRange(null);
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
        </div>

        {/* 全体（マスター）フェード設定パネル（展開時） */}
        {showMasterFadePanel && (
          <div
            className="px-6 py-2.5 border-b border-violet-200 bg-violet-50 flex flex-wrap items-center justify-between gap-2 shrink-0"
            style={{ backgroundColor: '#f5f3ff' }}
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold text-violet-900">
                全体（マスター）フェード設定:
              </span>
              <FadeCurveControl
                label="全体フェードイン"
                direction="in"
                sec={masterFade.fadeInSec}
                maxSec={Math.max(10, totalDurationSec)}
                curve={masterFade.fadeInCurve}
                strength={masterFade.fadeInCurveStrength}
                accentColor="#7c3aed"
                onChangeSec={(fadeInSec) => handleUpdateMasterFade({ fadeInSec })}
                onChangeCurve={(fadeInCurve) => handleUpdateMasterFade({ fadeInCurve })}
                onChangeStrength={(fadeInCurveStrength) =>
                  handleUpdateMasterFade({ fadeInCurveStrength })
                }
              />
              <FadeCurveControl
                label="全体フェードアウト"
                direction="out"
                sec={masterFade.fadeOutSec}
                maxSec={Math.max(10, totalDurationSec)}
                curve={masterFade.fadeOutCurve}
                strength={masterFade.fadeOutCurveStrength}
                accentColor="#7c3aed"
                onChangeSec={(fadeOutSec) => handleUpdateMasterFade({ fadeOutSec })}
                onChangeCurve={(fadeOutCurve) => handleUpdateMasterFade({ fadeOutCurve })}
                onChangeStrength={(fadeOutCurveStrength) =>
                  handleUpdateMasterFade({ fadeOutCurveStrength })
                }
              />
            </div>

            {hasMasterFade && (
              <button
                type="button"
                onClick={() => handleUpdateMasterFade({ ...DEFAULT_MASTER_FADE })}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-violet-800 bg-white hover:bg-violet-100 border border-violet-300 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>リセット</span>
              </button>
            )}
          </div>
        )}

        {/* トランスポート & 編集ツール切替 & ズームバー */}
        <div
          className="px-6 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2.5 shrink-0"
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
                  <span>プレビュー再生</span>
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

            <div className="px-2.5 py-1 bg-slate-100 border border-slate-200 rounded-lg font-mono text-xs font-bold text-slate-900">
              {formatTimeSec(currentTimeSec)}
              <span className="text-slate-400 mx-1">/</span>
              <span className="text-slate-600">{formatTimeSec(totalDurationSec)}</span>
            </div>
          </div>

          {/* 操作モード切替 & 分割アクション */}
          {tracks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setToolMode('move')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                    toolMode === 'move'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                  title="波形クリップの移動・両端トリミングを行います"
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                  <span>移動/トリム</span>
                </button>
                <button
                  type="button"
                  onClick={() => setToolMode('range')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
                    toolMode === 'range'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-slate-200'
                  }`}
                  title="タイムライン上をドラッグして範囲選択し、カットや音量変更・範囲分割を行います"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>範囲選択</span>
                </button>
              </div>

              <button
                type="button"
                disabled={!selectedTrack}
                onClick={() => selectedTrack && handleSplitTrackAtPlayhead(selectedTrack.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                title="選択中トラックを現在の再生ヘッド（赤い線）の位置で2つに分割します"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>選択トラック分割</span>
              </button>

              {tracks.length >= 2 && (
                <button
                  type="button"
                  onClick={handleSplitAllAtPlayhead}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  title="全トラックを一括で現在の再生ヘッド位置で分割します"
                >
                  <Scissors className="w-3.5 h-3.5 text-slate-600" />
                  <span>全トラック分割</span>
                </button>
              )}
            </div>
          )}

          {/* ズーム & ノーマライズ */}
          <div className="flex items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={normalizeOutput}
                onChange={(e) => setNormalizeOutput(e.target.checked)}
                className="accent-blue-600 w-3.5 h-3.5 cursor-pointer"
              />
              <span>音割れ防止</span>
            </label>

            <div className="flex items-center gap-1 pl-2.5 border-l border-slate-200">
              <button
                type="button"
                onClick={() => setPixelsPerSec((p) => Math.max(10, Math.round(p * 0.75)))}
                className="p-1 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer"
                title="タイムライン縮小"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono font-semibold text-slate-700 w-12 text-center">
                {pixelsPerSec}px/s
              </span>
              <button
                type="button"
                onClick={() => setPixelsPerSec((p) => Math.min(200, Math.round(p * 1.3)))}
                className="p-1 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer"
                title="タイムライン拡大"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleFitZoom}
                disabled={tracks.length === 0}
                className="p-1 text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer disabled:opacity-40"
                title="全体が収まるように自動ズーム"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* 範囲編集パネル（範囲選択モード中または範囲が存在するとき表示） */}
        {tracks.length > 0 && (toolMode === 'range' || selectionRange !== null) && (
          <div
            className="px-6 py-2.5 border-b border-blue-200 bg-blue-50 flex flex-wrap items-center justify-between gap-2.5 shrink-0"
            style={{ backgroundColor: '#eff6ff' }}
          >
            {/* 範囲指定 & 対象切替 */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-blue-900">範囲編集:</span>

              {/* 対象切替 */}
              <div className="inline-flex rounded-md border border-blue-300 overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setRangeTargetScope('selected')}
                  className={`px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    rangeTargetScope === 'selected'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                  title="選択中トラックのみ範囲編集を適用"
                >
                  選択トラック
                  {selectedTrack ? ` (${selectedTrack.name.slice(0, 10)})` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setRangeTargetScope('all')}
                  className={`px-2 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                    rangeTargetScope === 'all'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                  title="全トラック（全体）に範囲編集を一括適用"
                >
                  全トラック
                </button>
              </div>

              {/* 開始・終了秒入力 */}
              <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-md border border-blue-200">
                <span className="text-[11px] font-semibold text-slate-600">開始</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={selectionRange ? Number(selectionRange.startSec.toFixed(2)) : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isNaN(v)) return;
                    const startSec = Math.max(0, Math.round(v * 100) / 100);
                    const endSec = Math.max(
                      startSec + 0.1,
                      selectionRange?.endSec ?? startSec + 1
                    );
                    setSelectionRange({ startSec, endSec });
                  }}
                  className="w-14 px-1 py-0.5 text-[11px] font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
                <span className="text-[11px] text-slate-500">〜</span>
                <span className="text-[11px] font-semibold text-slate-600">終了</span>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={selectionRange ? Number(selectionRange.endSec.toFixed(2)) : 0}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isNaN(v)) return;
                    const endSec = Math.max(0.05, Math.round(v * 100) / 100);
                    const startSec = Math.min(selectionRange?.startSec ?? 0, Math.max(0, endSec - 0.05));
                    setSelectionRange({ startSec, endSec });
                  }}
                  className="w-14 px-1 py-0.5 text-[11px] font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded text-right"
                />
                <span className="text-[11px] text-slate-500">秒</span>

                <button
                  type="button"
                  onClick={() => {
                    const startSec = Math.round(currentTimeSec * 100) / 100;
                    const endSec = Math.max(
                      startSec + 0.5,
                      selectionRange?.endSec ?? Math.min(totalDurationSec, startSec + 2)
                    );
                    setSelectionRange({ startSec, endSec: Math.round(endSec * 100) / 100 });
                  }}
                  className="ml-1 px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded cursor-pointer"
                  title="現在の再生位置を範囲の開始に設定"
                >
                  現在→始
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const endSec = Math.max(0.1, Math.round(currentTimeSec * 100) / 100);
                    const startSec = Math.min(selectionRange?.startSec ?? 0, Math.max(0, endSec - 0.1));
                    setSelectionRange({ startSec: Math.round(startSec * 100) / 100, endSec });
                  }}
                  className="px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded cursor-pointer"
                  title="現在の再生位置を範囲の終了に設定"
                >
                  現在→終
                </button>
                {selectionRange && (
                  <button
                    type="button"
                    onClick={() => setSelectionRange(null)}
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="選択範囲を解除"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* 範囲アクションボタン群 */}
            <div className="flex flex-wrap items-center gap-2">
              {/* 範囲の音量変更（上げる / 下げる） */}
              <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded-lg border border-blue-200">
                <Volume2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <input
                  type="range"
                  min={10}
                  max={300}
                  step={5}
                  value={rangeGainPercent}
                  onChange={(e) => setRangeGainPercent(parseInt(e.target.value, 10))}
                  className="w-20 h-1.5 accent-blue-600 cursor-pointer"
                  title="範囲の音量倍率（100%より大きくすると音量を上げる）"
                />
                <span className="text-[11px] font-mono font-bold text-slate-800 w-10 text-right">
                  {rangeGainPercent}%
                </span>
                <div className="flex items-center gap-0.5">
                  {[50, 150, 200].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setRangeGainPercent(pct)}
                      className={`px-1 py-0.5 text-[10px] font-bold rounded border cursor-pointer ${
                        rangeGainPercent === pct
                          ? 'bg-blue-100 text-blue-800 border-blue-400'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={handleApplyRangeGain}
                  disabled={!selectionRange}
                  className="px-2 py-0.5 text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white rounded cursor-pointer disabled:opacity-40"
                  title="指定範囲の音量をこの倍率に変更します（上げる・下げる）"
                >
                  音量適用
                </button>
              </div>

              {/* 無音カット */}
              <button
                type="button"
                onClick={handleSilenceRange}
                disabled={!selectionRange}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                title="指定範囲の音を消音（無音化）します。曲のタイミングは維持されます"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>無音カット</span>
              </button>

              {/* 削除して詰める（リップルカット） */}
              <button
                type="button"
                onClick={handleRippleCutRange}
                disabled={!selectionRange}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                title="指定範囲を切り取って削除し、後ろの音声を前に詰めます"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>切り取って詰める</span>
              </button>

              {/* 範囲で分割 */}
              <button
                type="button"
                onClick={handleSplitByRange}
                disabled={!selectionRange}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors cursor-pointer disabled:opacity-40"
                title="指定範囲の開始・終了の境界でトラックを独立した複数トラックに分割します"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>範囲で分割</span>
              </button>
            </div>
          </div>
        )}

        {/* 通知メッセージ領域 */}
        {(statusMessage || errorMessage) && (
          <div
            className="px-6 pt-2.5 pb-1 space-y-1.5 shrink-0 bg-white"
            style={{ backgroundColor: '#ffffff' }}
          >
            {statusMessage && (
              <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs rounded-lg flex items-center justify-between gap-2 font-medium">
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
              <div className="px-3 py-1.5 bg-rose-50 border border-rose-300 text-rose-900 text-xs rounded-lg flex items-center justify-between gap-2 font-medium">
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
          className="flex-1 overflow-auto min-h-[240px] bg-white relative"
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
                  <strong>できること：</strong>
                  各トラックの「フェード/詳細」または上部の「全体フェード」から<strong>秒数と湾曲線（直線・指数・対数・S字）</strong>を指定できます。
                  さらに「範囲選択」モードで指定区間の<strong>音量アップ／無音カット／切り取り詰め</strong>ができ、ハサミボタンで<strong>再生位置・選択範囲でのトラック分割</strong>も行えます。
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
                  className="sticky left-0 z-30 w-[280px] shrink-0 px-3 py-1.5 border-r border-slate-300 bg-slate-100 flex items-center justify-between text-[11px] font-bold text-slate-700"
                  style={{ backgroundColor: '#f1f5f9' }}
                >
                  <span>トラック一覧 ({tracks.length})</span>
                  <span className="text-[10px] font-normal text-slate-500">
                    {toolMode === 'range' ? 'ドラッグで範囲選択' : 'ドラッグで位置調整'}
                  </span>
                </div>

                {/* 目盛り本体 (クリックでシーク + 全体フェード可視化) */}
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
                  {/* 全体フェードイン区間インジケーター */}
                  {masterFadeInPaths && (
                    <svg
                      className="absolute top-0 left-0 h-full pointer-events-none"
                      width={masterFadeInPx}
                      height="28"
                      viewBox={`0 0 ${masterFadeInPx} 28`}
                      preserveAspectRatio="none"
                    >
                      <path d={masterFadeInPaths.shadePath} fill="#7c3aed" fillOpacity="0.18" />
                      <path
                        d={masterFadeInPaths.linePath}
                        fill="none"
                        stroke="#7c3aed"
                        strokeWidth="1.5"
                      />
                    </svg>
                  )}

                  {/* 全体フェードアウト区間インジケーター */}
                  {masterFadeOutPaths && totalDurationSec > 0 && (
                    <svg
                      className="absolute top-0 h-full pointer-events-none"
                      style={{
                        left: `${Math.max(0, (totalDurationSec - safeMasterFades.safeFadeOut) * pixelsPerSec)}px`,
                      }}
                      width={masterFadeOutPx}
                      height="28"
                      viewBox={`0 0 ${masterFadeOutPx} 28`}
                      preserveAspectRatio="none"
                    >
                      <path d={masterFadeOutPaths.shadePath} fill="#7c3aed" fillOpacity="0.18" />
                      <path
                        d={masterFadeOutPaths.linePath}
                        fill="none"
                        stroke="#7c3aed"
                        strokeWidth="1.5"
                      />
                    </svg>
                  )}

                  {/* 選択範囲のルーラー上部ハイライト */}
                  {selectionRange && selectionRange.endSec > selectionRange.startSec && (
                    <div
                      className="absolute top-0 bottom-0 pointer-events-none"
                      style={{
                        left: `${selectionRange.startSec * pixelsPerSec}px`,
                        width: `${Math.max(4, (selectionRange.endSec - selectionRange.startSec) * pixelsPerSec)}px`,
                        backgroundColor: 'rgba(37, 99, 235, 0.25)',
                        borderBottom: '2px solid #2563eb',
                      }}
                    />
                  )}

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
                    isSelected={selectedTrack?.id === track.id}
                    isRangeTarget={isTrackTargetedByRange(track.id)}
                    toolMode={toolMode}
                    selectionRange={selectionRange}
                    pixelsPerSec={pixelsPerSec}
                    timelineWidthPx={timelineWidthPx}
                    currentTimeSec={currentTimeSec}
                    snapPointsSec={snapPoints}
                    onSelect={setSelectedTrackId}
                    onChange={handleUpdateTrack}
                    onDuplicate={handleDuplicateTrack}
                    onDelete={handleDeleteTrack}
                    onSplitAtPlayhead={handleSplitTrackAtPlayhead}
                    onSeek={handleSeek}
                    onChangeSelectionRange={setSelectionRange}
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
          className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0"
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
