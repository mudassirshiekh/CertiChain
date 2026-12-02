import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import {
  anchoredCertificate,
  apiAs,
  authFile,
  certificatePdf,
  expectNoHorizontalOverflow,
  uid,
} from './support';

/** Template gallery, uploading your own design (PNG, JPEG, PDF), and designer ergonomics. */
test.use({ storageState: authFile('admin') });

/** A recognisable PNG: a coloured border and a stripe, so it is not a blank image. */
function designPng(w: number, h: number) {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const edge = x < 24 || y < 24 || x >= w - 24 || y >= h - 24;
      const stripe = y > h / 2 - 6 && y < h / 2 + 6;
      const i = (y * w + x) * 4;
      const [r, g, b] = edge ? [15, 27, 61] : stripe ? [13, 148, 136] : [250, 247, 235];
      p.data[i] = r;
      p.data[i + 1] = g;
      p.data[i + 2] = b;
      p.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(p);
}

async function openUpload(page: Page) {
  await page.goto('/templates');
  await page.getByRole('button', { name: /Custom design/ }).click();
  await page.getByRole('button', { name: /Upload your design/ }).click();
  await expect(page.getByRole('note')).toContainText('cannot be edited individually');
  return page.getByLabel('Design file');
}

test('gallery and entry points @mobile: seven starters, categories, blank pages, full screen', async ({
  page,
}) => {
  await page.goto('/templates');
  await page.getByRole('button', { name: /Custom design/ }).click();
  for (const n of [/Choose a template/, /Upload your design/, /Start from scratch/]) {
    await expect(page.getByRole('button', { name: n })).toBeVisible();
  }
  await page.getByRole('button', { name: /Choose a template/ }).click();
  await expect(page.getByRole('button', { name: /^Use “/ })).toHaveCount(7);
  for (const n of ['Royal Premium', 'Tech Professional', 'Academic Classic']) {
    await expect(page.getByRole('heading', { name: n })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Academic', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Use “/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Use “Academic Classic”' }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]+\/design$/);

  const canvas = page.getByTestId('design-page');
  await expect(canvas.getByText('Alex Sample')).toBeVisible();
  await expect(page.getByText('All changes saved')).toBeVisible();

  // Easy dynamic field insertion, unsaved indicator, reset sample values
  await page.getByLabel('Add a dynamic field').selectOption('grade');
  await expect(page.getByText('Unsaved changes')).toBeVisible();
  await expect(canvas.getByRole('button', { name: 'Text: {{grade}}' })).toHaveCount(2);
  await page.getByLabel('Sample Grade').fill('First Class');
  await expect(canvas.getByText('First Class').first()).toBeVisible();
  await page.getByRole('button', { name: /Reset sample values/ }).click();
  await expect(canvas.getByText('Distinction').first()).toBeVisible();

  // Full screen
  await page.getByRole('button', { name: 'Full screen' }).click();
  await expect(page.locator('[data-fullscreen]')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(page.locator('[data-fullscreen]')).toHaveCount(0);

  // Blank pages exist too
  await page.goto('/templates');
  await page.getByRole('button', { name: /Custom design/ }).click();
  await page.getByRole('button', { name: /Start from scratch/ }).click();
  await page.getByRole('button', { name: 'Blank portrait page' }).click();
  await expect(page).toHaveURL(/\/design$/);
  await expect(page.getByTestId('design-page')).toHaveCSS('width', '595px');
});

