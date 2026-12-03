import { getChain } from '@certichain/shared';

/**
 * Minimal MetaMask client over the standard EIP-1193 provider interface: account, network and
 * permission reads, network switching, sign-in messages (personal_sign) and the contract calls the
 * server prepared. Signature and transaction verification happen on the server.
 */

export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
  isMetaMask?: boolean;
}

interface Eip6963ProviderDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193Provider;
}

export type WalletErrorCode =
  | 'NOT_INSTALLED'
  | 'REJECTED'
  | 'PENDING'
  | 'NO_ACCOUNT'
  | 'ACCOUNT_CHANGED'
  | 'NETWORK_NOT_PERMITTED'
  | 'UNSUPPORTED_CHAIN'
  | 'DISCONNECTED'
  | 'PROVIDER';

export class WalletError extends Error {
  /** Sanitised technical detail for support (no addresses, signatures or message text). */
  public readonly details?: string;

  constructor(
    public readonly code: WalletErrorCode,
    message: string,
    options?: { cause?: unknown; details?: string },
  ) {
    super(message, options);
    this.name = 'WalletError';
    this.details = options?.details;
  }
}

/** Removes addresses, hashes and signatures from wallet error text, so it is safe to copy. */
export function sanitizeWalletText(text: string) {
  return text
    .replace(/0x[0-9a-fA-F]{41,}/g, '0x…')
    .replace(/0x[0-9a-fA-F]{40}/g, '0x(address)')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function providerDetails(err: unknown, method?: string) {
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  const text = typeof message === 'string' ? sanitizeWalletText(message) : '';
  return `${method ?? 'request'}: code ${typeof code === 'number' ? code : 'none'}${text ? `, "${text}"` : ''}`;
}

/** Maps EIP-1193 / JSON-RPC provider errors to clear, user-facing messages. */
export function toWalletError(err: unknown, method?: string): WalletError {
  if (err instanceof WalletError) return err;
  const code = (err as { code?: number })?.code;
  const options = { cause: err, details: providerDetails(err, method) };
  switch (code) {
    case 4001:
      return new WalletError('REJECTED', 'You cancelled the request in MetaMask.', options);
    case -32002:
      return new WalletError(
        'PENDING',
        'MetaMask already has a request waiting. Open MetaMask to continue.',
        options,
      );
    case 4100:
      // MetaMask checks the account against the networks this site may use (EIP-1193 4100)
      return new WalletError(
        'NO_ACCOUNT',
        'MetaMask has not given this site access to your account on this network. Select the MetaMask button again to reconnect. If this keeps happening, disconnect this site in MetaMask, then connect again and allow the network when MetaMask asks.',
        options,
      );
    case 4900:
    case 4901:
      return new WalletError(
        'DISCONNECTED',
        'MetaMask is not connected to the network. Check MetaMask and try again.',
        options,
      );
    default:
      return new WalletError(
        'PROVIDER',
        'MetaMask could not complete the request. Try again.',
        options,
      );
  }
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export interface AnnouncedWallet {
  uuid: string;
  name: string;
  rdns: string;
  provider: Eip1193Provider;
}

/** Providers that also set `isMetaMask` for compatibility, or are not MetaMask in disguise. */
const IMPERSONATOR_FLAGS = [
  'isPhantom',
  'isBraveWallet',
  'isCoinbaseWallet',
  'isCoinbaseBrowser',
  'isRabby',
  'isTrust',
  'isTrustWallet',
  'isOkxWallet',
  'isOKExWallet',
  'isTokenPocket',
  'isExodus',
  'isFrame',
  'isOpera',
  'isZerion',
  'isBitKeep',
  'isBitget',
  'isMathWallet',
  'isSafePal',
  'isRainbow',
] as const;

type LooseProvider = Eip1193Provider & Record<string, unknown>;

/**
 * A provider counts as MetaMask only when it says so and no other wallet claims it. Phantom, Brave
 * Wallet, Coinbase Wallet and others set `isMetaMask = true` for compatibility, so that flag alone
 * must never select a provider.
 */
export function isGenuineMetaMask(provider: Eip1193Provider | undefined | null): boolean {
  if (!provider || (provider as LooseProvider).isMetaMask !== true) return false;
  return !IMPERSONATOR_FLAGS.some((flag) => (provider as LooseProvider)[flag] === true);
}

export const isMetaMaskRdns = (rdns: string) =>
  rdns === 'io.metamask' || rdns.startsWith('io.metamask.');

/**
 * Chooses MetaMask from everything the page can see. Order: an EIP-6963 announcement from MetaMask
 * (exact `io.metamask` first), then a genuine MetaMask among legacy injected providers
 * (`window.ethereum.providers`, `window.ethereum`). Returns null when only other wallets exist.
 */
export function selectMetaMask(
  announced: readonly AnnouncedWallet[],
  legacy: Eip1193Provider | undefined | null,
): Eip1193Provider | null {
  const exact = announced.find((w) => w.rdns === 'io.metamask');
  if (exact) return exact.provider;
  const family = announced.find((w) => isMetaMaskRdns(w.rdns));
  if (family) return family.provider;
  const list = (legacy as { providers?: Eip1193Provider[] } | null | undefined)?.providers;
  const fromList = Array.isArray(list) ? list.find(isGenuineMetaMask) : undefined;
  if (fromList) return fromList;
  return isGenuineMetaMask(legacy) ? legacy! : null;
}

export interface WalletDiscovery {
  metamask: Eip1193Provider | null;
  /** Names of other wallets found on the page (shown as "ignored", never used) */
  others: string[];
}

function legacyOthers(legacy: Eip1193Provider | undefined | null): string[] {
  if (!legacy || isGenuineMetaMask(legacy)) return [];
  const l = legacy as LooseProvider;
  if (l.isPhantom) return ['Phantom'];
  if (l.isBraveWallet) return ['Brave Wallet'];
  if (l.isCoinbaseWallet) return ['Coinbase Wallet'];
  return ['another wallet'];
}

/** Subscribes to EIP-6963 announcements and requests them. Returns an unsubscribe function. */
export function listenForWallets(onAnnounce: (wallet: AnnouncedWallet) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<Eip6963ProviderDetail>).detail;
    if (!detail?.info || !detail.provider) return;
    onAnnounce({ ...detail.info, provider: detail.provider });
  };
  window.addEventListener('eip6963:announceProvider', handler);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  return () => window.removeEventListener('eip6963:announceProvider', handler);
}

