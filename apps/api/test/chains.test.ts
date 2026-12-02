import {
  BSC_TESTNET_CHAIN_ID,
  CHAINS,
  explorerAddressUrl,
  getChain,
  LOCAL_CHAIN_ID,
  SEPOLIA_CHAIN_ID,
} from '@certichain/shared';
import { describe, expect, it } from 'vitest';
import { explorerTxUrl } from '../src/blockchain/client';

const TX = `0x${'ab'.repeat(32)}`;
const ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

describe('shared chain registry', () => {
  it('describes BSC Testnet with the values from BNB Chain documentation', () => {
    expect(getChain(BSC_TESTNET_CHAIN_ID)).toEqual({
      chainId: 97,
      name: 'BNB Smart Chain Testnet',
      nativeCurrency: { name: 'Test BNB', symbol: 'tBNB', decimals: 18 },
      explorerUrl: 'https://testnet.bscscan.com',
      publicRpcUrls: ['https://data-seed-prebsc-1-s1.bnbchain.org:8545'],
      testnet: true,
    });
  });

  it('keeps Ethereum, Sepolia and local chains', () => {
    expect(getChain(1)?.explorerUrl).toBe('https://etherscan.io');
    expect(getChain(SEPOLIA_CHAIN_ID)?.explorerUrl).toBe('https://sepolia.etherscan.io');
    expect(getChain(LOCAL_CHAIN_ID)?.explorerUrl).toBeNull();
    expect(getChain(56)).toBeNull(); // BSC mainnet is deliberately not configured (testnet only)
    expect(getChain(null)).toBeNull();
    for (const [id, chain] of Object.entries(CHAINS)) expect(chain.chainId).toBe(Number(id));
  });

  it('builds transaction links for every chain with an explorer (API helper)', () => {
    expect(explorerTxUrl(BSC_TESTNET_CHAIN_ID, TX)).toBe(`https://testnet.bscscan.com/tx/${TX}`);
    expect(explorerTxUrl(SEPOLIA_CHAIN_ID, TX)).toBe(`https://sepolia.etherscan.io/tx/${TX}`);
    expect(explorerTxUrl(1, TX)).toBe(`https://etherscan.io/tx/${TX}`);
    expect(explorerTxUrl(LOCAL_CHAIN_ID, TX)).toBeNull();
    expect(explorerTxUrl(999, TX)).toBeNull();
    expect(explorerTxUrl(BSC_TESTNET_CHAIN_ID, null)).toBeNull();
    expect(explorerTxUrl(null, TX)).toBeNull();
  });

  it('never builds links from malformed values', () => {
    expect(explorerTxUrl(BSC_TESTNET_CHAIN_ID, '0x1234')).toBeNull();
    expect(explorerTxUrl(BSC_TESTNET_CHAIN_ID, `${TX}/../../evil`)).toBeNull();
    expect(explorerAddressUrl(BSC_TESTNET_CHAIN_ID, ADDRESS)).toBe(
      `https://testnet.bscscan.com/address/${ADDRESS}`,
    );
    expect(explorerAddressUrl(BSC_TESTNET_CHAIN_ID, 'not-an-address')).toBeNull();
    expect(explorerAddressUrl(LOCAL_CHAIN_ID, ADDRESS)).toBeNull();
  });
});
