# Custom domain: recommendation (nothing purchased or configured)

Prepared 3 December 2026. Purchasing a domain and changing Vercel or Render settings each need
approval.

## Why

MetaMask asks its site-scanning service (`dapp-scanning.api.cx.metamask.io`) about every site
that requests a wallet action, and shows **"Malicious site"** (details: "High-risk request") when the
answer is `BLOCK`. Results on 3 December:

| Domain                                                                 | Result                  |
| ---------------------------------------------------------------------- | ----------------------- |
| `certichain-three.vercel.app` (live web)                               | BLOCK, "wallet drainer" |
| `certichain-api-y36t.onrender.com` (live API)                          | BLOCK, "wallet drainer" |
| Known Vercel demos and made-up names on vercel.app                     | BLOCK, "wallet drainer" |
| Made-up names on netlify.app, github.io, onrender.com, pages.dev       | BLOCK, "wallet drainer" |
| `vercel.app` itself, made-up `.com`, `.xyz`, `.in`, `.app` domains     | NONE                    |
| Made-up names under is-a.dev, eu.org, js.org (free subdomain services) | NONE                    |

The verdict applies to free hosting subdomains as a group, not to CertiChain's code. A
false-positive report for one subdomain is unlikely to last. No change in CertiChain should hide or
work around the warning.

## Recommendation

1. **Register a domain you own** (a normal `.com`, `.app` or `.in`), in your own name, with WHOIS
   privacy. Typical cost: about ₹100–1,500 per year depending on the ending. Check the renewal price,
   not only the first-year offer. A free subdomain service (is-a.dev, eu.org) costs nothing but
   depends on a volunteer project and could be classified as a group later; use it only as a stopgap.
2. **Before buying**, check the candidate:
   - `https://dapp-scanning.api.cx.metamask.io/v2/scan?url=<domain>` must return `NONE`.
   - The name must not imitate another organisation, and should have no earlier history of misuse
     (check the Wayback Machine).
3. **Point only the web app at it** (Vercel, free on the current plan). The API can stay on Render:
   the browser reaches it through the web app's `/api` route, so MetaMask only sees the web domain.

## Keeping existing certificates working

- `certichain-three.vercel.app` stays as a permanent second domain of the same Vercel project.
  **Never remove it.** Every issued QR code and verification link keeps working unchanged.
- Do not redirect the old domain at first. Verification pages need no wallet, so they are unaffected.
- `APP_URL` (used in emails and new certificate links) stays unchanged at first. Moving new
  certificates to the new domain is a separate decision, after it has run without problems.

## Configuration when approved

| Where  | Change                                                                                        |
| ------ | --------------------------------------------------------------------------------------------- |
| Domain | DNS records shown by Vercel (A record or CNAME); wait for the HTTPS certificate               |
| Vercel | Project → Domains → add the domain; keep the `vercel.app` domain                              |
| Render | Add the new origin to `WEB_ORIGIN`, keeping the existing one (sign-in messages, origin check) |
| Code   | None expected. Session cookies are per domain, so users sign in again on the new domain       |

## Checks after the switch

1. The scan API still returns `NONE` for the domain.
2. API health through the new domain; password sign-in.
3. [metamask-acceptance.md](metamask-acceptance.md) on the hosted new domain in Chrome and Edge,
   confirming that no "Malicious site" alert appears.
4. An existing certificate's QR link on the old domain still verifies.

## Risks

- A new domain has no reputation and could still be classified later; recheck periodically.
- Domain renewal must not lapse: someone else could register it and receive wallet sign-ins.
- Users must be told which address is official, to avoid look-alike domains.
