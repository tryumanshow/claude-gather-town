import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { RunMode } from '@theater/protocol';
import { Model } from '@theater/protocol';
import { historyStep } from '../ui/controls.ts';
import { DEFAULT_MODEL, MODEL_HINT, MODEL_LABEL } from '../ui/models.ts';
import { button, color } from '../ui/theme.ts';

interface Props {
  disabled: boolean;
  /** Why the input is disabled, shown as the placeholder. */
  disabledReason?: string;
  /** Earlier prompts, oldest first; ↑ and ↓ step through them. */
  history: readonly string[];
  /** The prompt of the run the next one continues, or null for a new conversation. */
  continuing: string | null;
  onNewSession: () => void;
  /** A run is going: what you type goes to its lead as a message instead of starting a run. */
  running: boolean;
  onSubmit: (prompt: string, mode: RunMode, model: Model) => void;
}

const MODEL_KEY = 'gather.model';

/** What the next prompt does: message the running lead, continue the last conversation, or start a new one. */
function SessionLine({ running, continuing, onNewSession }: { running: boolean; continuing: string | null; onNewSession: () => void }) {
  if (running) return <span>💬 The run is going: what you send now goes to the lead, who reads it between steps.</span>;
  if (!continuing) return <span>New conversation</span>;
  return (
    <>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>⟲ Continues the conversation from “{continuing}”</span>
      <button type="button" onClick={onNewSession} style={{ ...button(color.muted), padding: '2px 8px', fontSize: 11 }}>🔄 New session</button>
    </>
  );
}

function placeholder(disabled: boolean, reason: string | undefined, running: boolean): string {
  if (disabled) return reason ?? '';
  if (running) return 'Message the lead…  (Enter to send)';
  return 'What should the team do?  (Enter to run, Shift+Enter for a new line, ↑ for earlier prompts)';
}
const MAX_ROWS_PX = 160;

/** The model picked last time, if it is still one the app offers. */
function savedModel(): Model {
  const parsed = Model.safeParse(localStorage.getItem(MODEL_KEY));
  return parsed.success ? parsed.data : DEFAULT_MODEL;
}

/**
 * Where the user asks for work. Enter sends, Shift+Enter starts a new line, and Enter while an
 * input method is composing (Korean, Japanese, Chinese) only finishes the character. ↑ and ↓ on the
 * first or last line recall earlier prompts. Read-only runs touch nothing; write runs work in their
 * own worktree.
 */
export function CommandInput({ disabled, disabledReason, history, continuing, onNewSession, running, onSubmit }: Props) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<RunMode>('read');
  const [model, setModel] = useState<Model>(savedModel);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);

  // Grow with the text, up to a few lines.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_ROWS_PX)}px`;
  }, [text]);

  const submit = (): void => {
    const prompt = text.trim();
    if (!prompt || disabled) return;
    onSubmit(prompt, mode, model);
    setText('');
    setDraft('');
    setHistoryIndex(null);
  };

  const recall = (direction: 'older' | 'newer'): void => {
    const next = historyStep(history, historyIndex, direction);
    if (historyIndex === null && next !== null) setDraft(text);
    setHistoryIndex(next);
    setText(next === null ? draft : history[next]!);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
      return;
    }
    const el = e.currentTarget;
    const onFirstLine = !el.value.slice(0, el.selectionStart).includes('\n');
    const onLastLine = !el.value.slice(el.selectionEnd).includes('\n');
    if (e.key === 'ArrowUp' && onFirstLine && history.length > 0) {
      e.preventDefault();
      recall('older');
    } else if (e.key === 'ArrowDown' && onLastLine && historyIndex !== null) {
      e.preventDefault();
      recall('newer');
    }
  };

  return (
    <div style={{ borderTop: `1px solid ${color.border}`, background: color.panel }}>
    <div data-testid="session" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px 0', fontSize: 11, color: color.muted }}>
      <SessionLine running={running} continuing={continuing} onNewSession={onNewSession} />
    </div>
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      style={{ display: 'flex', alignItems: 'flex-end', gap: 8, padding: 12 }}
    >
      <div role="radiogroup" aria-label="Run mode" style={{ display: 'flex', gap: 4 }}>
        {(['read', 'write'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            title={m === 'read' ? 'The agent can read but not change files.' : 'The agent changes files in its own git worktree; you merge or discard after.'}
            disabled={running}
            onClick={() => setMode(m)}
            style={button(m === 'write' ? color.warn : color.ok, mode === m)}
          >
            {m === 'read' ? 'Read-only' : 'Write'}
          </button>
        ))}
      </div>
      <select
        aria-label="Model"
        disabled={running}
        value={model}
        title={MODEL_HINT[model]}
        onChange={(e) => {
          const next = Model.parse(e.target.value);
          setModel(next);
          localStorage.setItem(MODEL_KEY, next);
        }}
        style={{ alignSelf: 'stretch', padding: '0 8px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 13 }}
      >
        {Model.options.map((m) => <option key={m} value={m}>{MODEL_LABEL[m]}</option>)}
      </select>
      <textarea
        ref={area}
        aria-label="Prompt"
        rows={1}
        value={text}
        disabled={disabled}
        placeholder={placeholder(disabled, disabledReason, running)}
        onChange={(e) => {
          setText(e.target.value);
          setHistoryIndex(null);
        }}
        onKeyDown={onKeyDown}
        style={{ flex: 1, resize: 'none', padding: '8px 12px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 14, fontFamily: 'inherit', lineHeight: 1.4 }}
      />
      <button type="submit" disabled={disabled || !text.trim()} style={button(color.accent, true)}>{running ? 'Send' : 'Run'}</button>
    </form>
    </div>
  );
}
