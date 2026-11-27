# @certichain/contracts

`CertiChainRegistry`: an on-chain registry of certificate fingerprints. It stores only hashes, an issuer id hash and timestamps. **No personal data is written on-chain.**

| Value        | Computed as                                   |
| ------------ | --------------------------------------------- |
| `certIdHash` | `keccak256(utf8(certificateCode))`            |
| `dataHash`   | SHA-256 of canonical, salted certificate data |
| `fileHash`   | SHA-256 of the issued PDF bytes               |
| `issuerId`   | `keccak256(utf8(institutionId))`              |

Roles: `DEFAULT_ADMIN_ROLE` (separate admin wallet: manages roles, pause/unpause) and `ISSUER_ROLE` (the API's custodial hot wallet: issue, issueBatch ≤ 100, revoke).

`issueBatch` is atomic. If any item is a duplicate or invalid, nothing is stored. Gas used is about 142k for a single issue and about 116k per certificate in a full batch of 100 (11.6M gas). The backend should use chunks of ≤ 50 to stay well below the per-transaction gas cap.

## Commands

```bash
npm test              # run tests
npm run coverage      # coverage report
npm run node          # local chain at http://127.0.0.1:8545
npm run deploy:local  # deploy to the local chain (admin = account #0, issuer = account #1)
npm run export-abi    # copy ABI + public deployment addresses to packages/shared
```

## Deploying to Sepolia (testnet wallets only)

1. Create two **new** MetaMask accounts, used only for testing: an **admin** account and an **issuer** account. Fund both with Sepolia ETH.
2. Store secrets in Hardhat's encrypted keystore. They are never written to a plain file:
   ```bash
   npx hardhat keystore set SEPOLIA_RPC_URL
   npx hardhat keystore set SEPOLIA_DEPLOYER_PRIVATE_KEY   # admin account key
   npx hardhat keystore set ETHERSCAN_API_KEY
   ```
3. Copy `ignition/parameters/sepolia.example.json` to `sepolia.json` and fill in the admin and issuer **addresses**. These are public and not secret.
4. Deploy and verify, then export the ABI:
   ```bash
   npm run deploy:sepolia
   npm run export-abi
   ```

The issuer account's private key goes only in `apps/api/.env` (Milestone 5) and never into this package.
