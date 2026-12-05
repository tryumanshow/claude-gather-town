import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch, makeRepo, openFolder, setUp, stubFolderDialog, tempDir } from './helpers.ts';

/** Folders and files: recent folders, a new project folder, and the read-only IDE view. */
test.describe('workspace', () => {
  test('the map around the office is an office floor by default, and the garden can be chosen and is remembered', async () => {
    const first = await launch([{ kind: 'finished', summary: 'ok' }]);
    await setUp(first.page);
    await first.page.getByRole('button', { name: /Map/ }).click();
    await expect(first.page.getByRole('menuitemradio', { name: /Office floor/ })).toHaveAttribute('aria-checked', 'true');
    await first.page.getByRole('menuitemradio', { name: /Night garden/ }).click();
    await first.app.close();

    const again = await launch([{ kind: 'finished', summary: 'ok' }], first.userData);
    await again.page.getByRole('button', { name: /Map/ }).click();
    await expect(again.page.getByRole('menuitemradio', { name: /Night garden/ })).toHaveAttribute('aria-checked', 'true');
    await again.app.close();
  });

  test('a picture can replace the drawn grounds behind the office, and stays after a restart', async () => {
    // A 2x2 red PNG.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
    const picture = join(tempDir('bg-'), 'office.png');
    writeFileSync(picture, png);
    const first = await launch([{ kind: 'finished', summary: 'ok' }]);
    const errors: string[] = [];
    first.page.on('pageerror', (e) => errors.push(e.message));
    await setUp(first.page);
    await first.page.getByLabel('Background image').setInputFiles(picture);
    await first.page.getByRole('button', { name: /Map/ }).click();
    await expect(first.page.getByRole('menuitem', { name: 'Reset background' })).toBeVisible();
    expect(errors).toEqual([]);
    await first.app.close();

    const again = await launch([{ kind: 'finished', summary: 'ok' }], first.userData);
    await again.page.getByRole('button', { name: /Map/ }).click();
    await again.page.getByRole('menuitem', { name: 'Reset background' }).click();
    await again.page.getByRole('button', { name: /Map/ }).click();
    await expect(again.page.getByRole('menuitem', { name: 'Reset background' })).toHaveCount(0);
    await again.app.close();
  });

  test('a picked folder is offered again after a restart', async () => {
    const repo = makeRepo();
    const first = await launch([{ kind: 'finished', summary: 'ok' }]);
    await setUp(first.page);
    await stubFolderDialog(first.app, repo);
    await openFolder(first.page);
    await expect(first.page.getByRole('button', { name: new RegExp(repo.split('/').pop()!) })).toBeVisible();
    await first.app.close();

    const again = await launch([{ kind: 'finished', summary: 'ok' }], first.userData);
    await again.page.getByRole('button', { name: /Pick a workspace/ }).click();
    await again.page.getByRole('menuitem', { name: repo.split('/').pop()! }).click();
    await expect(again.page.getByRole('button', { name: new RegExp(repo.split('/').pop()!) })).toBeVisible();
    // And it really is open: a run can target it.
    await again.page.getByLabel('Prompt').fill('look around');
    await again.page.getByLabel('Prompt').press('Enter');
    await expect(again.page.getByTestId('run-status')).toHaveText('completed');
    expect(await again.page.evaluate(() => window.gather.openRecentWorkspace('/etc'))).toBeNull();
    await again.app.close();
  });

  test('a new project folder becomes a git repository a write run can use', async () => {
    const folder = join(tempDir('new-project-'), 'my-app');
    const { app, page } = await launch([{ kind: 'finished', summary: 'ok' }]);
    await setUp(page);
    await stubFolderDialog(app, folder);
    await page.getByRole('button', { name: /Pick a workspace/ }).click();
    await page.getByRole('menuitem', { name: 'New project folder…' }).click();
    await expect(page.getByRole('button', { name: /my-app/ })).toBeVisible();
    expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: folder, encoding: 'utf8' }).trim()).toBe('1');
    await page.getByRole('radio', { name: 'Write' }).click();
    await page.getByLabel('Prompt').fill('start the app');
    await page.getByLabel('Prompt').press('Enter');
    await expect(page.getByTestId('run-status')).toHaveText('completed');
    await app.close();
  });

  test('the IDE view browses files, follows the files agents touch, and reads nothing outside', async () => {
    const repo = makeRepo();
    const { app, page } = await launch([
      { kind: 'tool_used', agentId: 'lead', toolUseId: 't1', tool: 'Read', summary: 'Read: README.md', filePath: join(repo, 'README.md') },
      { kind: 'finished', summary: 'ok' },
    ]);
    await setUp(page);
    await stubFolderDialog(app, repo);
    await openFolder(page);
    await page.getByRole('radio', { name: /IDE/ }).click();
    const ide = page.getByTestId('ide-view');
    await ide.getByRole('navigation', { name: 'Files' }).getByRole('button', { name: 'README.md' }).click();
    await expect(page.getByTestId('ide-content')).toContainText('hi');

    await ide.getByRole('button', { name: 'Close README.md' }).click();
    await expect(page.getByTestId('ide-content')).toContainText('Pick a file');
    await page.getByLabel('Prompt').fill('read the readme');
    await page.getByLabel('Prompt').press('Enter');
    await expect(ide.getByRole('tab')).toContainText('README.md');
    await expect(page.getByTestId('ide-content')).toContainText('hi');

    await expect(page.evaluate(() => window.gather.files.read('/etc/hosts'))).rejects.toThrow(/inside a workspace you picked/);
    await page.getByRole('radio', { name: /Office/ }).click();
    await expect(ide).toHaveCount(0);
    await app.close();
  });
});
