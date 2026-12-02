import { STARTER_TEMPLATES, type CertificateDesign } from '@certichain/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { DesignerPage } from './DesignerPage';
import { alignToPage, changeOrientation, resizeRect, snapMove } from './geometry';
import { initHistory, push, redo, undo } from './history';

const starter = (key = 'classic'): CertificateDesign =>
  STARTER_TEMPLATES.find((s) => s.key === key)!.build();

describe('geometry', () => {
  it('snaps to the page centre and other elements, and reports the guides', () => {
    const near = snapMove({ x: 418, y: 100, w: 8, h: 8 }, [], 'landscape');
    expect(near.rect.x).toBe(417); // centre of an 842 wide page
    expect(near.guides).toContainEqual({ axis: 'x', pos: 421 });
    const other = snapMove(
      { x: 98, y: 200, w: 50, h: 20 },
      [{ x: 100, y: 50, w: 40, h: 40 }],
      'landscape',
    );
    expect(other.rect.x).toBe(100);
    const far = snapMove({ x: 200, y: 200, w: 50, h: 20 }, [], 'landscape');
    expect(far.guides).toEqual([]);
  });

  it('resizes from any handle, keeps squares square and respects the minimum', () => {
    const r = { x: 100, y: 100, w: 100, h: 100 };
    expect(resizeRect(r, 'se', 20, 10, 8, false, 'landscape')).toMatchObject({ w: 120, h: 110 });
    expect(resizeRect(r, 'nw', 20, 20, 8, false, 'landscape')).toMatchObject({
      x: 120,
      y: 120,
      w: 80,
      h: 80,
    });
    const sq = resizeRect(r, 'e', 40, 0, 64, true, 'landscape');
    expect(sq.w).toBe(sq.h);
    expect(resizeRect(r, 'e', -500, 0, 64, true, 'landscape').w).toBe(64);
  });

  it('keeps every element on the page when the orientation changes', () => {
    const d = changeOrientation(starter(), 'portrait');
    expect(d.orientation).toBe('portrait');
    for (const e of d.elements) {
      expect(e.x).toBeGreaterThanOrEqual(0);
      expect(e.x + e.w).toBeLessThanOrEqual(595.1);
      expect(e.y + e.h).toBeLessThanOrEqual(842.1);
      if (e.type === 'qr') expect(e.w).toBeGreaterThanOrEqual(64);
    }
  });

  it('aligns to the page', () => {
    expect(alignToPage({ x: 5, y: 5, w: 100, h: 40 }, 'center', 'landscape').x).toBe(371);
    expect(alignToPage({ x: 5, y: 5, w: 100, h: 40 }, 'bottom', 'landscape').y).toBe(555);
  });
});

describe('history', () => {
  it('undoes and redoes, merges keyed edits, and drops redo after a new edit', () => {
    const a = starter();
    const b = { ...a, background: '#111111' };
    const c = { ...a, background: '#222222' };
    let h = initHistory(a);
    h = push(h, b, 'bg');
    h = push(h, c, 'bg'); // same key: one undo step
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present).toBe(a);
    h = redo(h);
    expect(h.present).toBe(c);
    h = undo(h);
    h = push(h, b);
    expect(h.future).toHaveLength(0);
  });
});

function renderEditor(over: { layout?: string; design?: unknown } = {}) {
  const patches: unknown[] = [];
  const t = {
    id: 't1',
    institutionId: 'i1',
    name: 'My design',
    layout: over.layout ?? 'CUSTOM',
    config: { primaryColor: '#0f1b3d', accentColor: '#0d9488', signatories: [] },
    design: over.design ?? starter(),
    version: 3,
    isDefault: false,
    isSystem: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  server.use(
    http.get(API('/api/auth/me'), () =>
      HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, { status: 401 }),
    ),
    http.get(API('/api/templates/t1'), () => HttpResponse.json(t)),
    http.patch(API('/api/templates/t1'), async ({ request }) => {
      patches.push(await request.json());
      return HttpResponse.json({ ...t, version: 4 });
    }),
  );
  return {
    ...renderApp('/templates/t1/design', <DesignerPage />, '/templates/:id/design'),
    patches,
  };
}

