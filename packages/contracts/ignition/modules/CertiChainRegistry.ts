import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Deploys CertiChainRegistry.
 *
 * Parameters (see ignition/parameters/*.json):
 *  - admin:  receives DEFAULT_ADMIN_ROLE. Defaults to the deployer account.
 *  - issuer: receives ISSUER_ROLE (the API's custodial hot wallet). Defaults to account #1,
 *            which matches the local Hardhat node. MUST be set explicitly for Sepolia.
 */
export default buildModule('CertiChainRegistryModule', (m) => {
  const admin = m.getParameter('admin', m.getAccount(0));
  const issuer = m.getParameter('issuer', m.getAccount(1));

  const registry = m.contract('CertiChainRegistry', [admin, issuer]);

  return { registry };
});
