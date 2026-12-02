import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  linkedinAddToProfileUrl,
  linkedinShareUrl,
  linkProblem,
  sharePolicy,
  shareText,
  whatsappUrl,
  type Shareable,
} from './lib';

vi.mock('./card', () => ({
  qrDataUrl: vi.fn(async () => 'data:image/png;base64,AAAA'),
  qrBlob: vi.fn(async () => new Blob(['qr'], { type: 'image/png' })),
  renderAchievementCard: vi.fn(async () => new Blob(['card'], { type: 'image/png' })),
  saveBlob: vi.fn(),
}));
import { SharePanel } from './SharePanel';

const cert = (over: Partial<Shareable> = {}): Shareable => ({
  code: 'CC-ABCD-EFGH-JKMN-PQRS',
  title: 'Applied Cryptography',
  institutionName: 'Alpha University',
  issueDate: '2026-06-30',
  expiryDate: null,
  state: 'active',
  demo: false,
  institutionVerified: true,
  verifyUrl: 'https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS',
  recipientName: 'Stella Student',
  grade: 'Distinction',
  ...over,
});
const opts = { includeName: false, includeGrade: false, voice: 'student' as const };

describe('sharing helpers', () => {
  it('promotes only active, non-demo certificates', () => {
    const ok = { demo: false, institutionVerified: true };
    expect(sharePolicy({ ...ok, state: 'active' }).promote).toBe(true);
    // An issuer that is not positively verified never unlocks promotion
    const unverified = sharePolicy({ state: 'active', demo: false, institutionVerified: false });
    expect(unverified.promote).toBe(false);
    expect(unverified.notice).toMatch(/not currently confirmed/);
    for (const state of ['revoked', 'expired', 'pending'] as const) {
      const p = sharePolicy({ ...ok, state });
      expect(p.promote, state).toBe(false);
      expect(p.notice).toBeTruthy();
    }
    expect(sharePolicy({ ...ok, state: 'active', demo: true }).notice).toMatch(/Demo record/);
    // Demo wins over an "active" status
    expect(sharePolicy({ ...ok, state: 'active', demo: true }).promote).toBe(false);
  });

  it('warns about links nobody else can open', () => {
    expect(linkProblem('https://verify.example.org/verify/X')).toBeNull();
    for (const bad of [
      'http://localhost:5173/verify/X',
      'https://127.0.0.1/verify/X',
      'https://192.168.1.4/verify/X',
      'https://10.0.0.8/verify/X',
      'https://app.localhost/verify/X',
    ]) {
      expect(linkProblem(bad), bad).toMatch(/local address/);
    }
    expect(linkProblem('http://verify.example.org/verify/X')).toMatch(/not HTTPS/);
    expect(linkProblem('nonsense')).toMatch(/not a valid/);
  });

  it('leaves personal details out of the text unless opted in', () => {
    const base = shareText(cert(), opts);
    expect(base).toContain('Applied Cryptography');
    expect(base).toContain('https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS');
    expect(base).not.toMatch(/Stella|Distinction/);
    const full = shareText(cert(), { ...opts, includeName: true, includeGrade: true });
    expect(full).toMatch(/Stella Student/);
    expect(full).toMatch(/Distinction/);
    expect(shareText(cert(), { ...opts, voice: 'institution' })).toMatch(/was issued by Alpha/);
  });

  it('builds the LinkedIn and WhatsApp URLs from the canonical link', () => {
    const add = new URL(linkedinAddToProfileUrl(cert({ expiryDate: '2028-01-15' })));
    expect(add.origin + add.pathname).toBe('https://www.linkedin.com/profile/add');
    expect(Object.fromEntries(add.searchParams)).toMatchObject({
      startTask: 'CERTIFICATION_NAME',
      name: 'Applied Cryptography',
      organizationName: 'Alpha University',
      issueYear: '2026',
      issueMonth: '6',
      expirationYear: '2028',
      expirationMonth: '1',
      certUrl: 'https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS',
      certId: 'CC-ABCD-EFGH-JKMN-PQRS',
    });
    expect(new URL(linkedinShareUrl('https://a.b/c?d=1&e=2')).searchParams.get('url')).toBe(
      'https://a.b/c?d=1&e=2',
    );
    const wa = new URL(whatsappUrl('Hello & welcome https://x.y'));
    expect(wa.origin).toBe('https://wa.me');
    expect(wa.searchParams.get('text')).toBe('Hello & welcome https://x.y');
    // No personal data in the add-to-profile link
    expect(linkedinAddToProfileUrl(cert())).not.toMatch(/Stella|Distinction/);
  });
});

