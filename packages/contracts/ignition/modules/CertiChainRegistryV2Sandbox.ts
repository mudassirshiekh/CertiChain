import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Sandbox deployment of CertiChainRegistryV2 for public test networks. Unlike the local module, it
 * has NO default accounts: every role wallet must be given explicitly, so a single-key network
 * config can deploy it (the roles are only constructor arguments) and nothing silently falls back
 * to a development account. Use four different wallets (the contract refuses overlapping roles).
 */
export default buildModule('CertiChainRegistryV2SandboxModule', (m) => {
  const admin = m.getParameter<string>('admin');
  const relayer = m.getParameter<string>('relayer');
  const issuerManager = m.getParameter<string>('issuerManager');
  const attester = m.getParameter<string>('attester');

  const registry = m.contract('CertiChainRegistryV2', [admin, relayer, issuerManager, attester]);

  return { registry };
});
