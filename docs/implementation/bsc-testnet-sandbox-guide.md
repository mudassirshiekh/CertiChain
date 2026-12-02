# BSC Testnet sandbox registry: what you need to do (beginner guide)

You only do the steps below. I never see or handle your private keys. Everything uses **test money** (tBNB has no value).

Safety rules: use brand-new wallets, never wallets that ever held real money, never paste a private key into chat, and never commit `.env`.

## Simplified flow (current)

The four sandbox wallets are generated locally by script and stored only in `.sandbox-wallets.local.json` at the repo root (git-ignored). You never handle their private keys. They are server-side keys, so MetaMask is not needed for them.

1. **Wallets** (done): admin (deployer), relayer, manager, attester. Their public addresses are in `packages/contracts/ignition/parameters/bscTestnetSandbox.json`.
2. **You: fund three addresses** with free tBNB from the BNB Chain testnet faucet (admin, relayer, manager; about 0.05 each is plenty; the attester needs none).
3. **Check (read-only):** `npm run sandbox:preflight -w @certichain/contracts`. It checks the wallets, the chain id (97), balances and the deployment cost. It never sends anything.
4. **RPC / explorer:** the public BNB testnet RPC is used by default. For contract verification on BscScan optionally add `"etherscanApiKey"` to `.sandbox-wallets.local.json` (free key from etherscan.io).
5. **Deploy (needs your explicit go-ahead):** `npm run deploy:bsc-testnet-sandbox -w @certichain/contracts -- --i-approve-broadcast`. Record the contract address and block number.

Then continue with step 7 below (the settings; I can apply the keys to `apps/api/.env` without printing them).

## 7. Add the settings to the API

Open `apps/api/.env` (you edit it; I do not read it) and add these lines, using your values:

```
SANDBOX_CHAIN_ID=97
SANDBOX_RPC_URL=<the RPC URL>
SANDBOX_REGISTRY_ADDRESS=<contract address>
SANDBOX_REGISTRY_DEPLOY_BLOCK=<block number>
SANDBOX_ISSUER_PRIVATE_KEY=<Sandbox Relayer private key>
SANDBOX_ATTESTER_PRIVATE_KEY=<Sandbox Attester private key>
DEMO_AUTHORIZER_PRIVATE_KEY=<Sandbox Manager private key>
DEMO_MODE_ENABLED=true
```

Important: `DEMO_AUTHORIZER_PRIVATE_KEY` must now be the **Manager** key of this step (replace the local development key). The API refuses to start if any of these keys is the same as another, or if the sandbox address equals your normal registry. Your normal `REGISTRY_ADDRESS` and keys stay exactly as they are.

## 8. Let the verification page read the sandbox

In `apps/web/.env.local` add one line (JSON, no spaces needed):

```
VITE_EXTRA_REGISTRIES=[{"chainId":97,"rpcUrl":"<the RPC URL>","registryAddress":"<contract address>"}]
```

## 9. Restart and try it

1. Restart `npm run dev`. In the API log you should see "Registries configured" with two entries.
2. Register a new demo institution at /register. It is approved automatically and bound to the sandbox for life; existing institutions and certificates stay where they are.
3. In Settings link MetaMask, switch the network to BNB Smart Chain Testnet, request wallet authorisation (approved automatically), switch to wallet signing, issue a certificate and approve it in MetaMask. Fund the signing wallet with a little tBNB first.
4. Open the certificate's public verification link: it should say registered, with a demo notice.

## If something is wrong

- API will not start: the message names the setting (never the key value). Fix that line.
- "Sandbox registry is disabled until its configuration is fixed": a key holds a role on the other registry, or the RPC is for a different chain. Use fresh wallets.
- Roll back: delete the `SANDBOX_*` lines and restart. Demo institutions already on the sandbox pause (they never fall back to the real registry); everything else is unchanged.
