import { CHAINS } from '@certichain/shared';
import { toHexChainId, toWalletError, WalletError, type Eip1193Provider } from './wallet';

/**
 * Fallback for browsers that cannot run the MetaMask extension (Safari, mobile browsers, Firefox
 * for Android…). MetaMask Connect opens the MetaMask mobile app through a deep link on phones, and
 * shows a QR code to scan with the app on desktop. The library is large, so it is only fetched when
 * someone chooses this route. Analytics are switched off; nothing about the user is shared.
 */
export async function connectWithMetaMaskMobile(chainId: number): Promise<Eip1193Provider> {
  const supported = Object.values(CHAINS)
    .filter((c) => c.publicRpcUrls.length > 0)
    .map((c) => [toHexChainId(c.chainId), c.publicRpcUrls[0]!] as const);
  try {
    const { createEVMClient } = await import('@metamask/connect-evm');
    const client = await createEVMClient({
      dapp: { name: 'CertiChain', url: window.location.origin },
      api: { supportedNetworks: Object.fromEntries(supported) as Record<`0x${string}`, string> },
      analytics: { enabled: false },
      // Chosen on purpose (extension broken, Safari, phone): never route back into the extension
      ui: { preferExtension: false },
      skipAutoAnnounce: true,
    });
    await client.connect({ chainIds: [toHexChainId(chainId) as `0x${string}`] });
    return client.getProvider() as unknown as Eip1193Provider;
  } catch (err) {
    if (err instanceof WalletError) throw err;
    throw toWalletError(err);
  }
}
