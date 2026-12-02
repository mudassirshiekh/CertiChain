import { useCallback, useEffect, useRef, useState } from 'react';
import { connectWithMetaMaskMobile } from '@/lib/metamaskConnect';
import {
  discoverWallets,
  getChainId,
  getPermittedAccounts,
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
 * the hook then follows MetaMask's account, network and disconnect events.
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
  // Providers with a signature prompt that has not been answered yet
  const signing = useRef(new WeakSet<Eip1193Provider>());

  /** Forgets the cached account, so the next user action asks MetaMask for access again. */
  const reset = useCallback(() => {
    connected.current = false;
    setAddress(null);
    setChainId(null);
    setStatus(providerRef.current ? 'disconnected' : 'unavailable');
  }, []);

  /** Runs a wallet call; losing access or the connection invalidates the cached state. */
  const guarded = useCallback(
    async <T>(operation: () => Promise<T>): Promise<T> => {
      try {
        return await operation();
      } catch (err) {
        const error = toWalletError(err);
        if (error.code === 'NO_ACCOUNT' || error.code === 'DISCONNECTED') reset();
        throw error;
      }
    },
    [reset],
  );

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
      // An empty list: the user removed this site's access in MetaMask, or locked the wallet
      if (next) setAddress(next.toLowerCase());
      else reset();
    };
    const onChain = (...args: unknown[]) => {
      const next = parseInt(String(args[0]), 16);
      if (connected.current && Number.isFinite(next)) setChainId(next);
    };
    const onDisconnect = () => {
      if (connected.current) reset();
    };
    provider.on?.('accountsChanged', onAccounts);
    provider.on?.('chainChanged', onChain);
    provider.on?.('disconnect', onDisconnect);
    return () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
      provider.removeListener?.('disconnect', onDisconnect);
    };
  }, [provider, reset]);

  const requireProvider = useCallback(() => {
    const current = providerRef.current;
    if (!current) {
      throw new WalletError('NOT_INSTALLED', 'MetaMask is not installed in this browser.');
    }
    return current;
  }, []);

  const connectWith = useCallback(
    async (p: Eip1193Provider) => {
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
        const error = toWalletError(err);
        if (error.code === 'NO_ACCOUNT') reset();
        else setStatus(connected.current ? 'connected' : 'disconnected');
        throw error;
      }
    },
    [reset],
  );

  const connect = useCallback(() => connectWith(requireProvider()), [connectWith, requireProvider]);

  /**
   * Call from a user action before using the wallet. A cached connection is checked with
   * `eth_accounts`; MetaMask is asked for access (`eth_requestAccounts`) only when there is none.
   */
  const ensureConnection = useCallback(async () => {
    const p = requireProvider();
    if (!connected.current) return connectWith(p);
    const current = await guarded(async () => {
      const [account] = await getPermittedAccounts(p);
      return account ? { address: account, chainId: await getChainId(p) } : null;
    });
    if (!current) {
      reset();
      return connectWith(p);
    }
    setAddress(current.address);
    setChainId(current.chainId);
    return current;
  }, [connectWith, guarded, requireProvider, reset]);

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
    reset();
    if (provider) await revokeAccountAccess(provider);
  }, [provider, reset]);

  const switchNetwork = useCallback(
    async (target: number) => {
      const p = requireProvider();
      const chain = await guarded(async () => {
        await switchChain(p, target);
        return getChainId(p);
      });
      setChainId(chain);
      return chain;
    },
    [guarded, requireProvider],
  );

  /** Refuses to prompt for an account the site may not (or may no longer) use. */
  const assertPermitted = useCallback(async (p: Eip1193Provider, account: string) => {
    const accounts = await getPermittedAccounts(p);
    if (accounts.includes(account.toLowerCase())) return;
    if (!accounts[0]) {
      throw new WalletError(
        'NO_ACCOUNT',
        'MetaMask has not given this site access to your account. Connect again.',
      );
    }
    setAddress(accounts[0]);
    throw new WalletError(
      'ACCOUNT_CHANGED',
      'The MetaMask account changed. Try again to continue with the current account.',
    );
  }, []);

  const sign = useCallback(
    async (account: string, message: string) => {
      const p = requireProvider();
      if (signing.current.has(p)) {
        throw new WalletError(
          'PENDING',
          'A signature request is already waiting. Open MetaMask to sign or reject it, or reload this page.',
        );
      }
      signing.current.add(p);
      try {
        return await guarded(async () => {
          await assertPermitted(p, account);
          return signMessage(p, account, message);
        });
      } finally {
        signing.current.delete(p);
      }
    },
    [assertPermitted, guarded, requireProvider],
  );

  const sendTx = useCallback(
    (account: string, tx: { to: string; data: string; gasLimit?: string }) => {
      const p = requireProvider();
      return guarded(async () => {
        await assertPermitted(p, account);
        return sendTransaction(p, account, tx);
      });
    },
    [assertPermitted, guarded, requireProvider],
  );

  return {
    status,
    address,
    chainId,
    otherWallets: others,
    connect,
    ensureConnection,
    connectMobile,
    disconnect,
    switchNetwork,
    sign,
    sendTx,
  };
}

export type MetaMask = ReturnType<typeof useMetaMask>;
