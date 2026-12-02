import { STARTER_TEMPLATES, buildImportedDesign, type CertificateDesign } from '@certichain/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { DesignerPage } from './DesignerPage';
import type * as ImportModule from './importBackground';
import { prepareImport } from './importBackground';

vi.mock('./importBackground', async (orig) => ({
  ...(await orig<typeof ImportModule>()),
  prepareImport: vi.fn(),
}));

const ASSET = '11111111-1111-4111-8111-111111111111';
const NEW_ASSET = '22222222-2222-4222-8222-222222222222';
const royal = () => STARTER_TEMPLATES.find((s) => s.key === 'royal-premium')!.build();
const imported = () =>
  buildImportedDesign({ assetId: ASSET, orientation: 'landscape', fit: 'cover' });

function renderEditor(design: CertificateDesign) {
  const patches: { design: CertificateDesign }[] = [];
  const t = {
    id: 't1',
    institutionId: 'i1',
    name: 'Design',
    layout: 'CUSTOM',
    config: { primaryColor: '#0f1b3d', accentColor: '#0d9488', signatories: [] },
    design,
    version: 1,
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
      patches.push((await request.json()) as { design: CertificateDesign });
      return HttpResponse.json({ ...t, version: 2 });
    }),
    http.post(API('/api/templates/assets'), () =>
      HttpResponse.json(
        { id: NEW_ASSET, width: 2000, height: 3000, kind: 'BACKGROUND' },
        { status: 201 },
      ),
    ),
  );
  return {
    ...renderApp('/templates/t1/design', <DesignerPage />, '/templates/:id/design'),
    patches,
  };
}
const page = () => within(screen.getByTestId('design-page'));

beforeEach(() => {
  vi.mocked(prepareImport).mockReset();
});

describe('designer experience', () => {
  it('shows a saved/unsaved indicator and a full-screen mode', async () => {
    const { user } = renderEditor(royal());
    await screen.findByDisplayValue('Design');
    expect(screen.getByText('All changes saved')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Text$/ }));
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    const root = screen.getByTestId('design-page').closest('[data-fullscreen], div.grid')!;
    expect(document.querySelector('[data-fullscreen]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(document.querySelector('[data-fullscreen]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(root).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(document.querySelector('[data-fullscreen]')).toBeNull();
  });

  it('inserts a dynamic field from the toolbar', async () => {
    const { user } = renderEditor(royal());
    await screen.findByDisplayValue('Design');
    const before = page().queryAllByRole('button', { name: 'Text: {{grade}}' }).length;
    await user.selectOptions(screen.getByLabelText('Add a dynamic field'), 'grade');
    expect(page().getAllByRole('button', { name: 'Text: {{grade}}' })).toHaveLength(before + 1);
    expect(screen.getByLabelText('Text')).toHaveValue('{{grade}}');
  });

  it('resets sample values to the defaults', async () => {
    const { user } = renderEditor(royal());
    await screen.findByDisplayValue('Design');
    const reset = screen.getByRole('button', { name: /Reset sample values/ });
    expect(reset).toBeDisabled();
    await user.click(page().getByRole('button', { name: 'Text: {{recipientName}}' }));
    const input = screen.getByLabelText('Sample Recipient name');
    await user.clear(input);
    await user.type(input, 'Jordan Rivers');
    expect(page().getByText('Jordan Rivers')).toBeInTheDocument();
    expect(reset).toBeEnabled();
    await user.click(reset);
    expect(page().getByText('Alex Sample')).toBeInTheDocument();
    expect(reset).toBeDisabled();
  });

  it('flags anything placed in front of the QR code, and keeps saving blocked until it is fixed', async () => {
    const { user } = renderEditor(royal());
    await screen.findByDisplayValue('Design');
    await user.click(screen.getByRole('button', { name: /Shape/ }));
    const qr = royal().elements.find((e) => e.type === 'qr')!;
    for (const [label, value] of [
      ['X', qr.x],
      ['Y', qr.y],
    ] as const) {
      const f = screen.getByLabelText(label);
      await user.clear(f);
      await user.type(f, String(value));
    }
    await user.click(screen.getAllByRole('checkbox', { name: 'None' })[0]!); // give it a fill
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /in front of the verification QR code/,
    );
    expect(screen.getByRole('button', { name: /Save design/ })).toBeDisabled();
  });
});

