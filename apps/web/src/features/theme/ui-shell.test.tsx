import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { FileDropzone } from '@/components/ui/file-dropzone';
import { PasswordInput } from '@/components/ui/password-input';
import { renderApp } from '@/test/render';
import { API, meFixture, mockMe, server } from '@/test/server';

const empty = { data: [], page: 1, pageSize: 1, total: 0 };
const quiet = () =>
  server.use(
    http.get(API('/api/certificates'), () => HttpResponse.json(empty)),
    http.get(API('/api/recipients'), () => HttpResponse.json(empty)),
    http.get(API('/api/audit-logs'), () => HttpResponse.json(empty)),
    http.get(API('/api/analytics'), () =>
      HttpResponse.json({ totals: { total: 0 }, verification: { total: 0, daily: [] } }),
    ),
    http.get(API('/api/health'), () =>
      HttpResponse.json({ status: 'ok', blockchain: { enabled: false } }),
    ),
  );

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});

describe('theme', () => {
  it('toggles dark mode, persists the choice and sets the class on <html>', async () => {
    mockMe(meFixture());
    quiet();
    const { user } = renderApp('/dashboard');
    const toggle = await screen.findByRole('switch', { name: 'Dark mode' }, { timeout: 5000 });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('certichain-theme')).toBe('dark');
    await user.click(toggle);
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.getItem('certichain-theme')).toBe('light');
  }, 30_000);

  it('starts from the saved preference', async () => {
    localStorage.setItem('certichain-theme', 'dark');
    mockMe(null);
    renderApp('/verify');
    expect(
      await screen.findByRole('switch', { name: 'Dark mode' }, { timeout: 5000 }),
    ).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement).toHaveClass('dark');
  }, 30_000);
});

describe('role-aware navigation', () => {
  it('shows only what an issuer may open, grouped, and uses the approved logo', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    quiet();
    renderApp('/dashboard');
    const nav = (await screen.findAllByRole('navigation', { name: 'Main' }, { timeout: 5000 }))[0]!;
    for (const name of [
      'Dashboard',
      'Analytics',
      'Certificates',
      'Issue certificate',
      'Bulk issuance',
      'Templates and designer',
      'Skill badges',
      'Recipients',
      'Verify a certificate',
      'Employer verification',
      'Blockchain Lab',
      'Settings',
    ]) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    for (const name of ['Team', 'Activity log', 'Institutions', 'Institution wallets']) {
      expect(within(nav).queryByRole('link', { name })).not.toBeInTheDocument();
    }
    const logo = screen.getAllByAltText('CertiChain')[0]!;
    expect(logo.getAttribute('src')).toMatch(/^\/brand\/logo-(light|icon-light)\.png$/);
  }, 30_000);

  it('gives platform admins the administration group and no institution tools', async () => {
    mockMe(meFixture({ role: 'PLATFORM_ADMIN', institutionId: null }, null));
    server.use(http.get(API('/api/admin/institutions'), () => HttpResponse.json(empty)));
    renderApp('/admin/institutions');
    const nav = (await screen.findAllByRole('navigation', { name: 'Main' }, { timeout: 5000 }))[0]!;
    expect(within(nav).getByRole('link', { name: 'Institution wallets' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Issue certificate' })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Skill badges' })).not.toBeInTheDocument();
  }, 30_000);

  it('collapses the sidebar and remembers it', async () => {
    mockMe(meFixture());
    quiet();
    const { user } = renderApp('/dashboard');
    await user.click(
      await screen.findByRole('button', { name: 'Collapse sidebar' }, { timeout: 5000 }),
    );
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    expect(localStorage.getItem('certichain-sidebar')).toBe('collapsed');
  }, 30_000);
});

describe('command palette', () => {
  it('opens with Ctrl+K, offers only authorised pages and routes a certificate ID to verification', async () => {
    mockMe(meFixture({ role: 'ISSUER' }));
    quiet();
    const { user, router } = renderApp('/dashboard');
    await screen.findAllByRole('navigation', { name: 'Main' }, { timeout: 5000 });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const box = await screen.findByRole('combobox', { name: 'Search pages' });
    await user.type(box, 'team');
    expect(screen.queryByRole('option', { name: /^Team/ })).not.toBeInTheDocument();
    await user.clear(box);
    await user.type(box, 'CC-ABCD-EFGH-JKMN-PQRS');
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/verify/CC-ABCD-EFGH-JKMN-PQRS'),
    );
  }, 30_000);
});

describe('form controls', () => {
  it('password fields can be revealed without losing the value', async () => {
    const { user } = renderApp('/x', <PasswordInput aria-label="Secret" defaultValue="abc" />);
    const field = await screen.findByLabelText('Secret');
    expect(field).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show characters' }));
    expect(field).toHaveAttribute('type', 'text');
    expect(field).toHaveValue('abc');
  });

  it('delivers a dropped file through the real input, lists it and can remove it', async () => {
    function Harness() {
      const [name, setName] = useState('none');
      return (
        <>
          <FileDropzone
            id="f"
            label="Upload thing"
            accept=".csv"
            hint="CSV only"
            onChange={(e) => setName(e.target.files?.[0]?.name ?? 'none')}
            onClear={() => setName('none')}
          />
          <p data-testid="got">{name}</p>
        </>
      );
    }
    const { user } = renderApp('/x', <Harness />);
    const input = await screen.findByLabelText('Upload thing');
    await user.upload(input, new File(['a,b'], 'people.csv', { type: 'text/csv' }));
    expect(screen.getByTestId('got')).toHaveTextContent('people.csv');
    expect(
      within(screen.getByRole('list', { name: 'Selected files' })).getByText('people.csv'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove people.csv' }));
    expect(screen.getByTestId('got')).toHaveTextContent('none');
    expect(screen.queryByRole('list', { name: 'Selected files' })).not.toBeInTheDocument();
  });
});