test('importing a PNG @mobile: orientation, locked background, overlays, persistence, PDFs', async ({
  page,
}) => {
  const input = await openUpload(page);
  await input.setInputFiles({
    name: 'my-design.png',
    mimeType: 'image/png',
    buffer: designPng(1400, 990),
  });
  await expect(page.getByTestId('detected')).toContainText('Landscape detected');
  await expect(page.getByTestId('detected')).toContainText('1400 × 990 px');
  await page.getByLabel('Template name').fill(`Imported ${uid(5)}`);
  await page.getByRole('radio', { name: /Fit/ }).first().check();
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page).toHaveURL(/\/templates\/([0-9a-f-]+)\/design$/);
  const id = page.url().match(/templates\/([0-9a-f-]+)\/design/)![1]!;

  // Locked background with an explanation; overlays are live fields
  const layers = page.getByRole('list', { name: 'Layers' });
  await expect(layers.getByRole('button', { name: 'Unlock Imported background' })).toBeVisible();
  await layers.getByRole('button', { name: 'Imported background', exact: true }).click();
  await expect(page.getByRole('note')).toContainText('flattened into one picture');
  await expect(page.getByLabel('Fit')).toHaveValue('contain');
  await expect(page.getByTestId('design-page').getByText('Alex Sample')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Change the crop mode, save, reload: the background and settings persist
  await page.getByLabel('Fit').selectOption('cover');
  await page.getByLabel('Crop position horizontal').fill('0.2');
  await page.getByRole('button', { name: /Save design/ }).click();
  await expect(page.getByText(/Version 2/)).toBeVisible();
  await page.reload();
  await page
    .getByRole('list', { name: 'Layers' })
    .getByRole('button', { name: 'Imported background', exact: true })
    .click();
  await expect(page.getByLabel('Fit')).toHaveValue('cover');
  await expect(page.getByTestId('design-page').locator('img').first()).toBeVisible();

  // It issues real certificates, and the PDF carries the background at full size
  const api = await apiAs('admin');
  const tag = uid(6);
  const issued = await api.post('/api/certificates', {
    data: {
      templateId: id,
      recipient: { fullName: `Import Person ${tag}`, email: `import.${tag}@example.com` },
      title: `Imported Course ${tag}`,
      issueDate: new Date().toISOString().slice(0, 10),
    },
  });
  expect(issued.status(), await issued.text()).toBe(201);
  const pdf = (await certificatePdf(api, ((await issued.json()) as { id: string }).id)).toString(
    'latin1',
  );
  expect(pdf.startsWith('%PDF-')).toBe(true);
  expect(pdf).toMatch(/MediaBox \[0 0 842(\.0+)? 595(\.0+)?\]/);
  expect((pdf.match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(2);
  const preview = await api.get(`/api/templates/${id}/preview`);
  expect(preview.status()).toBe(200);
  await api.dispose();
});

test('importing a single-page PDF is converted in the browser; other files are refused', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const cert = await anchoredCertificate(api);
  const pdf = await certificatePdf(api, cert.id);
  await api.dispose();

  const input = await openUpload(page);
  await input.setInputFiles({
    name: 'existing-certificate.pdf',
    mimeType: 'application/pdf',
    buffer: pdf,
  });
  await expect(page.getByTestId('detected')).toContainText('Landscape detected', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('detected')).toContainText('converted from PDF');
  await page.getByRole('button', { name: 'Create template' }).click();
  await expect(page).toHaveURL(/\/design$/, { timeout: 60_000 });
  await expect(
    page
      .getByRole('list', { name: 'Layers' })
      .getByRole('button', { name: 'Imported background', exact: true }),
  ).toBeVisible();
});

test('importing refuses multi-page PDFs and disguised files, and detects portrait', async ({
  page,
}) => {
  const input = await openUpload(page);
  const twoPages = Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]>>endobj\ntrailer<</Root 1 0 R/Size 5>>\n%%EOF',
  );
  await input.setInputFiles({ name: 'two.pdf', mimeType: 'application/pdf', buffer: twoPages });
  await expect(page.getByRole('alert')).toContainText(/single-page PDFs/, { timeout: 60_000 });

  await input.setInputFiles({
    name: 'evil.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  });
  await expect(page.getByRole('alert')).toContainText('PNG, JPEG or single-page PDF');
  await expect(page.getByTestId('detected')).toHaveCount(0);

  await input.setInputFiles({
    name: 'tiny.png',
    mimeType: 'image/png',
    buffer: designPng(200, 150),
  });
  await expect(page.getByRole('alert')).toContainText('too small');

  await input.setInputFiles({
    name: 'tall.png',
    mimeType: 'image/png',
    buffer: designPng(900, 1270),
  });
  await expect(page.getByTestId('detected')).toContainText('Portrait detected');
});