function renderPanel(c: Shareable, voice: 'student' | 'institution' = 'student') {
  return render(
    <TooltipProvider>
      <SharePanel cert={c} voice={voice} />
    </TooltipProvider>,
  );
}

describe('share panel', () => {
  beforeEach(() => {
    vi.stubGlobal('open', vi.fn());
  });

  it('asks for consent first: nothing optional is included until ticked, and the preview shows it', async () => {
    const user = userEvent.setup();
    renderPanel(cert());
    const text = screen.getByLabelText(/Preview/) as HTMLTextAreaElement;
    expect(text.value).not.toMatch(/Stella|Distinction/);
    const name = screen.getByRole('checkbox', { name: /Include the recipient name/ });
    const grade = screen.getByRole('checkbox', { name: /Include the grade/ });
    expect(name).not.toBeChecked();
    expect(grade).not.toBeChecked();
    await user.click(name);
    expect(text.value).toMatch(/Stella Student/);
    await user.click(name);
    expect(text.value).not.toMatch(/Stella/);
    await user.clear(text);
    await user.type(text, 'My own words');
    expect(text.value).toBe('My own words');
  });

  it('offers every share action for an active certificate and opens LinkedIn only on click', async () => {
    const user = userEvent.setup();
    renderPanel(cert());
    expect(window.open).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /Add to LinkedIn profile/ }));
    expect(vi.mocked(window.open).mock.calls[0]![0]).toContain('linkedin.com/profile/add');
    await user.click(screen.getByRole('button', { name: /Share on WhatsApp/ }));
    expect(String(vi.mocked(window.open).mock.calls[1]![0])).toContain('wa.me');
    expect(screen.getByRole('button', { name: /Download card/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download QR code/ })).toBeInTheDocument();
    expect(screen.getByText(/not the certificate/)).toBeInTheDocument();
  });

  it('copies the verification link, and falls back to copying when native sharing is missing', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    renderPanel(cert());
    await user.click(screen.getByRole('button', { name: /Copy verification link/ }));
    expect(write).toHaveBeenCalledWith('https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS');
    expect('share' in navigator).toBe(false);
    await user.click(screen.getByRole('button', { name: /Share…/ }));
    expect(write).toHaveBeenCalledTimes(2);
    const share = vi.fn(async () => undefined);
    Object.assign(navigator, { share });
    await user.click(screen.getByRole('button', { name: /Share…/ }));
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://verify.example.org/verify/CC-ABCD-EFGH-JKMN-PQRS' }),
    );
    Reflect.deleteProperty(navigator, 'share');
  });

  it.each([
    ['a Demo record', { demo: true }, /Demo record/],
    ['an unverified institution', { institutionVerified: false }, /not currently confirmed/],
    ['a revoked certificate', { state: 'revoked' as const }, /revoked/],
    ['an expired certificate', { state: 'expired' as const }, /expired/],
    ['a pending certificate', { state: 'pending' as const }, /still being registered/],
  ])(
    'never promotes %s: actions stay visible but locked; link and QR code work',
    async (_n, over, notice) => {
      const user = userEvent.setup();
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
      renderPanel(cert(over));
      expect(screen.getByRole('alert')).toHaveTextContent(notice);
      // Every implemented social action is shown, disabled, with its reason available
      for (const name of [
        /Add to LinkedIn profile/,
        /Share on LinkedIn/,
        /Share on WhatsApp/,
        /Share…/,
      ]) {
        const button = screen.getByRole('button', { name });
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription(/Not available|Available once/);
        await user.click(button);
      }
      expect(openSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
      expect(screen.queryByRole('button', { name: /Download card/ })).not.toBeInTheDocument();
      // no achievement preview and no personal-information consent controls either
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Preview/)).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /Achievement card/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/Stella|Distinction/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Copy verification link/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Download QR code/ })).toBeInTheDocument();
    },
  );

  it('warns when the link is local and cannot be opened by anyone else', () => {
    renderPanel(cert({ verifyUrl: 'http://localhost:5173/verify/CC-ABCD-EFGH-JKMN-PQRS' }));
    const alerts = screen.getAllByRole('alert');
    expect(within(alerts[0]!).getByText(/local address/)).toBeInTheDocument();
  });

  it('reminds an institution to share personal details only with consent', async () => {
    const user = userEvent.setup();
    renderPanel(cert(), 'institution');
    await user.click(screen.getByRole('checkbox', { name: /Include the recipient name/ }));
    expect(
      screen.getByText(/only share personal details with the recipient’s consent/i),
    ).toBeInTheDocument();
  });
});
