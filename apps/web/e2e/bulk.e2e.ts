import { expect, test } from '@playwright/test';
import { authFile, todayIso, uid } from './support';

test.use({ storageState: authFile('admin') });

function csv(tag: string) {
  const rows = ['recipient_name,recipient_email,title,issue_date,grade'];
  for (let i = 1; i <= 3; i++)
    rows.push(
      `Student ${tag} ${'abc'[i - 1]},s${i}.${tag}@example.com,Bulk ${tag},${todayIso()},A`,
    );
  rows.push(`Broken Email,not-an-email,Bulk ${tag},${todayIso()},A`);
  rows.push(`,missing.${tag}@example.com,,2026-13-45,`);
  return Buffer.from(rows.join('\n'));
}

test('bulk CSV: row errors, skip consent, confirmation, completed batch', async ({ page }) => {
  const tag = uid();
  await page.goto('/batches/new');
  await page
    .getByLabel('Choose CSV file')
    .setInputFiles({ name: `bulk-${tag}.csv`, mimeType: 'text/csv', buffer: csv(tag) });
  await page.getByRole('button', { name: 'Validate file' }).click();

  await expect(page.getByRole('heading', { name: '2 rows with problems' })).toBeVisible();
  const errors = page.getByRole('row');
  await expect(errors.filter({ hasText: 'Enter a valid email address' })).toHaveCount(1);
  await expect(errors.filter({ hasText: 'Enter a valid date' })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: `Bulk ${tag}` })).toHaveCount(3);

  // Issuing is blocked until the user explicitly agrees to skip the invalid rows
  const issue = page.getByRole('button', { name: 'Issue 3 certificates' });
  await expect(issue).toBeDisabled();
  await page.getByRole('checkbox', { name: /Skip the 2 invalid rows/ }).check();
  await expect(issue).toBeEnabled();
  await issue.click();

  const dialog = page.getByRole('alertdialog', { name: 'Issue 3 certificates?' });
  await dialog.getByRole('button', { name: 'Issue certificates' }).click();

  await expect(page).toHaveURL(/\/batches\/[0-9a-f-]{36}$/);
  // Live progress: rows are issued, rendered and anchored by the real worker
  await expect(page.getByText('3 of 3 certificates finished')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText('Completed', { exact: true })).toBeVisible();
});
