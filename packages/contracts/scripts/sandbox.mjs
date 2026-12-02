/**
 * BSC Testnet sandbox registry helper. Subcommands:
 *   params     write ignition/parameters/bscTestnetSandbox.json from the local wallet file (addresses only)
 *   preflight  read-only checks (no transaction is ever sent)
 *   deploy     broadcasts the deployment; refuses to run without --i-approve-broadcast
 *
 * Keys live only in ../../.sandbox-wallets.local.json (git-ignored). They are never printed and are
 * handed to Hardhat as environment variables for the single deploy process.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ContractFactory,
  HDNodeWallet,
  JsonRpcProvider,
  Mnemonic,
  Wallet,
  formatEther,
  formatUnits,
  parseEther,
} from 'ethers';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const WALLETS = here('../../../.sandbox-wallets.local.json');
const PARAMS = here('../ignition/parameters/bscTestnetSandbox.json');
const ARTIFACT = here('../artifacts/contracts/CertiChainRegistryV2.sol/CertiChainRegistryV2.json');
const DEPLOYMENT = here('../ignition/deployments/sandbox-bsc-testnet');
const ROLES = ['admin', 'relayer', 'manager', 'attester'];
const DEFAULT_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const MIN = { admin: 0.01, relayer: 0.01, manager: 0.01 }; // tBNB

const results = [];
const check = (ok, text, warn = false) => {
  results.push({ ok, warn });
  console.log(`${ok ? 'PASS' : warn ? 'WARN' : 'FAIL'}  ${text}`);
};

function load() {
  if (!existsSync(WALLETS)) throw new Error('Missing .sandbox-wallets.local.json');
  return JSON.parse(readFileSync(WALLETS, 'utf8'));
}

function hardhatDevAddresses() {
  const m = Mnemonic.fromPhrase('test test test test test test test test test test test junk');
  return new Set(
    Array.from({ length: 20 }, (_, i) =>
      HDNodeWallet.fromMnemonic(m, `m/44'/60'/0'/0/${i}`).address.toLowerCase(),
    ),
  );
}

function wallets() {
  const w = load();
  const keys = new Map();
  for (const r of ROLES) {
    const addr = w[r]?.address;
    const key = w[r]?.privateKey;
    let derived = null;
    try {
      derived = new Wallet(key).address;
    } catch {
      /* reported below */
    }
    keys.set(r, { address: addr, derived, ok: !!derived && derived === addr });
  }
  return { file: w, keys };
}

function writeParams() {
  const { keys } = wallets();
  const a = (r) => keys.get(r).address;
  writeFileSync(
    PARAMS,
    JSON.stringify(
      {
        CertiChainRegistryV2SandboxModule: {
          admin: a('admin'),
          relayer: a('relayer'),
          issuerManager: a('manager'),
          attester: a('attester'),
        },
      },
      null,
      2,
    ) + '\n',
  );
  console.log('Wrote ignition/parameters/bscTestnetSandbox.json (public addresses only)');
}

async function preflight() {
  const { file, keys } = wallets();
  check(
    ROLES.every((r) => keys.get(r).ok),
    'Each stored private key matches its address',
  );
  const addrs = ROLES.map((r) => keys.get(r).address.toLowerCase());
  check(new Set(addrs).size === 4, 'The four roles use four different wallets');
  const dev = hardhatDevAddresses();
  check(!addrs.some((a) => dev.has(a)), 'No role uses a public Hardhat development wallet');

  let params = null;
  try {
    params = JSON.parse(readFileSync(PARAMS, 'utf8')).CertiChainRegistryV2SandboxModule;
  } catch {
    /* handled below */
  }
  check(
    !!params &&
      params.admin === keys.get('admin').address &&
      params.relayer === keys.get('relayer').address &&
      params.issuerManager === keys.get('manager').address &&
      params.attester === keys.get('attester').address,
    'Deployment parameters match the wallets (run `params` if not)',
  );
  check(existsSync(ARTIFACT), 'Contract is compiled (run `npx hardhat build` if not)');
  check(!existsSync(DEPLOYMENT), 'No earlier sandbox deployment record would be overwritten');
  check(
    !!file.etherscanApiKey,
    'Explorer API key present (optional: only for contract verification)',
    true,
  );

  const rpcUrl = file.rpcUrl || DEFAULT_RPC;
  check(/^https:\/\//.test(rpcUrl), 'RPC URL uses https');
  const provider = new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: false });
  try {
    const net = await provider.getNetwork();
    check(net.chainId === 97n, `RPC reports BSC Testnet (chain id ${net.chainId})`);
    if (net.chainId !== 97n) return finish();
    check(true, `RPC reachable, latest block ${await provider.getBlockNumber()}`);
    const balances = {};
    for (const r of ['admin', 'relayer', 'manager']) {
      const wei = await provider.getBalance(keys.get(r).address);
      balances[r] = wei;
      check(
        Number(formatEther(wei)) >= MIN[r],
        `${r} holds ${formatEther(wei)} tBNB (needs at least ${MIN[r]})`,
      );
    }
    if (existsSync(ARTIFACT) && params) {
      const art = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
      const factory = new ContractFactory(art.abi, art.bytecode);
      const tx = await factory.getDeployTransaction(
        params.admin,
        params.relayer,
        params.issuerManager,
        params.attester,
      );
      const gas = await provider.estimateGas({ from: params.admin, data: tx.data });
      const price = (await provider.getFeeData()).gasPrice ?? 0n;
      check(
        balances.admin >= (gas * price * 12n) / 10n,
        `Deployment needs about ${formatEther(gas * price)} tBNB (${gas} gas); admin balance is enough`,
      );
    }
    const code = await provider.getCode(keys.get('admin').address);
    check(code === '0x', 'Admin address is a plain wallet (no contract code)');
  } catch (err) {
    check(
      false,
      `RPC check failed: ${err instanceof Error ? err.message.split('\n')[0].slice(0, 120) : 'error'}`,
    );
  } finally {
    provider.destroy();
  }
  return finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok && !r.warn).length;
  console.log(
    failed
      ? `\n${failed} check(s) failed. Nothing was sent.`
      : '\nAll required checks passed. Nothing was sent.',
  );
  process.exitCode = failed ? 1 : 0;
}

