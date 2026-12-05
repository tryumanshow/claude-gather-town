import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, makeRepo, setUp, stubFolderDialog, tempDir, openFolder } from './helpers.ts';

/** Controls the original app had: the prompt box, credentials, help, title, and layout. */

const quickRun = [{ kind: 'finished', summary: 'Done.' }];

async function ready(): Promise<Awaited<ReturnType<typeof launch>>> {
  const launched = await launch(quickRun);
  await setUp(launched.page);
  await stubFolderDialog(launched.app, makeRepo());
  await openFolder(launched.page);
  return launched;
}

test.describe('controls', () => {
  test('a past run can be opened, replayed at a chosen speed, and left for live', async () => {
    const { app, page } = await launch([
      { kind: 'agent_message', agentId: 'lead', text: 'Looking around.' },
      { kind: 'wait', ms: 1500 },
      { kind: 'subagent_spawned', agentId: 's1', parentAgentId: 'lead', personaId: 'jordan', description: 'help' },
      { kind: 'subagent_completed', agentId: 's1', status: 'completed' },
      { kind: 'finished', summary: 'Done.' },
    ]);
    await setUp(page);
    await stubFolderDialog(app, makeRepo());
    await openFolder(page);
    const prompt = page.getByLabel('Prompt');
    for (const text of ['first task', 'second task']) {
      await prompt.fill(text);
      await prompt.press('Enter');
      await expect(page.getByTestId('run-log')).toContainText(text);
      await expect(page.getByTestId('run-status')).toHaveText('completed');
    }

    const firstRunId = await page.getByLabel('Past runs').locator('option').nth(2).getAttribute('value');
    await page.getByLabel('Past runs').selectOption(firstRunId!);
    const bar = page.getByTestId('replay-bar');
    await expect(bar).toContainText('first task');
    await expect(page.getByTestId('run-log')).toContainText('first task');
    await expect(page.getByTestId('run-log')).not.toContainText('second task');

    await page.getByLabel('Replay speed').selectOption('3');
    await bar.getByRole('button', { name: /Replay/ }).click();
    await bar.getByRole('button', { name: /Pause/ }).click();
    // Paused mid-run: the past run shows as running, but offers no actions on it.
    await expect(page.getByTestId('run-status')).toHaveText('running');
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await bar.getByRole('button', { name: /Replay/ }).click();
    await expect(page.getByTestId('replay-progress')).toHaveText(/^(\d+) \/ \1$/, { timeout: 15_000 });
    await expect(bar.getByRole('button', { name: /Replay/ })).toBeVisible();

    await bar.getByRole('button', { name: 'Back to live' }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByTestId('run-log')).toContainText('second task');
    await app.close();
  });

  test("the agents' task list shows as a board that moves as they work", async () => {
    const { app, page } = await launch([
      { kind: 'board_task', agentId: 'lead', taskId: '1', subject: 'Design the form', status: 'pending' },
      { kind: 'board_task', agentId: 'lead', taskId: '2', subject: 'Wire the API', status: 'pending' },
      { kind: 'board_task', agentId: 'lead', taskId: '1', status: 'completed' },
      { kind: 'board_task', agentId: 'lead', taskId: '2', status: 'in_progress' },
      { kind: 'finished', summary: 'Done.' },
    ]);
    await setUp(page);
    await stubFolderDialog(app, makeRepo());
    await openFolder(page);
    await page.getByLabel('Prompt').fill('build the login page');
    await page.getByLabel('Prompt').press('Enter');
    const board = page.getByTestId('task-board');
    await expect(board.getByLabel('Done')).toContainText('Design the form');
    await expect(board.getByLabel('Doing')).toContainText('Wire the API');
    await expect(page.getByTestId('run-log')).toContainText('Task done: Design the form');
    await app.close();
  });

  test("the lead's question opens a dialog, and the answer goes back to it", async () => {
    const question = { question: 'Which database?', header: 'Storage', options: [{ label: 'SQLite', description: 'one file' }, { label: 'Postgres', description: 'a server' }], multiSelect: false };
    const { app, page } = await launch([{ kind: 'ask', agentId: 'lead', questions: [question] }, { kind: 'finished', summary: 'Done.' }]);
    await setUp(page);
    await stubFolderDialog(app, makeRepo());
    await openFolder(page);
    await page.getByLabel('Prompt').fill('set up storage');
    await page.getByLabel('Prompt').press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Question from the lead' });
    await expect(dialog).toContainText('Which database?');
    await expect(dialog.getByRole('button', { name: 'Answer' })).toBeDisabled();
    await dialog.getByRole('button', { name: /Postgres/ }).click();
    await dialog.getByRole('button', { name: 'Answer' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('run-log')).toContainText('You answered: Postgres');
    await expect(page.getByTestId('run-log')).toContainText('You chose: Postgres');
    await expect(page.getByTestId('run-status')).toHaveText('completed');
    await app.close();
  });

  test('work splits: slash commands, the work picker and quick actions reach the run', async () => {
    const { page } = await ready();
    const prompt = page.getByLabel('Prompt');
    await prompt.fill('/team --size 2 --roles frontend,jordan build signup');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('Read-only run (team of alex, jordan): build signup');
    await expect(page.getByTestId('run-status')).toHaveText('completed');

    await prompt.fill('/team --roles astronaut go');
    await prompt.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('No teammate matches "astronaut".');

    await page.getByLabel('Work').selectOption('single');
    await prompt.fill('tidy up');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('run (single): tidy up');
    await expect(page.getByTestId('run-status')).toHaveText('completed');

    await page.getByRole('button', { name: /Explore/ }).click();
    await expect(prompt).toHaveValue('Explore the codebase and explain: ');
    await expect(page.getByLabel('Work')).toHaveValue('sub3');
    await prompt.pressSequentially('the store');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('Read-only run (subagents ×3): Explore the codebase and explain: the store');
    await expect(page.getByTestId('run-status')).toHaveText('completed');

    await page.getByRole('button', { name: /Code Review/ }).click();
    await prompt.pressSequentially('the auth module');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('(team of riley, dana, minjun): Review the current changes for bugs, security and design: the auth module');
  });

  test('during a run the prompt box messages the lead, and the message is logged', async () => {
    const { app, page } = await launch([{ kind: 'agent_message', agentId: 'lead', text: 'Working on it.' }, { kind: 'hang' }]);
    await setUp(page);
    await stubFolderDialog(app, makeRepo());
    await openFolder(page);
    const prompt = page.getByLabel('Prompt');
    await prompt.fill('start something');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-status')).toHaveText('running');
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();

    await prompt.fill('also update the docs');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('You: also update the docs');
    await expect(page.getByTestId('run-status')).toHaveText('running');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await app.close();
  });

  test('a follow-up prompt continues the conversation until New session', async () => {
    const { app, page } = await launch([{ kind: 'session_opened', sessionId: 'session-1' }, { kind: 'finished', summary: 'Done.' }]);
    await setUp(page);
    await stubFolderDialog(app, makeRepo());
    await openFolder(page);
    const prompt = page.getByLabel('Prompt');
    await expect(page.getByTestId('session')).toHaveText('New conversation');

    await prompt.fill('remember pelican');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-status')).toHaveText('completed');
    await expect(page.getByTestId('session')).toContainText('Continues the conversation from “remember pelican”');

    await prompt.fill('what was the word?');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('run (continues the conversation): what was the word?');

    await page.getByRole('button', { name: /New session/ }).click();
    await expect(page.getByTestId('session')).toHaveText('New conversation');
    await prompt.fill('something else');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-log')).toContainText('Read-only run: something else');
    await app.close();
  });

  test('the prompt box: Enter runs, Shift+Enter breaks the line, IME Enter waits, ↑ recalls', async () => {
    const { app, page } = await ready();
    const prompt = page.getByLabel('Prompt');

    await prompt.fill('first prompt');
    await prompt.press('Enter');
    await expect(page.getByTestId('run-status')).toHaveText('completed');
    await expect(page.getByTestId('run-log')).toContainText('first prompt');
    await expect(prompt).toHaveValue('');

    await prompt.fill('line one');
    await prompt.press('Shift+Enter');
    await prompt.pressSequentially('line two');
    await expect(prompt).toHaveValue('line one\nline two');

    // Enter that only finishes a composed Korean character must not send the prompt.
    await prompt.fill('한글');
    await prompt.evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
    await expect(prompt).toHaveValue('한글');

    await prompt.fill('');
    await prompt.press('ArrowUp');
    await expect(prompt).toHaveValue('first prompt');
    await prompt.press('ArrowDown');
    await expect(prompt).toHaveValue('');
    await app.close();
  });

  test('settings reopen the credentials screen, and cancel returns', async () => {
    const { app, page } = await ready();
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByText('Connect a Claude model')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByLabel('Prompt')).toBeVisible();
    await app.close();
  });

  test('credentials that cannot be read are explained, not silently asked for again', async () => {
    const userData = tempDir('e2e-ud-');
    writeFileSync(join(userData, 'credentials.bin'), 'not what the keychain wrote');
    const { app, page } = await launch(quickRun, userData);
    await expect(page.getByRole('alert')).toContainText('could not be read');
    await app.close();
  });

  test('help opens with ? or H outside the prompt box and closes with Esc', async () => {
    const { app, page } = await ready();
    await page.getByLabel('Prompt').press('Escape');
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Help' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Help' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Help' }).click();
    await expect(page.getByRole('dialog', { name: 'Help' })).toBeVisible();
    await app.close();
  });

  test('the window title follows the run', async () => {
    const { app, page } = await ready();
    expect(await page.title()).toBe('Claude Gather Town');
    await page.getByLabel('Prompt').fill('do it');
    await page.getByLabel('Prompt').press('Enter');
    await expect(page).toHaveTitle('completed · Claude Gather Town');
    await app.close();
  });

  test('the side panel resizes, hides, and stays as left after a restart', async () => {
    const launched = await ready();
    const { page, userData } = launched;
    const panel = page.getByTestId('side-panel');
    const before = (await panel.boundingBox())!.width;
    const handle = (await page.getByRole('separator', { name: 'Resize panel' }).boundingBox())!;
    await page.mouse.move(handle.x + 2, handle.y + 100);
    await page.mouse.down();
    await page.mouse.move(handle.x - 200, handle.y + 100, { steps: 5 });
    await page.mouse.up();
    expect((await panel.boundingBox())!.width).toBeGreaterThan(before + 150);

    await page.getByRole('button', { name: 'Hide panel' }).click();
    await expect(panel).toBeHidden();
    await launched.app.close();

    const again = await launch(quickRun, userData);
    await expect(again.page.getByRole('button', { name: 'Show panel' })).toBeVisible();
    await again.page.getByRole('button', { name: 'Show panel' }).click();
    await expect(again.page.getByTestId('side-panel')).toBeVisible();
    await again.app.close();
  });
});
