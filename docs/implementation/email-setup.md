# Email: verification and password recovery

## What exists (W19.1)

- Email ownership verification for password-based accounts (institution staff and students): a link sent at sign-up, resendable (cooldown 60 s, auth rate limit), single use, 24 h, SHA-256 stored, bound to the address it was sent to.
- Forgot/reset password: public `POST /api/auth/forgot-password` always answers `202 {ok:true}` and mails only real, active accounts; reset link is single use, 60 min, hashed, voids older links; a reset ends **all** sessions, clears lockout and (because the mailbox was proven) marks the email verified.
- Wallet-only accounts (no password) never get a reset link: they receive a notice saying to sign in with the wallet, so email alone cannot create a new credential.
- Existing accounts are **not** marked verified (`email_verified_at` stays NULL until proof). Claiming a certificate requires a verified email; everything else keeps working and a banner asks the user to confirm.
- Invitation links are not treated as proof of the mailbox (an admin copies them by hand), so invited users verify like everyone else.

## Delivery modes (be precise about what is real)

| `MAIL_TRANSPORT` | Meaning                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `smtp`           | **Real delivery** to your SMTP server. Needs `SMTP_HOST`, `MAIL_FROM` (and normally `SMTP_USER`/`SMTP_PASSWORD`).                                                   |
| `console`        | **Simulated**: messages are logged and kept in memory (`GET /api/dev/outbox`, development only). Nothing is sent. In production this mode is treated as `disabled`. |
| `disabled`       | No email. Flows answer normally but nothing is sent; `/api/health` shows `email:"disabled"`.                                                                        |

`/api/health` reports the current mode (`smtp`, `console` or `disabled`).

## SMTP settings (no paid service required)

Any SMTP server works: your own host, a mailbox provider with SMTP access, or a free transactional tier. Credentials live only in environment variables / the host secret store; they are never logged. The built-in client (no extra dependency) supports implicit TLS (`SMTP_SECURE=true`, usually 465) or STARTTLS (587), `AUTH PLAIN`, and by default refuses to send anything over an unencrypted connection (`SMTP_REQUIRE_TLS=true`). Certificates are validated.

For real deliverability you must also configure, outside this application: a sending domain with SPF, DKIM and DMARC DNS records, a `MAIL_FROM` on that domain, and a bounce/abuse mailbox. Without them messages are likely to be filtered as spam.

## Tested vs not tested

- Tested automatically: token hashing/single use/expiry/replay/concurrency, enumeration resistance, session invalidation, wallet-only rules, claim gating, and the SMTP wire protocol (AUTH, dot-stuffing, header-injection stripping, TLS-required refusal) against an in-process fake server.
- **Not tested here:** delivery through a real SMTP provider, STARTTLS/implicit TLS against a real certificate, SPF/DKIM/DMARC, inbox placement. Do these manually before launch (send a reset to a real mailbox, check headers and spam folder).
