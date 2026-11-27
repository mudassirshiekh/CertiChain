# CertiChain

Issue digital certificates, share them, and verify their authenticity against hashes anchored on Ethereum (Sepolia testnet).

## Structure

```
apps/api            Express + TypeScript API (Prisma, PDF, blockchain worker)
apps/web            React + Vite + Tailwind + shadcn/ui
packages/shared     Code shared by web and api (schemas, hashing, constants, ABI)
packages/contracts  Solidity registry contract (Hardhat)
```

## Prerequisites

- Node.js 22.12+ (developed on 24)
- PostgreSQL 16+ running locally

## Getting started

```bash
npm install
npm run db:setup     # creates apps/api/.env, role + databases (prompts for postgres password)
npm run dev          # API on :4000, web on :5173
```

## Scripts

| Command            | What it does                                                          |
| ------------------ | --------------------------------------------------------------------- |
| `npm run dev`      | Run API and web together with hot reload                              |
| `npm run check`    | Typecheck, lint, format check and tests                               |
| `npm run test:e2e` | Browser E2E suite on an isolated stack (see `apps/web/e2e/README.md`) |
| `npm run build`    | Production builds                                                     |
| `npm run format`   | Format all files with Prettier                                        |

## Security

- `.env` files are git-ignored. Only `.env.example` files are committed.
- No personal data is ever written on-chain; only salted hashes and status.
- Testnet wallets only. Never use a wallet that holds real funds.
