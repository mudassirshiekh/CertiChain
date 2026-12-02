import { expect, test } from '@playwright/test';
import { apiAs, authFile, certificatePdf, expectNoHorizontalOverflow, uid } from './support';

/** Certificate designer: starters, editing, persistence, issuing with a custom design, layout. */
test.use({ storageState: authFile('admin') });

test('designer @mobile: start from a starter, edit, undo, save, persist, no overflow', async ({
  page,
}) => {
  await page.goto('/templates');
  await page.getByRole('button', { name: /Custom design/ }).click();
  await page.getByRole('button', { name: /Choose a template/ }).click();
  await page.getByRole('button', { name: /Use “Classic”/ }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]+\/design$/);
  await expect(page.getByText(/Version 1/)).toBeVisible();
  await expect(page.getByText(/Sample data: fake names and dates/)).toBeVisible();

  const name = `Designer ${uid(5)}`;
  await page.getByLabel('Template name').fill(name);

  // Add text and edit it
  await page.getByRole('button', { name: /^Text$/ }).click();
  await page.getByLabel('Text', { exact: true }).fill('Awarded with distinction');
  const canvas = page.getByTestId('design-page');
  await expect(canvas.getByText('Awarded with distinction')).toBeVisible();

  // Keyboard nudge, then undo it
  const x = page.getByLabel('X', { exact: true });
  const before = Number(await x.inputValue());
  await canvas.getByRole('button', { name: /Awarded with distinction/ }).focus();
  await page.keyboard.press('Shift+ArrowRight');
  expect(Number(await x.inputValue())).toBe(before + 10);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(Number(await x.inputValue())).toBe(before);

  // Drag with the mouse (desktop width only; touch devices use the numeric fields)
  if ((page.viewportSize()?.width ?? 0) > 900) {
    const box = await canvas
      .getByRole('button', { name: /Awarded with distinction/ })
      .boundingBox();
    await page.mouse.move(box!.x + 10, box!.y + 10);
    await page.mouse.down();
    await page.mouse.move(box!.x + 90, box!.y + 60, { steps: 6 });
    await page.mouse.up();
    expect(Number(await x.inputValue())).toBeGreaterThan(before + 30);
  }

  await expectNoHorizontalOverflow(page);

  // Save and reload: the design persists as a new version
  await page.getByRole('button', { name: /Save design/ }).click();
  await expect(page.getByText(/Version 2/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Template name')).toHaveValue(name);
  await expect(page.getByTestId('design-page').getByText('Awarded with distinction')).toBeVisible();

  // The new template is listed as a custom design
  await page.goto('/templates');
  await expect(page.getByRole('heading', { name })).toBeVisible();
});

test('a custom portrait design issues a certificate whose PDF follows the design', async () => {
  const api = await apiAs('admin');
  const created = await api.post('/api/templates/from-starter', {
    data: { key: 'minimal', name: `Portrait ${uid(5)}` },
  });
  expect(created.status(), await created.text()).toBe(201);
  const tpl = (await created.json()) as { id: string; name: string };

  const tag = uid(6);
  const issued = await api.post('/api/certificates', {
    data: {
      templateId: tpl.id,
      recipient: { fullName: `Design Person ${tag}`, email: `design.${tag}@example.com` },
      title: `Designer Course ${tag}`,
      issueDate: new Date().toISOString().slice(0, 10),
    },
  });
  expect(issued.status(), await issued.text()).toBe(201);
  const cert = (await issued.json()) as { id: string };
  const pdf = await certificatePdf(api, cert.id);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.toString('latin1')).toMatch(/MediaBox \[0 0 595(\.0+)? 842(\.0+)?\]/); // portrait design

  // Editing the template afterwards does not touch the issued PDF
  const before = (await certificatePdf(api, cert.id)).toString('base64');
  const get = await api.get(`/api/templates/${tpl.id}`);
  const { design } = (await get.json()) as { design: { background: string } };
  const edit = await api.patch(`/api/templates/${tpl.id}`, {
    data: { design: { ...design, background: '#fffdf5' } },
  });
  expect(edit.ok()).toBe(true);
  expect((await certificatePdf(api, cert.id)).toString('base64')).toBe(before);
  await api.dispose();
});

test('inline editing @mobile: edit on the canvas, sample value, cancel, persist, PDF preview', async ({
  page,
}) => {
  const api = await apiAs('admin');
  const created = await api.post('/api/templates/from-starter', {
    data: { key: 'classic', name: `Inline ${uid(5)}` },
  });
  expect(created.status(), await created.text()).toBe(201);
  const tpl = (await created.json()) as { id: string };
  await api.dispose();

  await page.goto(`/templates/${tpl.id}/design`);
  const canvas = page.getByTestId('design-page');
  const touch = (page.viewportSize()?.width ?? 0) <= 900;
  const edit = async (name: string | RegExp) => {
    const el = canvas.getByRole('button', { name });
    if (touch) {
      await el.click();
      await page.getByTestId('edit-text-pill').click(); // touch-friendly entry point
    } else {
      await el.dblclick();
    }
    await expect(page.getByTestId('inline-editor')).toBeVisible();
  };

  // A dynamic field: the sample value is edited, the binding stays
  await edit('Text: {{recipientName}}');
  await expect(page.getByTestId('inline-editor')).toHaveAccessibleName(
    'Sample value for Recipient name',
  );
  await page.keyboard.type('Jordan Rivers');
  await page.getByLabel('Template name').click(); // click outside commits
  await expect(page.getByTestId('inline-editor')).toHaveCount(0);
  await expect(canvas.getByText('Jordan Rivers')).toBeVisible();
  await expect(page.getByLabel('Sample Recipient name')).toHaveValue('Jordan Rivers');

  // Escape cancels
  await edit('Text: {{title}}');
  await page.keyboard.type('Should not stay');
  await page.keyboard.press('Escape');
  await expect(canvas.getByText('Should not stay')).toHaveCount(0);
  await expect(canvas.getByText('Sample Programme Title')).toBeVisible();

  // Static text: multiline, then undo/redo as one step
  await page.getByRole('button', { name: /^Text$/ }).click();
  await edit('Text: New text');
  await page.keyboard.type('Line one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Line two');
  await page.getByLabel('Template name').click();
  await expect(canvas.getByText(/Line one/)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(canvas.getByText(/Line one/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(canvas.getByText(/Line one/)).toBeVisible();

  await expectNoHorizontalOverflow(page);

  // Save, reload: text and samples persist; the binding is still there
  await page.getByRole('button', { name: /Save design/ }).click();
  await expect(page.getByText(/Version 2/)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('design-page').getByText('Jordan Rivers')).toBeVisible();
  await expect(page.getByTestId('design-page').getByText(/Line one/)).toBeVisible();
  await page.getByRole('checkbox', { name: /Show sample data/ }).uncheck();
  await expect(page.getByTestId('design-page').getByText('{{recipientName}}')).toBeVisible();

  // The sample PDF preview is a real PDF built from the saved design
  const pdf = await page.request.get(`/api/templates/${tpl.id}/preview`);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()['content-type']).toContain('application/pdf');
  expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
});
