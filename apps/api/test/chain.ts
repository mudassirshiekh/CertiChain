/**
 * Local Hardhat chain used by the integration tests. The keys below are Hardhat's public,
 * well-known development keys (they hold no real value anywhere) — never use them elsewhere.
 */
export const TEST_CHAIN = {
  port: 8547,
  chainId: 31337,
  rpcUrl: 'http://127.0.0.1:8547',
  adminKey: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  /** Account #1: the API's custodial signer (RELAYER_ROLE on registry v2, ISSUER_ROLE on v1). */
  issuerKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
  /** Account #2: ISSUER_MANAGER_ROLE on registry v2 (the platform admin's signing wallet). Never the relayer. */
  issuerManagerKey: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a',
  /** Account #5: holds no role on the registry (used to prove unauthorised transactions are refused). */
  outsiderKey: '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba',
  issuerManagerAddress: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  /** Account #3: the registry's attester key in tests. */
  attesterKey: '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6',
  /** Account #3: ATTESTER_ROLE on registry v2 (co-signs institution-wallet issuance). */
  attesterAddress: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
  /** First contract deployed by the admin account (nonce 0) on a fresh Hardhat node. */
  registryAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
  /**
   * A SECOND registry deployment (the sandbox): second contract of the admin account (nonce 1). It has
   * its own relayer (#4), issuer manager (#6) and attester (#7); none of them holds a role on the
   * first registry, and the first registry's relayer/attester hold no role on this one.
   */
  sandboxRegistryAddress: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
  sandboxIssuerKey: '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a',
  sandboxIssuerAddress: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
  sandboxManagerKey: '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  sandboxManagerAddress: '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
  sandboxAttesterKey: '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  sandboxAttesterAddress: '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
} as const;
