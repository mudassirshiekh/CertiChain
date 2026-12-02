# Separate BSC Testnet sandbox registry (implemented locally; public deployment pending)

Goal: demo institutions can finish the whole wallet-signed flow on **BSC Testnet (97)** with no manual platform approval, without any server-held key that can touch the real registry.

## Why a separate contract

`ISSUER_MANAGER_ROLE` is platform-wide on a registry: whoever holds it can authorise any wallet for any `issuerId`. So an auto-authoriser may never hold it on a registry that serves real institutions. Today the sandbox auto-authoriser runs on the local chain (31337) only, where the whole chain is disposable.

A **second deployment** of `CertiChainRegistryV2` is the isolation boundary. Nothing in the contract changes.

| Role on the sandbox registry | Holder                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| `DEFAULT_ADMIN_ROLE`         | A sandbox admin wallet (never the production admin)                                         |
| `RELAYER_ROLE`               | Sandbox relayer key (custodial demo institutions)                                           |
| `ISSUER_MANAGER_ROLE`        | `DEMO_AUTHORIZER_PRIVATE_KEY` (the server may hold this; the registry holds only demo data) |
| `ATTESTER_ROLE`              | Sandbox attester key (not the production attester)                                          |

All four keys are separate funded testnet wallets. Production keys are never reused (the API should refuse equal keys at startup).

## Configuration (new, all optional; absent means "no sandbox")

```
SANDBOX_CHAIN_ID=97
SANDBOX_RPC_URL=...
SANDBOX_REGISTRY_ADDRESS=0x...
SANDBOX_REGISTRY_DEPLOY_BLOCK=...
SANDBOX_ISSUER_PRIVATE_KEY=...     # relayer for demo custodial
SANDBOX_ATTESTER_PRIVATE_KEY=...   # co-signs demo wallet issuance
DEMO_AUTHORIZER_PRIVATE_KEY=...    # existing name; manager of the sandbox registry
```

Startup guards: `SANDBOX_REGISTRY_ADDRESS` must differ from `REGISTRY_ADDRESS`; all sandbox keys must differ from every production key and from each other; `SANDBOX_CHAIN_ID` must be 31337 or 97; the sandbox needs `DEMO_MODE_ENABLED`.

## Routing

1. A `chainFor(institution)` resolver returns `{ reader, relayer, attester, chainId, registry }`: the sandbox set when `institution.is_demo`, else the production set. Today `getRegistryReader()`, the worker's `ChainClient` and `attestation.ts` read one global config; each call site takes the resolver instead.
2. `certificates.chain_id` and `contract_address` already record where a certificate lives. Public verification and PDFs must read the registry from the certificate's own record (the browser verifier currently uses one `VITE_CHAIN_RPC_URL`; it needs a per-chain RPC map keyed by `chain_id`).
3. A demo institution never anchors to the production registry and the reverse (the `DemoChainError` guard becomes "the demo chain must be the sandbox registry").
4. `wallet_permissions` already stores per-institution state; the on-chain mirror checks (`verifyRegistryTransaction`, `verifyWalletJob`) take the registry from the resolver.

## Automatic wallet authorisation (sandbox only)

`autoAuthorizeDemoRequest` already authorises a demo institution's wallet request and verifies the result on-chain. Extend its guard from `CHAIN_ID === 31337` to "the resolved registry is the sandbox registry (or the local chain)". It keeps these properties: demo institutions only, one wallet per request, the audit reason `DEMO_AUTO_AUTHORIZED`, on-chain verification before the mirror changes, rate limited per institution, and never platform-admin rights.

## Migration and operations

- Existing demo certificates on the production chain stay as they are (their `chain_id` is recorded). New demo institutions use the sandbox.
- Deploy with `ignition` using separate parameters (`bscTestnetSandbox.json`) and a **separate Hardhat keystore** entry per key.
- Fund the sandbox relayer, attester and authoriser with a little tBNB; the institution wallets pay their own gas.

## Tests to add when built

