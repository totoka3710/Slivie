import React, { useRef, useState } from 'react';
import { useProjectStore } from '@renderer/store/projectStore';
import { useI18n } from '@renderer/i18n';

export interface ScrubNumberInputProps {
  label: string;
  value: number;
  onChange: (nextValue: number, transactionKey?: string) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  disabled?: boolean;
  testId?: string;
}

/**
 * DaVinci Resolve-style horizontal drag scrub numeric input (SPEC.md §2.2):
 * - Drag horizontally on label or value readout to continuously scrub value
 * - Shift = 5x coarse speed, Alt = 0.1x fine precision
 * - Coalesces entire drag gesture into a single Undo/Redo history entry
 * - Click without dragging (or double-click) enters direct keyboard numeric input
 */
export const ScrubNumberInput: React.FC<ScrubNumberInputProps> = ({
  label,
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  decimals = 1,
  unit = '',
  disabled = false,
  testId,
}) => {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [scrubbing, setScrubbing] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clampAndRound = (raw: number): number => {
    const clamped = Math.max(min, Math.min(max, raw));
    const factor = Math.pow(10, Math.max(0, decimals + 1));
    return Math.round(clamped * factor) / factor;
  };

  const startEditing = (): void => {
    if (disabled) return;
    setDraftText(Number(value.toFixed(decimals)).toString());
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const commitDraft = (): void => {
    setEditing(false);
    const parsed = parseFloat(draftText);
    if (!Number.isNaN(parsed)) {
      const next = clampAndRound(parsed);
      if (next !== value) {
        onChange(next);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>): void => {
    if (disabled || editing || e.button !== 0) return;
    e.preventDefault();

    const startX = e.clientX;
    const startVal = value;
    let moved = false;
    let accumVal = startVal;
    let lastClientX = startX;
    const txKey = `scrub_${label}_${Date.now()}`;

    useProjectStore.getState().beginTransaction(txKey);
    setScrubbing(true);

    const onMove = (moveEv: PointerEvent): void => {
      const dx = moveEv.clientX - lastClientX;
      lastClientX = moveEv.clientX;
      if (Math.abs(moveEv.clientX - startX) >= 3) {
        moved = true;
      }
      if (!moved) return;

      const mult = moveEv.shiftKey ? 5 : moveEv.altKey ? 0.1 : 1;
      accumVal = clampAndRound(accumVal + dx * step * 0.5 * mult);
      onChange(accumVal, txKey);
    };

    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      useProjectStore.getState().endTransaction();
      setScrubbing(false);
      if (!moved) {
        startEditing();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const formatted = `${Number(value.toFixed(decimals))}${unit}`;

  return (
    <div
      className={`slv-scrub-field ${scrubbing ? 'scrubbing' : ''}`}
      data-testid={testId}
    >
      <span
        className="slv-scrub-label"
        onPointerDown={handlePointerDown}
        title={t('scrub.tooltip')}
      >
        {label}
      </span>
      {editing ? (
        <input
          ref={inputRef}
          className="slv-scrub-text-input"
          type="text"
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitDraft();
            } else if (e.key === 'Escape') {
              setEditing(false);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              const next = clampAndRound((parseFloat(draftText) || value) + step);
              setDraftText(String(next));
              onChange(next);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = clampAndRound((parseFloat(draftText) || value) - step);
              setDraftText(String(next));
              onChange(next);
            }
          }}
        />
      ) : (
        <div
          className="slv-scrub-value-btn"
          onPointerDown={handlePointerDown}
          role="spinbutton"
          aria-label={label}
          aria-valuenow={value}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              startEditing();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              onChange(clampAndRound(value + step));
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              onChange(clampAndRound(value - step));
            }
          }}
        >
          {formatted}
        </div>
      )}
    </div>
  );
};
