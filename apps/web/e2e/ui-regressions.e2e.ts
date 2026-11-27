import { expect, test } from '@playwright/test';
import {
  anchoredCertificate,
  apiAs,
  authFile,
  computed,
  expectNoHorizontalOverflow,
  todayIso,
  uid,
} from './support';

/**
 * Regressions found in M4.1 browser QA. The shadcn components style Radix state through
 * `data-open:`/`data-checked:`/`data-active:`/`data-horizontal:` variants defined in globals.css.
 * When those were missing, ARIA state was still correct but nothing looked right, so these
 * tests assert computed styles and geometry, not just attributes.
 */
test.describe('Radix state styling', () => {
  test(
    'tabs sit in a row above their panel and show the active tab',
    { tag: '@mobile' },
    async ({ page }) => {
      await page.goto('/verify');
      const idTab = page.getByRole('tab', { name: 'Certificate ID' });
      const pdfTab = page.getByRole('tab', { name: 'PDF file' });
      const list = await page.getByRole('tablist').boundingBox();
      const panel = await page.getByRole('tabpanel').boundingBox();
      const a = (await idTab.boundingBox())!;
      const b = (await pdfTab.boundingBox())!;

      expect(Math.abs(a.y - b.y), 'tabs share one row').toBeLessThan(2);
      expect(b.x).toBeGreaterThan(a.x + a.width - 1);
      expect(list!.y + list!.height, 'tab list above the panel').toBeLessThanOrEqual(panel!.y);
      expect(panel!.width, 'panel is not squeezed beside the tabs').toBeGreaterThan(list!.width);

      await expect(idTab).toHaveAttribute('aria-selected', 'true');
      const activeBg = await computed(idTab, 'backgroundColor');
      expect(activeBg).not.toBe(await computed(pdfTab, 'backgroundColor'));

      await pdfTab.click();
      await expect(pdfTab).toHaveAttribute('aria-selected', 'true');
      // Triggers animate their colours, so wait for the transition to settle
      await expect.poll(() => computed(pdfTab, 'backgroundColor')).toBe(activeBg);
      await expect.poll(() => computed(idTab, 'backgroundColor')).not.toBe(activeBg);
    },
  );

  test.describe('signed in', () => {
    test.use({ storageState: authFile('admin') });

    test('dialog animates open, switch shows on/off, Escape closes', async ({ page }) => {
      await page.goto('/templates');
      await page.getByRole('button', { name: 'New template' }).click();
      const dialog = page.getByRole('dialog', { name: 'New template' });
      await expect(dialog).toBeVisible();
      expect(await computed(dialog, 'animationName')).not.toBe('none');

      const toggle = dialog.getByRole('switch', { name: /Use as default/ });
      const thumb = toggle.locator('[data-slot="switch-thumb"]');
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      const offBg = await computed(toggle, 'backgroundColor');
      const offX = (await thumb.boundingBox())!.x;

      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect
        .poll(() => computed(toggle, 'backgroundColor'), { message: 'track colour changes' })
        .not.toBe(offBg);
      await expect
        .poll(async () => (await thumb.boundingBox())!.x, 'thumb slides')
        .toBeGreaterThan(offX + 4);

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });

    test('dropdown menu animates open and closes on Escape', async ({ page }) => {
      await page.goto('/templates');
      const trigger = page.getByRole('button', { name: 'Actions for Classic', exact: true });
      await trigger.click();
      const menu = page.getByRole('menu');
      await expect(menu.getByRole('menuitem', { name: 'Preview PDF' })).toBeVisible();
      expect(await computed(menu, 'animationName')).not.toBe('none');

      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test('checkbox shows its checked state', async ({ page }) => {
      const tag = uid();
      await page.goto('/batches/new');
      await page.getByLabel('Choose CSV file').setInputFiles({
        name: 'one-bad-row.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          `recipient_name,recipient_email,title,issue_date\n` +
            `Valid Person ${tag},ok.${tag}@example.com,Checkbox ${tag},${todayIso()}\n` +
            `Bad Row,not-an-email,Checkbox ${tag},${todayIso()}\n`,
        ),
      });
      await page.getByRole('button', { name: 'Validate file' }).click();

      const box = page.getByRole('checkbox', { name: /Skip the 1 invalid row/ });
      const uncheckedBg = await computed(box, 'backgroundColor');
      await box.check();
      await expect(box).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => computed(box, 'backgroundColor')).not.toBe(uncheckedBg);
      await expect(box.locator('[data-slot="checkbox-indicator"] svg')).toBeVisible();
    });
  });
});

test.describe('no horizontal overflow', () => {
  test.use({ storageState: authFile('admin') });

  // A real anchored certificate, so detail pages show full-length hashes and URLs
  let certificateId: string;
  test.beforeAll(async () => {
    const api = await apiAs('admin');
    certificateId = (await anchoredCertificate(api)).id;
    await api.dispose();
  });

  const pages: [string, () => string][] = [
    ['dashboard', () => '/dashboard'],
    ['certificate list', () => '/certificates'],
    ['certificate detail', () => `/certificates/${certificateId}`],
    ['issue form', () => '/certificates/new'],
    ['bulk upload', () => '/batches/new'],
    ['templates', () => '/templates'],
    ['recipients', () => '/recipients'],
    ['team', () => '/team'],
    ['activity log', () => '/activity'],
    ['settings', () => '/settings'],
  ];

  for (const [name, path] of pages) {
    test(name, { tag: '@mobile' }, async ({ page }) => {
      await page.goto(path());
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
    });
  }
});
