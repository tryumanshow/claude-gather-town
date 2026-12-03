/**
 * PTY host: a utility process owning every terminal session, so a misbehaving shell
 * cannot block the main process. Speaks a small validated protocol with main.
 */
import type { IPty } from 'node-pty';
import { spawn } from 'node-pty';
import { z } from 'zod';

const Request = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('open'), id: z.string(), cwd: z.string(), cols: z.number().int().positive(), rows: z.number().int().positive() }),
  z.strictObject({ type: z.literal('input'), id: z.string(), data: z.string() }),
  z.strictObject({ type: z.literal('resize'), id: z.string(), cols: z.number().int().positive(), rows: z.number().int().positive() }),
  z.strictObject({ type: z.literal('close'), id: z.string() }),
]);

const port = process.parentPort;
const terminals = new Map<string, IPty>();
const shell = process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : '/bin/bash');

port.on('message', ({ data }) => {
  const parsed = Request.safeParse(data);
  if (!parsed.success) return;
  const req = parsed.data;
  switch (req.type) {
    case 'open': {
      try {
        const term = spawn(shell, [], { name: 'xterm-256color', cols: req.cols, rows: req.rows, cwd: req.cwd, env: process.env as Record<string, string> });
        terminals.set(req.id, term);
        term.onData((chunk) => port.postMessage({ type: 'data', id: req.id, data: chunk }));
        term.onExit(({ exitCode }) => {
          terminals.delete(req.id);
          port.postMessage({ type: 'exit', id: req.id, exitCode });
        });
      } catch (err) {
        port.postMessage({ type: 'exit', id: req.id, exitCode: -1, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    case 'input':
      terminals.get(req.id)?.write(req.data);
      return;
    case 'resize':
      terminals.get(req.id)?.resize(req.cols, req.rows);
      return;
    case 'close':
      terminals.get(req.id)?.kill();
      terminals.delete(req.id);
      return;
  }
});
