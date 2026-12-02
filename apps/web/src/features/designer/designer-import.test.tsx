import { STARTER_TEMPLATES } from '@certichain/shared';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import type * as ImportModule from './importBackground';
import { ImportError, detectOrientation, prepareImport, sniffKind } from './importBackground';
import { NewDesignDialog } from './NewDesignDialog';

vi.mock('./importBackground', async (orig) => ({
  ...(await orig<typeof ImportModule>()),
  prepareImport: vi.fn(),
}));
const mockedPrepare = vi.mocked(prepareImport);

const ASSET = '11111111-1111-4111-8111-111111111111';
const render = () => {
  const calls: { path: string; body: unknown }[] = [];
  server.use(
    http.get(API('/api/auth/me'), () =>
      HttpResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'x' } }, { status: 401 }),
    ),
    http.post(API('/api/templates/from-starter'), async ({ request }) => {
      const body = await request.json();
      calls.push({ path: 'from-starter', body });
      return HttpResponse.json({ id: 'new-1' }, { status: 201 });
    }),
    http.post(API('/api/templates/assets'), ({ request }) => {
      calls.push({ path: new URL(request.url).search, body: null });
      return HttpResponse.json(
        { id: ASSET, width: 3000, height: 2000, kind: 'BACKGROUND' },
        { status: 201 },
      );
    }),
    http.post(API('/api/templates/import-background'), async ({ request }) => {
      const body = await request.json();
      calls.push({ path: 'import', body });
      return HttpResponse.json({ id: 'imp-1' }, { status: 201 });
    }),
  );
  const utils = renderApp(
    '/templates',
    <NewDesignDialog open onOpenChange={() => undefined} />,
    '/templates',
  );
  return { ...utils, calls };
};

beforeEach(() => {
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:preview', revokeObjectURL: vi.fn() }),
  );
});

describe('new design dialog', () => {
  it('offers the three entry points', async () => {
    render();
    for (const name of [/Choose a template/, /Upload your design/, /Start from scratch/]) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('shows seven starters with live thumbnails, filters by category, and opens the designer', async () => {
    const { user, calls, router } = render();
    await user.click(await screen.findByRole('button', { name: /Choose a template/ }));
    expect(screen.getAllByRole('button', { name: /^Use “/ })).toHaveLength(7);
    // every card renders the real design (decorative for screen readers: the card has a text name)
    expect(
      document.querySelectorAll('[role="img"][aria-label="Certificate preview"]'),
    ).toHaveLength(7);
    await user.click(screen.getByRole('button', { name: 'Premium' }));
    expect(screen.getAllByRole('button', { name: /^Use “/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Use “Royal Premium”' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'from-starter', body: { key: 'royal-premium' } }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/templates/new-1/design'));
    expect(STARTER_TEMPLATES.map((s) => s.name)).toEqual(
      expect.arrayContaining(['Royal Premium', 'Tech Professional', 'Academic Classic']),
    );
  });

  it('starts from a blank landscape or portrait page', async () => {
    const { user, calls } = render();
    await user.click(await screen.findByRole('button', { name: /Start from scratch/ }));
    await user.click(screen.getByRole('button', { name: 'Blank portrait page' }));
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'from-starter', body: { key: 'blank-portrait' } }),
    );
  });

  async function openUpload(user: ReturnType<typeof render>['user']) {
    await user.click(await screen.findByRole('button', { name: /Upload your design/ }));
    return screen.getByLabelText('Design file');
  }

  it('explains flattening, detects the orientation and creates the template', async () => {
    mockedPrepare.mockResolvedValue({
      blob: new Blob(['x'], { type: 'image/png' }),
      width: 3000,
      height: 2000,
      source: 'pdf',
      fileName: 'My Certificate.pdf',
    });
    const { user, calls, router } = render();
    const input = await openUpload(user);
    expect(screen.getByRole('note')).toHaveTextContent(/cannot be edited individually/);
    await user.upload(
      input,
      new File(['%PDF-1.7'], 'My Certificate.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByTestId('detected')).toHaveTextContent(
      /Landscape detected · 3000 × 2000 px · converted from PDF/,
    );
    expect(screen.getByLabelText('Template name')).toHaveValue('My Certificate');
    await user.click(screen.getByRole('radio', { name: /Stretch/ }));
    await user.click(screen.getByRole('button', { name: 'Create template' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/templates/imp-1/design'));
    expect(calls[0]!.path).toBe('?kind=background');
    expect(calls[1]).toEqual({
      path: 'import',
      body: { assetId: ASSET, name: 'My Certificate', fit: 'fill' },
    });
  });

  it('detects a portrait image and reports unusable files plainly', async () => {
    mockedPrepare.mockResolvedValueOnce({
      blob: new Blob(['x'], { type: 'image/jpeg' }),
      width: 2000,
      height: 3000,
      source: 'jpeg',
      fileName: 'p.jpg',
    });
    const { user } = render();
    const input = await openUpload(user);
    await user.upload(input, new File(['x'], 'p.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByTestId('detected')).toHaveTextContent(/Portrait detected/);

    mockedPrepare.mockRejectedValueOnce(
      new ImportError('Only single-page PDFs can be imported. This one has 3 pages.'),
    );
    await user.upload(input, new File(['x'], 'many.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/single-page PDFs/);
    expect(screen.queryByTestId('detected')).not.toBeInTheDocument();
  });
});

describe('import helpers', () => {
  it('identifies files by their first bytes, never by name', () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(sniffKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(
      'png',
    );
    expect(sniffKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))).toBe('jpeg');
    expect(sniffKind(bytes('%PDF-1.7\n'))).toBe('pdf');
    expect(sniffKind(bytes('\n\n%PDF-1.4'))).toBe('pdf');
    expect(sniffKind(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffKind(bytes('<html><script>1</script></html>'))).toBeNull();
    expect(detectOrientation(3000, 2000)).toBe('landscape');
    expect(detectOrientation(2000, 3000)).toBe('portrait');
    expect(detectOrientation(1000, 1000)).toBe('landscape');
  });
});

describe('prepareImport guards', () => {
  it('refuses empty, oversized and unrecognised files before anything is read', async () => {
    const real = await vi.importActual<typeof ImportModule>('./importBackground');
    await expect(real.prepareImport(new File([], 'a.png'))).rejects.toThrow(/empty/);
    await expect(
      real.prepareImport(new File([new Uint8Array(16 * 1024 * 1024)], 'a.png')),
    ).rejects.toThrow(/too large/);
    await expect(
      real.prepareImport(new File(['<svg></svg>'], 'a.png', { type: 'image/png' })),
    ).rejects.toThrow(/PNG, JPEG or single-page PDF/);
    await expect(
      real.prepareImport(new File(['MZ binary'], 'a.pdf', { type: 'application/pdf' })),
    ).rejects.toThrow(/PNG, JPEG or single-page PDF/);
  });
});

describe('dialog rendering', () => {
  it('lists every starter name', async () => {
    const { user } = render();
    await user.click(await screen.findByRole('button', { name: /Choose a template/ }));
    const names = STARTER_TEMPLATES.map((s) => s.name);
    for (const n of names) expect(screen.getByRole('heading', { name: n })).toBeInTheDocument();
    expect(
      within(document.body).getByRole('group', { name: 'Template categories' }),
    ).toBeInTheDocument();
  });
});
