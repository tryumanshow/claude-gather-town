import { useEffect, useRef, useState } from 'react';
import { folderName as name } from '../ui/controls.ts';
import { button, color } from '../ui/theme.ts';

interface Props {
  workspace: string | null;
  recent: () => Promise<string[]>;
  onPick: () => void;
  onNew: () => void;
  onOpenRecent: (path: string) => void;
}


/** The workspace button: open a folder, start a new project folder, or reopen a recent one. */
export function WorkspaceMenu({ workspace, recent, onPick, onNew, onOpenRecent }: Props) {
  const [open, setOpen] = useState(false);
  const [folders, setFolders] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    void recent().then(setFolders);
    const close = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open, recent]);

  const choose = (action: () => void): void => {
    setOpen(false);
    action();
  };

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} title={workspace ?? undefined} style={button(color.muted)}>
        📁 {workspace ? name(workspace) : 'Pick a workspace'} ▾
      </button>
      {open && (
        <div role="menu" style={{ position: 'absolute', top: '110%', left: 0, zIndex: 60, minWidth: 260, background: color.panel, border: `1px solid ${color.border}`, borderRadius: 8, padding: 6, boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
          <MenuItem label="Open folder…" onClick={() => choose(onPick)} />
          <MenuItem label="New project folder…" onClick={() => choose(onNew)} />
          {folders.length > 0 && <div style={{ fontSize: 11, color: color.muted, padding: '8px 8px 4px' }}>Recent</div>}
          {folders.map((folder) => <MenuItem key={folder} label={name(folder)} title={folder} onClick={() => choose(() => onOpenRecent(folder))} />)}
        </div>
      )}
    </div>
  );
}

function MenuItem({ label, title, onClick }: { label: string; title?: string; onClick: () => void }) {
  return (
    <button role="menuitem" title={title} onClick={onClick} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', color: color.text, padding: '6px 8px', borderRadius: 4, cursor: 'pointer', fontSize: 12 }}>
      {label}
    </button>
  );
}
