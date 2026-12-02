export const ROLE_LABELS: Record<string, string> = {
  PLATFORM_ADMIN: 'Platform admin',
  INSTITUTION_ADMIN: 'Admin',
  ISSUER: 'Issuer',
  STUDENT: 'Student',
};

/** Only allow same-site relative redirects after login (no open redirects). */
export function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\')
    ? next
    : null;
}
