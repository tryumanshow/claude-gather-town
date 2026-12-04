import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, makeRepo, pick } from './helpers.ts';

/**
 * The real path, against the Claude API: credentials set through the app, the agent host running the
 * SDK, and the Claude Code CLI on the app's own Electron binary. Runs only when ANTHROPIC_API_KEY is
 * set; costs a few cents.
 */
const apiKey = process.env.ANTHROPIC_API_KEY;

test.describe('live', () => {
  test.skip(!apiKey, 'needs ANTHROPIC_API_KEY');
  test.setTimeout(240_000);

  test('a read run through the app answers from the workspace, with its subagent on the map', async () => {
    const { app, page } = await launch(null);
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    try {
      const repo = makeRepo();
      writeFileSync(join(repo, 'secret-word.txt'), 'pelican\n');
      await page.getByLabel('API key').fill(apiKey!);
      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByRole('button', { name: /Pick a workspace/ })).toBeVisible();
      await pick(app, page, repo);

      const events = await page.evaluate(async (workspacePath) => {
        const seen: Array<Record<string, unknown>> = [];
        let runId = '';
        const finished = new Promise<void>((resolve) => {
          window.gather.onEvent((envelope) => {
            if (runId && envelope.runId !== runId) return;
            seen.push(envelope.event as Record<string, unknown>);
            if (envelope.event.kind === 'run_completed' || envelope.event.kind === 'run_failed') resolve();
          });
        });
        const result = await window.gather.command({
          commandId: crypto.randomUUID(),
          command: {
            kind: 'start_run',
            mode: 'read',
            workspacePath,
            prompt: 'Start one subagent with the Agent tool and have it read secret-word.txt with the Read tool. Reply with only the word it found.',
          },
        });
        if (!result.ok || !result.runId) throw new Error(JSON.stringify(result));
        runId = result.runId;
        await finished;
        return seen;
      }, repo);

      const last = events.at(-1)!;
      expect(last, JSON.stringify(events, null, 1)).toMatchObject({ kind: 'run_completed' });
      expect(String(last.summary)).toMatch(/pelican/i);
      expect(events.some((e) => e.kind === 'subagent_spawned')).toBe(true);
      // Every spawn ends, so no character is left on the map for an agent that is gone.
      const spawned = events.filter((e) => e.kind === 'subagent_spawned').length;
      expect(events.filter((e) => e.kind === 'subagent_completed')).toHaveLength(spawned);

      await expect(page.getByTestId('run-status')).toContainText(/completed/i);
      await expect(page.getByTestId('run-log')).toContainText(/pelican/i);
      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