describe('designer page', () => {
  it('shows the design with clearly labelled sample data and a version', async () => {
    renderEditor();
    expect(await screen.findByDisplayValue('My design')).toBeInTheDocument();
    expect(screen.getByText(/Version 3/)).toBeInTheDocument();
    expect(screen.getByText(/Sample data: fake names and dates/)).toBeInTheDocument();
    expect(within(screen.getByTestId('design-page')).getByText('Alex Sample')).toBeInTheDocument();
    await userToggleSample();
    expect(screen.getByText(/Showing field markers/)).toBeInTheDocument();
    expect(
      within(screen.getByTestId('design-page')).getByText('{{recipientName}}'),
    ).toBeInTheDocument();
  });

  it('adds elements, edits text, undoes and redoes, then saves the whole design', async () => {
    const { user, patches } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.click(screen.getByRole('button', { name: /^Text$/ }));
    expect(screen.getByLabelText('Text')).toHaveValue('New text');
    await user.clear(screen.getByLabelText('Text'));
    await user.type(screen.getByLabelText('Text'), 'Hello');
    expect(within(screen.getByTestId('design-page')).getByText('Hello')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(within(screen.getByTestId('design-page')).queryByText('Hello')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    expect(within(screen.getByTestId('design-page')).getByText('Hello')).toBeInTheDocument();
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Save design/ }));
    await waitFor(() => expect(patches).toHaveLength(1));
    const sent = patches[0] as { name: string; design: CertificateDesign };
    expect(sent.name).toBe('My design');
    expect(sent.design.elements.some((e) => e.type === 'text' && e.text === 'Hello')).toBe(true);
    expect(await screen.findByText(/Version 4/)).toBeInTheDocument();
  });

  it('moves the selected element with the keyboard, in steps of 1 and 10', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    const qr = within(screen.getByTestId('design-page')).getByRole('button', {
      name: 'Verification QR code',
    });
    await user.click(qr);
    const x = () => Number((screen.getByLabelText('X') as HTMLInputElement).value);
    const x0 = x();
    await user.keyboard('{ArrowRight}');
    expect(x()).toBe(x0 + 1);
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(x()).toBe(x0 - 9);
  });

  it('blocks saving while the QR code or certificate ID is missing, and says why', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.click(screen.getByRole('button', { name: 'Delete Verification QR code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/verification QR code/);
    expect(screen.getByRole('button', { name: /Save design/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('locks, duplicates and reorders layers', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    const layers = screen.getByRole('list', { name: 'Layers' });
    const before = within(layers).getAllByRole('listitem').length;
    await user.click(
      within(layers).getByRole('button', { name: 'Duplicate Verification QR code' }),
    );
    expect(within(layers).getAllByRole('listitem')).toHaveLength(before + 1);
    await user.click(
      within(layers).getAllByRole('button', { name: /^Lock Verification QR code/ })[0]!,
    );
    expect(
      within(layers).getAllByRole('button', { name: /^Unlock Verification QR code/ }),
    ).toHaveLength(1);
    // the locked duplicate is on top; sending it backward moves it to second place
    const items = () => within(layers).getAllByRole('listitem');
    expect(within(items()[0]!).getByRole('button', { name: /^Unlock/ })).toBeInTheDocument();
    await user.click(within(items()[0]!).getByRole('button', { name: /^Send .* backward/ }));
    expect(within(items()[1]!).getByRole('button', { name: /^Unlock/ })).toBeInTheDocument();
  });

  it('switches between landscape and portrait', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.click(screen.getByRole('button', { name: 'Portrait' }));
    expect(screen.getByRole('button', { name: 'Portrait' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('design-page')).toHaveStyle({ width: '595px', height: '842px' });
  });

  it('refuses to open a built-in layout in the designer', async () => {
    renderEditor({ layout: 'CLASSIC', design: null });
    expect(await screen.findByText(/Only custom designs can be edited here/)).toBeInTheDocument();
  });
});

async function userToggleSample() {
  fireEvent.click(screen.getByRole('checkbox', { name: /Show sample data/ }));
}

describe('inline text editing', () => {
  const page = () => within(screen.getByTestId('design-page'));
  const editor = () => screen.getByTestId('inline-editor') as HTMLTextAreaElement;

  async function addText(user: ReturnType<typeof renderEditor>['user']) {
    await screen.findByDisplayValue('My design');
    await user.click(screen.getByRole('button', { name: /^Text$/ }));
    return page().getByRole('button', { name: 'Text: New text' });
  }

  it('double-click edits in place with the element’s own typography and position', async () => {
    const { user } = renderEditor();
    const el = await addText(user);
    await user.dblClick(el);
    const t = editor();
    expect(t).toHaveValue('New text');
    // the box sits exactly over the element; the text inside keeps its typography
    expect(t.parentElement).toHaveStyle({
      left: '100px',
      top: '100px',
      width: '300px',
      height: '40px',
    });
    expect(t).toHaveStyle({ fontSize: '18px', textAlign: 'left' });
    // the editor sits inside the scaled page, so canvas zoom is respected
    expect(screen.getByTestId('design-page')).toContainElement(t);
    // typing replaces the (selected) text; the Properties panel follows live
    await user.keyboard('Hello{Enter}world');
    expect(t).toHaveValue('Hello\nworld');
    expect(screen.getByLabelText('Text', { selector: 'textarea:not([data-testid])' })).toHaveValue(
      'Hello\nworld',
    );
  });

  it('clicking outside commits as one undo step; Escape cancels', async () => {
    const { user } = renderEditor();
    const el = await addText(user);
    await user.dblClick(el);
    await user.keyboard('Committed');
    await user.click(screen.getByLabelText('Template name'));
    expect(screen.queryByTestId('inline-editor')).not.toBeInTheDocument();
    expect(page().getByText('Committed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(page().getByText('New text')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    expect(page().getByText('Committed')).toBeInTheDocument();

    await user.dblClick(page().getByRole('button', { name: 'Text: Committed' }));
    await user.keyboard('Discard me{Escape}');
    expect(screen.queryByTestId('inline-editor')).not.toBeInTheDocument();
    expect(page().getByText('Committed')).toBeInTheDocument();
    expect(page().queryByText('Discard me')).not.toBeInTheDocument();
  });

  it('turns dragging, resizing and shortcuts off while typing', async () => {
    const { user } = renderEditor();
    const el = await addText(user);
    await user.dblClick(el);
    expect(document.querySelectorAll('[data-handle]')).toHaveLength(0);
    expect(screen.queryByTestId('edit-text-pill')).not.toBeInTheDocument();
    await user.keyboard('{Delete}{ArrowRight}{Control>}z{/Control}{Control>}d{/Control}');
    expect(editor()).toBeInTheDocument();
    expect(page().getByRole('button', { name: 'Text: New text' })).toBeInTheDocument(); // not deleted
    expect(Number((screen.getByLabelText('X') as HTMLInputElement).value)).toBe(100); // not nudged
    // the add-text step is still in the history: Ctrl+Z inside the field did not undo it
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    await user.keyboard('{Escape}');
    expect(document.querySelectorAll('[data-handle]').length).toBeGreaterThan(0);
  });

  it('edits the sample value of a dynamic field and keeps its binding', async () => {
    const { user, patches } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.dblClick(page().getByRole('button', { name: 'Text: {{recipientName}}' }));
    const t = editor();
    expect(t).toHaveAccessibleName('Sample value for Recipient name');
    expect(t).toHaveValue('Alex Sample');
    await user.keyboard('Jordan Rivers');
    expect(page().getAllByText('Jordan Rivers').length).toBeGreaterThan(0); // updates the page live
    await user.click(screen.getByLabelText('Template name'));
    expect(page().getByText('Jordan Rivers')).toBeInTheDocument();
    // the field is still bound
    await user.click(screen.getByRole('checkbox', { name: /Show sample data/ }));
    expect(page().getByText('{{recipientName}}')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Save design/ }));
    await waitFor(() => expect(patches).toHaveLength(1));
    const sent = patches[0] as { design: CertificateDesign };
    expect(sent.design.samples.recipientName).toBe('Jordan Rivers');
    expect(
      sent.design.elements.some((e) => e.type === 'text' && e.text === '{{recipientName}}'),
    ).toBe(true);
  });

  it('edits the template text itself when a field is mixed with other words, with a notice if one is dropped', async () => {
    const academic = STARTER_TEMPLATES.find((s) => s.key === 'academic-classic')!.build();
    const { user } = renderEditor({ design: academic });
    await screen.findByDisplayValue('My design');
    await user.dblClick(page().getByRole('button', { name: /^Text: Conferred on/ }));
    expect(editor()).toHaveValue('Conferred on {{issueDate}}'); // raw markers
    await user.keyboard('Conferred');
    await user.click(screen.getByLabelText('Template name'));
    expect(screen.getByRole('status')).toHaveTextContent(/no longer uses: Issue date/);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(page().getByText(/Conferred on 1 January 2026/)).toBeInTheDocument();
  });

  it('shows per-field sample values in Properties, and sample edits there reach the page', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.click(page().getByRole('button', { name: 'Text: {{title}}' }));
    const input = screen.getByLabelText('Sample Certificate title');
    await user.clear(input);
    await user.type(input, 'Quantum Basics');
    expect(page().getByText('Quantum Basics')).toBeInTheDocument();
    expect(screen.getByLabelText('Layer name')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name', { exact: true })).not.toBeInTheDocument();
  });

  it('converts a field to static text only after a warning, and never the certificate ID', async () => {
    const { user } = renderEditor();
    await screen.findByDisplayValue('My design');
    await user.click(page().getByRole('button', { name: 'Text: {{recipientName}}' }));
    await user.click(screen.getByRole('button', { name: /Convert to static text…/ }));
    expect(
      await screen.findByText(/will no longer be filled in automatically/),
    ).toBeInTheDocument();
    // cancelling changes nothing
    await user.click(screen.getByRole('button', { name: /Cancel/ }));
    expect(page().getByRole('button', { name: 'Text: {{recipientName}}' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Convert to static text…/ }));
    await user.click(screen.getByRole('button', { name: 'Convert to static text' }));
    expect(await page().findByRole('button', { name: 'Text: Alex Sample' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Converted to static text/);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(page().getByRole('button', { name: 'Text: {{recipientName}}' })).toBeInTheDocument();

    await user.click(page().getByRole('button', { name: /^Text: Certificate ID/ }));
    expect(screen.getByRole('button', { name: /Convert to static text…/ })).toBeDisabled();
    expect(screen.getByLabelText('Sample Certificate ID')).toBeDisabled();
  });

  it('offers a touch-friendly Edit text button and Enter on a focused element', async () => {
    const { user } = renderEditor();
    const el = await addText(user);
    await user.click(screen.getByTestId('edit-text-pill'));
    expect(editor()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    el.focus();
    await user.keyboard('{Enter}');
    expect(editor()).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Edit text on canvas' }));
    expect(editor()).toBeInTheDocument();
  });

  it('keeps unprintable characters and angle brackets out of pasted or typed text', async () => {
    const { user } = renderEditor();
    const el = await addText(user);
    await user.dblClick(el);
    await user.keyboard('a<b>c');
    expect(editor()).toHaveValue('abc');
    await user.paste('x<script>y');
    expect(editor()).toHaveValue('abcxscripty');
  });
});
