export { certiChainRegistryAbi, certiChainRegistryV1Abi } from './registryAbi.generated';
export { registryDeployments, registryDeploymentVersions } from './deployments.generated';

export const MAX_BATCH_SIZE = 100;

/** Permission bits of CertiChainRegistryV2 institution wallets. */
export const WALLET_PERMISSION_ISSUE = 1;
export const WALLET_PERMISSION_REVOKE = 2;