function deploy() {
  if (!process.argv.includes('--i-approve-broadcast')) {
    console.error(
      'Refusing to broadcast without --i-approve-broadcast (this sends real testnet transactions).',
    );
    process.exit(2);
  }
  const { file } = wallets();
  const env = {
    ...process.env,
    BSC_TESTNET_DEPLOYER_PRIVATE_KEY: file.admin.privateKey,
    BSC_TESTNET_RPC_URL: file.rpcUrl || DEFAULT_RPC,
    ETHERSCAN_API_KEY: file.etherscanApiKey || 'unset',
  };
  const args = [
    'hardhat',
    'ignition',
    'deploy',
    'ignition/modules/CertiChainRegistryV2Sandbox.ts',
    '--network',
    'bscTestnet',
    '--deployment-id',
    'sandbox-bsc-testnet',
    '--parameters',
    'ignition/parameters/bscTestnetSandbox.json',
    ...(file.etherscanApiKey ? ['--verify'] : []),
  ];
  const r = spawnSync('npx', args, {
    env,
    input: 'y\n',
    stdio: ['pipe', 'inherit', 'inherit'],
    shell: true,
    cwd: here('..'),
  });
  process.exit(r.status ?? 1);
}

/** Moves test coins from the admin wallet to the relayer and manager. Plan only unless approved. */
async function fund() {
  const { file } = wallets();
  const SEND = { relayer: '0.03', manager: '0.03' };
  const provider = new JsonRpcProvider(file.rpcUrl || DEFAULT_RPC, 97, { staticNetwork: true });
  try {
    const net = await provider.getNetwork();
    if (net.chainId !== 97n) throw new Error('RPC is not BSC Testnet');
    const admin = new Wallet(file.admin.privateKey, provider);
    const fees = await provider.getFeeData();
    const price = fees.gasPrice ?? 0n;
    const transferFee = 21000n * price;
    const balance = await provider.getBalance(admin.address);
    const total = Object.values(SEND).reduce((s, v) => s + parseEther(v), 0n) + transferFee * 2n;
    console.log('Admin balance      ', formatEther(balance), 'tBNB');
    for (const [r, v] of Object.entries(SEND))
      console.log('Send to ' + r.padEnd(9), v, 'tBNB ->', file[r].address);
    console.log(
      'Transfer fee (each)',
      formatEther(transferFee),
      'tBNB at',
      formatUnits(price, 'gwei'),
      'gwei',
    );
    console.log(
      'Admin keeps        ',
      formatEther(balance - total),
      'tBNB before the deployment fee',
    );
    if (balance < total + parseEther('0.005'))
      throw new Error('Admin balance too low for this plan');
    if (!process.argv.includes('--i-approve-broadcast')) {
      console.log(
        'Plan only. Nothing was sent. Add --i-approve-broadcast to send these two transfers.',
      );
      return;
    }
    for (const [r, v] of Object.entries(SEND)) {
      const tx = await admin.sendTransaction({
        to: file[r].address,
        value: parseEther(v),
        gasLimit: 21000,
      });
      await tx.wait(1);
      console.log('Sent to ' + r + ': ' + tx.hash);
    }
  } finally {
    provider.destroy();
  }
}

const cmd = process.argv[2];
if (cmd === 'params') writeParams();
else if (cmd === 'preflight') await preflight();
else if (cmd === 'fund') await fund();
else if (cmd === 'deploy') deploy();
else
  console.log(
    'Usage: sandbox.mjs params | preflight | fund [--i-approve-broadcast] | deploy --i-approve-broadcast',
  );
