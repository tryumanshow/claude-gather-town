import { useEffect } from 'react';
import { button, color } from '../ui/theme.ts';

const SECTIONS: ReadonlyArray<{ title: string; rows: ReadonlyArray<readonly [string, string]> }> = [
  {
    title: 'Running work',
    rows: [
      ['📁 workspace', 'Pick the folder the team works in. Write runs need a git repository.'],
      ['Read-only / Write', 'Read-only runs change nothing. Write runs work on their own branch; merge or discard when they finish.'],
      ['Model', 'Pick the Claude model for the next run. The app remembers your choice.'],
      ['Cancel', 'Stops the running agents at once.'],
    ],
  },
  {
    title: 'Keyboard',
    rows: [
      ['Enter', 'Run the prompt. Shift+Enter starts a new line.'],
      ['↑ / ↓', 'Earlier prompts, in the prompt box.'],
      ['/ or Enter', 'Jump to the prompt box from the map.'],
      ['Esc', 'Leave the prompt box, or close this help.'],
      ['Arrows / WASD', 'Walk your character (outside the prompt box).'],
      ['Y / N', 'Allow or deny when an agent asks permission.'],
      ['H or ?', 'This help.'],
    ],
  },
  {
    title: 'The office',
    rows: [
      ['Research Lab', 'Agents reading or searching files.'],
      ['Code Workshop', 'Agents editing files.'],
      ['Tool Forge', 'Agents running commands.'],
      ['Planning Room', 'The lead handing out work.'],
      ['Your Desk', 'Agents waiting for your permission.'],
      ['Team Desks', 'Teammates not on the current run, dimmed.'],
    ],
  },
];

/** Quick reference for the controls and the map. Closes on Esc or a click outside. */
export function HelpOverlay({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div role="dialog" aria-label="Help" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(5, 5, 15, 0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 560, maxHeight: '80vh', overflow: 'auto', background: color.panel, border: `1px solid ${color.border}`, borderRadius: 12, padding: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 style={{ fontSize: 16 }}>Help</h2>
          <button onClick={onClose} style={button(color.muted)}>Close</button>
        </div>
        {SECTIONS.map((section) => (
          <section key={section.title} style={{ marginTop: 14 }}>
            <h3 style={{ fontSize: 12, color: color.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>{section.title}</h3>
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <tbody>
                {section.rows.map(([key, what]) => (
                  <tr key={key}>
                    <td style={{ padding: '3px 12px 3px 0', whiteSpace: 'nowrap', fontWeight: 600, verticalAlign: 'top' }}>{key}</td>
                    <td style={{ padding: '3px 0', color: color.muted }}>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </div>
  );
}
