import { anyValue } from '@nomicfoundation/hardhat-ethers-chai-matchers/withArgs';
import { expect } from 'chai';
import type { ParamType } from 'ethers';
import { network } from 'hardhat';

const { ethers, networkHelpers } = await network.getOrCreate();

const keccak = (value: string) => ethers.keccak256(ethers.toUtf8Bytes(value));
const sha = (label: string) => ethers.sha256(ethers.toUtf8Bytes(label));
type Signer = Awaited<ReturnType<typeof ethers.getSigners>>[number];

const ISSUER_A = keccak('institution-a');
const ISSUER_B = keccak('institution-b');
const ISSUE = 1;
const REVOKE = 2;
const BOTH = ISSUE | REVOKE;

let counter = 0;
function makeInput(issuerId = ISSUER_A) {
  const n = ++counter;
  return {
    certIdHash: keccak(`CC-V2-${n}`),
    dataHash: sha(`data-${n}`),
    fileHash: sha(`file-${n}`),
    issuerId,
  };
}
type Input = ReturnType<typeof makeInput>;

async function deployFixture() {
  const signers = await ethers.getSigners();
  const [admin, relayer, manager, walletA, walletA2, walletB, outsider, revokerA, attester] =
    signers as [Signer, Signer, Signer, Signer, Signer, Signer, Signer, Signer, Signer];
  const registry = await ethers.deployContract('CertiChainRegistryV2', [
    admin.address,
    relayer.address,
    manager.address,
    attester.address,
  ]);
  const roles = {
    ADMIN: await registry.DEFAULT_ADMIN_ROLE(),
    RELAYER: await registry.RELAYER_ROLE(),
    MANAGER: await registry.ISSUER_MANAGER_ROLE(),
    ATTESTER: await registry.ATTESTER_ROLE(),
  };
  const asManager = registry.connect(manager);
  // Institution A: walletA (issue + revoke), revokerA (revoke only). Institution B: walletB.
  await asManager.authorizeWallet(walletA.address, ISSUER_A, BOTH);
  await asManager.authorizeWallet(revokerA.address, ISSUER_A, REVOKE);
  await asManager.authorizeWallet(walletB.address, ISSUER_B, BOTH);
  return {
    registry,
    roles,
    admin,
    relayer,
    manager,
    walletA,
    walletA2,
    walletB,
    outsider,
    revokerA,
    attester,
    asManager,
  };
}

type Fixture = Awaited<ReturnType<typeof deployFixture>>;
type Registry = Fixture['registry'];
const load = () => networkHelpers.loadFixture(deployFixture);

const ITEMS_TYPE = [
  'tuple(bytes32 certIdHash,bytes32 dataHash,bytes32 fileHash,bytes32 issuerId)[]',
];
/** keccak256(abi.encode(items)), exactly as the contract computes it. */
const itemsHash = (items: Input[]) =>
  ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(ITEMS_TYPE, [
      items.map((i) => [i.certIdHash, i.dataHash, i.fileHash, i.issuerId]),
    ]),
  );
const AUTH_TYPES = {
  IssueAuthorization: [
    { name: 'wallet', type: 'address' },
    { name: 'issuerId', type: 'bytes32' },
    { name: 'itemsHash', type: 'bytes32' },
    { name: 'deadline', type: 'uint64' },
  ],
};
async function domainOf(registry: Registry) {
  return {
    name: 'CertiChainRegistry',
    version: '2',
    chainId: (await ethers.provider.getNetwork()).chainId,
    verifyingContract: await registry.getAddress(),
  };
}

/** The platform attester's EIP-712 authorisation for `wallet` to anchor exactly `items`. */
async function attest(
  f: Fixture,
  wallet: Signer,
  items: Input[],
  opts: { signer?: Signer; deadline?: bigint; issuerId?: string; registry?: Registry } = {},
) {
  const registry = opts.registry ?? f.registry;
  const deadline = opts.deadline ?? BigInt((await networkHelpers.time.latest()) + 3600);
  const bound = (await registry.walletAuthorization(wallet.address))[0];
  const issuerId = opts.issuerId ?? (bound === ethers.ZeroHash ? items[0]!.issuerId : bound);
  const signature = await (opts.signer ?? f.attester).signTypedData(
    await domainOf(registry),
    AUTH_TYPES,
    { wallet: wallet.address, issuerId, itemsHash: itemsHash(items), deadline },
  );
  const { v, r, s } = ethers.Signature.from(signature);
  return { deadline, v, r, s };
}

/** Institution-wallet issuance with a valid platform attestation. */
async function batchAs(f: Fixture, wallet: Signer, items: Input[]) {
  const a = await attest(f, wallet, items);
  return f.registry.connect(wallet).issueBatchAttested(items, a.deadline, a.v, a.r, a.s);
}

/** Relayer: custodial `issue`. Anyone else: attested institution-wallet issuance. */
const issueAs = (f: Fixture, signer: Signer, c: Input) =>
  signer === f.relayer
    ? f.registry.connect(signer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId)
    : batchAs(f, signer, [c]);