describe('imported background', () => {
  it('is locked, explained, and offers fit, fill and crop controls', async () => {
    const { user } = renderEditor(imported());
    await screen.findByDisplayValue('Design');
    const layers = screen.getByRole('list', { name: 'Layers' });
    expect(
      within(layers).getByRole('button', { name: 'Unlock Imported background' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(layers).getByRole('button', { name: 'Imported background' }));
    expect(screen.getByRole('note')).toHaveTextContent(/cannot be\s+edited one by one/);
    const fit = screen.getByLabelText('Fit');
    expect(fit).toHaveValue('cover');
    expect(screen.getByLabelText('Crop position horizontal')).toBeInTheDocument();
    await user.selectOptions(fit, 'fill');
    expect(screen.queryByLabelText('Crop position horizontal')).not.toBeInTheDocument();
    await user.selectOptions(fit, 'contain');
    expect(screen.queryByLabelText('Crop position vertical')).not.toBeInTheDocument();
    // unlocking is a deliberate step
    await user.click(within(layers).getByRole('button', { name: 'Unlock Imported background' }));
    expect(
      within(layers).getByRole('button', { name: 'Lock Imported background' }),
    ).toBeInTheDocument();
  });

  it('keeps the certificate ID readable: the backing is required on an imported background', async () => {
    const { user } = renderEditor(imported());
    await screen.findByDisplayValue('Design');
    await user.click(page().getByRole('button', { name: 'Text: Certificate ID: {{code}}' }));
    const backing = screen.getByRole('checkbox', { name: /Readable backing/ });
    expect(backing).toBeChecked();
    await user.click(backing);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Readable backing/);
    expect(screen.getByRole('button', { name: /Save design/ })).toBeDisabled();
    await user.click(backing);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('replaces the background (and follows its orientation) while keeping every overlay', async () => {
    vi.mocked(prepareImport).mockResolvedValue({
      blob: new Blob(['x'], { type: 'image/png' }),
      width: 2000,
      height: 3000,
      source: 'png',
      fileName: 'new.png',
    });
    const { user, patches } = renderEditor(imported());
    await screen.findByDisplayValue('Design');
    await user.click(
      within(screen.getByRole('list', { name: 'Layers' })).getByRole('button', {
        name: 'Imported background',
      }),
    );
    await user.click(screen.getByRole('button', { name: /Replace background/ }));
    await user.upload(
      screen.getByLabelText('Replace background file'),
      new File(['x'], 'new.png', { type: 'image/png' }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('design-page')).toHaveStyle({ width: '595px', height: '842px' }),
    );
    await user.click(screen.getByRole('button', { name: /Save design/ }));
    await waitFor(() => expect(patches).toHaveLength(1));
    const d = patches[0]!.design;
    expect(d.orientation).toBe('portrait');
    const bg = d.elements.find((e) => e.type === 'image' && e.background)!;
    expect(bg).toMatchObject({
      locked: true,
      x: 0,
      y: 0,
      w: 595,
      h: 842,
      source: { kind: 'asset', assetId: NEW_ASSET },
    });
    expect(d.elements.some((e) => e.type === 'text' && e.text === '{{recipientName}}')).toBe(true);
    expect(d.elements.some((e) => e.type === 'qr')).toBe(true);
  });
});

describe('older designs', () => {
  it('open even if they break today’s rules, list the problem and block saving', async () => {
    const d = royal();
    const qr = d.elements.find((e) => e.type === 'qr')!;
    const legacy = {
      ...d,
      elements: [
        ...d.elements,
        {
          id: 'late-1',
          type: 'shape',
          shape: 'rect',
          x: qr.x,
          y: qr.y,
          w: 30,
          h: 30,
          fill: '#eeeeee',
          locked: false,
        },
      ],
    } as unknown as CertificateDesign;
    renderEditor(legacy);
    expect(await screen.findByDisplayValue('Design')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /in front of the verification QR code/,
    );
  });
});
