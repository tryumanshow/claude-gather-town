/** Tools that change files. Everything the policy treats as a write lives here. */
export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
export const FILE_READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob', 'LS']);

/** The path a tool acts on, if its input names one. */
export function toolPath(input: Record<string, unknown>): string | undefined {
  const candidate = input.file_path ?? input.notebook_path ?? input.path;
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : undefined;
}

export function toolCommand(input: Record<string, unknown>): string | undefined {
  return typeof input.command === 'string' ? input.command : undefined;
}

const MAX_DETAIL = 80;

/** `path` relative to the first root it is inside (`.` for the root itself); otherwise unchanged. */
function relativeTo(path: string, roots: readonly string[]): string {
  for (const root of roots) {
    if (path === root) return '.';
    if (path.startsWith(root) && (path[root.length] === '/' || path[root.length] === '\\')) return path.slice(root.length + 1);
  }
  return path;
}

/**
 * One-line human summary, e.g. `Edit: src/app.ts` or `Bash: npm test`. A path inside one of
 * `roots` (the run's workspace, under each name it goes by) is shown relative to it.
 */
export function summarizeTool(tool: string, input: Record<string, unknown>, roots: readonly string[] = []): string {
  const path = toolPath(input);
  const detail = path !== undefined ? relativeTo(path, roots) : toolCommand(input) ?? input.pattern ?? input.query ?? input.url;
  if (typeof detail !== 'string' || detail.length === 0) return tool;
  const clipped = detail.length > MAX_DETAIL ? `${detail.slice(0, MAX_DETAIL)}…` : detail;
  return `${tool}: ${clipped}`;
}
