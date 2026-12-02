/**
 * BSC Testnet PRODUCTION-role registry helper (separate from the sandbox registry). Subcommands:
 *   generate [--manager 0x..]  create admin/relayer/attester wallets in ../../.production-wallets.local.json
 *                              (git-ignored; keys are never printed). The manager is YOUR MetaMask test wallet.
 *   params                     write ignition/parameters/bscTestnet.json (public addresses only)
 *   preflight                  read-only checks, gas estimate and funding table (sends nothing)
 *   simulate                   deploy the real Ignition module on the in-process Hardhat network (no real chain)
 *   deploy --i-approve-broadcast   broadcasts the deployment to chain 97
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
  getAddress,
  isAddress,
} from 'ethers';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const FILE = here('../../../.production-wallets.local.json');
const SANDBOX_PARAMS = here('../ignition/parameters/bscTestnetSandbox.json');
const PARAMS = here('../ignition/parameters/bscTestnet.json');
const ARTIFACT = here('../artifacts/contracts/CertiChainRegistryV2.sol/CertiChainRegistryV2.json');
const DEFAULT_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const MODULE = 'CertiChainRegistryV2ProductionModule';
const results = [];
const check = (ok, text, warn = false) => {
  results.push({ ok, warn });
  console.log(`${ok ? 'PASS' : warn ? 'WARN' : 'FAIL'}  ${text}`);
};
const load = () => {
  if (!existsSync(FILE)) throw new Error('Missing .production-wallets.local.json (run `generate`)');
  return JSON.parse(readFileSync(FILE, 'utf8'));
};
const devAddresses = () => {
  const m = Mnemonic.fromPhrase('test test test test test test test test test test test junk');
  return new Set(
    Array.from({ length: 20 }, (_, i) =>
      HDNodeWallet.fromMnemonic(m, `m/44'/60'/0'/0/${i}`).address.toLowerCase(),
    ),
  );
};
const sandboxAddresses = () => {
  try {
    return Object.values(
      JSON.parse(readFileSync(SANDBOX_PARAMS, 'utf8')).CertiChainRegistryV2SandboxModule,
    ).map((a) => a.toLowerCase());
  } catch {
    return [];
  }
};

function generate() {
  if (existsSync(FILE))
    throw new Error('.production-wallets.local.json already exists; refusing to overwrite');
  const i = process.argv.indexOf('--manager');
  const manager = i > 0 ? process.argv[i + 1] : null;
  if (manager && !isAddress(manager)) throw new Error('--manager is not a valid address');
  const avoid = new Set([...devAddresses(), ...sandboxAddresses()]);
  const make = () => {
    const w = Wallet.createRandom();
    if (avoid.has(w.address.toLowerCase())) return make();
    return { address: w.address, privateKey: w.privateKey };
  };
  const file = {
    note: 'Production-role testnet wallets (chain 97). Git-ignored. Never share the keys.',
    rpcUrl: DEFAULT_RPC,
    admin: make(),
    relayer: make(),
    attester: make(),
    manager: { address: manager ? getAddress(manager) : null },
  };
  writeFileSync(FILE, JSON.stringify(file, null, 2) + '\n');
  console.log('Generated admin, relayer and attester wallets (keys stored locally, not printed).');
  if (!manager)
    console.log(
      'Manager address not set yet: re-run params after adding "manager.address" (your MetaMask test wallet).',
    );
  table(file);
}

function table(file) {
  const purpose = {
    admin: 'Deployer and DEFAULT_ADMIN_ROLE. Key stays on this PC only.',
    relayer:
      'RELAYER_ROLE: API hot wallet that sends anchoring transactions (server secret ISSUER_PRIVATE_KEY).',
    attester:
      'ATTESTER_ROLE: co-signs wallet-issued batches; never sends transactions (server secret ATTESTER_PRIVATE_KEY).',
    manager:
      'ISSUER_MANAGER_ROLE: your MetaMask test wallet; approves institution wallets. Server never holds it.',
  };
  for (const r of ['admin', 'relayer', 'attester', 'manager'])
    console.log(`${r.padEnd(9)} ${file[r]?.address ?? '(not set)'}  ${purpose[r]}`);
}

function paramsOf(file) {
  const a = (r) => file[r]?.address;
  return {
    admin: a('admin'),
    relayer: a('relayer'),
    issuerManager: a('manager'),
    attester: a('attester'),
  };
}

function writeParams() {
  const p = paramsOf(load());
  if (Object.values(p).some((v) => !v))
    throw new Error('Every role needs an address (set manager.address)');
  writeFileSync(PARAMS, JSON.stringify({ [MODULE]: p }, null, 2) + '\n');
  console.log('Wrote ignition/parameters/bscTestnet.json (public addresses only)');
}

function distinctness(p) {
  const addrs = Object.values(p).map((a) => a?.toLowerCase());
  check(addrs.every(Boolean) && new Set(addrs).size === 4, 'Four different wallets, one per role');
  const dev = devAddresses();
  check(!addrs.some((a) => dev.has(a)), 'No role uses a public Hardhat development wallet');
  const sb = new Set(sandboxAddresses());
  check(
    !addrs.some((a) => sb.has(a)),
    'No role reuses a sandbox wallet (registries stay isolated)',
  );
}

async function preflight() {
  const file = load();
  const p = paramsOf(file);
  let keysOk = true;
  for (const r of ['admin', 'relayer', 'attester']) {
    try {
      keysOk &&= new Wallet(file[r].privateKey).address === file[r].address;
    } catch {
      keysOk = false;
    }
  }
  check(keysOk, 'Each stored private key matches its address');
  distinctness(p);
  check(!!file.manager?.address, 'Manager (MetaMask test wallet) address is set');
  check(existsSync(ARTIFACT), 'Contract is compiled (npx hardhat build)');
  check(
    !existsSync(here('../ignition/deployments/production-bsc-testnet')),
    'No earlier production deployment record would be overwritten',
  );
  const provider = new JsonRpcProvider(file.rpcUrl || DEFAULT_RPC, undefined, {
    staticNetwork: false,
  });
  try {
    const net = await provider.getNetwork();
    check(net.chainId === 97n, `RPC reports BSC Testnet (chain id ${net.chainId})`);
    if (net.chainId !== 97n) return finish();
    const price = (await provider.getFeeData()).gasPrice ?? 0n;
    let gas = 0n;
    const est = { ...p, issuerManager: p.issuerManager ?? Wallet.createRandom().address }; // estimate only
    if (existsSync(ARTIFACT) && Object.values(est).every(Boolean)) {
      const art = JSON.parse(readFileSync(ARTIFACT, 'utf8'));
      const tx = await new ContractFactory(art.abi, art.bytecode).getDeployTransaction(
        est.admin,
        est.relayer,
        est.issuerManager,
        est.attester,
      );
      gas = await provider.estimateGas({ from: est.admin, data: tx.data });
    }
    const cost = gas * price;
    console.log(
      `\nGas price ${formatUnits(price, 'gwei')} gwei; deployment ${gas} gas = ${formatEther(cost)} tBNB.`,
    );
    console.log(
      'Initial roles are set by the constructor: no extra role-configuration transactions.\n',
    );
    const need = {
      admin: cost * 2n + 5_000_000_000_000_000n, // 2x deployment fee headroom + 0.005 (verification retries, safety)
      relayer: 30_000_000_000_000_000n, // 0.03: hundreds of anchoring transactions at this gas price
      attester: 0n,
      manager: 10_000_000_000_000_000n, // 0.01: wallet authorisations
    };
    for (const r of ['admin', 'relayer', 'attester', 'manager']) {
      const addr = p[{ manager: 'issuerManager' }[r] ?? r];
      const bal = addr ? await provider.getBalance(addr) : 0n;
      const top = need[r] > bal ? need[r] - bal : 0n;
      console.log(
        `${r.padEnd(9)} ${addr}  balance ${formatEther(bal)}  recommended ${formatEther(need[r])}  to send ${formatEther(top)} tBNB`,
      );
    }
    const sb = JSON.parse(readFileSync(SANDBOX_PARAMS, 'utf8')).CertiChainRegistryV2SandboxModule;
    console.log('\nExisting sandbox wallets (read-only):');
    for (const [r, a] of Object.entries(sb))
      console.log(`${r.padEnd(14)} ${a}  ${formatEther(await provider.getBalance(a))} tBNB`);
  } catch (err) {
    if (process.env.DEBUG_PREFLIGHT) console.error(err);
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

function simulate() {
  // Throwaway addresses on the in-process Hardhat network: nothing real is touched
  const w = Array.from({ length: 4 }, () => Wallet.createRandom().address);
  const tmp = here('../ignition/parameters/_simulation.json');
  writeFileSync(
    tmp,
    JSON.stringify({
      [MODULE]: { admin: w[0], relayer: w[1], issuerManager: w[2], attester: w[3] },
    }),
  );
  const r = spawnSync(
    'npx',
    [
      'hardhat',
      'ignition',
      'deploy',
      'ignition/modules/CertiChainRegistryV2Production.ts',
      '--parameters',
      'ignition/parameters/_simulation.json',
    ],
    { input: 'y\n', stdio: ['pipe', 'inherit', 'inherit'], shell: true, cwd: here('..') },
  );
  spawnSync(process.platform === 'win32' ? 'del' : 'rm', ['"' + tmp + '"'], { shell: true });
  process.exit(r.status ?? 1);
}

function deploy() {
  if (!process.argv.includes('--i-approve-broadcast')) {
    console.error(
      'Refusing to broadcast without --i-approve-broadcast (this sends real testnet transactions).',
    );
    process.exit(2);
  }
  const file = load();
  const r = spawnSync(
    'npx',
    [
      'hardhat',
      'ignition',
      'deploy',
      'ignition/modules/CertiChainRegistryV2Production.ts',
      '--network',
      'bscTestnet',
      '--deployment-id',
      'production-bsc-testnet',
      '--parameters',
      'ignition/parameters/bscTestnet.json',
    ],
    {
      env: {
        ...process.env,
        BSC_TESTNET_DEPLOYER_PRIVATE_KEY: file.admin.privateKey,
        BSC_TESTNET_RPC_URL: file.rpcUrl || DEFAULT_RPC,
        ETHERSCAN_API_KEY: 'unset',
      },
      input: 'y\n',
      stdio: ['pipe', 'inherit', 'inherit'],
      shell: true,
      cwd: here('..'),
    },
  );
  process.exit(r.status ?? 1);
}

const cmd = process.argv[2];
if (cmd === 'generate') generate();
else if (cmd === 'params') writeParams();
else if (cmd === 'preflight') await preflight();
else if (cmd === 'simulate') simulate();
else if (cmd === 'deploy') deploy();
else
  console.log(
    'Usage: production.mjs generate [--manager 0x..] | params | preflight | simulate | deploy --i-approve-broadcast',
  );
