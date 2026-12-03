/**
 * Supported EVM chains: one source of truth for the API, the web app and (later) wallet network
 * switching. Values for BSC Testnet are from BNB Chain's wallet configuration docs:
 * https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/
 *
 * RPC URLs listed here are PUBLIC endpoints suitable for wallets (wallet_addEthereumChain).
 * Server-side RPC access uses CHAIN_RPC_URL from the environment, never these defaults.
 */
export interface ChainInfo {
  chainId: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: 18 };
  /** Block explorer base URL without trailing slash; null when the chain has none. */
  explorerUrl: string | null;
  publicRpcUrls: readonly string[];
  testnet: boolean;
}

export const ETHEREUM_CHAIN_ID = 1;
export const SEPOLIA_CHAIN_ID = 11155111;
export const BSC_TESTNET_CHAIN_ID = 97;
export const LOCAL_CHAIN_ID = 31337;

export const CHAINS: Readonly<Record<number, ChainInfo>> = {
  [ETHEREUM_CHAIN_ID]: {
    chainId: ETHEREUM_CHAIN_ID,
    name: 'Ethereum',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: 'https://etherscan.io',
    publicRpcUrls: [],
    testnet: false,
  },
  [SEPOLIA_CHAIN_ID]: {
    chainId: SEPOLIA_CHAIN_ID,
    name: 'Sepolia',
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: 'https://sepolia.etherscan.io',
    publicRpcUrls: [],
    testnet: true,
  },
  [BSC_TESTNET_CHAIN_ID]: {
    chainId: BSC_TESTNET_CHAIN_ID,
    name: 'BNB Smart Chain Testnet',
    nativeCurrency: { name: 'Test BNB', symbol: 'tBNB', decimals: 18 },
    explorerUrl: 'https://testnet.bscscan.com',
    publicRpcUrls: ['https://data-seed-prebsc-1-s1.bnbchain.org:8545'],
    testnet: true,
  },
  [LOCAL_CHAIN_ID]: {
    chainId: LOCAL_CHAIN_ID,
    name: 'Local Hardhat',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: null,
    publicRpcUrls: ['http://127.0.0.1:8545'],
    testnet: true,
  },
};

export const getChain = (chainId: number | null | undefined): ChainInfo | null =>
  chainId === null || chainId === undefined ? null : (CHAINS[chainId] ?? null);

const isHash = (value: string) => /^0x[0-9a-fA-F]{64}$/.test(value);
const isAddress = (value: string) => /^0x[0-9a-fA-F]{40}$/.test(value);

/** Block explorer link for a transaction, or null when unknown chain, no explorer or bad hash. */
export function explorerTxUrl(chainId: number | null, txHash: string | null): string | null {
  const base = getChain(chainId)?.explorerUrl;
  return base && txHash && isHash(txHash) ? `${base}/tx/${txHash}` : null;
}

/** Block explorer link for an address (e.g. the registry contract), or null. */
export function explorerAddressUrl(chainId: number | null, address: string | null): string | null {
  const base = getChain(chainId)?.explorerUrl;
  return base && address && isAddress(address) ? `${base}/address/${address}` : null;
}

/** The chain's name when it is a test network (its records are not production credentials). */
export function testNetworkName(chainId: number | null | undefined): string | null {
  if (chainId === null || chainId === undefined) return null;
  const chain = CHAINS[chainId];
  return chain?.testnet ? chain.name : null;
}
