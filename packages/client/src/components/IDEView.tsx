import { useCallback, useEffect, useState } from 'react';
import hljs from 'highlight.js/lib/common';
import 'highlight.js/styles/github-dark.css';
import type { FileEntry, GatherApi } from '@theater/protocol';
import { folderName } from '../ui/controls.ts';
import { button, color } from '../ui/theme.ts';

interface Props {
  api: GatherApi;
  /** Folder to browse: the workspace, or a write run's worktree. */
  root: string;
  /** Shown above the tree instead of the folder's name (a run's worktree has no useful one). */
  title?: string;
  /** The newest file an agent touched; opened when following agents. */
  touched: { path: string; seq: number } | null;
}

type Content = { text: string; html: string } | { error: string } | null;

const FOLLOW_KEY = 'gather.ideFollow';

function relative(root: string, path: string): string {
  return path.startsWith(root) ? path.slice(root.length).replace(/^[\\/]/, '') : path;
}

/** Highlighted HTML for a file; highlight.js escapes the text it is given. */
function highlight(path: string, text: string): string {
  const extension = path.split('.').pop() ?? '';
  const language = hljs.getLanguage(extension) ? extension : undefined;
  return language ? hljs.highlight(text, { language }).value : hljs.highlightAuto(text).value;
}

/** One folder of the tree, listed when first opened. */
function Folder({ api, entry, depth, onOpen, active }: { api: GatherApi; entry: FileEntry; depth: number; onOpen: (path: string) => void; active: string | null }) {
  const [open, setOpen] = useState(depth === 0);
  const [children, setChildren] = useState<FileEntry[] | null>(null);
  useEffect(() => {
    if (open && children === null) void api.files.list(entry.path).then(setChildren, () => setChildren([]));
  }, [open, children, api, entry.path]);
  return (
    <div>
      {depth > 0 && (
        <button type="button" onClick={() => setOpen((o) => !o)} style={{ ...row(depth), color: color.text }}>
          {open ? '▾' : '▸'} {entry.name}
        </button>
      )}
      {open && children?.map((child) => (child.isDirectory
        ? <Folder key={child.path} api={api} entry={child} depth={depth + 1} onOpen={onOpen} active={active} />
        : (
          <button key={child.path} type="button" onClick={() => onOpen(child.path)} style={{ ...row(depth + 1), color: child.path === active ? color.accent : color.muted }}>
            {child.name}
          </button>
        )))}
    </div>
  );
}

function row(depth: number): React.CSSProperties {
  return { display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', padding: `2px 6px 2px ${8 + depth * 12}px`, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };
}

/**
 * Read-only code view of the workspace: a file tree, tabs, and highlighted contents. With "Follow
 * agents" on, the file an agent touches opens (and reloads) on its own.
 */
export function IDEView({ api, root, title, touched }: Props) {
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [content, setContent] = useState<Content>(null);
  const [follow, setFollow] = useState(() => localStorage.getItem(FOLLOW_KEY) !== 'false');
  const [version, setVersion] = useState(0);

  const open = useCallback((path: string) => {
    setTabs((now) => (now.includes(path) ? now : [...now, path]));
    setActive(path);
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (follow && touched && touched.path.startsWith(root)) open(touched.path);
  }, [follow, touched, root, open]);

  useEffect(() => {
    if (!active) {
      setContent(null);
      return;
    }
    let current = true;
    api.files.read(active).then(
      (result) => current && setContent('text' in result ? { text: result.text, html: highlight(active, result.text) } : result),
      (err: Error) => current && setContent({ error: err.message }),
    );
    return () => { current = false; };
  }, [api, active, version]);

  const close = (path: string): void => {
    const rest = tabs.filter((t) => t !== path);
    setTabs(rest);
    if (active === path) setActive(rest.at(-1) ?? null);
  };

  const lines = content && 'text' in content ? content.text.split('\n').length : 0;
  return (
    <div data-testid="ide-view" style={{ display: 'flex', height: '100%', background: '#0d1117', color: color.text }}>
      <nav aria-label="Files" style={{ width: 240, flexShrink: 0, overflow: 'auto', borderRight: `1px solid ${color.border}`, paddingTop: 6 }}>
        <div style={{ padding: '0 8px 6px', fontSize: 11, color: color.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={root}>{title ?? folderName(root)}</div>
        <Folder key={root} api={api} entry={{ name: root, path: root, isDirectory: true }} depth={0} onOpen={open} active={active} />
      </nav>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div role="tablist" style={{ display: 'flex', alignItems: 'center', gap: 2, borderBottom: `1px solid ${color.border}`, overflowX: 'auto', minHeight: 32 }}>
          {tabs.map((path) => (
            <span key={path} role="tab" aria-selected={path === active} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '6px 8px', fontSize: 12, background: path === active ? '#161b22' : 'transparent', borderRight: `1px solid ${color.border}`, whiteSpace: 'nowrap' }}>
              <button type="button" onClick={() => setActive(path)} title={path} style={{ background: 'transparent', border: 'none', color: path === active ? color.text : color.muted, cursor: 'pointer', fontSize: 12 }}>
                {relative(root, path)}
              </button>
              <button type="button" aria-label={`Close ${relative(root, path)}`} onClick={() => close(path)} style={{ background: 'transparent', border: 'none', color: color.muted, cursor: 'pointer' }}>×</button>
            </span>
          ))}
          <label style={{ marginLeft: 'auto', padding: '0 10px', fontSize: 11, color: color.muted, display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => {
                setFollow(e.target.checked);
                localStorage.setItem(FOLLOW_KEY, String(e.target.checked));
              }}
            />
            Follow agents
          </label>
          {active && <button type="button" onClick={() => setVersion((v) => v + 1)} style={{ ...button(color.muted), padding: '2px 8px', marginRight: 6 }}>Reload</button>}
        </div>
        <div data-testid="ide-content" style={{ flex: 1, overflow: 'auto', fontFamily: 'Menlo, monospace', fontSize: 12, lineHeight: 1.55 }}>
          {!active && <p style={{ padding: 16, color: color.muted }}>Pick a file on the left. With Follow agents on, files the agents touch open here.</p>}
          {content && 'error' in content && <p role="alert" style={{ padding: 16, color: color.warn }}>{content.error}</p>}
          {content && 'text' in content && (
            <div style={{ display: 'flex' }}>
              <pre aria-hidden style={{ margin: 0, padding: '8px 10px', textAlign: 'right', color: '#4b5563', userSelect: 'none' }}>
                {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
              </pre>
              <pre style={{ margin: 0, padding: '8px 10px', flex: 1 }}>
                <code className="hljs" style={{ background: 'transparent', padding: 0 }} dangerouslySetInnerHTML={{ __html: content.html }} />
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
