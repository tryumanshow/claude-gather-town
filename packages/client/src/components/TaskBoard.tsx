import type { BoardTask } from '../world/worldState.ts';
import { color } from '../ui/theme.ts';

const COLUMNS: ReadonlyArray<{ status: BoardTask['status']; title: string; tone: string }> = [
  { status: 'pending', title: 'To do', tone: color.muted },
  { status: 'in_progress', title: 'Doing', tone: color.warn },
  { status: 'completed', title: 'Done', tone: color.ok },
];

/** The agents' own task list for the run (Claude Code's TaskCreate and TaskUpdate), as a board. */
export function TaskBoard({ tasks }: { tasks: readonly BoardTask[] }) {
  if (tasks.length === 0) return null;
  return (
    <section data-testid="task-board" aria-label="Task board" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, padding: '8px 12px', borderBottom: `1px solid ${color.border}`, maxHeight: 180, overflow: 'auto' }}>
      {COLUMNS.map((column) => {
        const items = tasks.filter((t) => t.status === column.status);
        return (
          <div key={column.status} aria-label={column.title} style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, color: column.tone, fontWeight: 600, marginBottom: 4 }}>{column.title} · {items.length}</div>
            {items.map((task) => (
              <div key={task.taskId} title={task.subject} style={{ fontSize: 11, padding: '4px 6px', marginBottom: 4, background: color.panel, border: `1px solid ${color.border}`, borderRadius: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: column.status === 'completed' ? 'line-through' : undefined, color: column.status === 'completed' ? color.muted : color.text }}>
                {task.subject}
              </div>
            ))}
          </div>
        );
      })}
    </section>
  );
}