/**
 * Discovers MetaMask without ever choosing another wallet. Waits for EIP-6963 announcements (and for
 * the `ethereum#initialized` event that mobile in-app browsers fire late), returning as soon as
 * MetaMask is found or when `timeoutMs` passes.
 */
export function discoverWallets(timeoutMs = 1200): Promise<WalletDiscovery> {
  if (typeof window === 'undefined') return Promise.resolve({ metamask: null, others: [] });
  return new Promise((resolve) => {
    const announced = new Map<string, AnnouncedWallet>();
    let done = false;
    // Wallets may answer synchronously while we subscribe, before `stop` exists
    let stop: () => void = () => undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const evaluate = (final: boolean) => {
      if (done) return;
      const metamask = selectMetaMask([...announced.values()], window.ethereum);
      if (!metamask && !final) return;
      done = true;
      stop();
      clearTimeout(timer);
      window.removeEventListener('ethereum#initialized', onInit);
      const others = [
        ...new Set([
          ...[...announced.values()].filter((w) => !isMetaMaskRdns(w.rdns)).map((w) => w.name),
          ...legacyOthers(window.ethereum),
        ]),
      ];
      resolve({ metamask, others });
    };
    const onInit = () => evaluate(false);
    stop = listenForWallets((wallet) => {
      announced.set(wallet.uuid, wallet);
      evaluate(false);
    });
    if (done) stop();
    if (!done) window.addEventListener('ethereum#initialized', onInit);
    if (!done) timer = setTimeout(() => evaluate(true), timeoutMs);
    evaluate(false); // a legacy injected MetaMask needs no announcement
  });
}

/** MetaMask's provider, or null when it is not installed. Other wallets are never returned. */
export const discoverMetaMask = async (timeoutMs = 1200) =>
  (await discoverWallets(timeoutMs)).metamask;

async function call<T>(provider: Eip1193Provider, method: string, params?: unknown[]) {
  try {
    return (await provider.request({ method, ...(params && { params }) })) as T;
  } catch (err) {
    throw toWalletError(err, method);
  }
}

/** Asks MetaMask to connect (shows the account picker). Returns the lower-case address. */
export async function requestAccount(provider: Eip1193Provider): Promise<string> {
  const accounts = await call<string[]>(provider, 'eth_requestAccounts');
  const account = accounts?.[0];
  if (!account) throw new WalletError('NO_ACCOUNT', 'No MetaMask account was selected.');
  return account.toLowerCase();
}

/**
 * The accounts this site may use right now (lower-case). Never opens a MetaMask prompt: an empty
 * list means access was never granted, was removed, or the wallet is locked.
 */
