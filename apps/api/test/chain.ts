/**
 * Local Hardhat chain used by the integration tests. The keys below are Hardhat's public,
 * well-known development keys (they hold no real value anywhere) — never use them elsewhere.
 */
export const TEST_CHAIN = {
  port: 8547,
  chainId: 31337,
  rpcUrl: 'http://127.0.0.1:8547',
  adminKey: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  issuerKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  /** First contract deployed by the admin account (nonce 0) on a fresh Hardhat node. */
  registryAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
} as const;
