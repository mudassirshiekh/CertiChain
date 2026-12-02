import { AbiCoder, keccak256, Wallet } from 'ethers';
import { HttpError } from '../../lib/errors';

/** One registry write the platform co-signs (matches CertiChainRegistryV2.CertificateInput). */
export interface AttestedItem {
  certIdHash: string;
  dataHash: string;
  fileHash: string;
  issuerId: string;
}

const ITEMS_TYPE = [
  'tuple(bytes32 certIdHash,bytes32 dataHash,bytes32 fileHash,bytes32 issuerId)[]',
];

const TYPES = {
  IssueAuthorization: [
    { name: 'wallet', type: 'address' },
    { name: 'issuerId', type: 'bytes32' },
    { name: 'itemsHash', type: 'bytes32' },
    { name: 'deadline', type: 'uint64' },
  ],
};

/** keccak256(abi.encode(items)): exactly what the contract hashes. */
export const hashItems = (items: AttestedItem[]) =>
  keccak256(
    AbiCoder.defaultAbiCoder().encode(ITEMS_TYPE, [
      items.map((i) => [i.certIdHash, i.dataHash, i.fileHash, i.issuerId]),
    ]),
  );

const signers = new Map<string, Wallet>();
/** One signer per registry: the key is chosen by the institution's registry context, never global. */
function attester(key: string | undefined) {
  if (!key) {
    throw new HttpError(
      503,
      'ATTESTER_NOT_CONFIGURED',
      'Wallet-signed issuance is not configured for this registry',
    );
  }
  let signer = signers.get(key);
  if (!signer) signers.set(key, (signer = new Wallet(key)));
  return signer;
}

/**
 * EIP-712 IssueAuthorization from the platform's attester key. It binds the submitting wallet, the
 * institution, the exact items and a short deadline, so it cannot be copied by another wallet,
 * altered, replayed on another chain or registry, or used after it expires.
 */
export async function signIssueAuthorization(input: {
  /** ATTESTER_ROLE key of the registry these items will be sent to */
  attesterKey: string | undefined;
  chainId: number;
  registryAddress: string;
  wallet: string;
  issuerId: string;
  items: AttestedItem[];
  deadline: number;
}) {
  const signature = await attester(input.attesterKey).signTypedData(
    {
      name: 'CertiChainRegistry',
      version: '2',
      chainId: input.chainId,
      verifyingContract: input.registryAddress,
    },
    TYPES,
    {
      wallet: input.wallet,
      issuerId: input.issuerId,
      itemsHash: hashItems(input.items),
      deadline: input.deadline,
    },
  );
  const r = signature.slice(0, 66);
  const s = `0x${signature.slice(66, 130)}`;
  const v = parseInt(signature.slice(130, 132), 16);
  return { v, r, s };
}
