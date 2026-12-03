# MetaMask acceptance: real Chrome and Edge

Manual checks with the real MetaMask extension and a **testnet-only** wallet. Automated tests use
simulated wallets and cannot replace these. Never enter a recovery phrase or private key into
CertiChain, and never share one.

## Where to test

1. **Local first** (`npm run dev`, http://localhost:5173). Wallet permissions are per site, so the
   network-permission fix can be tested here. MetaMask's site-reputation warnings do not appear on
   localhost.
2. **Hosted** only after deployment is approved. There, MetaMask currently shows "Malicious site"
   for every `vercel.app` address. **Do not continue past that warning.** Choose Cancel and record
   it. See [custom-domain-recommendation.md](custom-domain-recommendation.md).

Record for each browser: browser version, MetaMask version (MetaMask menu → About), result, and
the **Technical details** text if an error appears (it contains no address or signature).

## Setting up the cases in MetaMask

- **Network not permitted:** MetaMask 13.59.0 offers no per-site network editing. On localhost only,
  revoke the site’s permission and request it again with only Sepolia (`wallet_revokePermissions`,
  then `wallet_requestPermissions`). MetaMask moves the site to Sepolia, so this tests the
  network-switch prompt. The original state (site on BSC Testnet but not permitted, error 4100) has
  not been reproduced in a real browser; only simulated-wallet tests cover it.
- **Access removed:** disconnect the site in MetaMask.
- **Locked:** MetaMask menu → Lock.

## Checklist

| #   | Case                                                          | Expected                                                                                       | Chrome | Edge |
| --- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ | ---- |
| 1   | Fresh sign-in with a linked wallet                            | One connect prompt, one signature, dashboard opens                                             | ☐      | ☐    |
| 2   | Network not permitted, then sign in                           | MetaMask asks once to allow BNB Smart Chain Testnet; after approving, one signature; signed in | ☐      | ☐    |
| 3   | Network not permitted, reject MetaMask's prompt               | "You cancelled the request in MetaMask." No signature prompt, no automatic retry               | ☐      | ☐    |
| 4   | Locked wallet, then sign in                                   | MetaMask asks to unlock, then shows the signature; signed in (older versions: case 5)          | ☐      | ☐    |
| 5   | Access removed, then sign in from a page that showed it       | Message to reconnect; next click opens MetaMask's connect prompt; then signs in                | ☐      | ☐    |
| 6   | Wrong network (e.g. Ethereum)                                 | Switch prompt to BNB Smart Chain Testnet, then signature                                       | ☐      | ☐    |
| 7   | Reject the signature, then click again                        | "You cancelled…" once; second click signs in                                                   | ☐      | ☐    |
| 8   | Double-click the MetaMask button                              | One prompt only                                                                                | ☐      | ☐    |
| 9   | Switch to an unlinked account mid-flow                        | "The MetaMask account changed…"; next click continues with the current account                 | ☐      | ☐    |
| 10  | Wallet sign-up (new testnet account)                          | Pending institution created; sign-in works afterwards                                          | ☐      | ☐    |
| 11  | Settings → link a wallet (password account)                   | Wallet linked; repeat with case 2 set up                                                       | ☐      | ☐    |
| 12  | Password sign-in                                              | Still works in both browsers                                                                   | ☐      | ☐    |
| 13  | Message text in MetaMask                                      | Shows the site's own domain; no "Suspicious sign-in request" alert                             | ☐      | ☐    |
| 14  | Phantom or Coinbase also installed (optional)                 | MetaMask is used; the other wallet is never opened                                             | ☐      | ☐    |
| 15  | Wallet-signed issuance or revocation (**sends a testnet tx**) | Only with separate approval: one network prompt if needed, one transaction, confirmed on-chain | ☐      | ☐    |

Cases 1–14 send no transaction and cost no gas.

## Pass criteria

Cases 1–14 pass in both browsers. Any failure: copy the Technical details and the exact message.

## Results, 3 December 2026 (localhost, MetaMask 13.59.0)

- **Edge** (Phantom enabled): cases 1, 3–8 and 10–14 passed; 3 and 6 ran through the network-switch
  path. Case 2 partial (recovery passed, exact original state not recreated). Case 9 not run.
- **Chrome:** cases 1, 4, 7, 12 and 13 passed. The other cases were not individually run.

## Known limitations

- The original error 4100 was **not reproduced** in a real browser. The network-permission check
  addresses a cause found in MetaMask's source and covered by simulated-wallet tests.
- The hosted "Malicious site" warning is **unresolved**; this fix does not affect it.
- Real wallet-signed transactions (case 15, admin approvals) and MetaMask on a phone are
  **untested**.
