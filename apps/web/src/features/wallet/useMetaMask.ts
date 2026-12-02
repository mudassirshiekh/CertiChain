import { useCallback, useEffect, useRef, useState } from 'react';
import { connectWithMetaMaskMobile } from '@/lib/metamaskConnect';
import {
  discoverWallets,
  getChainId,
  isMetaMaskRdns,
  listenForWallets,
  requestAccount,
  revokeAccountAccess,
  sendTransaction,
  signMessage,
  switchChain,
  toWalletError,
  WalletError,
  type Eip1193Provider,
} from '@/lib/wallet';

export type WalletStatus =
  'detecting' | 'unavailable' | 'disconnected' | 'connecting' | 'connected';

/**
 * MetaMask connection state for one screen. Connecting is always an explicit user action;
 * the hook then follows MetaMask's account and network changes.
 */
export function useMetaMask() {
  const [provider, setProviderState] = useState<Eip1193Provider | null>(null);
  // Every operation reads the provider from this ref, so a provider adopted mid-flow (MetaMask
  // Connect) is used immediately and one session never mixes two wallets.
  const providerRef = useRef<Eip1193Provider | null>(null);
  const setProvider = useCallback(
    (
      next: Eip1193Provider | null | ((current: Eip1193Provider | null) => Eip1193Provider | null),
    ) => {
      const value = typeof next === 'function' ? next(providerRef.current) : next;
      providerRef.current = value;
      setProviderState(value);
    },
    [],
  );
  const [status, setStatus] = useState<WalletStatus>('detecting');
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [others, setOthers] = useState<string[]>([]);
  const connected = useRef(false);

  useEffect(() => {
    let active = true;
    void discoverWallets().then(({ metamask, others: found }) => {
      if (!active) return;
      setOthers(found);
      setProvider(metamask);
      setStatus(metamask ? 'disconnected' : 'unavailable');
    });
    // The extension can announce itself late (slow start-up): adopt it, but never replace a
    // provider that is already in use, so one session always talks to the same wallet.
    const stop = listenForWallets((wallet) => {
      if (!active || !isMetaMaskRdns(wallet.rdns)) return;
      setProvider((current) => current ?? wallet.provider);
      setStatus((current) => (current === 'unavailable' ? 'disconnected' : current));
    });
    return () => {
      active = false;
      stop();
    };
  }, [setProvider]);

  useEffect(() => {
    if (!provider) return;
    const onAccounts = (...args: unknown[]) => {
      if (!connected.current) return;
      const next = (args[0] as string[] | undefined)?.[0];
      if (next) {
        setAddress(next.toLowerCase());
      } else {
        // The user disconnected this site in MetaMask
        connected.current = false;
        setAddress(null);
        setChainId(null);
        setStatus('disconnected');
      }
    };
    const onChain = (...args: unknown[]) => {
      if (connected.current) setChainId(parseInt(String(args[0]), 16));
    };
    provider.on?.('accountsChanged', onAccounts);
    provider.on?.('chainChanged', onChain);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }, [provider]);

  const requireProvider = useCallback(() => {
    const current = providerRef.current;
    if (!current) {
      throw new WalletError('NOT_INSTALLED', 'MetaMask is not installed in this browser.');
    }
    return current;
  }, []);

  const connectWith = useCallback(async (p: Eip1193Provider) => {
    setStatus('connecting');
    try {
      const account = await requestAccount(p);
      const chain = await getChainId(p);
      connected.current = true;
      setAddress(account);
      setChainId(chain);
      setStatus('connected');
      return { address: account, chainId: chain };
    } catch (err) {
      setStatus(connected.current ? 'connected' : 'disconnected');
      throw toWalletError(err);
    }
  }, []);

  const connect = useCallback(() => connectWith(requireProvider()), [connectWith, requireProvider]);

  /** Browsers without the extension (Safari, phones): MetaMask Connect (app deep link or QR code). */
  const connectMobile = useCallback(
    async (targetChainId: number) => {
      setStatus('connecting');
      try {
        const mobile = await connectWithMetaMaskMobile(targetChainId);
        setProvider(mobile);
        return await connectWith(mobile);
      } catch (err) {
        setStatus(
          connected.current ? 'connected' : providerRef.current ? 'disconnected' : 'unavailable',
        );
        throw toWalletError(err);
      }
    },
    [connectWith, setProvider],
  );

  /** Forgets the account in this app (and asks MetaMask to drop the site's access). */
  const disconnect = useCallback(async () => {
    connected.current = false;
    setAddress(null);
    setChainId(null);
    setStatus(provider ? 'disconnected' : 'unavailable');
    if (provider) await revokeAccountAccess(provider);
  }, [provider]);

  const switchNetwork = useCallback(
    async (target: number) => {
      const p = requireProvider();
      await switchChain(p, target);
      const chain = await getChainId(p);
      setChainId(chain);
      return chain;
    },
    [requireProvider],
  );

  const sign = useCallback(
    (account: string, message: string) => signMessage(requireProvider(), account, message),
    [requireProvider],
  );

  const sendTx = useCallback(
    (account: string, tx: { to: string; data: string; gasLimit?: string }) =>
      sendTransaction(requireProvider(), account, tx),
    [requireProvider],
  );

  return {
    status,
    address,
    chainId,
    otherWallets: others,
    connect,
    connectMobile,
    disconnect,
    switchNetwork,
    sign,
    sendTx,
  };
}

export type MetaMask = ReturnType<typeof useMetaMask>;
