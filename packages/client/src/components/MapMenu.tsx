import { useEffect, useRef, useState } from 'react';
import type { MapTheme } from '../ui/background.ts';
import { MAP_THEMES, imageFile, loadBackground, publishBackground, publishTheme, saveBackground, savedTheme } from '../ui/background.ts';
import { button, color } from '../ui/theme.ts';

/** Map menu: what surrounds the office (a drawn theme), or your own picture behind it. */
export function MapMenu() {
  const [open, setOpen] = useState(false);
  const [hasBackground, setHasBackground] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<MapTheme>(savedTheme);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void loadBackground().then((saved) => {
      setHasBackground(saved !== null);
      publishBackground(saved);
    }, () => undefined);
  }, []);

  const use = async (picked: File): Promise<void> => {
    setError(null);
    try {
      const dataUrl = await imageFile(picked);
      await saveBackground(dataUrl);
      publishBackground(dataUrl);
      setHasBackground(true);
    } catch {
      setError('That file could not be read as an image.');
    }
  };

  const reset = async (): Promise<void> => {
    await saveBackground(null);
    publishBackground(null);
    setHasBackground(false);
  };

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} title="Map background" style={button(color.muted)}>🖼 Map</button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        aria-label="Background image"
        style={{ display: 'none' }}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (picked) void use(picked);
        }}
      />
      {open && (
        <div role="menu" style={{ position: 'absolute', top: '110%', right: 0, zIndex: 60, minWidth: 220, background: color.panel, border: `1px solid ${color.border}`, borderRadius: 8, padding: 6, boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
          <div style={{ fontSize: 11, color: color.muted, padding: '4px 8px' }}>Around the office</div>
          {MAP_THEMES.map((t) => (
            <button
              key={t.id}
              role="menuitemradio"
              aria-checked={theme === t.id}
              onClick={() => {
                setOpen(false);
                setTheme(t.id);
                publishTheme(t.id);
              }}
              style={item}
            >
              {theme === t.id ? '✓ ' : '\u2003'}{t.label}
            </button>
          ))}
          <div style={{ borderTop: `1px solid ${color.border}`, margin: '6px 0' }} />
          <button role="menuitem" onClick={() => { setOpen(false); file.current?.click(); }} style={item}>Upload background…</button>
          {hasBackground && <button role="menuitem" onClick={() => { setOpen(false); void reset(); }} style={item}>Reset background</button>}
        </div>
      )}
      {error && <span role="alert" style={{ position: 'absolute', top: '110%', right: 0, whiteSpace: 'nowrap', color: color.error, fontSize: 11 }}>{error}</span>}
    </div>
  );
}

const item = { display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none', color: color.text, padding: '6px 8px', borderRadius: 4, cursor: 'pointer', fontSize: 12 } as const;
