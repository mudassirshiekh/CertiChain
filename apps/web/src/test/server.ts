import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { Certificate, Me } from '@/lib/types';

/** Test-only HTTP interception (network layer). The app code under test is unchanged. */
export const server = setupServer();

export const API = (path: string) => `http://api.test${path}`;

export const apiError = (status: number, code: string, message: string, details?: unknown) =>
  HttpResponse.json({ error: { code, message, details } }, { status });

export function meFixture(
  overrides: Partial<Me['user']> = {},
  institution: Partial<NonNullable<Me['institution']>> | null = {},
): Me {
  return {
    user: {
      id: 'u1',
      name: 'Alice Admin',
      email: 'alice@alpha.edu',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      institutionId: 'i1',
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    },
    institution:
      institution === null
        ? null
        : {
            id: 'i1',
            name: 'Alpha University',
            slug: 'alpha-university',
            contactEmail: 'registrar@alpha.edu',
            website: null,
            description: null,
            logoMimeType: null,
            publicProfileEnabled: false,
            publicProfileEnabledAt: null,
            status: 'APPROVED',
            statusReason: null,
            onchainIssuerId: `0x${'ab'.repeat(32)}`,
            isDemo: false,
            approvedAt: '2026-01-02T00:00:00.000Z',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            ...institution,
          },
    authMethods: { password: true, wallets: 0 },
  };
}

export const mockMe = (me: Me | null) =>
  server.use(
    http.get(API('/api/auth/me'), () =>
      me ? HttpResponse.json(me) : apiError(401, 'UNAUTHENTICATED', 'Authentication required'),
    ),
  );

export function certificateFixture(overrides: Partial<Certificate> = {}): Certificate {
  return {
    id: 'c1',
    code: 'CC-ABCD-EFGH-JKMN-PQRS',
    status: 'ISSUED',
    expired: false,
    expiringSoon: false,
    recipientName: 'Grace Hopper',
    title: 'Compiler Design',
    description: null,
    grade: null,
    issueDate: '2026-06-30',
    expiryDate: null,
    recipient: {
      id: 'r1',
      fullName: 'Grace Hopper',
      email: 'grace@example.com',
      externalRef: null,
    },
    template: { id: 't1', name: 'Modern', layout: 'MODERN' },
    batchId: null,
    issuedBy: { id: 'u1', name: 'Alice Admin' },
    verifyUrl: 'http://localhost:5173/verify/CC-ABCD-EFGH-JKMN-PQRS',
    pdfReady: true,
    blockchain: {
      certIdHash: `0x${'11'.repeat(32)}`,
      dataHash: `0x${'22'.repeat(32)}`,
      fileHash: `0x${'33'.repeat(32)}`,
      chainId: 31337,
      contractAddress: '0x5fbdb2315678afecb367f032d93f642f64180aa3',
      txHash: `0x${'44'.repeat(32)}`,
      blockNumber: '7',
      anchoredAt: '2026-07-01T10:00:00.000Z',
      explorerUrl: null,
    },
    revocation: null,
    replaces: null,
    replacedBy: null,
    createdAt: '2026-06-30T10:00:00.000Z',
    updatedAt: '2026-06-30T10:00:00.000Z',
    ...overrides,
  };
}
