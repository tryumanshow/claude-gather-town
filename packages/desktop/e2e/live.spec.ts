import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, makeRepo, openFolder, pick, stubFolderDialog } from './helpers.ts';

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

  test('a whole session through the UI: team write run, a question, the board, the IDE, merge, a follow-up and a replay', async () => {
    test.setTimeout(420_000);
    const { app, page } = await launch(null);
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    try {
      const repo = makeRepo();
      await page.getByLabel('API key').fill(apiKey!);
      await page.getByRole('button', { name: 'Save' }).click();
      await stubFolderDialog(app, repo);
      await openFolder(page);

      // Allows any permission request and waits for the run to end.
      const finish = async (): Promise<string> => {
        const status = page.getByTestId('run-status');
        for (let i = 0; i < 300; i++) {
          const text = (await status.textContent()) ?? '';
          if (!text.startsWith('running')) return text;
          if (await page.getByText(/Allow|허용/).first().isVisible().catch(() => false)) await page.keyboard.press('y');
          await page.waitForTimeout(1000);
        }
        throw new Error('the run did not end');
      };

      await page.getByLabel('Model').selectOption('claude-haiku-5-5');
      await page.getByRole('radio', { name: 'Write' }).click();
      const prompt = page.getByLabel('Prompt');
      await prompt.fill('/team --roles frontend First use the AskUserQuestion tool to ask me whether the greeting should be Hello or Hi. Then create a task list with two tasks using your task tools. Then have Alex write a file greeting.txt containing exactly the chosen word and nothing else. Mark both tasks completed. Reply with only the word.');
      await prompt.press('Enter');

      const question = page.getByRole('dialog', { name: 'Question from the lead' });
      await expect(question).toBeVisible({ timeout: 120_000 });
      await question.getByRole('button', { name: /^Hi\b/ }).first().click();
      await question.getByRole('button', { name: 'Answer' }).click();
      expect(await finish()).toBe('completed');

      const log = page.getByTestId('run-log');
      await expect(log).toContainText('(team of alex)');
      await expect(log).toContainText('You answered: Hi');
      // Listed from git, whatever tool wrote it (agents often use a shell command).
      await expect(page.getByTestId('run-summary')).toContainText('greeting.txt');
      // How the lead splits and tracks the work is the model's call: checked, but not fatal.
      await expect.soft(page.getByTestId('task-board').getByLabel('Done')).toContainText(/greeting/i);
      await expect.soft(page.getByTestId('agent-list')).toContainText('Alex');

      await page.getByRole('radio', { name: /IDE/ }).click();
      await page.getByRole('navigation', { name: 'Files' }).getByRole('button', { name: 'greeting.txt' }).click();
      await expect(page.getByTestId('ide-content')).toContainText('Hi');
      await page.getByRole('radio', { name: /Office/ }).click();

      await page.getByRole('button', { name: 'Merge changes' }).click();
      // On failure the page snapshot shows the error banner, if the merge was refused.
      await expect(page.getByText('merged', { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => readFileSync(join(repo, 'greeting.txt'), 'utf8').trim(), { timeout: 30_000 }).toBe('Hi');

      await page.getByRole('radio', { name: 'Read-only' }).click();
      await prompt.fill('Which word did you write into greeting.txt earlier? Reply with only the word, without reading any file.');
      await prompt.press('Enter');
      expect(await finish()).toBe('completed');
      await expect(log).toContainText('(continues the conversation)');
      await expect(log).toContainText(/\bHi\b/);

      const firstRun = await page.getByLabel('Past runs').locator('option').nth(2).getAttribute('value');
      await page.getByLabel('Past runs').selectOption(firstRun!);
      await page.getByLabel('Replay speed').selectOption('3');
      await page.getByTestId('replay-bar').getByRole('button', { name: /Replay/ }).click();
      await expect(page.getByTestId('replay-progress')).toHaveText(/^(\d+) \/ \1$/, { timeout: 120_000 });
      await page.getByRole('button', { name: 'Back to live' }).click();
      expect(pageErrors).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