export async function getPermittedAccounts(provider: Eip1193Provider): Promise<string[]> {
  const accounts = await call<string[]>(provider, 'eth_accounts');
  return Array.isArray(accounts) ? accounts.map((a) => a.toLowerCase()) : [];
}

export async function getChainId(provider: Eip1193Provider): Promise<number> {
  return parseInt(await call<string>(provider, 'eth_chainId'), 16);
}

export const toHexChainId = (chainId: number) => `0x${chainId.toString(16)}`;

interface WalletPermission {
  parentCapability?: string;
  caveats?: { type?: string; value?: unknown }[];
}

/**
 * The networks this site may use with its accounts, from EIP-2255 `wallet_getPermissions`
 * (MetaMask reports them as `endowment:permitted-chains`). MetaMask refuses to sign (4100) on a
 * network outside this list, even though `eth_accounts` still lists the account. `null`: the
 * wallet does not report networks, so there is nothing to check. Never opens a prompt.
 */
export async function getPermittedChainIds(provider: Eip1193Provider): Promise<number[] | null> {
  let permissions: unknown;
  try {
    permissions = await provider.request({ method: 'wallet_getPermissions' });
  } catch {
    return null;
  }
  if (!Array.isArray(permissions)) return null;
  const value = (permissions as WalletPermission[])
    .find((p) => p.parentCapability === 'endowment:permitted-chains')
    ?.caveats?.find((c) => c.type === 'restrictNetworkSwitching')?.value;
  if (!Array.isArray(value)) return null;
  return value.map((id) => parseInt(String(id), 16)).filter((id) => Number.isFinite(id));
}

/**
 * Asks MetaMask (EIP-2255 `wallet_requestPermissions`) to let this site use its account on these
 * networks. MetaMask shows its own connection prompt; nothing is granted without the user.
 */
export async function requestNetworkPermission(provider: Eip1193Provider, chainIds: number[]) {
  await call(provider, 'wallet_requestPermissions', [
    {
      eth_accounts: {},
      'endowment:permitted-chains': {
        caveats: [{ type: 'restrictNetworkSwitching', value: chainIds.map(toHexChainId) }],
      },
    },
  ]);
}

/** EIP-3085 parameters for adding a network MetaMask does not know yet. */
export function addChainParams(chainId: number) {
  const chain = getChain(chainId);
  if (!chain) throw new WalletError('UNSUPPORTED_CHAIN', 'This network is not supported.');
  return {
    chainId: toHexChainId(chainId),
    chainName: chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: [...chain.publicRpcUrls],
    ...(chain.explorerUrl && { blockExplorerUrls: [chain.explorerUrl] }),
  };
}

/** Switches MetaMask to `chainId`, adding the network first when MetaMask does not know it. */
export async function switchChain(provider: Eip1193Provider, chainId: number) {
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: toHexChainId(chainId) }],
    });
  } catch (err) {
    if ((err as { code?: number })?.code !== 4902) {
      throw toWalletError(err, 'wallet_switchEthereumChain');
    }
    await call(provider, 'wallet_addEthereumChain', [addChainParams(chainId)]);
  }
}

const utf8ToHex = (text: string) =>
  `0x${Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('')}`;

/** Signs a sign-in message (no transaction, no gas). MetaMask shows the readable text. */
export function signMessage(provider: Eip1193Provider, address: string, message: string) {
  return call<string>(provider, 'personal_sign', [utf8ToHex(message), address]);
}

/** Sends a contract call from the connected account. MetaMask shows it for approval; nothing is sent silently. */
export function sendTransaction(
  provider: Eip1193Provider,
  from: string,
  tx: { to: string; data: string; gasLimit?: string },
) {
  return call<string>(provider, 'eth_sendTransaction', [
    {
      from,
      to: tx.to,
      data: tx.data,
      value: '0x0',
      // The server measured this on the network; MetaMask still shows and lets the user change it
      ...(tx.gasLimit && { gas: `0x${BigInt(tx.gasLimit).toString(16)}` }),
    },
  ]);
}

/** Best effort: asks MetaMask to forget this site's account access. */
export async function revokeAccountAccess(provider: Eip1193Provider) {
  try {
    await provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] });
  } catch {
    // Older MetaMask versions do not support it; the app forgets the account either way
  }
}

export const METAMASK_DOWNLOAD_URL = 'https://metamask.io/download/';

/** Display name of a chain id ("Network 123" when unknown). */
export const chainName = (chainId: number) => getChain(chainId)?.name ?? `Network ${chainId}`;
