import { useState } from 'react';
import type { QuestionView } from '../world/worldState.ts';
import { button, color } from '../ui/theme.ts';

interface Props {
  request: QuestionView | null;
  /** Question text to answer; empty answers mean the user skipped. */
  onAnswer: (requestId: string, answers: Record<string, string>) => void;
}

/**
 * A lead's question (Claude Code's AskUserQuestion): pick an option per question (several when it
 * allows), or write your own answer.
 */
export function QuestionDialog({ request, onAnswer }: Props) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [written, setWritten] = useState<Record<string, string>>({});
  if (!request) return null;

  const toggle = (question: string, label: string, multi: boolean): void => {
    setPicked((now) => {
      const current = now[question] ?? [];
      if (!multi) return { ...now, [question]: [label] };
      return { ...now, [question]: current.includes(label) ? current.filter((l) => l !== label) : [...current, label] };
    });
  };

  const answers = (): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const q of request.questions) {
      const own = written[q.question]?.trim();
      const chosen = picked[q.question] ?? [];
      const answer = own || chosen.join(', ');
      if (answer) result[q.question] = answer;
    }
    return result;
  };
  const complete = request.questions.every((q) => (written[q.question]?.trim() || (picked[q.question] ?? []).length > 0));

  const finish = (result: Record<string, string>): void => {
    onAnswer(request.requestId, result);
    setPicked({});
    setWritten({});
  };

  return (
    <div role="dialog" aria-label="Question from the lead" style={{ position: 'fixed', inset: 0, background: 'rgba(5, 5, 15, 0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90 }}>
      <div style={{ width: 520, maxHeight: '80vh', overflow: 'auto', background: color.panel, border: `1px solid ${color.border}`, borderRadius: 12, padding: 24 }}>
        <h2 style={{ fontSize: 15, marginBottom: 4 }}>❓ The lead has a question</h2>
        {request.questions.map((q) => (
          <section key={q.question} style={{ marginTop: 16 }}>
            <div style={{ fontSize: 11, color: color.muted, textTransform: 'uppercase', letterSpacing: 0.5 }}>{q.header}</div>
            <p style={{ fontSize: 14, margin: '4px 0 8px' }}>{q.question}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {q.options.map((option) => {
                const on = (picked[q.question] ?? []).includes(option.label);
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(q.question, option.label, q.multiSelect)}
                    style={{ ...button(color.accent, on), textAlign: 'left', padding: '8px 10px' }}
                  >
                    <strong>{option.label}</strong>
                    {option.description && <span style={{ display: 'block', fontWeight: 400, opacity: 0.8, marginTop: 2 }}>{option.description}</span>}
                  </button>
                );
              })}
              <input
                aria-label={`Your own answer to: ${q.question}`}
                placeholder="Or write your own answer"
                value={written[q.question] ?? ''}
                onChange={(e) => setWritten((now) => ({ ...now, [q.question]: e.target.value }))}
                style={{ padding: '7px 10px', background: '#0b0b18', color: color.text, border: `1px solid ${color.border}`, borderRadius: 6, fontSize: 13 }}
              />
            </div>
            {q.multiSelect && <div style={{ fontSize: 11, color: color.muted, marginTop: 4 }}>You can pick several.</div>}
          </section>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 20, justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => finish({})} style={button(color.muted)}>Skip</button>
          <button type="button" disabled={!complete} onClick={() => finish(answers())} style={button(color.accent, true)}>Answer</button>
        </div>
      </div>
    </div>
  );
}
