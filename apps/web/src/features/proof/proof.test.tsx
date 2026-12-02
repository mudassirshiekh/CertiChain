import type { BlockchainProof, CertificateTimeline, TransactionProof } from '@certichain/shared';
import { render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { VerifyPage } from '@/features/verify/VerifyPage';
import { TooltipProvider } from '@/components/ui/tooltip';
import { mockRegistry } from '@/test/chain-mock';
import { certificateAnswer } from '@/test/verify-api';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { TimelineView } from './LifecycleTimeline';
import { ProofView } from './ProofExplorer';

const HASH = `0x${'ab'.repeat(32)}`;
const tx = (over: Partial<TransactionProof> = {}): TransactionProof => ({
  kind: 'ISSUANCE',
  status: 'CONFIRMED',
  verified: true,
  note: 'Verified: found the issuance event.',
  txHash: HASH,
  explorerUrl: `https://testnet.bscscan.com/tx/${HASH}`,
  blockNumber: '145802363',
  blockTimestamp: '2026-11-30T19:47:30.000Z',
  confirmations: 12,
  requiredConfirmations: 1,
  signer: `0x${'12'.repeat(20)}`,
  signerUrl: `https://testnet.bscscan.com/address/0x${'12'.repeat(20)}`,
  signingMethod: 'WALLET',
  gasUsed: '155333',
  gasPriceWei: '1000000000',
  feeWei: '155333000000000',
  feeNative: '0.000155333',
  nativeSymbol: 'tBNB',
  batchSize: null,
  events: [{ name: 'CertificateIssued', args: { dataHash: HASH }, logIndex: 0 }],
  ...over,
});
const proof = (over: Partial<BlockchainProof> = {}): BlockchainProof => ({
  code: 'CC-ABCD-EFGH-JKMN-PQRS',
  demo: true,
  registry: {
    chainId: 97,
    chainName: 'BNB Smart Chain Testnet',
    address: `0x${'51'.repeat(20)}`,
    addressUrl: `https://testnet.bscscan.com/address/0x${'51'.repeat(20)}`,
    type: 'SANDBOX',
  },
  fingerprints: { certIdHash: HASH, dataHash: HASH, fileHash: HASH },
  issuance: tx(),
  revocation: null,
  checkedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});
const view = (p: BlockchainProof) =>
  render(
    <TooltipProvider>
      <ProofView proof={p} />
    </TooltipProvider>,
  );

describe('proof explorer', () => {
  it('shows registry, signer, fees, events and BscScan links, with the Demo warning', () => {
    view(proof());
    expect(screen.getByText('Sandbox registry (demo)')).toBeInTheDocument();
    expect(screen.getByText(/chain ID 97/)).toBeInTheDocument();
    expect(screen.getByText(/Demo record/)).toBeInTheDocument();
    expect(screen.getByText('Confirmed and verified')).toBeInTheDocument();
    expect(screen.getByText('Institution wallet (MetaMask)')).toBeInTheDocument();
    expect(screen.getByText(/0.000155333/)).toBeInTheDocument();
    expect(screen.getAllByText(/CertificateIssued/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /BscScan/ })[0]).toHaveAttribute(
      'href',
      `https://testnet.bscscan.com/tx/${HASH}`,
    );
    expect(screen.queryByText('Revocation proof')).not.toBeInTheDocument();
  });

  it('shows issuance and revocation separately, and bulk issuance', () => {
    view(
      proof({
        demo: false,
        issuance: tx({ batchSize: 3 }),
        revocation: tx({
          kind: 'REVOCATION',
          blockNumber: '145804448',
          signingMethod: 'CUSTODIAL',
        }),
      }),
    );
    expect(screen.getByRole('region', { name: 'Issuance proof' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Revocation proof' })).toBeInTheDocument();
    expect(
      screen.getByText(/3 certificates were issued by this one transaction/),
    ).toBeInTheDocument();
    expect(screen.getByText('CertiChain relayer (server-signed)')).toBeInTheDocument();
    expect(screen.queryByText(/Demo record/)).not.toBeInTheDocument();
  });

  it('never calls unavailable, pending or mismatching evidence verified', () => {
    view(
      proof({
        issuance: tx({
          status: 'UNAVAILABLE',
          verified: false,
          note: 'Could not be reached.',
          txHash: HASH,
        }),
        revocation: tx({
          kind: 'REVOCATION',
          status: 'PENDING',
          verified: false,
          note: 'Waiting.',
        }),
      }),
    );
    expect(screen.getByText('Could not be checked')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.queryByText('Confirmed and verified')).not.toBeInTheDocument();
  });

  it('is only read on the public page when asked for, and reports a failed read honestly', async () => {
    mockRegistry([{ code: 'CC-ABCD-EFGH-JKMN-PQRS', fileHash: HASH, issuedAt: 1_780_000_000 }]);
    let calls = 0;
    server.use(
      http.get(API('/api/public/verify/certificates/CC-ABCD-EFGH-JKMN-PQRS'), () =>
        HttpResponse.json(certificateAnswer('CC-ABCD-EFGH-JKMN-PQRS')),
      ),
      http.get(API('/api/public/verify/certificates/CC-ABCD-EFGH-JKMN-PQRS/timeline'), () =>
        HttpResponse.json({ error: { message: 'Upstream failure' } }, { status: 502 }),
      ),
      http.get(API('/api/public/verify/certificates/CC-ABCD-EFGH-JKMN-PQRS/proof'), () => {
        calls++;
        return HttpResponse.json({ error: { message: 'Upstream failure' } }, { status: 502 });
      }),
    );
    const { user } = renderApp('/verify/CC-ABCD-EFGH-JKMN-PQRS', <VerifyPage />, '/verify/:code');
    await user.click(await screen.findByRole('button', { name: 'Show blockchain proof' }));
    expect(await screen.findByText('Could not read the blockchain proof')).toBeInTheDocument();
    expect(calls).toBe(1);
    expect(screen.queryByText('Confirmed and verified')).not.toBeInTheDocument();
  });

  it('lists lifecycle events oldest first, separating verified on-chain from off-chain, in UTC', () => {
    const base = {
      verified: false,
      detail: null,
      actor: null,
      txHash: null,
      blockNumber: null,
      explorerUrl: null,
      relatedCode: null,
    };
    const timeline: CertificateTimeline = {
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      demo: true,
      historyIncomplete: true,
      checkedAt: '2026-12-01T10:00:00.000Z',
      events: [
        {
          ...base,
          id: 'created',
          kind: 'CREATED',
          title: 'Certificate created',
          at: '2026-11-30T19:31:34.000Z',
          source: 'OFFCHAIN',
          actor: { name: 'Alice Admin', role: 'INSTITUTION_ADMIN' },
        },
        {
          ...base,
          id: 'i',
          kind: 'ISSUED_ON_CHAIN',
          title: 'Recorded on the blockchain',
          at: '2026-11-30T19:32:45.000Z',
          source: 'ONCHAIN',
          verified: true,
          txHash: HASH,
          blockNumber: '145802363',
          explorerUrl: `https://testnet.bscscan.com/tx/${HASH}`,
        },
        {
          ...base,
          id: 'r',
          kind: 'REVOKED_ON_CHAIN',
          title: 'Revocation not on the blockchain yet',
          at: null,
          source: 'ONCHAIN',
          detail: 'Still valid on the registry.',
        },
        {
          ...base,
          id: 'u',
          kind: 'ISSUED_ON_CHAIN',
          title: 'Unchecked chain step',
          at: '2026-12-01T09:00:00.000Z',
          source: 'ONCHAIN',
          detail: 'The chain could not confirm it just now.',
        },
      ],
    };
    render(<TimelineView timeline={timeline} />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(items[0]).toContain('Certificate created');
    expect(items[0]).toContain('30 Nov 2026, 19:31 UTC');
    expect(items[0]).toContain('Alice Admin (Institution admin)');
    expect(items[0]).toContain('Off-chain record');
    expect(items[1]).toContain('On-chain · verified');
    expect(items[1]).toContain('Block 145802363');
    expect(items[2]).toContain('Waiting: not on the blockchain yet');
    expect(items[3]).toContain('On-chain · not verified');
    expect(screen.getByText(/Demo record/)).toBeInTheDocument();
    expect(
      screen.getByText(/Earlier history for this record was not recorded/),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View on explorer' })).toHaveAttribute(
      'href',
      expect.stringContaining(HASH),
    );
  });
});
