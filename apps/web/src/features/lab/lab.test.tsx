import { createHash } from 'node:crypto';
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/render';
import { API, server } from '@/test/server';
import { LabPage } from './LabPage';

const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const noExamples = () =>
  server.use(
    http.get(API('/api/public/verify/lab/examples'), () => HttpResponse.json({ data: [] })),
  );

describe('blockchain lab', () => {
  it('separates simulations from real evidence, and hashes with the real SHA-256', async () => {
    noExamples();
    const { user } = renderApp('/lab', <LabPage />, '/lab');
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('Simulation');
    expect(note).toHaveTextContent('Real, read-only');

    const input = screen.getByLabelText('Text to fingerprint');
    await user.clear(input);
    await user.click(input);
    await user.paste('abc');
    await waitFor(() => expect(screen.getByTestId('hash-output')).toHaveTextContent(sha('abc')));
    await user.click(screen.getByRole('button', { name: 'Change the last character' }));
    await waitFor(() => expect(screen.getByTestId('hash-output')).toHaveTextContent(sha('ab.')));
    expect(await screen.findByText(/Compared with the starting text/)).toBeInTheDocument();
  });

  it('detects tampering in the simulator and restores the original', async () => {
    noExamples();
    const { user } = renderApp('/lab', <LabPage />, '/lab');
    const section = screen.getByRole('region', { name: /Tampering simulator/ });
    expect(await within(section).findByText(/Match: the data is exactly/)).toBeInTheDocument();
    const grade = within(section).getByLabelText('Grade');
    await user.clear(grade);
    await user.type(grade, 'Pass');
    expect(await within(section).findByText(/Mismatch: the data was changed/)).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Restore original' }));
    expect(await within(section).findByText(/Match: the data is exactly/)).toBeInTheDocument();
  });

  it('steps through the transaction flow and runs the lifecycle, with no blockchain involved', async () => {
    noExamples();
    const { user } = renderApp('/lab', <LabPage />, '/lab');
    const flow = screen.getByRole('region', { name: /Transaction flow/ });
    expect(within(flow).getByText(/signs a request with a private key/)).toBeInTheDocument();
    await user.click(within(flow).getByRole('button', { name: 'Next' }));
    expect(within(flow).getByText(/adds its own signature/)).toBeInTheDocument();

    const life = screen.getByRole('region', { name: /Certificate lifecycle/ });
    await user.click(within(life).getByRole('button', { name: 'Verify' }));
    expect(within(life).getByText(/Nothing to verify yet/)).toBeInTheDocument();
    for (const step of ['Create', 'Issue']) {
      await user.click(within(life).getByRole('button', { name: step }));
    }
    await user.click(within(life).getByRole('button', { name: 'Verify' }));
    expect(within(life).getByText(/Verified: the certificate is registered/)).toBeInTheDocument();
    await user.click(within(life).getByRole('button', { name: 'Revoke' }));
    await user.click(within(life).getByRole('button', { name: 'Verify' }));
    expect(within(life).getByText(/Revoked: the certificate was registered/)).toBeInTheDocument();
    expect(within(life).getAllByRole('listitem')).toHaveLength(3);
    // No transaction hashes or block numbers are ever shown in a simulation
    expect(life.textContent).not.toMatch(/Block \d|0x[0-9a-f]{8}/);
  });

  it('calculates gas fees exactly and rejects invalid input', async () => {
    noExamples();
    const { user } = renderApp('/lab', <LabPage />, '/lab');
    expect(screen.getByTestId('gas-fee')).toHaveTextContent('0.000155333');
    await user.click(screen.getByRole('button', { name: /Revocation/ }));
    expect(screen.getByTestId('gas-fee')).toHaveTextContent('0.00004243');
    const price = screen.getByLabelText('Gas price (gwei)');
    await user.clear(price);
    await user.type(price, '-1');
    expect(screen.getByText(/Enter whole gas units/)).toBeInTheDocument();
  });

  it('says honestly when no live example exists or the examples cannot be loaded', async () => {
    noExamples();
    const first = renderApp('/lab', <LabPage />, '/lab');
    expect(await screen.findByText(/rather than inventing it/)).toBeInTheDocument();
    first.unmount();
    server.use(
      http.get(API('/api/public/verify/lab/examples'), () =>
        HttpResponse.json({ error: { message: 'down' } }, { status: 502 }),
      ),
    );
    renderApp('/lab', <LabPage />, '/lab');
    expect(await screen.findByText(/Could not load the live examples/)).toBeInTheDocument();
  });

  it('reads a real demo certificate live through the proof and timeline services', async () => {
    const code = 'CC-ABCD-EFGH-JKMN-PQRS';
    let proofCalls = 0;
    server.use(
      http.get(API('/api/public/verify/lab/examples'), () =>
        HttpResponse.json({
          data: [
            { code, status: 'ISSUED', chainId: 97, institutionName: 'CertiChain Demo Academy' },
          ],
        }),
      ),
      http.get(API(`/api/public/verify/certificates/${code}/proof`), () => {
        proofCalls++;
        return HttpResponse.json({ error: { message: 'down' } }, { status: 502 });
      }),
      http.get(API(`/api/public/verify/certificates/${code}/timeline`), () =>
        HttpResponse.json({ error: { message: 'down' } }, { status: 502 }),
      ),
    );
    renderApp('/lab', <LabPage />, '/lab');
    expect(await screen.findByRole('button', { name: new RegExp(code) })).toBeInTheDocument();
    // Failed reads are shown as failures, never as evidence
    expect(await screen.findByText('Could not read the blockchain proof')).toBeInTheDocument();
    expect(proofCalls).toBe(1);
    expect(screen.queryByText('Confirmed and verified')).not.toBeInTheDocument();
  });
});