describe('CertiChainRegistryV2', () => {
  describe('deployment and roles', () => {
    it('grants each role to its own account only, and exposes constants', async () => {
      const { registry, roles, admin, relayer, manager } = await load();
      expect(await registry.VERSION()).to.equal(2n);
      expect(await registry.MAX_BATCH_SIZE()).to.equal(100n);
      expect(await registry.PERMISSION_ISSUE()).to.equal(ISSUE);
      expect(await registry.PERMISSION_REVOKE()).to.equal(REVOKE);
      expect(roles.RELAYER).to.equal(keccak('RELAYER_ROLE'));
      expect(roles.MANAGER).to.equal(keccak('ISSUER_MANAGER_ROLE'));

      expect(await registry.hasRole(roles.ADMIN, admin.address)).to.equal(true);
      expect(await registry.hasRole(roles.RELAYER, relayer.address)).to.equal(true);
      expect(await registry.hasRole(roles.MANAGER, manager.address)).to.equal(true);
      expect(await registry.hasRole(roles.RELAYER, admin.address)).to.equal(false);
      expect(await registry.hasRole(roles.MANAGER, admin.address)).to.equal(false);
      expect(await registry.hasRole(roles.ADMIN, relayer.address)).to.equal(false);
    });

    it('reverts with a zero admin address', async () => {
      const [, relayer] = (await ethers.getSigners()) as [Signer, Signer];
      const factory = await ethers.getContractFactory('CertiChainRegistryV2');
      await expect(
        ethers.deployContract('CertiChainRegistryV2', [
          ethers.ZeroAddress,
          relayer.address,
          ethers.ZeroAddress,
          ethers.ZeroAddress,
        ]),
      ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
    });

    it('refuses to make the hot wallet (relayer) also the admin or the issuer manager', async () => {
      const [admin, relayer] = (await ethers.getSigners()) as [Signer, Signer];
      const factory = await ethers.getContractFactory('CertiChainRegistryV2');
      await expect(
        ethers.deployContract('CertiChainRegistryV2', [
          admin.address,
          admin.address,
          ethers.ZeroAddress,
          ethers.ZeroAddress,
        ]),
      ).to.be.revertedWithCustomError(factory, 'RoleConflict');
      await expect(
        ethers.deployContract('CertiChainRegistryV2', [
          admin.address,
          relayer.address,
          relayer.address,
          ethers.ZeroAddress,
        ]),
      ).to.be.revertedWithCustomError(factory, 'RoleConflict');
    });

    it('the same separation applies to later grants', async () => {
      const { registry, roles, admin, relayer, manager } = await load();
      await expect(registry.connect(admin).grantRole(roles.ADMIN, relayer.address))
        .to.be.revertedWithCustomError(registry, 'RoleConflict')
        .withArgs(roles.ADMIN, relayer.address);
      await expect(registry.connect(admin).grantRole(roles.MANAGER, relayer.address))
        .to.be.revertedWithCustomError(registry, 'RoleConflict')
        .withArgs(roles.MANAGER, relayer.address);
      await expect(registry.connect(admin).grantRole(roles.RELAYER, manager.address))
        .to.be.revertedWithCustomError(registry, 'RoleConflict')
        .withArgs(roles.RELAYER, manager.address);
      await expect(registry.connect(admin).grantRole(roles.RELAYER, admin.address))
        .to.be.revertedWithCustomError(registry, 'RoleConflict')
        .withArgs(roles.RELAYER, admin.address);
    });

    it('can be deployed without relayer or manager (wallet-only setup) and granted later', async () => {
      const [admin, relayer, manager] = (await ethers.getSigners()) as [Signer, Signer, Signer];
      const registry = await ethers.deployContract('CertiChainRegistryV2', [
        admin.address,
        ethers.ZeroAddress,
        ethers.ZeroAddress,
        ethers.ZeroAddress,
      ]);
      const RELAYER = await registry.RELAYER_ROLE();
      const MANAGER = await registry.ISSUER_MANAGER_ROLE();
      expect(await registry.hasRole(RELAYER, ethers.ZeroAddress)).to.equal(false);
      await registry.grantRole(RELAYER, relayer.address);
      await registry.grantRole(MANAGER, manager.address);
      expect(await registry.hasRole(RELAYER, relayer.address)).to.equal(true);
      expect(await registry.hasRole(MANAGER, manager.address)).to.equal(true);
    });

    it('relayer, manager and institution wallets cannot grant roles', async () => {
      const f = await load();
      for (const signer of [f.relayer, f.manager, f.walletA]) {
        await expect(f.registry.connect(signer).grantRole(f.roles.RELAYER, f.outsider.address))
          .to.be.revertedWithCustomError(f.registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, f.roles.ADMIN);
      }
    });
  });

  describe('compatibility with v1', () => {
    it('keeps every v1 function selector and event topic used by the backend and verifiers', async () => {
      const v1 = (await ethers.getContractFactory('CertiChainRegistry')).interface;
      const v2 = (await ethers.getContractFactory('CertiChainRegistryV2')).interface;
      for (const fn of [
        'issue',
        'issueBatch',
        'revoke',
        'getCertificate',
        'getCertificateByFileHash',
        'exists',
        'isActive',
        'MAX_BATCH_SIZE',
        'pause',
        'unpause',
      ]) {
        expect(v2.getFunction(fn)!.selector, fn).to.equal(v1.getFunction(fn)!.selector);
        expect(v2.getFunction(fn)!.format('full'), fn).to.equal(v1.getFunction(fn)!.format('full'));
      }
      for (const ev of ['CertificateIssued', 'CertificateRevoked']) {
        expect(v2.getEvent(ev)!.topicHash, ev).to.equal(v1.getEvent(ev)!.topicHash);
      }
    });

    it('returns byte-identical records to v1 for the same input (browser decoder unchanged)', async () => {
      const [admin, relayer, manager] = (await ethers.getSigners()) as [Signer, Signer, Signer];
      const v1 = await ethers.deployContract('CertiChainRegistry', [
        admin.address,
        relayer.address,
      ]);
      const v2 = await ethers.deployContract('CertiChainRegistryV2', [
        admin.address,
        relayer.address,
        manager.address,
        ethers.ZeroAddress,
      ]);
      const c = makeInput();
      // Both issues in the same block, so the stored timestamps are identical too
      await ethers.provider.send('evm_setAutomine', [false]);
      try {
        await v1.connect(relayer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
        await v2.connect(relayer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
        await networkHelpers.mine();
      } finally {
        await ethers.provider.send('evm_setAutomine', [true]);
      }
      expect(await v2.exists(c.certIdHash)).to.equal(true);

      const call = async (r: typeof v1 | typeof v2, data: string) =>
        ethers.provider.call({ to: await r.getAddress(), data });
      const byId = v1.interface.encodeFunctionData('getCertificate', [c.certIdHash]);
      const byFile = v1.interface.encodeFunctionData('getCertificateByFileHash', [c.fileHash]);
      expect(await call(v2, byId)).to.equal(await call(v1, byId));
      expect(await call(v2, byFile)).to.equal(await call(v1, byFile));
    });
  });

  describe('custodial relayer (existing server-signed workflow)', () => {
    it('issues, batches and revokes for any institution, exactly as v1 ISSUER_ROLE did', async () => {
      const f = await load();
      const a = makeInput(ISSUER_A);
      const tx = await issueAs(f, f.relayer, a);
      await expect(tx)
        .to.emit(f.registry, 'CertificateIssued')
        .withArgs(a.certIdHash, ISSUER_A, a.dataHash, a.fileHash, anyValue);

      const batch = [makeInput(ISSUER_A), makeInput(ISSUER_B)];
      await f.registry.connect(f.relayer).issueBatch(batch);
      for (const c of batch) expect(await f.registry.exists(c.certIdHash)).to.equal(true);

      await expect(f.registry.connect(f.relayer).revoke(batch[1]!.certIdHash))
        .to.emit(f.registry, 'CertificateRevoked')
        .withArgs(batch[1]!.certIdHash, ISSUER_B, anyValue);
      expect(await f.registry.isActive(batch[1]!.certIdHash)).to.equal(false);
    });

    it('admin and manager are not issuers', async () => {
      const f = await load();
      for (const signer of [f.admin, f.manager]) {
        const c = makeInput();
        await expect(issueAs(f, signer, c))
          .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
          .withArgs(signer.address, ISSUER_A);
      }
    });

    it('a revoked relayer loses all certificate permissions (key rotation)', async () => {
      const f = await load();
      await f.registry.connect(f.admin).revokeRole(f.roles.RELAYER, f.relayer.address);
      await expect(issueAs(f, f.relayer, makeInput())).to.be.revertedWithCustomError(
        f.registry,
        'NotAuthorized',
      );
    });
  });

  describe('wallet authorisation management', () => {
    it('authorises, reports and emits for the manager only', async () => {
      const f = await load();
      await expect(f.asManager.authorizeWallet(f.walletA2.address, ISSUER_A, ISSUE))
        .to.emit(f.registry, 'WalletAuthorizationChanged')
        .withArgs(f.walletA2.address, ISSUER_A, ISSUE);
      const [issuerId, permissions] = await f.registry.walletAuthorization(f.walletA2.address);
      expect(issuerId).to.equal(ISSUER_A);
      expect(permissions).to.equal(ISSUE);

      const [none, nonePerms] = await f.registry.walletAuthorization(f.outsider.address);
      expect(none).to.equal(ethers.ZeroHash);
      expect(nonePerms).to.equal(0n);

      for (const signer of [f.admin, f.relayer, f.walletA, f.outsider]) {
        await expect(
          f.registry.connect(signer).authorizeWallet(f.outsider.address, ISSUER_A, ISSUE),
        )
          .to.be.revertedWithCustomError(f.registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, f.roles.MANAGER);
        await expect(f.registry.connect(signer).deauthorizeWallet(f.walletA.address))
          .to.be.revertedWithCustomError(f.registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, f.roles.MANAGER);
        await expect(
          f.registry.connect(signer).rotateWallet(f.walletA.address, f.outsider.address),
        ).to.be.revertedWithCustomError(f.registry, 'AccessControlUnauthorizedAccount');
        await expect(
          f.registry.connect(signer).setIssuerSuspended(ISSUER_A, true),
        ).to.be.revertedWithCustomError(f.registry, 'AccessControlUnauthorizedAccount');
      }
    });

    it('validates wallet, issuer and permission bits', async () => {
      const f = await load();
      await expect(
        f.asManager.authorizeWallet(ethers.ZeroAddress, ISSUER_A, ISSUE),
      ).to.be.revertedWithCustomError(f.registry, 'ZeroAddress');
      await expect(
        f.asManager.authorizeWallet(f.outsider.address, ethers.ZeroHash, ISSUE),
      ).to.be.revertedWithCustomError(f.registry, 'ZeroValue');
      for (const bad of [0, 4, 7, 255]) {
        await expect(f.asManager.authorizeWallet(f.outsider.address, ISSUER_A, bad))
          .to.be.revertedWithCustomError(f.registry, 'InvalidPermissions')
          .withArgs(bad);
      }
    });

    it('updates permissions within the same institution', async () => {
      const f = await load();
      await f.asManager.authorizeWallet(f.walletA.address, ISSUER_A, REVOKE);
      expect((await f.registry.walletAuthorization(f.walletA.address))[1]).to.equal(REVOKE);
      await expect(issueAs(f, f.walletA, makeInput(ISSUER_A))).to.be.revertedWithCustomError(
        f.registry,
        'NotAuthorized',
      );
    });

    it('never silently moves a wallet to another institution', async () => {
      const f = await load();
      await expect(f.asManager.authorizeWallet(f.walletA.address, ISSUER_B, BOTH))
        .to.be.revertedWithCustomError(f.registry, 'WalletBoundToOtherIssuer')
        .withArgs(f.walletA.address, ISSUER_A);

      await f.asManager.deauthorizeWallet(f.walletA.address);
      await f.asManager.authorizeWallet(f.walletA.address, ISSUER_B, ISSUE);
      await issueAs(f, f.walletA, makeInput(ISSUER_B));
      await expect(issueAs(f, f.walletA, makeInput(ISSUER_A))).to.be.revertedWithCustomError(
        f.registry,
        'NotAuthorized',
      );
    });

    it('keeps institution wallets and privileged roles strictly separate', async () => {
      const f = await load();
      for (const privileged of [f.admin, f.relayer, f.manager]) {
        await expect(f.asManager.authorizeWallet(privileged.address, ISSUER_A, ISSUE))
          .to.be.revertedWithCustomError(f.registry, 'PrivilegedAccount')
          .withArgs(privileged.address);
      }
      for (const role of [f.roles.ADMIN, f.roles.RELAYER, f.roles.MANAGER]) {
        await expect(f.registry.connect(f.admin).grantRole(role, f.walletA.address))
          .to.be.revertedWithCustomError(f.registry, 'InstitutionWalletCannotHoldRole')
          .withArgs(f.walletA.address);
      }
    });

    it('deauthorises a wallet, which can then neither issue nor revoke', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, c);

      await expect(f.asManager.deauthorizeWallet(f.walletA.address))
        .to.emit(f.registry, 'WalletAuthorizationChanged')
        .withArgs(f.walletA.address, ISSUER_A, 0);
      await expect(issueAs(f, f.walletA, makeInput(ISSUER_A)))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_A);
      await expect(f.registry.connect(f.walletA).revoke(c.certIdHash))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_A);
      await expect(f.asManager.deauthorizeWallet(f.walletA.address))
        .to.be.revertedWithCustomError(f.registry, 'WalletNotAuthorized')
        .withArgs(f.walletA.address);
    });

    it('rotates a wallet atomically, keeping institution and permissions', async () => {
      const f = await load();
      const tx = f.asManager.rotateWallet(f.walletA.address, f.walletA2.address);
      await expect(tx)
        .to.emit(f.registry, 'WalletAuthorizationChanged')
        .withArgs(f.walletA.address, ISSUER_A, 0);
      await expect(tx)
        .to.emit(f.registry, 'WalletAuthorizationChanged')
        .withArgs(f.walletA2.address, ISSUER_A, BOTH);

      await expect(issueAs(f, f.walletA, makeInput(ISSUER_A))).to.be.revertedWithCustomError(
        f.registry,
        'NotAuthorized',
      );
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA2, c);
      await f.registry.connect(f.walletA2).revoke(c.certIdHash);
    });

    it('rejects unsafe rotations', async () => {
      const f = await load();
      await expect(f.asManager.rotateWallet(f.outsider.address, f.walletA2.address))
        .to.be.revertedWithCustomError(f.registry, 'WalletNotAuthorized')
        .withArgs(f.outsider.address);
      await expect(
        f.asManager.rotateWallet(f.walletA.address, ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(f.registry, 'ZeroAddress');
      await expect(f.asManager.rotateWallet(f.walletA.address, f.walletB.address))
        .to.be.revertedWithCustomError(f.registry, 'WalletBoundToOtherIssuer')
        .withArgs(f.walletB.address, ISSUER_B);
      await expect(f.asManager.rotateWallet(f.walletA.address, f.relayer.address))
        .to.be.revertedWithCustomError(f.registry, 'PrivilegedAccount')
        .withArgs(f.relayer.address);
    });

    it('wallet management keeps working while certificate actions are paused (incident response)', async () => {
      const f = await load();
      await f.registry.connect(f.admin).pause();
      await f.asManager.deauthorizeWallet(f.walletB.address);
      await f.asManager.rotateWallet(f.walletA.address, f.walletA2.address);
      await f.asManager.setIssuerSuspended(ISSUER_B, true);
      expect((await f.registry.walletAuthorization(f.walletA2.address))[0]).to.equal(ISSUER_A);
    });
  });

  describe('institution-scoped issuance', () => {
    it('an institution wallet issues under its own identity', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await expect(issueAs(f, f.walletA, c))
        .to.emit(f.registry, 'CertificateIssued')
        .withArgs(c.certIdHash, ISSUER_A, c.dataHash, c.fileHash, anyValue);
      const record = await f.registry.getCertificate(c.certIdHash);
      expect(record.issuerId).to.equal(ISSUER_A);
      expect(await f.registry.canIssue(f.walletA.address, ISSUER_A)).to.equal(true);
    });

    it("institution A cannot issue under institution B's identity", async () => {
      const f = await load();
      const c = makeInput(ISSUER_B);
      await expect(issueAs(f, f.walletA, c))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_B);
      expect(await f.registry.exists(c.certIdHash)).to.equal(false);
      expect(await f.registry.canIssue(f.walletA.address, ISSUER_B)).to.equal(false);
    });

    it('unauthorised and revoke-only wallets cannot issue', async () => {
      const f = await load();
      for (const signer of [f.outsider, f.revokerA]) {
        await expect(issueAs(f, signer, makeInput(ISSUER_A)))
          .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
          .withArgs(signer.address, ISSUER_A);
        await expect(
          f.registry.connect(signer).issueBatch([makeInput(ISSUER_A)]),
        ).to.be.revertedWithCustomError(f.registry, 'NotAuthorized');
      }
    });

    it('rejects zero values, duplicate ids and re-registered files, including across institutions', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, c);

      for (const field of ['certIdHash', 'dataHash', 'fileHash'] as const) {
        const bad = { ...makeInput(ISSUER_A), [field]: ethers.ZeroHash };
        await expect(issueAs(f, f.walletA, bad)).to.be.revertedWithCustomError(
          f.registry,
          'ZeroValue',
        );
      }
      await expect(issueAs(f, f.walletA, { ...makeInput(ISSUER_A), certIdHash: c.certIdHash }))
        .to.be.revertedWithCustomError(f.registry, 'CertificateAlreadyExists')
        .withArgs(c.certIdHash);
      // Institution B cannot overwrite or re-register A's records under its own identity
      await expect(issueAs(f, f.walletB, { ...makeInput(ISSUER_B), certIdHash: c.certIdHash }))
        .to.be.revertedWithCustomError(f.registry, 'CertificateAlreadyExists')
        .withArgs(c.certIdHash);
      await expect(issueAs(f, f.walletB, { ...makeInput(ISSUER_B), fileHash: c.fileHash }))
        .to.be.revertedWithCustomError(f.registry, 'FileHashAlreadyRegistered')
        .withArgs(c.fileHash);
      expect((await f.registry.getCertificate(c.certIdHash)).issuerId).to.equal(ISSUER_A);
    });
  });

  describe('institution-scoped batches', () => {
    it('issues an all-own batch of exactly MAX_BATCH_SIZE items within the gas budget', async () => {
      const f = await load();
      const items = Array.from({ length: 100 }, () => makeInput(ISSUER_A));
      const tx = await batchAs(f, f.walletA, items);
      const receipt = await tx.wait();
      for (const c of [items[0]!, items[99]!]) {
        expect(await f.registry.exists(c.certIdHash)).to.equal(true);
      }
      // v1 measured ~11.6M gas for 100 items; authorisation and attestation must stay cheap
      expect(receipt!.gasUsed).to.be.lessThan(12_500_000n);
    });

    it('a mixed-institution batch from an institution wallet reverts and stores nothing', async () => {
      const f = await load();
      const own = makeInput(ISSUER_A);
      const foreign = makeInput(ISSUER_B);
      await expect(batchAs(f, f.walletA, [own, foreign]))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_B);
      expect(await f.registry.exists(own.certIdHash)).to.equal(false);
      expect(await f.registry.exists(foreign.certIdHash)).to.equal(false);
    });

    it('keeps v1 batch rules: empty, too large and in-batch duplicates are rejected atomically', async () => {
      const f = await load();
      await expect(batchAs(f, f.walletA, [])).to.be.revertedWithCustomError(
        f.registry,
        'EmptyBatch',
      );
      const tooMany = Array.from({ length: 101 }, () => makeInput(ISSUER_A));
      await expect(batchAs(f, f.walletA, tooMany))
        .to.be.revertedWithCustomError(f.registry, 'BatchTooLarge')
        .withArgs(101, 100);
      const c = makeInput(ISSUER_A);
      await expect(batchAs(f, f.walletA, [c, { ...makeInput(ISSUER_A), certIdHash: c.certIdHash }]))
        .to.be.revertedWithCustomError(f.registry, 'CertificateAlreadyExists')
        .withArgs(c.certIdHash);
      expect(await f.registry.exists(c.certIdHash)).to.equal(false);
    });
  });

  describe('attested issuance: certificate-id squatting and front-running protection', () => {
    it('institution wallets cannot use the custodial issue functions', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await expect(
        f.registry.connect(f.walletA).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId),
      )
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_A);
      await expect(f.registry.connect(f.walletA).issueBatch([c]))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.walletA.address, ISSUER_A);
    });

    it('signs standard EIP-712 typed data (what an off-chain attester computes)', async () => {
      const f = await load();
      const items = [makeInput(ISSUER_A), makeInput(ISSUER_A)];
      const value = {
        wallet: f.walletA.address,
        issuerId: ISSUER_A,
        itemsHash: itemsHash(items),
        deadline: 1_900_000_000n,
      };
      expect(
        await f.registry.hashIssueAuthorization(
          value.wallet,
          value.issuerId,
          value.itemsHash,
          value.deadline,
        ),
      ).to.equal(ethers.TypedDataEncoder.hash(await domainOf(f.registry), AUTH_TYPES, value));
      expect(await f.registry.ISSUE_AUTHORIZATION_TYPEHASH()).to.equal(
        keccak(
          'IssueAuthorization(address wallet,bytes32 issuerId,bytes32 itemsHash,uint64 deadline)',
        ),
      );
    });

    it("a front-runner copying another institution's pending transaction gets nothing", async () => {
      const f = await load();
      const pending = makeInput(ISSUER_A);
      const a = await attest(f, f.walletA, [pending]);

      // Institution B copies A's exact calldata from the mempool...
      await expect(
        f.registry.connect(f.walletB).issueBatchAttested([pending], a.deadline, a.v, a.r, a.s),
      ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');
      // ...or re-labels the record as its own
      await expect(
        f.registry
          .connect(f.walletB)
          .issueBatchAttested([{ ...pending, issuerId: ISSUER_B }], a.deadline, a.v, a.r, a.s),
      ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');

      // A's transaction still lands, under A's identity
      await f.registry.connect(f.walletA).issueBatchAttested([pending], a.deadline, a.v, a.r, a.s);
      expect((await f.registry.getCertificate(pending.certIdHash)).issuerId).to.equal(ISSUER_A);
    });

    it("cannot squat another institution's certificate id or PDF hash with its own attestation", async () => {
      const f = await load();
      const victim = makeInput(ISSUER_A); // known to B, e.g. from a shared PDF, not yet anchored
      const own = makeInput(ISSUER_B);
      const a = await attest(f, f.walletB, [own]);
      for (const squat of [
        { ...own, certIdHash: victim.certIdHash },
        { ...own, fileHash: victim.fileHash },
      ]) {
        await expect(
          f.registry.connect(f.walletB).issueBatchAttested([squat], a.deadline, a.v, a.r, a.s),
        ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');
      }
      await issueAs(f, f.walletA, victim);
      expect((await f.registry.getCertificate(victim.certIdHash)).issuerId).to.equal(ISSUER_A);
    });

    it('is bound to the submitting wallet, even within the same institution', async () => {
      const f = await load();
      await f.asManager.authorizeWallet(f.walletA2.address, ISSUER_A, ISSUE);
      const c = makeInput(ISSUER_A);
      const a = await attest(f, f.walletA, [c]);
      await expect(
        f.registry.connect(f.walletA2).issueBatchAttested([c], a.deadline, a.v, a.r, a.s),
      ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');
    });

    it('rejects tampered items, wrong signers, revoked attesters and expired attestations', async () => {
      const f = await load();
      const asA = f.registry.connect(f.walletA);
      const c = makeInput(ISSUER_A);

      const a = await attest(f, f.walletA, [c]);
      await expect(
        asA.issueBatchAttested([{ ...c, fileHash: sha('forged') }], a.deadline, a.v, a.r, a.s),
      ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');

      for (const signer of [f.outsider, f.relayer, f.manager, f.walletA]) {
        const forged = await attest(f, f.walletA, [c], { signer });
        await expect(
          asA.issueBatchAttested([c], forged.deadline, forged.v, forged.r, forged.s),
        ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');
      }

      const now = BigInt(await networkHelpers.time.latest());
      const expired = await attest(f, f.walletA, [c], { deadline: now - 1n });
      await expect(asA.issueBatchAttested([c], expired.deadline, expired.v, expired.r, expired.s))
        .to.be.revertedWithCustomError(f.registry, 'AttestationExpired')
        .withArgs(now - 1n);

      await f.registry.connect(f.admin).revokeRole(f.roles.ATTESTER, f.attester.address);
      const revoked = await attest(f, f.walletA, [c]);
      await expect(
        asA.issueBatchAttested([c], revoked.deadline, revoked.v, revoked.r, revoked.s),
      ).to.be.revertedWithCustomError(f.registry, 'InvalidAttestation');
    });

    it('cannot be replayed on another registry (or chain)', async () => {
      const f = await load();
      const other = await ethers.deployContract('CertiChainRegistryV2', [
        f.admin.address,
        f.relayer.address,
        f.manager.address,
        f.attester.address,
      ]);
      await other.connect(f.manager).authorizeWallet(f.walletA.address, ISSUER_A, ISSUE);
      const c = makeInput(ISSUER_A);
      const a = await attest(f, f.walletA, [c]); // for f.registry's domain
      await expect(
        other.connect(f.walletA).issueBatchAttested([c], a.deadline, a.v, a.r, a.s),
      ).to.be.revertedWithCustomError(other, 'InvalidAttestation');
      const valid = await attest(f, f.walletA, [c], { registry: other });
      await other
        .connect(f.walletA)
        .issueBatchAttested([c], valid.deadline, valid.v, valid.r, valid.s);
      expect(await other.exists(c.certIdHash)).to.equal(true);
    });

    it('rejects malleable (high-s) signatures', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      const a = await attest(f, f.walletA, [c]);
      const n = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141');
      const highS = ethers.toBeHex(n - BigInt(a.s), 32);
      await expect(
        f.registry
          .connect(f.walletA)
          .issueBatchAttested([c], a.deadline, a.v === 27 ? 28 : 27, a.r, highS),
      ).to.be.revertedWithCustomError(f.registry, 'ECDSAInvalidSignatureS');
    });

    it('the attester key alone can issue nothing and never acts as an institution wallet', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await expect(issueAs(f, f.attester, c))
        .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
        .withArgs(f.attester.address, ISSUER_A);
      await expect(
        f.registry.connect(f.attester).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId),
      ).to.be.revertedWithCustomError(f.registry, 'NotAuthorized');
      await expect(f.asManager.authorizeWallet(f.attester.address, ISSUER_A, ISSUE))
        .to.be.revertedWithCustomError(f.registry, 'PrivilegedAccount')
        .withArgs(f.attester.address);
      await expect(f.registry.connect(f.admin).grantRole(f.roles.ATTESTER, f.walletA.address))
        .to.be.revertedWithCustomError(f.registry, 'InstitutionWalletCannotHoldRole')
        .withArgs(f.walletA.address);
    });
  });

  describe('institution-scoped revocation', () => {
    it('own wallets with REVOKE can revoke, whoever anchored the certificate', async () => {
      const f = await load();
      const byWallet = makeInput(ISSUER_A);
      const byRelayer = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, byWallet);
      await issueAs(f, f.relayer, byRelayer);

      await expect(f.registry.connect(f.revokerA).revoke(byWallet.certIdHash))
        .to.emit(f.registry, 'CertificateRevoked')
        .withArgs(byWallet.certIdHash, ISSUER_A, anyValue);
      await f.registry.connect(f.walletA).revoke(byRelayer.certIdHash);
      expect(await f.registry.isActive(byRelayer.certIdHash)).to.equal(false);
      expect(await f.registry.canRevoke(f.revokerA.address, ISSUER_A)).to.equal(true);
    });

    it("institution A cannot revoke institution B's certificate", async () => {
      const f = await load();
      const c = makeInput(ISSUER_B);
      await issueAs(f, f.walletB, c);
      for (const signer of [f.walletA, f.revokerA]) {
        await expect(f.registry.connect(signer).revoke(c.certIdHash))
          .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
          .withArgs(signer.address, ISSUER_B);
      }
      expect(await f.registry.isActive(c.certIdHash)).to.equal(true);
      expect(await f.registry.canRevoke(f.walletA.address, ISSUER_B)).to.equal(false);
    });

    it('unauthorised and issue-only wallets cannot revoke', async () => {
      const f = await load();
      await f.asManager.authorizeWallet(f.walletA2.address, ISSUER_A, ISSUE);
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA2, c);
      for (const signer of [f.outsider, f.walletA2]) {
        await expect(f.registry.connect(signer).revoke(c.certIdHash))
          .to.be.revertedWithCustomError(f.registry, 'NotAuthorized')
          .withArgs(signer.address, ISSUER_A);
      }
    });

    it('keeps v1 rules: unknown certificates and double revocation are rejected', async () => {
      const f = await load();
      const unknown = makeInput(ISSUER_A);
      await expect(f.registry.connect(f.walletA).revoke(unknown.certIdHash))
        .to.be.revertedWithCustomError(f.registry, 'CertificateNotFound')
        .withArgs(unknown.certIdHash);
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, c);
      await f.registry.connect(f.walletA).revoke(c.certIdHash);
      await expect(f.registry.connect(f.walletA).revoke(c.certIdHash))
        .to.be.revertedWithCustomError(f.registry, 'CertificateAlreadyRevoked')
        .withArgs(c.certIdHash);
      await expect(
        issueAs(f, f.walletA, { ...makeInput(ISSUER_A), certIdHash: c.certIdHash }),
      ).to.be.revertedWithCustomError(f.registry, 'CertificateAlreadyExists');
    });
  });

  describe('institution suspension', () => {
    it('blocks every issuer for that institution; only the relayer may still revoke', async () => {
      const f = await load();
      const existing = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, existing);
      expect(await f.registry.canIssue(f.relayer.address, ISSUER_A)).to.equal(true);
      expect(await f.registry.isIssuerSuspended(ISSUER_A)).to.equal(false);

      await expect(f.asManager.setIssuerSuspended(ISSUER_A, true))
        .to.emit(f.registry, 'IssuerSuspensionChanged')
        .withArgs(ISSUER_A, true);
      expect(await f.registry.isIssuerSuspended(ISSUER_A)).to.equal(true);

      await expect(issueAs(f, f.walletA, makeInput(ISSUER_A)))
        .to.be.revertedWithCustomError(f.registry, 'IssuerIsSuspended')
        .withArgs(ISSUER_A);
      await expect(issueAs(f, f.relayer, makeInput(ISSUER_A)))
        .to.be.revertedWithCustomError(f.registry, 'IssuerIsSuspended')
        .withArgs(ISSUER_A);
      await expect(
        f.registry.connect(f.relayer).issueBatch([makeInput(ISSUER_B), makeInput(ISSUER_A)]),
      )
        .to.be.revertedWithCustomError(f.registry, 'IssuerIsSuspended')
        .withArgs(ISSUER_A);
      await expect(f.registry.connect(f.walletA).revoke(existing.certIdHash))
        .to.be.revertedWithCustomError(f.registry, 'IssuerIsSuspended')
        .withArgs(ISSUER_A);
      expect(await f.registry.canIssue(f.walletA.address, ISSUER_A)).to.equal(false);
      expect(await f.registry.canIssue(f.relayer.address, ISSUER_A)).to.equal(false);
      expect(await f.registry.canRevoke(f.walletA.address, ISSUER_A)).to.equal(false);
      expect(await f.registry.canRevoke(f.relayer.address, ISSUER_A)).to.equal(true);

      // Other institutions are unaffected; the platform relayer can still revoke (incident response)
      await issueAs(f, f.walletB, makeInput(ISSUER_B));
      await f.registry.connect(f.relayer).revoke(existing.certIdHash);

      await f.asManager.setIssuerSuspended(ISSUER_A, false);
      await issueAs(f, f.walletA, makeInput(ISSUER_A));
    });

    it('rejects a zero issuer id; views treat it as never authorised', async () => {
      const f = await load();
      await expect(
        f.asManager.setIssuerSuspended(ethers.ZeroHash, true),
      ).to.be.revertedWithCustomError(f.registry, 'ZeroValue');
      expect(await f.registry.canIssue(f.relayer.address, ethers.ZeroHash)).to.equal(false);
      expect(await f.registry.canRevoke(f.relayer.address, ethers.ZeroHash)).to.equal(false);
    });
  });

  describe('pausing', () => {
    it('only the admin can pause; it blocks every signer but keeps reads working', async () => {
      const f = await load();
      const c = makeInput(ISSUER_A);
      await issueAs(f, f.walletA, c);

      for (const signer of [f.manager, f.relayer, f.walletA]) {
        await expect(f.registry.connect(signer).pause()).to.be.revertedWithCustomError(
          f.registry,
          'AccessControlUnauthorizedAccount',
        );
      }
      await f.registry.connect(f.admin).pause();
      for (const signer of [f.relayer, f.walletA]) {
        await expect(issueAs(f, signer, makeInput(ISSUER_A))).to.be.revertedWithCustomError(
          f.registry,
          'EnforcedPause',
        );
        await expect(
          f.registry.connect(signer).issueBatch([makeInput(ISSUER_A)]),
        ).to.be.revertedWithCustomError(f.registry, 'EnforcedPause');
        await expect(f.registry.connect(signer).revoke(c.certIdHash)).to.be.revertedWithCustomError(
          f.registry,
          'EnforcedPause',
        );
      }
      expect(await f.registry.isActive(c.certIdHash)).to.equal(true);
      await f.registry.connect(f.admin).unpause();
      await f.registry.connect(f.walletA).revoke(c.certIdHash);
    });
  });

  describe('safety and privacy', () => {
    it('rejects plain ETH transfers', async () => {
      const f = await load();
      await expect(
        f.outsider.sendTransaction({ to: await f.registry.getAddress(), value: 1n }),
      ).to.be.revert(ethers);
    });

    it('has no string or bytes inputs or event fields that could carry personal data', async () => {
      const { registry } = await load();
      const types: string[] = [];
      const collect = (params: readonly ParamType[]) => {
        for (const p of params) {
          types.push(p.type);
          if (p.components) collect(p.components);
        }
      };
      registry.interface.forEachFunction((fn) => collect(fn.inputs));
      registry.interface.forEachEvent((ev) => collect(ev.inputs));
      expect(types).to.not.include('string');
      expect(types).to.not.include('bytes');
      // Only fixed-size values (bytes4 is ERC-165 supportsInterface)
      expect(new Set(types)).to.deep.equal(
        new Set(['bytes32', 'bytes4', 'address', 'uint8', 'bool', 'tuple[]', 'uint64']),
      );
    });
  });
});
