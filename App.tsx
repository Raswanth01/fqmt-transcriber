import React, { useState, useRef, useMemo } from 'react';
import mammoth from 'mammoth';
import { AudioFileData, TranscriptionResult, TranscriptionSegment } from './types';
import { transcribeAudio, timestampToSeconds } from './services/geminiService';
import SegmentItem from './components/SegmentItem';
import * as Exporters from './utils/exporters';
import { extractCompressedMp3 } from './utils/audioExtractor';

export const parseTimestamp = (timestamp: string | number): number => {
  if (timestamp === undefined || timestamp === null) return 0;
  return timestampToSeconds(timestamp.toString());
};

const getCorrectMimeType = (filename: string, originalType: string): string => {
  const ext = filename.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'mp3': return 'audio/mp3';
    case 'wav': return 'audio/wav';
    case 'flac': return 'audio/flac';
    case 'aac': return 'audio/aac';
    case 'ogg': case 'oga': return 'audio/ogg';
    case 'm4a': return 'audio/mp4';
    case 'webm': return originalType.startsWith('video/') ? 'video/webm' : 'audio/webm';
    case 'mp4': return 'video/mp4';
  }
  if (originalType && (originalType.startsWith('audio/') || originalType.startsWith('video/'))) {
    return originalType;
  }
  return 'audio/mp3';
};

