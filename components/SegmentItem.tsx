import React, { useEffect, useRef, useCallback } from 'react';
import { TranscriptionSegment } from '../types';

interface SegmentItemProps {
  segment: TranscriptionSegment;
  showQuestionHeader?: boolean;
  isActive?: boolean;
  isManualSeek?: boolean;
  onSelect: (startTime: string) => void;
  onEdit: (newText: string) => void;
  onEditQuestion?: (newQuestion: string) => void;
}

const SegmentItem: React.FC<SegmentItemProps> = ({
  segment,
  showQuestionHeader = false,
  isActive,
  isManualSeek,
  onSelect,
  onEdit,
  onEditQuestion,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = '0px';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, []);

  useEffect(() => {
    resizeTextarea();
    window.addEventListener('resize', resizeTextarea);
    return () => window.removeEventListener('resize', resizeTextarea);
  }, [segment.text, resizeTextarea]);

  useEffect(() => {
    if (isActive && containerRef.current && !isManualSeek) {
      const element = containerRef.current;
      const scrollContainer = element.closest('.overflow-y-auto');

      if (scrollContainer) {
        const scrollTimeout = window.setTimeout(() => {
          const containerHeight = scrollContainer.clientHeight;
          const elementTop = element.offsetTop;
          const elementHeight = element.clientHeight;
          const scrollTop = scrollContainer.scrollTop;

          const buffer = 36;
          const isFullyVisible =
            elementTop >= scrollTop + buffer &&
            elementTop + elementHeight <= scrollTop + containerHeight - buffer;

          if (!isFullyVisible) {
            const targetScrollTop = elementTop - containerHeight / 2 + elementHeight / 2;
            scrollContainer.scrollTo({
              top: targetScrollTop,
              behavior: 'smooth',
            });
          }
        }, 50);
        return () => window.clearTimeout(scrollTimeout);
      }
    }
  }, [isActive, isManualSeek]);

  const isInterviewer = segment.speaker?.toLowerCase().includes('interviewer');

  return (
    <div ref={containerRef} className="w-full">
      {showQuestionHeader && segment.question !== undefined && (
        <div className="pt-9 pb-3 first:pt-2 border-b border-stone-200 mb-3">
          <span className="text-[11px] font-semibold uppercase tracking-widest text-stone-400 block mb-1">
            Question
          </span>
          <input
            type="text"
            value={segment.question}
            onChange={(e) => onEditQuestion?.(e.target.value)}
            placeholder="Enter question or topic..."
            className="w-full text-lg md:text-xl font-bold text-stone-950 bg-transparent border border-transparent hover:border-stone-200 focus:border-stone-400 focus:bg-stone-50 rounded-md px-2 py-1 -mx-2 outline-none transition-colors"
          />
        </div>
      )}

      <div
        className={`group relative rounded-xl px-4 py-3 -mx-4 transition-colors duration-150 ${
          isActive ? 'bg-amber-50/90' : 'hover:bg-stone-100/70'
        }`}
      >
        <div className="flex items-center gap-3 mb-1.5">
          <button
            type="button"
            onClick={() => onSelect(segment.startTime)}
            title="Play from this timestamp"
            className={`text-xs font-mono px-2.5 py-0.5 rounded transition-colors cursor-pointer ${
              isActive
                ? 'bg-stone-900 text-white font-semibold'
                : 'bg-stone-200/80 text-stone-700 hover:bg-stone-800 hover:text-white'
            }`}
          >
            {segment.startTime}
          </button>

          {segment.speaker && (
            <span
              className={`text-sm font-semibold tracking-wide ${
                isInterviewer ? 'text-stone-500' : 'text-stone-950'
              }`}
            >
              {segment.speaker}
            </span>
          )}
        </div>

        <textarea
          ref={textareaRef}
          value={segment.text}
          onChange={(e) => onEdit(e.target.value)}
          onFocus={() => onSelect(segment.startTime)}
          rows={1}
          aria-label="Edit transcript segment"
          className={`w-full resize-none overflow-hidden bg-transparent text-base md:text-[17px] leading-relaxed rounded-md px-2 py-1 -mx-2 outline-none border border-transparent focus:border-stone-300 focus:bg-white transition-colors ${
            isInterviewer ? 'text-stone-600' : 'text-stone-950'
          }`}
        />
      </div>
    </div>
  );
};

export default SegmentItem;