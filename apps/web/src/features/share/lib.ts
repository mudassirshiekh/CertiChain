/**
 * Sharing helpers. Everything is built locally from the certificate's own canonical verification link
 * (from the API, i.e. APP_URL): no OAuth, no third-party API, nothing is posted automatically.
 */
export type ShareState = 'active' | 'revoked' | 'expired' | 'pending';

export interface Shareable {
  code: string;
  title: string;
  institutionName: string;
  /** YYYY-MM-DD */
  issueDate: string;
  expiryDate: string | null;
  state: ShareState;
  demo: boolean;
  /** Name of the test network the certificate is anchored on, if it is on one. */
  testNetwork?: string | null;
  /** True only when the issuer is positively known to be approved, not suspended and not a sandbox. */
  institutionVerified: boolean;
  /** The canonical public verification link, as built by the server from APP_URL. */
  verifyUrl: string;
  /** Optional personal information: only used when the sharer has opted in. */
  recipientName?: string | null;
  grade?: string | null;
}

export interface ShareOptions {
  includeName: boolean;
  includeGrade: boolean;
  voice: 'student' | 'institution';
}

type Eligibility = Pick<Shareable, 'state' | 'demo' | 'institutionVerified'>;

const UNVERIFIED_NOTICE =
  'The issuing institution is not currently confirmed as verified, so this certificate cannot be promoted as an achievement. You can still copy its verification link or QR code.';

/**
 * Only an active, non-demo certificate of a verified institution may be promoted as an achievement. Anything else can still
 * be linked to (the verification page tells the truth) but is never presented as a valid credential.
 */
export function sharePolicy(s: Eligibility): {
  promote: boolean;
  notice: string | null;
} {
  if (s.demo) {
    return {
      promote: false,
      notice:
        'This is a Demo record: test data from an unverified sandbox institution, not a real credential. It cannot be promoted as an achievement; you can only copy its verification link or QR code.',
    };
  }
  if (s.state === 'revoked') {
    return {
      promote: false,
      notice:
        'This certificate was revoked and is no longer valid, so it cannot be promoted as an achievement.',
    };
  }
  if (s.state === 'expired') {
    return {
      promote: false,
      notice:
        'This certificate has expired, so it cannot be promoted as a current achievement. The verification link still shows its true status.',
    };
  }
  if (s.state === 'pending') {
    return {
      promote: false,
      notice:
        'This certificate is still being registered on the blockchain. Sharing opens once it is confirmed.',
    };
  }
  if (s.institutionVerified !== true) return { promote: false, notice: UNVERIFIED_NOTICE };
  return { promote: true, notice: null };
}

/** Short tooltip text for a disabled achievement action, or null when the certificate is eligible. */
export function lockReason(s: Eligibility): string | null {
  if (s.demo)
    return 'Not available for Demo certificates: test data is never promoted as an achievement.';
  if (s.state === 'revoked') return 'Not available: this certificate was revoked.';
  if (s.state === 'expired') return 'Not available: this certificate has expired.';
  if (s.state === 'pending')
    return 'Available once the certificate is confirmed on the blockchain.';
  if (s.institutionVerified !== true)
    return 'Not available: the issuing institution is not confirmed as verified.';
  return null;
}

/** Why this link will not work for other people, or null when it looks publicly reachable. */
export function linkProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'The verification link is not a valid address.';
  }
  const host = u.hostname.toLowerCase();
  const local =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (local) {
    return 'This link points to a local address, so other people cannot open it. The institution must set APP_URL to its public HTTPS address before links are shared.';
  }
  if (u.protocol !== 'https:') {
    return 'This link is not HTTPS, so many apps and browsers will warn about it.';
  }
  return null;
}

export function shareText(s: Shareable, o: ShareOptions): string {
  const grade = o.includeGrade && s.grade ? ` with ${s.grade}` : '';
  const who = o.includeName && s.recipientName ? ` Recipient: ${s.recipientName}.` : '';
  const lead =
    o.voice === 'student'
      ? `I earned “${s.title}”${grade} from ${s.institutionName}.`
      : `“${s.title}” was issued by ${s.institutionName}${grade}.`;
  const network = s.testNetwork ? ` (Recorded on a test network: ${s.testNetwork}.)` : '';
  return `${lead}${who}${network} Verify it on the blockchain: ${s.verifyUrl}`;
}

const ymd = (d: string) => {
  const [y, m] = d.split('-');
  return { year: Number(y), month: Number(m) };
};

/** LinkedIn "Add to profile" (Licenses & Certifications), prefilled; the user confirms on LinkedIn. */
export function linkedinAddToProfileUrl(s: Shareable): string {
  const q = new URLSearchParams({
    startTask: 'CERTIFICATION_NAME',
    name: s.title,
    organizationName: s.institutionName,
    issueYear: String(ymd(s.issueDate).year),
    issueMonth: String(ymd(s.issueDate).month),
    certUrl: s.verifyUrl,
    certId: s.code,
  });
  if (s.expiryDate) {
    q.set('expirationYear', String(ymd(s.expiryDate).year));
    q.set('expirationMonth', String(ymd(s.expiryDate).month));
  }
  return `https://www.linkedin.com/profile/add?${q.toString()}`;
}

/** LinkedIn's share dialog accepts only a URL; the editable text is copied for pasting. */
export const linkedinShareUrl = (verifyUrl: string) =>
  `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(verifyUrl)}`;

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

export const cardFileName = (code: string) => `certichain-achievement-${code}.png`;
