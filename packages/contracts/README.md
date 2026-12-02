# @certichain/contracts

On-chain registries of certificate fingerprints. They store only hashes, an issuer id hash, timestamps and (v2) institution wallet addresses. **No personal data is written on-chain.**

| Value        | Computed as                                   |
| ------------ | --------------------------------------------- |
| `certIdHash` | `keccak256(utf8(certificateCode))`            |
| `dataHash`   | SHA-256 of canonical, salted certificate data |
| `fileHash`   | SHA-256 of the issued PDF bytes               |
| `issuerId`   | `keccak256(utf8(institutionId))`              |

## Versions

| Contract                  | Status                                      | Signing model                                                                    |
| ------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------- |
| `CertiChainRegistryV2`    | **Current.** Deployed by `deploy:*` scripts | Custodial relayer **and** institution wallets, each scoped to its own `issuerId` |
| `CertiChainRegistry` (v1) | Kept unchanged for existing deployments     | One global `ISSUER_ROLE` (safe only with a single platform wallet)               |

v2 keeps v1's certificate storage, `issue` / `issueBatch` / `revoke` signatures, read API (`getCertificate`, `getCertificateByFileHash`, `exists`, `isActive`) and `CertificateIssued` / `CertificateRevoked` events **byte-for-byte**. The API's custodial worker and the browser verifier therefore work with either version (tested in `apps/api/test/registry-compat.test.ts`).

### v2 roles and permissions

| Role / permission           | Holder                                | Can                                                                                 |
| --------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| `DEFAULT_ADMIN_ROLE`        | Separate, rarely used admin wallet    | Grant/revoke roles, pause/unpause                                                   |
| `ISSUER_MANAGER_ROLE`       | Platform admin wallet                 | `authorizeWallet`, `deauthorizeWallet`, `rotateWallet`, `setIssuerSuspended`        |
| `RELAYER_ROLE`              | The API's custodial hot wallet        | `issue`, `issueBatch`, `revoke` for any institution (the v1 behaviour)              |
| `ATTESTER_ROLE`             | Platform signing key (off-chain only) | Co-signs institution-wallet issuance (EIP-712). Cannot issue anything by itself     |
| Institution wallet `ISSUE`  | A wallet bound to exactly one issuer  | `issueBatchAttested` **only** under its own `issuerId`, with a platform attestation |
| Institution wallet `REVOKE` | A wallet bound to exactly one issuer  | `revoke` **only** certificates of its own `issuerId`                                |

Rules enforced by the contract:

- A wallet belongs to at most one institution; it must be de-authorised before it can be bound to another.
- Institution wallets can never hold a role (or be the attester), and the relayer can never also be the admin or the issuer manager.
- **Institution wallets issue only with a platform attestation.** `issueBatchAttested(items, deadline, v, r, s)` requires an `ATTESTER_ROLE` signature over the EIP-712 struct `IssueAuthorization(address wallet, bytes32 issuerId, bytes32 itemsHash, uint64 deadline)`, where `itemsHash = keccak256(abi.encode(items))`. The domain is name `CertiChainRegistry`, version `2`, chain id and contract address. This prevents certificate-id and PDF-hash **squatting** and **mempool front-running**: an attestation can't be copied by another wallet, altered, replayed on another chain or registry, or obtained for records the institution didn't create. `hashIssueAuthorization` returns the digest for off-chain signers. The custodial `issue` / `issueBatch` are relayer-only.
- `setIssuerSuspended(issuerId, true)` blocks all issuance under that issuer (relayer included) and revocation by its own wallets. The relayer can still revoke (platform incident response).
- `pause()` stops issuing and revoking for everyone; wallet management keeps working so compromised wallets can be removed during an incident.

Gas (measured with `npx hardhat test --gas-stats`):

| Operation                                | v1         | v2         |
| ---------------------------------------- | ---------- | ---------- |
| `issue` (relayer)                        | 141,790    | 143,968    |
| `issueBatch` (100 items, relayer)        | 11,618,233 | –          |
| `issueBatchAttested` (1 item, wallet)    | –          | 155,345    |
| `issueBatchAttested` (100 items, wallet) | –          | 11,655,135 |
| `revoke`                                 | –          | ≤ 42,430   |
| `authorizeWallet`                        | –          | ≤ 78,484   |

`issueBatch` is atomic. If any item is a duplicate, invalid or unauthorised, nothing is stored. The backend uses chunks of ≤ 50.

## Commands

```bash
npm test                  # run tests (v1 and v2)
npm run coverage          # coverage report (both contracts at 100% lines/statements)
npm run node              # local chain at http://127.0.0.1:8545
npm run deploy:local      # deploy v2 locally (admin #0, relayer #1, issuer manager #2, attester #3)
npm run deploy:local:v1   # deploy the original v1 locally (admin = #0, issuer = #1)
npm run export-abi        # copy ABIs + public deployment addresses to packages/shared
```

## Networks

| Network     | Chain id | Hardhat network | Explorer                     |
| ----------- | -------- | --------------- | ---------------------------- |
| Local       | 31337    | `localhost`     | –                            |
| Sepolia     | 11155111 | `sepolia`       | https://sepolia.etherscan.io |
| BSC Testnet | 97       | `bscTestnet`    | https://testnet.bscscan.com  |

The `cancun` EVM target is supported on BSC since the Tycho hard fork (testnet: April 2024). Contract verification on BscScan uses the Etherscan V2 multichain API, so the same `ETHERSCAN_API_KEY` works for Sepolia and BSC Testnet.

## Deploying to a public testnet (testnet wallets only)

1. Create **four new** wallets used only for testing: **admin**, **relayer** (the API's hot wallet), **issuer manager** (the platform admin's signing wallet) and **attester** (the platform key that co-signs institution-wallet issuance; it never needs funds). Fund the deployer (admin) and relayer with testnet currency (Sepolia ETH or tBNB).
2. Store secrets in Hardhat's encrypted keystore. They are never written to a plain file:
   ```bash
   # Sepolia
   npx hardhat keystore set SEPOLIA_RPC_URL
   npx hardhat keystore set SEPOLIA_DEPLOYER_PRIVATE_KEY      # admin account key
   # BSC Testnet
   npx hardhat keystore set BSC_TESTNET_RPC_URL
   npx hardhat keystore set BSC_TESTNET_DEPLOYER_PRIVATE_KEY  # admin account key
   # Both
   npx hardhat keystore set ETHERSCAN_API_KEY
   ```
3. Copy `ignition/parameters/<network>.example.json` to `<network>.json` and fill in the four **addresses** (public, not secret).
4. Deploy and verify, then export the ABI:
   ```bash
   npm run deploy:bsc-testnet   # or: npm run deploy:sepolia
   npm run export-abi
   ```

The relayer's private key goes only in `apps/api/.env` (`ISSUER_PRIVATE_KEY`) and never into this package.
