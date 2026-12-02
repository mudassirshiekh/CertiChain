import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export const TEST_API = 'http://api.test';
export const TEST_RPC = 'http://rpc.test/';
export const TEST_REGISTRY = '0x5fbdb2315678afecb367f032d93f642f64180aa3';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      // jsdom workers are heavy: more than two exhaust memory and cause timeouts on developer machines
      maxWorkers: 2,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      env: {
        VITE_API_URL: TEST_API,
        VITE_CHAIN_ID: '31337',
        VITE_CHAIN_RPC_URL: TEST_RPC,
        VITE_REGISTRY_ADDRESS: TEST_REGISTRY,
        // .env.local may list the real sandbox registry; tests stub their own
        VITE_EXTRA_REGISTRIES: '',
      },
    },
  }),
);
