# W19.2 UI/UX redesign and brand identity

Frontend only. No API, database, contract, certificate, PDF or fingerprint change. Existing routes, deep links, roles, Demo labels and W19/W19.1 security controls are untouched.

## Progress (resume point)

- [x] A Tokens, typography, theme provider, brand assets
- [x] B Shared components, global header, role-aware sidebar, mobile drawer, command palette
- [x] C Authentication (split screen), public homepage, public header/footer
- [x] D Dashboard and institution pages (token-driven; dashboard rebuilt with real data)
- [x] E Student shell, public verification, employer, badges, profile (shared header and tokens)
- [x] F Upload dropzone, motion, responsive pass
- [ ] Final complete regression (see Results)

## Brand assets (exact supplied logo)

Extracted from the supplied identity sheet (`3.png`), not redrawn: the dark and light logo panels were cropped and their background removed by exact alpha un-mixing against the sampled panel colour (bright-on-dark for the dark variant, dark-on-off-white for the light variant), then trimmed. Result is transparent PNG at source resolution; the SVGs wrap the same pixels (faithful, no re-tracing, so the shapes, gradient, ribbon, check and wordmark are the original).
`apps/web/public/brand/`: `logo-dark.{png,svg}` (white wordmark), `logo-light.{png,svg}` (navy wordmark), `logo-icon.{png,svg}` (for dark), `logo-icon-light.{png,svg}` (for light). `apps/web/public/`: `favicon.svg`, `favicon.ico` (16/32/48), `favicon-16x16.png`, `favicon-32x32.png`, `apple-touch-icon.png` (180, icon on the brand dark tile). Visual comparison against the sheet: `w19-ui-redesign/logo-extraction-check.png` and `logo-light-extraction.png`.
`Logo` component (`components/logo.tsx`) picks light/dark asset with CSS (no flash). MetaMask actions use MetaMask's own fox SVG (copied from MetaMask's `@metamask/multichain-ui` package) in `public/brand/wallets/`; generic wallet icons are not used for MetaMask.
Limitation: the logo is raster inside; icons larger than ~190 px (hero scale) would soften. The sheet contains no vector source.

## Design tokens (`apps/web/src/styles/globals.css`)

Semantic tokens, both themes (`:root` and `.dark`), OKLCH: `--background --foreground --card --popover --primary (#3B82FF family, darkened for AA with white text) --primary-strong --muted --muted-foreground --accent --border --input --ring --sidebar* --chart-1..5`, status inks `--teal-ink --amber-ink --red-ink` with `*-soft` backgrounds, `--shadow-card`, `--glow`. Brand palette: navy #0B1E3C (light foreground), charcoal #0D1117 family (dark background), electric blue #3B82FF, teal #14D7C6, off-white #F7F9FC, white. Utilities: `surface-card`, `bg-brand-gradient`, `animate-page`. Typography: Geist Variable / Geist Mono (self-hosted via fontsource, already bundled). All hard-coded light-only colours (amber-50, red-50, oklch literals) were replaced with tokens so both themes read correctly.
Theme: `features/theme` (provider, `useTheme`, sun/moon switch). Saved choice, else system preference (also follows system changes until the user chooses); an inline script in `index.html` sets the class before paint (no flash). Certificate designer canvases and PDFs keep their own colours.

## Components added or rebuilt

`components/layout/SiteHeader` (public/global header: Verify, Employer verification, Blockchain Lab, Portals menu, theme, sign in / get started, mobile drawer), `SiteFooter`, `CommandPalette` (Ctrl/Cmd+K: authorised pages from the same nav model, certificate/badge ID lookups, certificate search for staff), `layouts/navigation.ts` (single role-aware nav model for sidebar, drawer and palette), `layouts/AppLayout` (top bar, collapsible sidebar remembered in localStorage, mobile drawer, breadcrumbs, route transition), `StudentLayout`, `layouts/AuthLayout` (split screen), `features/home/HomePage` (public landing), `features/dashboard/DashboardWidgets` (quick actions, status donut, verification activity, system status), `components/ui/password-input` (show/hide), `components/ui/file-dropzone` (click/drag, selected files, remove, busy), `components/brand/{MetaMaskIcon,CertificateArt}`, Button `brand` variant.
Sidebar groups (only what the role may open and what exists): Overview (Dashboard, Analytics); Credentials (Certificates, Issue certificate, Bulk issuance, Templates and designer, Skill badges); People (Recipients, Team); Verification and trust (Verify a certificate, Employer verification, Blockchain Lab, Public institution profile when published); Administration (Institutions and Institution wallets for platform admins, Activity log, Settings). Students: My certificates, My badges, Verify, Blockchain Lab. Roles are not merged; students are still routed away from staff pages.
Dropzone applied to employer CSV/PDF inputs and the template import; existing drag/drop zones (bulk CSV, PDF verification) and button-style pickers (logo, emblem, designer images) were already custom and keep their validation (file types, size limits, client-side PDF hashing, nothing uploaded that was local-only).

## Deliberately not copied from the mockups (no real feature behind them)

Fake statistics, "Upgrade to Pro", pricing, notifications bell, "Remember me", "Trusted by institutions" claim, Phantom/generic wallet sign-in (the product supports MetaMask only; Phantom is reported as unsupported, not offered).

## Screenshots

`w19-ui-redesign/`: home, login (dark, light, mobile), dashboard (dark, light, mobile, mobile menu), analytics, templates, verify, badges.

## Results (final state)

- Typecheck (all workspaces), lint, format and production build pass. Web bundle: main chunk 49 kB (13.8 kB gzip), charts and react chunks unchanged in size class; no dependency added (Geist, Radix, Recharts, tw-animate-css were already present).
- Web unit 230/230 (31 files; includes new `ui-shell.test.tsx`: theme toggle and persistence, role-aware navigation, collapse, command palette authorisation, password reveal, dropzone), API 417/417, contracts 76/76.
- Full E2E with one worker: **104/104** (desktop and mobile). New `ui-shell.e2e.ts` (13 tests): no horizontal overflow on home, sign-in, sign-up, student pages, verify, employers, recovery on a phone and on the dashboard in both themes, logo visible, dark mode set before first paint then switched and persisted, Ctrl+K navigation, collapsed sidebar persistence, upload zone. The earlier full run after the redesign showed 7 failures caused by intentional UI changes (renamed Overview to Dashboard, account button name, header link wording, mobile menu); each was fixed in the test or UI, none weakened.
- Visual QA: real screenshots captured from the running application (dark and light) and compared with the supplied references (`w19-ui-redesign/`). Reviewed: dark/light dashboard, sign-in (dark, light, mobile), home, verify, analytics, templates (all seven premium thumbnails render correctly in dark mode), badges, mobile menu. Not separately captured: Certificate Designer, student wallet and employer pages after the final styling (covered by E2E and the shared tokens, but a human pass is advised).

## Remaining limitations

- The logo exists only as the supplied raster (extracted exactly); there is no vector source, so very large uses would soften.
- Phantom and other wallets are not offered because the product supports MetaMask only.
- No automated contrast audit tool was run; contrast was designed in (AA-oriented primary, status inks) and checked visually.
- Email templates are plain text (no HTML logo) because delivery is not yet configured for real; see W19.1 blockers, which are unchanged.
- Manual checks still advised: real MetaMask extension and phone, Edge/Firefox/Safari, print of Academic Classic, designer after the redesign.
