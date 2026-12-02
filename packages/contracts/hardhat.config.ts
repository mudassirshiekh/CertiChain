import hardhatToolboxMochaEthersPlugin from '@nomicfoundation/hardhat-toolbox-mocha-ethers';
import { configVariable, defineConfig } from 'hardhat/config';

const compiler = {
  version: '0.8.28',
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: 'cancun',
  },
};

// Secrets are read lazily via configVariable(): from the encrypted Hardhat keystore
// (`npx hardhat keystore set NAME`) or from environment variables. They are only
// required when that public network is actually used.
//
// EVM target `cancun` is supported on BSC since the Tycho hard fork (testnet: April 2024),
// which added MCOPY (BEP-342 / EIP-5656) and transient storage (BEP-343 / EIP-1153).
export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: compiler,
      production: compiler,
    },
  },
  networks: {
    localhost: {
      type: 'http',
      chainType: 'l1',
      url: 'http://127.0.0.1:8545',
    },
    sepolia: {
      type: 'http',
      chainType: 'l1',
      chainId: 11155111,
      url: configVariable('SEPOLIA_RPC_URL'),
      accounts: [configVariable('SEPOLIA_DEPLOYER_PRIVATE_KEY')],
    },
    // BNB Smart Chain Testnet ("Chapel"). Not an Ethereum L1, hence the generic chain type.
    bscTestnet: {
      type: 'http',
      chainType: 'generic',
      chainId: 97,
      url: configVariable('BSC_TESTNET_RPC_URL'),
      accounts: [configVariable('BSC_TESTNET_DEPLOYER_PRIVATE_KEY')],
    },
  },
  // hardhat-verify uses the Etherscan V2 multichain API: one ETHERSCAN_API_KEY also verifies
  // contracts on BscScan (chain 97).
  verify: {
    etherscan: {
      apiKey: configVariable('ETHERSCAN_API_KEY'),
    },
  },
});
