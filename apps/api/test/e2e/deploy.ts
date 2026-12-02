/** Deploys the registry to the E2E Hardhat node (argv[2] = RPC URL) and prints its address. */
import { assertLocalNode } from '../isolation';
import { deployRegistry } from '../registry';

const rpcUrl = process.argv[2];
if (!rpcUrl || !/^http:\/\/127\.0\.0\.1:\d+$/.test(rpcUrl)) {
  throw new Error('Usage: deploy.ts http://127.0.0.1:<port> (local chains only)');
}
await assertLocalNode(rpcUrl);
process.stdout.write(await deployRegistry(rpcUrl));
