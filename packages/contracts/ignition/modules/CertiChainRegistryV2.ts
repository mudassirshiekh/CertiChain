import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys CertiChainRegistryV2 (institution-scoped wallet signing). A separate Ignition module
 * from v1, so it never touches or replaces an existing v1 deployment.
 *
 * Parameters (see ignition/parameters/*.example.json). Use DIFFERENT wallets for each:
 *  - admin:         DEFAULT_ADMIN_ROLE (roles, pause). Defaults to account #0.
 *  - relayer:       RELAYER_ROLE, the API's custodial hot wallet. Defaults to account #1
 *                   (matches the local Hardhat node and the API's local configuration).
 *  - issuerManager: ISSUER_MANAGER_ROLE, authorises institution wallets. Defaults to account #2.
 *  - attester:      ATTESTER_ROLE, the platform key that co-signs (EIP-712) institution-wallet
 *                   issuance. It never sends transactions. Defaults to account #3.
 * The contract itself refuses a relayer that is also the admin or the issuer manager.
 */
export default buildModule('CertiChainRegistryV2Module', (m) => {
  const admin = m.getParameter('admin', m.getAccount(0));
  const relayer = m.getParameter('relayer', m.getAccount(1));
  const issuerManager = m.getParameter('issuerManager', m.getAccount(2));
  const attester = m.getParameter('attester', m.getAccount(3));

  const registry = m.contract('CertiChainRegistryV2', [admin, relayer, issuerManager, attester]);

  return { registry };
});