const App: React.FC = () => {
  const [audioFile, setAudioFile] = useState<AudioFileData | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  const [questionsText, setQuestionsText] = useState<string>("");
  const [questionsFileName, setQuestionsFileName] = useState<string>("");

  const [currentTime, setCurrentTime] = useState(0);
  const [modelName, setModelName] = useState<string>('gemini-3-flash-preview');
  const [languageHint, setLanguageHint] = useState("Indian English with occasional Tamil");
  const [showSettings, setShowSettings] = useState(false);

  const [result, setResult] = useState<TranscriptionResult>({
    modelName: 'gemini-3-flash-preview',
    segments: [],
    loading: false,
  });

  const [isManualSeek, setIsManualSeek] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const questionsInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const interactionTimeout = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = event.target.files?.[0];
    if (!rawFile) return;

    setIsCompressing(true);
    setResult(prev => ({ ...prev, error: undefined }));
    try {
      const processedFile = await extractCompressedMp3(rawFile);

      if (processedFile.size > 95 * 1024 * 1024) {
        throw new Error("Compressed audio still exceeds 95 MB (Gemini's 100 MB limit). Split the recording into two parts.");
      }

      const reader = new FileReader();
      reader.onload = (e) => {
        const base64 = (e.target?.result as string).split(',')[1];
        const mimeType = getCorrectMimeType(processedFile.name, processedFile.type);
        setAudioFile({
          base64,
          mimeType,
          fileName: processedFile.name,
          previewUrl: URL.createObjectURL(processedFile),
        });
        setCurrentTime(0);
        setIsCompressing(false);
      };
      reader.onerror = () => {
        setResult(prev => ({ ...prev, error: "Could not read the processed audio file in browser memory." }));
        setIsCompressing(false);
      };
      reader.readAsDataURL(processedFile);
    } catch (err: any) {
      console.error("Audio extraction error:", err);
      const isMemoryOrCodecError =
        err?.name === "EncodingError" ||
        err?.name === "RangeError" ||
        String(err?.message || "").toLowerCase().includes("memory");

      const friendly = isMemoryOrCodecError
        ? `Your browser ran out of memory (or couldn't decode the audio) while processing this ${(rawFile.size / (1024 * 1024)).toFixed(0)} MB file. Close other tabs, or convert the video to .mp3 first and upload the .mp3.`
        : err.message || "Failed to process media file.";

      setResult(prev => ({ ...prev, error: friendly }));
      setIsCompressing(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };
  const handleQuestionsUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setResult(prev => ({ ...prev, error: undefined }));
    try {
      const arrayBuffer = await file.arrayBuffer();
      const extracted = await mammoth.extractRawText({ arrayBuffer });
      const cleanText = extracted.value.trim();
      if (!cleanText) {
        setResult(prev => ({ ...prev, error: "The uploaded questions .docx file is empty." }));
        if (questionsInputRef.current) questionsInputRef.current.value = "";
        return;
      }
      setQuestionsText(cleanText);
      setQuestionsFileName(file.name);
    } catch (err: any) {
      setResult(prev => ({
        ...prev,
        error: "Could not read the questions file. Make sure it is saved as a valid .docx (not .doc or PDF)."
      }));
      if (questionsInputRef.current) questionsInputRef.current.value = "";
    }
  };

  const stopTranscription = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const handleNewSession = () => {
    stopTranscription();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (audioFile?.previewUrl) {
      URL.revokeObjectURL(audioFile.previewUrl);
    }

    setAudioFile(null);
    setQuestionsText("");
    setQuestionsFileName("");
    setCurrentTime(0);
    setResult({ modelName, segments: [], loading: false, error: undefined });
    setIsManualSeek(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (questionsInputRef.current) questionsInputRef.current.value = "";
  };

  const handleSegmentClick = (startTime: string) => {
    setIsManualSeek(true);
    if (interactionTimeout.current) window.clearTimeout(interactionTimeout.current);
    interactionTimeout.current = window.setTimeout(() => setIsManualSeek(false), 3000);

    if (audioRef.current) {
      audioRef.current.currentTime = parseTimestamp(startTime);
      audioRef.current.play().catch(console.error);
    }
  };

  const handleSegmentEdit = (index: number, newText: string) => {
    setResult(prev => {
      const updatedSegments = [...prev.segments];
      updatedSegments[index] = { ...updatedSegments[index], text: newText };
      return { ...prev, segments: updatedSegments };
    });
  };

  const handleQuestionEdit = (startIndex: number, newQuestion: string) => {
    setResult(prev => {
      const updatedSegments = [...prev.segments];
      const oldQuestion = updatedSegments[startIndex].question;

      for (let i = startIndex; i < updatedSegments.length; i++) {
        if (updatedSegments[i].question === oldQuestion) {
          updatedSegments[i] = { ...updatedSegments[i], question: newQuestion };
        } else {
          break;
        }
      }
      return { ...prev, segments: updatedSegments };
    });
  };

  const handleTimeUpdate = () => {
    if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
  };

  const activeIndex = useMemo(() => {
    const EPSILON = 0.05;
    const segments = result.segments;
    if (!segments.length) return -1;

    const normalized = segments.map((s, idx) => ({
      idx,
      start: parseTimestamp(s.startTime),
      end: parseTimestamp(s.endTime)
    }));

    const exactMatches = normalized.filter(m => currentTime >= m.start && currentTime < m.end);
    if (exactMatches.length > 0) return exactMatches[0].idx;

    let candidateIdx = -1;
    for (let i = 0; i < normalized.length; i++) {
      if (currentTime >= normalized[i].start - EPSILON) candidateIdx = i;
      else break;
    }
    return candidateIdx;
  }, [currentTime, result.segments]);

  const startTranscription = async () => {
    if (!audioFile) return;

    if (audioRef.current) {
      audioRef.current.pause();
    }

    setResult({ modelName, loading: true, segments: [], error: undefined });

    if (abortControllerRef.current) abortControllerRef.current.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const segments = await transcribeAudio(
        modelName,
        audioFile.base64,
        audioFile.mimeType,
        controller.signal,
        'line',
        languageHint,
        questionsText
      );
      setResult({ modelName, segments, loading: false, error: undefined });
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setResult({ modelName, segments: [], loading: false, error: 'Transcription canceled.' });
      } else {
        setResult({ modelName, segments: [], loading: false, error: err.message });
      }
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleExportDocx = async () => {
    if (result.segments.length === 0) return;
    const baseFileName = audioFile?.fileName.split('.').slice(0, -1).join('.') || 'fqmt_interview';
    const filename = `${baseFileName}_transcript.docx`;
    await Exporters.exportAsDOCX(result.segments, filename);
  };

  const hasSegments = result.segments.length > 0;
  const canReset = audioFile !== null || questionsFileName !== "" || hasSegments;

  return (
    <div className="h-screen flex flex-col bg-[#FAF9F6] text-stone-950 font-sans overflow-hidden">
      {/* Minimal Top Bar */}
      <header className="bg-white border-b border-stone-200 px-6 md:px-10 py-4 flex-shrink-0 z-30">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <h1 className="font-bold tracking-tight text-lg md:text-xl text-stone-950">
            FQMT Transcriber
          </h1>

          <div className="flex items-center gap-3">
            {hasSegments && (
              <button
                type="button"
                onClick={handleExportDocx}
                className="px-4 py-2 text-xs md:text-sm font-semibold text-white bg-stone-900 hover:bg-stone-800 rounded-lg shadow-sm transition-all cursor-pointer"
              >
                Export .DOCX
              </button>
            )}

            {canReset && (
              <button
                type="button"
                onClick={handleNewSession}
                className="px-3.5 py-2 text-xs md:text-sm font-medium text-stone-600 hover:text-red-600 hover:bg-red-50 rounded-lg border border-stone-200 transition-colors cursor-pointer"
              >
                New
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Sticky Audio Bar */}
      {audioFile && (
        <div className="bg-white border-b border-stone-200 px-6 md:px-10 py-3 flex-shrink-0 z-20">
          <div className="max-w-5xl mx-auto flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-500 flex-shrink-0"></span>
              <span className="text-xs md:text-sm font-medium text-stone-700 truncate max-w-[260px]">
                {audioFile.fileName}
              </span>
            </div>
            <audio
              ref={audioRef}
              src={audioFile.previewUrl}
              onTimeUpdate={handleTimeUpdate}
              controls
              className="h-9 w-full sm:flex-1"
            />
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className="flex-1 overflow-y-auto px-4 md:px-10 py-8">
        <div className="max-w-5xl mx-auto">

          {/* State 1: Upload & Setup Card */}
          {!hasSegments && !result.loading && (
            <div className="max-w-3xl mx-auto bg-white border border-stone-200 rounded-2xl p-8 md:p-10 shadow-sm mt-4">
              <h2 className="text-2xl font-bold text-stone-950 mb-1.5">
                New Interview Transcript
              </h2>
              <p className="text-sm md:text-base text-stone-500 mb-7">
                Upload your recording and optional question sheet to generate an editable transcript.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 mb-7">
                <input
                  type="file"
                  accept="audio/*,video/*,.mp3,.wav,.aac,.ogg,.flac,.m4a,.aiff,.webm,.mp4,.mov,.avi,.mkv"
                  className="hidden"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isCompressing}
                  className={`flex flex-col items-start justify-between p-5 rounded-xl border text-left transition-all ${
                    audioFile
                      ? 'border-stone-900 bg-stone-50'
                      : 'border-dashed border-stone-300 hover:border-stone-400 hover:bg-stone-50/50'
                  }`}
                >
                  <span className="text-xs font-semibold uppercase tracking-wider text-stone-400 mb-2">
                    1. Recording (Required)
                  </span>
                  <span className="text-base font-semibold text-stone-950 line-clamp-1">
                    {isCompressing
                      ? 'Compressing audio...'
                      : audioFile
                      ? audioFile.fileName
                      : 'Choose .mp3 or .mp4'}
                  </span>
                  <span className="text-xs text-stone-500 mt-1.5">
                    {isCompressing ? 'Extracting speech track' : audioFile ? 'Click to replace' : 'MP4 videos auto-compress'}
                  </span>
                </button>

                <input
                  type="file"
                  accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className="hidden"
                  ref={questionsInputRef}
                  onChange={handleQuestionsUpload}
                />
                <button
                  type="button"
                  onClick={() => questionsInputRef.current?.click()}
                  className={`flex flex-col items-start justify-between p-5 rounded-xl border text-left transition-all ${
                    questionsFileName
                      ? 'border-stone-900 bg-stone-50'
                      : 'border-dashed border-stone-300 hover:border-stone-400 hover:bg-stone-50/50'
                  }`}
                >
                  <span className="text-xs font-semibold uppercase tracking-wider text-stone-400 mb-2">
                    2. Questions Sheet (Optional)
                  </span>
                  <span className="text-base font-semibold text-stone-950 line-clamp-1">
                    {questionsFileName || 'Choose questions.docx'}
                  </span>
                  <span className="text-xs text-stone-500 mt-1.5">
                    {questionsFileName ? 'Questions loaded' : 'Groups answers under your questions'}
                  </span>
                </button>
              </div>

              {/* Collapsible Options */}
              <div className="mb-7">
                <button
                  type="button"
                  onClick={() => setShowSettings(!showSettings)}
                  className="text-xs md:text-sm font-medium text-stone-500 hover:text-stone-900 flex items-center gap-1"
                >
                  <span>{showSettings ? '▾ Hide options' : '▸ Language & model options'}</span>
                </button>

                {showSettings && (
                  <div className="mt-3 pt-4 border-t border-stone-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-500 mb-1.5">
                        Language Context
                      </label>
                      <input
                        type="text"
                        value={languageHint}
                        onChange={(e) => setLanguageHint(e.target.value)}
                        className="w-full text-sm border border-stone-200 rounded-lg px-3 py-2 text-stone-900 outline-none focus:border-stone-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-500 mb-1.5">
                        Model
                      </label>
                      <select
                        value={modelName}
                        onChange={(e) => setModelName(e.target.value)}
                        className="w-full text-sm border border-stone-200 rounded-lg px-3 py-2 text-stone-900 bg-white outline-none focus:border-stone-400"
                      >
                        <option value="gemini-3-flash-preview">Gemini 3 Flash (Fast & Accurate)</option>
                        <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {result.error && (
                <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-200 flex items-start justify-between gap-3">
                  <p className="text-sm text-red-800 font-medium leading-relaxed">
                    {result.error}
                  </p>
                  <button
                    type="button"
                    onClick={() => setResult(prev => ({ ...prev, error: undefined }))}
                    className="text-xs font-semibold text-red-600 hover:text-red-900 flex-shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={!audioFile || isCompressing}
                onClick={startTranscription}
                className={`w-full py-3.5 text-sm md:text-base font-semibold rounded-xl transition-all ${
                  !audioFile || isCompressing
                    ? 'bg-stone-200 text-stone-400 cursor-not-allowed'
                    : 'bg-stone-900 text-white hover:bg-stone-800 shadow-sm active:scale-[0.99] cursor-pointer'
                }`}
              >
                Transcribe Interview
              </button>
            </div>
          )}

          {/* State 2: Loading Indicator */}
          {result.loading && (
            <div className="max-w-3xl mx-auto bg-white border border-stone-200 rounded-2xl p-14 text-center shadow-sm mt-4">
              <div className="w-9 h-9 border-2 border-stone-200 border-t-stone-900 rounded-full animate-spin mx-auto mb-4"></div>
              <p className="text-base font-semibold text-stone-950">Transcribing interview...</p>
              <p className="text-sm text-stone-500 mt-1 mb-6">
                Mapping speakers and grouping responses by question.
              </p>
              <button
                type="button"
                onClick={stopTranscription}
                className="px-4 py-2 text-xs md:text-sm font-medium text-stone-600 hover:text-red-600 border border-stone-200 rounded-lg transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          {/* State 3: Wide Editorial Document Sheet */}
          {hasSegments && !result.loading && (
            <div className="bg-white border border-stone-200 rounded-2xl px-8 md:px-14 py-10 shadow-sm">
              <div className="flex items-center justify-between pb-4 mb-4 border-b border-stone-100">
                <span className="text-xs md:text-sm text-stone-400">
                  Click any timestamp to jump audio · Click any text or question to edit
                </span>
                <span className="text-xs md:text-sm font-mono text-stone-400">
                  {result.segments.length} blocks
                </span>
              </div>

              <div className="space-y-1.5">
                {result.segments.map((s, idx) => (
                  <SegmentItem
                    key={`${idx}-${s.startTime}`}
                    segment={s}
                    showQuestionHeader={idx === 0 || s.question !== result.segments[idx - 1].question}
                    isActive={activeIndex === idx}
                    isManualSeek={isManualSeek}
                    onSelect={handleSegmentClick}
                    onEdit={(newText) => handleSegmentEdit(idx, newText)}
                    onEditQuestion={(newQ) => handleQuestionEdit(idx, newQ)}
                  />
                ))}
              </div>
            </div>
          )}

        </div>
      </main>
    </div>
  );
};

export default App;