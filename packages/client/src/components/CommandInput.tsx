import { useState } from 'react';
import type { RunMode } from '@theater/protocol';
import { Model } from '@theater/protocol';
import { DEFAULT_MODEL, MODEL_HINT, MODEL_LABEL } from '../ui/models.ts';
import { button, color } from '../ui/theme.ts';

interface Props {
  disabled: boolean;
  /** Why the input is disabled, shown as the placeholder. */
  disabledReason?: string;
  onSubmit: (prompt: string, mode: RunMode, model: Model) => void;
}

const MODEL_KEY = 'gather.model';

/** The model picked last time, if it is still one the app offers. */
function savedModel(): Model {
  const parsed = Model.safeParse(localStorage.getItem(MODEL_KEY));
  return parsed.success ? parsed.data : DEFAULT_MODEL;
}

/** Where the user asks for work. Read-only runs touch nothing; write runs work in their own worktree. */
export function CommandInput({ disabled, disabledReason, onSubmit }: Props) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<RunMode>('read');
  const [model, setModel] = useState<Model>(savedModel);

  const submit = () => {
    const prompt = text.trim();
    if (!prompt || disabled) return;
    onSubmit(prompt, mode, model);
    setText('');
  };

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      style={{ display: 'flex', gap: 8, padding: 12, borderTop: `1px solid ${color.border}`, background: color.panel }}
    >
      <div role="radiogroup" aria-label="Run mode" style={{ display: 'flex', gap: 4 }}>
        {(['read', 'write'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            title={m === 'read' ? 'The agent can read but not change files.' : 'The agent changes files in its own git worktree; you merge or discard after.'}
            onClick={() => setMode(m)}
            style={button(m === 'write' ? color.warn : color.ok, mode === m)}
          >
            {m === 'read' ? 'Read-only' : 'Write'}
          </button>
        ))}
      </div>
      <select
        aria-label="Model"
        value={model}
        title={MODEL_HINT[model]}
        onChange={(e) => {
          const next = Model.parse(e.target.value);
          setModel(next);
          localStorage.setItem(MODEL_KEY, next);
        }}
        style={{ padding: '0 8px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 13 }}
      >
        {Model.options.map((m) => <option key={m} value={m}>{MODEL_LABEL[m]}</option>)}
      </select>
      <input
        aria-label="Prompt"
        value={text}
        disabled={disabled}
        placeholder={disabled ? disabledReason : 'What should the team do?'}
        onChange={(e) => setText(e.target.value)}
        style={{ flex: 1, padding: '8px 12px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 14 }}
      />
      <button type="submit" disabled={disabled || !text.trim()} style={button(color.accent, true)}>Run</button>
    </form>
  );
}
