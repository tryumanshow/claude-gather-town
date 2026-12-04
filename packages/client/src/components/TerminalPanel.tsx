import { useEffect, useRef } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { GatherApi } from '@theater/protocol';

interface Props {
  api: GatherApi;
  cwd: string;
}

/** A real PTY (in the app's PTY host) rendered with xterm. Echo and line editing come from the shell. */
export function TerminalPanel({ api, cwd }: Props) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container.current) return;
    const term = new Terminal({ fontSize: 13, fontFamily: 'Menlo, monospace', cursorBlink: true, scrollback: 5000, theme: { background: '#111122' } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container.current);
    fit.fit();

    let id: string | null = null;
    let disposed = false;
    const offData = api.terminal.onData((termId, data) => { if (termId === id) term.write(data); });
    const offExit = api.terminal.onExit((termId, code) => { if (termId === id) term.write(`\r\n[process exited with code ${code}]\r\n`); });
    const input = term.onData((data) => { if (id) api.terminal.write(id, data); });
    const resize = new ResizeObserver(() => {
      fit.fit();
      if (id) api.terminal.resize(id, term.cols, term.rows);
    });
    resize.observe(container.current);

    api.terminal.open(cwd, term.cols, term.rows).then(
      (opened) => {
        if (disposed) api.terminal.close(opened);
        else id = opened;
      },
      (err: Error) => term.write(`Could not open a terminal: ${err.message}\r\n`),
    );

    return () => {
      disposed = true;
      if (id) api.terminal.close(id);
      offData();
      offExit();
      input.dispose();
      resize.disconnect();
      term.dispose();
    };
  }, [api, cwd]);

  return <div ref={container} data-testid="terminal" style={{ height: '100%', width: '100%', padding: 6, background: '#111122' }} />;
}
