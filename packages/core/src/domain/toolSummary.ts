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

/** One-line human summary, e.g. `Edit: src/app.ts` or `Bash: npm test`. */
export function summarizeTool(tool: string, input: Record<string, unknown>): string {
  const detail = toolPath(input) ?? toolCommand(input) ?? input.pattern ?? input.query ?? input.url;
  if (typeof detail !== 'string' || detail.length === 0) return tool;
  const clipped = detail.length > MAX_DETAIL ? `${detail.slice(0, MAX_DETAIL)}…` : detail;
  return `${tool}: ${clipped}`;
}
