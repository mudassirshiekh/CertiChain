import { useCallback, useEffect, useRef, useState } from 'react';
import { connectWithMetaMaskMobile } from '@/lib/metamaskConnect';
import {
  discoverWallets,
  chainName,
  getChainId,
  getPermittedAccounts,
  getPermittedChainIds,
  isMetaMaskRdns,
  listenForWallets,
  requestAccount,
  requestNetworkPermission,
  revokeAccountAccess,
  toHexChainId,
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
  // Providers with a network-permission prompt that has not been answered yet
  const permitting = useRef(new WeakSet<Eip1193Provider>());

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
        'MetaMask has not given this site access to your account. MetaMask may be locked, or this site was disconnected. Select the MetaMask button again to reconnect.',
        { details: 'eth_accounts: no account for this site' },
      );
    }
    setAddress(accounts[0]);
    throw new WalletError(
      'ACCOUNT_CHANGED',
      'The MetaMask account changed. Try again to continue with the current account.',
      { details: 'eth_accounts: a different account is selected' },
    );
  }, []);

  /**
   * MetaMask lets an account sign only on networks this site was permitted to use, and switching
   * to the network the site is already on does not add that permission. So before a signature or
   * transaction, read the permitted networks and, only if the current one is missing, ask MetaMask
   * once (its own prompt). Returns true when it asked.
   */
  const ensureNetworkAccess = useCallback(async (p: Eip1193Provider) => {
    const chain = await getChainId(p);
    const permitted = await getPermittedChainIds(p);
    if (!permitted || permitted.includes(chain)) return false;
    const details = `permitted networks: ${permitted.map(toHexChainId).join(', ') || 'none'}; site network: ${toHexChainId(chain)}`;
    if (permitting.current.has(p)) {
      throw new WalletError(
        'PENDING',
        'MetaMask is already asking to allow this network. Open MetaMask to approve or reject it.',
        { details },
      );
    }
    permitting.current.add(p);
    try {
      await requestNetworkPermission(p, [...new Set([...permitted, chain])]);
    } finally {
      permitting.current.delete(p);
    }
    const after = await getPermittedChainIds(p);
    if (after && !after.includes(chain)) {
      throw new WalletError(
        'NETWORK_NOT_PERMITTED',
        `MetaMask has not allowed this site to use your account on ${chainName(chain)}. Select the MetaMask button again and allow ${chainName(chain)} when MetaMask asks.`,
        { details },
      );
    }
    return true;
  }, []);

  /** Account permitted, network permitted, and still the same account after any new grant. */
  const readyToSign = useCallback(
    async (p: Eip1193Provider, account: string) => {
      await assertPermitted(p, account);
      if (await ensureNetworkAccess(p)) await assertPermitted(p, account);
    },
    [assertPermitted, ensureNetworkAccess],
  );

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
          await readyToSign(p, account);
          return signMessage(p, account, message);
        });
      } finally {
        signing.current.delete(p);
      }
    },
    [guarded, readyToSign, requireProvider],
  );

  const sendTx = useCallback(
    (account: string, tx: { to: string; data: string; gasLimit?: string }) => {
      const p = requireProvider();
      return guarded(async () => {
        await readyToSign(p, account);
        return sendTransaction(p, account, tx);
      });
    },
    [guarded, readyToSign, requireProvider],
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
