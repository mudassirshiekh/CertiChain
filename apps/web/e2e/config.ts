/**
 * Shared E2E settings. Ports differ from `npm run dev` (5173/4000) and the API tests' chain
 * (8547) so a suite run never touches, or reuses, any other local server.
 */
export const E2E = {
  webPort: 5181,
  apiPort: 4101,
  chainPort: 8549,
  get webUrl() {
    return `http://localhost:${this.webPort}`;
  },
  get apiUrl() {
    return `http://localhost:${this.apiPort}`;
  },
  get rpcUrl() {
    return `http://127.0.0.1:${this.chainPort}`;
  },
  /** Throwaway credentials for the disposable E2E database only. */
  password: 'E2e-Only-Password-2026',
  users: {
    admin: 'admin@demo-university.test',
    issuer: 'issuer@demo-university.test',
    platform: 'platform@e2e.test',
  },
} as const;

export type E2eRole = keyof typeof E2E.users;