- Resolver picks sandbox for demo and production for real institutions (and refuses a demo institution on the production registry).
- Startup refuses equal keys or equal registries.
- Auto-authoriser refuses a non-demo institution and a production registry.
- Verification of a demo certificate reads the sandbox registry.

## Needs approval before building

A public testnet deployment (four wallets, tBNB, RPC URL, explorer key). The current implementation spends no public-network funds.

## Status after W7

Prepared and tested (no public transaction was made):

- `SANDBOX_*` settings in `apps/api/src/config/env.ts` with startup guards: all-or-none, test chain only, needs Demo Mode, registry must differ from `REGISTRY_ADDRESS`, every key distinct from every other (tests in `test/env-guards.test.ts`). They are **not routed yet**.
- `packages/contracts/ignition/parameters/bscTestnetSandbox.example.json` and `npm run deploy:bsc-testnet-sandbox -w @certichain/contracts` (separate Ignition deployment id `sandbox-bsc-testnet`, so it can never overwrite the production deployment record).
- The demo-chain guard in the wallet path (`DEMO_CHAIN_FORBIDDEN`) and the worker guard already refuse demo anchoring off a test chain.

Still to build after approval: the `chainFor(institution)` resolver and its call sites, a per-chain RPC map in the browser verifier, the auto-authoriser guard change, and the resolver tests listed above.

## Deployment checklist (do in order, each needs your approval)

1. Create four **new** testnet wallets (admin, relayer, issuer manager = `DEMO_AUTHORIZER`, attester). Never reuse production wallets. Write nothing in chat or files; store keys in the Hardhat keystore (`npx hardhat keystore set BSC_TESTNET_DEPLOYER_PRIVATE_KEY`, `BSC_TESTNET_RPC_URL`, `ETHERSCAN_API_KEY`).
2. Fund the deployer, relayer, authoriser with a little tBNB (faucet). The attester never sends transactions.
3. Copy `bscTestnetSandbox.example.json` to `bscTestnetSandbox.json` (git-ignored) with the four addresses.
4. `npm run deploy:bsc-testnet-sandbox -w @certichain/contracts` (deploys and verifies). Record the address and block.
5. Verify roles on-chain: admin is not the relayer or manager (the contract refuses it); the attester holds `ATTESTER_ROLE`; the authoriser holds `ISSUER_MANAGER_ROLE`.
6. Set the `SANDBOX_*` variables in the API environment and restart (the startup guards refuse unsafe combinations).
7. Build the resolver and routing, run the tests above and the local-chain regression suite, then run one demo registration end to end on BSC Testnet.
8. Confirm the production registry has no new demo records and the production keys are unchanged.

Rollback: unset the `SANDBOX_*` variables; demo institutions return to the local chain behaviour. Certificates already anchored on the sandbox keep their recorded `chain_id` and contract.

## Status after integration (local, two registries on one Hardhat node)

Built and tested (`test/registry-isolation.test.ts`, 14 tests, plus web `registries.test.tsx`):

- `institutions.registry_target` (PRODUCTION default, SANDBOX only for demo institutions, enforced by a CHECK). Fixed at creation, so existing institutions and certificates never move.
- `blockchain/registries.ts`: per-institution context (reader, attester key, relayer config); fails closed (503) if the target is unconfigured or fails the isolation check; never falls back to the other registry. Isolation check: RPC reports the configured chain, contract exists, no shared roles/keys across registries (enforced off the local chain).
- Routing: wallet prepare/verify/reconcile, bulk chunks, revocation (refuses a record recorded on another registry), custodial worker (sandbox relayer; no sandbox client means the job fails closed), wallet permissions and suspension sync, auto-authoriser (demo institutions on the sandbox, or the local chain), explorer links, public verification (`registry` chain + address).
- Browser verifier: `VITE_EXTRA_REGISTRIES` allowlist; the API names the registry but only allowlisted registries are queried; PDF checks try every registry.
- Deployment steps for you: `bsc-testnet-sandbox-guide.md`.
