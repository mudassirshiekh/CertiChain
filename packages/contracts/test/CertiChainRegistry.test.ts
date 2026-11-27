import { anyValue } from '@nomicfoundation/hardhat-ethers-chai-matchers/withArgs';
import { expect } from 'chai';
import type { ParamType } from 'ethers';
import { network } from 'hardhat';

const { ethers, networkHelpers } = await network.getOrCreate();

const certId = (code: string) => ethers.keccak256(ethers.toUtf8Bytes(code));
const sha = (label: string) => ethers.sha256(ethers.toUtf8Bytes(label));
type Signer = Awaited<ReturnType<typeof ethers.getSigners>>[number];
const ZERO = ethers.ZeroHash;
const ISSUER_A = certId('institution-a');

function makeInput(n: number, issuerId = ISSUER_A) {
  return {
    certIdHash: certId(`CC-TEST-${n}`),
    dataHash: sha(`data-${n}`),
    fileHash: sha(`file-${n}`),
    issuerId,
  };
}

async function deployFixture() {
  const [admin, issuer, outsider, newIssuer] = (await ethers.getSigners()).slice(0, 4) as [
    Signer,
    Signer,
    Signer,
    Signer,
  ];
  const registry = await ethers.deployContract('CertiChainRegistry', [
    admin.address,
    issuer.address,
  ]);
  const ISSUER_ROLE = await registry.ISSUER_ROLE();
  const DEFAULT_ADMIN_ROLE = await registry.DEFAULT_ADMIN_ROLE();
  const asIssuer = registry.connect(issuer);
  return {
    registry,
    asIssuer,
    admin,
    issuer,
    outsider,
    newIssuer,
    ISSUER_ROLE,
    DEFAULT_ADMIN_ROLE,
  };
}

async function issueOne(asIssuer: Awaited<ReturnType<typeof deployFixture>>['asIssuer'], n = 1) {
  const c = makeInput(n);
  await asIssuer.issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
  return c;
}

async function timestampOf(tx: { wait: () => Promise<{ blockNumber: number } | null> }) {
  const receipt = await tx.wait();
  const block = await ethers.provider.getBlock(receipt!.blockNumber);
  return BigInt(block!.timestamp);
}

describe('CertiChainRegistry', () => {
  describe('deployment', () => {
    it('grants admin and issuer roles to the given addresses only', async () => {
      const { registry, admin, issuer, outsider, ISSUER_ROLE, DEFAULT_ADMIN_ROLE } =
        await networkHelpers.loadFixture(deployFixture);

      expect(await registry.hasRole(DEFAULT_ADMIN_ROLE, admin.address)).to.equal(true);
      expect(await registry.hasRole(ISSUER_ROLE, issuer.address)).to.equal(true);
      expect(await registry.hasRole(ISSUER_ROLE, admin.address)).to.equal(false);
      expect(await registry.hasRole(DEFAULT_ADMIN_ROLE, issuer.address)).to.equal(false);
      expect(await registry.hasRole(ISSUER_ROLE, outsider.address)).to.equal(false);
    });

    it('exposes constants', async () => {
      const { registry } = await networkHelpers.loadFixture(deployFixture);
      expect(await registry.MAX_BATCH_SIZE()).to.equal(100n);
      expect(await registry.ISSUER_ROLE()).to.equal(certId('ISSUER_ROLE'));
      expect(await registry.paused()).to.equal(false);
    });

    it('reverts with a zero admin address', async () => {
      const [, issuer] = (await ethers.getSigners()) as [Signer, Signer];
      const factory = await ethers.getContractFactory('CertiChainRegistry');
      await expect(
        ethers.deployContract('CertiChainRegistry', [ethers.ZeroAddress, issuer.address]),
      ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
    });

    it('allows deploying without an issuer and granting it later', async () => {
      const [admin, issuer] = (await ethers.getSigners()) as [Signer, Signer];
      const registry = await ethers.deployContract('CertiChainRegistry', [
        admin.address,
        ethers.ZeroAddress,
      ]);
      const role = await registry.ISSUER_ROLE();
      expect(await registry.hasRole(role, ethers.ZeroAddress)).to.equal(false);
      await registry.grantRole(role, issuer.address);
      expect(await registry.hasRole(role, issuer.address)).to.equal(true);
    });
  });

  describe('issue', () => {
    it('stores the record and emits CertificateIssued', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = makeInput(1);

      const tx = await asIssuer.issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
      const ts = await timestampOf(tx);
      await expect(tx)
        .to.emit(registry, 'CertificateIssued')
        .withArgs(c.certIdHash, c.issuerId, c.dataHash, c.fileHash, ts);

      const record = await registry.getCertificate(c.certIdHash);
      expect(record.dataHash).to.equal(c.dataHash);
      expect(record.fileHash).to.equal(c.fileHash);
      expect(record.issuerId).to.equal(c.issuerId);
      expect(record.issuedAt).to.equal(ts);
      expect(record.revokedAt).to.equal(0n);
      expect(await registry.exists(c.certIdHash)).to.equal(true);
      expect(await registry.isActive(c.certIdHash)).to.equal(true);
    });

    it('can be looked up by file hash', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);

      const [foundId, record] = await registry.getCertificateByFileHash(c.fileHash);
      expect(foundId).to.equal(c.certIdHash);
      expect(record.dataHash).to.equal(c.dataHash);

      const [unknownId, empty] = await registry.getCertificateByFileHash(sha('unknown'));
      expect(unknownId).to.equal(ZERO);
      expect(empty.issuedAt).to.equal(0n);
    });

    it('returns an empty record for unknown certificates', async () => {
      const { registry } = await networkHelpers.loadFixture(deployFixture);
      const record = await registry.getCertificate(certId('missing'));
      expect(record.issuedAt).to.equal(0n);
      expect(await registry.exists(certId('missing'))).to.equal(false);
      expect(await registry.isActive(certId('missing'))).to.equal(false);
    });

    it('rejects callers without ISSUER_ROLE, including the admin', async () => {
      const { registry, admin, outsider, ISSUER_ROLE } =
        await networkHelpers.loadFixture(deployFixture);
      const c = makeInput(1);

      for (const signer of [outsider, admin]) {
        await expect(
          registry.connect(signer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId),
        )
          .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, ISSUER_ROLE);
      }
    });

    it('rejects zero values in any field', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = makeInput(1);
      const cases: [string, string, string, string][] = [
        [ZERO, c.dataHash, c.fileHash, c.issuerId],
        [c.certIdHash, ZERO, c.fileHash, c.issuerId],
        [c.certIdHash, c.dataHash, ZERO, c.issuerId],
        [c.certIdHash, c.dataHash, c.fileHash, ZERO],
      ];
      for (const args of cases) {
        await expect(asIssuer.issue(...args)).to.be.revertedWithCustomError(registry, 'ZeroValue');
      }
    });

    it('prevents duplicate certificate ids', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);

      await expect(asIssuer.issue(c.certIdHash, sha('other-data'), sha('other-file'), c.issuerId))
        .to.be.revertedWithCustomError(registry, 'CertificateAlreadyExists')
        .withArgs(c.certIdHash);
    });

    it('prevents re-registering the same PDF under a new id', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);

      await expect(asIssuer.issue(certId('CC-OTHER'), sha('other-data'), c.fileHash, c.issuerId))
        .to.be.revertedWithCustomError(registry, 'FileHashAlreadyRegistered')
        .withArgs(c.fileHash);
    });

    it('does not allow overwriting a revoked certificate', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);
      await asIssuer.revoke(c.certIdHash);

      await expect(
        asIssuer.issue(c.certIdHash, sha('new-data'), sha('new-file'), c.issuerId),
      ).to.be.revertedWithCustomError(registry, 'CertificateAlreadyExists');
    });
  });

  describe('issueBatch', () => {
    it('issues every item and emits one event per certificate', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const items = [1, 2, 3].map((n) => makeInput(n));

      const tx = asIssuer.issueBatch(items);
      for (const c of items) {
        await expect(tx)
          .to.emit(registry, 'CertificateIssued')
          .withArgs(c.certIdHash, c.issuerId, c.dataHash, c.fileHash, anyValue);
      }
      for (const c of items) expect(await registry.isActive(c.certIdHash)).to.equal(true);
    });

    it('accepts exactly MAX_BATCH_SIZE items', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const items = Array.from({ length: 100 }, (_, i) => makeInput(i));

      await asIssuer.issueBatch(items);
      expect(await registry.exists(items[0]!.certIdHash)).to.equal(true);
      expect(await registry.exists(items[99]!.certIdHash)).to.equal(true);
    });

    it('rejects batches larger than MAX_BATCH_SIZE', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const items = Array.from({ length: 101 }, (_, i) => makeInput(i));

      await expect(asIssuer.issueBatch(items))
        .to.be.revertedWithCustomError(registry, 'BatchTooLarge')
        .withArgs(101n, 100n);
    });

    it('rejects an empty batch', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      await expect(asIssuer.issueBatch([])).to.be.revertedWithCustomError(registry, 'EmptyBatch');
    });

    it('is atomic: a duplicate inside the batch stores nothing', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const a = makeInput(1);
      const items = [a, makeInput(2), a];

      await expect(asIssuer.issueBatch(items))
        .to.be.revertedWithCustomError(registry, 'CertificateAlreadyExists')
        .withArgs(a.certIdHash);
      expect(await registry.exists(a.certIdHash)).to.equal(false);
      expect(await registry.exists(makeInput(2).certIdHash)).to.equal(false);
    });

    it('is atomic: an already-anchored certificate rejects the whole batch', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const existing = await issueOne(asIssuer, 5);

      await expect(asIssuer.issueBatch([makeInput(4), existing, makeInput(6)]))
        .to.be.revertedWithCustomError(registry, 'CertificateAlreadyExists')
        .withArgs(existing.certIdHash);
      expect(await registry.exists(makeInput(4).certIdHash)).to.equal(false);
      expect(await registry.exists(makeInput(6).certIdHash)).to.equal(false);
    });

    it('rejects zero values and duplicate files inside a batch', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      await expect(
        asIssuer.issueBatch([makeInput(1), { ...makeInput(2), dataHash: ZERO }]),
      ).to.be.revertedWithCustomError(registry, 'ZeroValue');

      await expect(
        asIssuer.issueBatch([makeInput(1), { ...makeInput(2), fileHash: makeInput(1).fileHash }]),
      ).to.be.revertedWithCustomError(registry, 'FileHashAlreadyRegistered');
    });

    it('rejects callers without ISSUER_ROLE', async () => {
      const { registry, outsider, ISSUER_ROLE } = await networkHelpers.loadFixture(deployFixture);
      await expect(registry.connect(outsider).issueBatch([makeInput(1)]))
        .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
        .withArgs(outsider.address, ISSUER_ROLE);
    });
  });

  describe('revoke', () => {
    it('marks the certificate revoked and emits CertificateRevoked', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);

      const tx = await asIssuer.revoke(c.certIdHash);
      const ts = await timestampOf(tx);
      await expect(tx)
        .to.emit(registry, 'CertificateRevoked')
        .withArgs(c.certIdHash, c.issuerId, ts);

      const record = await registry.getCertificate(c.certIdHash);
      expect(record.revokedAt).to.equal(ts);
      expect(record.dataHash).to.equal(c.dataHash); // history preserved
      expect(await registry.exists(c.certIdHash)).to.equal(true);
      expect(await registry.isActive(c.certIdHash)).to.equal(false);
    });

    it('rejects unknown certificates', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const missing = certId('missing');
      await expect(asIssuer.revoke(missing))
        .to.be.revertedWithCustomError(registry, 'CertificateNotFound')
        .withArgs(missing);
    });

    it('rejects revoking twice', async () => {
      const { registry, asIssuer } = await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);
      await asIssuer.revoke(c.certIdHash);

      await expect(asIssuer.revoke(c.certIdHash))
        .to.be.revertedWithCustomError(registry, 'CertificateAlreadyRevoked')
        .withArgs(c.certIdHash);
    });

    it('rejects callers without ISSUER_ROLE', async () => {
      const { registry, asIssuer, outsider, admin, ISSUER_ROLE } =
        await networkHelpers.loadFixture(deployFixture);
      const c = await issueOne(asIssuer);

      for (const signer of [outsider, admin]) {
        await expect(registry.connect(signer).revoke(c.certIdHash))
          .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, ISSUER_ROLE);
      }
    });
  });

  describe('pausing', () => {
    it('only the admin can pause and unpause', async () => {
      const { registry, admin, issuer, outsider, DEFAULT_ADMIN_ROLE } =
        await networkHelpers.loadFixture(deployFixture);

      for (const signer of [issuer, outsider]) {
        await expect(registry.connect(signer).pause())
          .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
          .withArgs(signer.address, DEFAULT_ADMIN_ROLE);
      }

      await expect(registry.connect(admin).pause())
        .to.emit(registry, 'Paused')
        .withArgs(admin.address);
      expect(await registry.paused()).to.equal(true);

      await expect(registry.connect(issuer).unpause()).to.be.revertedWithCustomError(
        registry,
        'AccessControlUnauthorizedAccount',
      );
      await expect(registry.connect(admin).unpause())
        .to.emit(registry, 'Unpaused')
        .withArgs(admin.address);
      expect(await registry.paused()).to.equal(false);
    });

    it('blocks issue, issueBatch and revoke while paused, but keeps reads working', async () => {
      const { registry, asIssuer, admin } = await networkHelpers.loadFixture(deployFixture);
      const existing = await issueOne(asIssuer, 1);
      await registry.connect(admin).pause();

      const c = makeInput(2);
      await expect(
        asIssuer.issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId),
      ).to.be.revertedWithCustomError(registry, 'EnforcedPause');
      await expect(asIssuer.issueBatch([c])).to.be.revertedWithCustomError(
        registry,
        'EnforcedPause',
      );
      await expect(asIssuer.revoke(existing.certIdHash)).to.be.revertedWithCustomError(
        registry,
        'EnforcedPause',
      );

      expect(await registry.isActive(existing.certIdHash)).to.equal(true);

      await registry.connect(admin).unpause();
      await asIssuer.issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
      expect(await registry.exists(c.certIdHash)).to.equal(true);
    });

    it('cannot pause twice or unpause when not paused', async () => {
      const { registry, admin } = await networkHelpers.loadFixture(deployFixture);
      await expect(registry.connect(admin).unpause()).to.be.revertedWithCustomError(
        registry,
        'ExpectedPause',
      );
      await registry.connect(admin).pause();
      await expect(registry.connect(admin).pause()).to.be.revertedWithCustomError(
        registry,
        'EnforcedPause',
      );
    });
  });

  describe('role management', () => {
    it('admin can rotate the issuer wallet (e.g. after a key leak)', async () => {
      const { registry, admin, issuer, newIssuer, ISSUER_ROLE } =
        await networkHelpers.loadFixture(deployFixture);

      await registry.connect(admin).revokeRole(ISSUER_ROLE, issuer.address);
      await registry.connect(admin).grantRole(ISSUER_ROLE, newIssuer.address);

      const c = makeInput(1);
      await expect(
        registry.connect(issuer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId),
      ).to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount');
      await registry.connect(newIssuer).issue(c.certIdHash, c.dataHash, c.fileHash, c.issuerId);
      expect(await registry.exists(c.certIdHash)).to.equal(true);
    });

    it('issuer cannot grant roles', async () => {
      const { registry, issuer, outsider, ISSUER_ROLE, DEFAULT_ADMIN_ROLE } =
        await networkHelpers.loadFixture(deployFixture);

      for (const role of [ISSUER_ROLE, DEFAULT_ADMIN_ROLE]) {
        await expect(registry.connect(issuer).grantRole(role, outsider.address))
          .to.be.revertedWithCustomError(registry, 'AccessControlUnauthorizedAccount')
          .withArgs(issuer.address, DEFAULT_ADMIN_ROLE);
      }
    });
  });

  describe('safety', () => {
    it('rejects plain ETH transfers', async () => {
      const { registry, outsider } = await networkHelpers.loadFixture(deployFixture);
      await expect(
        outsider.sendTransaction({ to: await registry.getAddress(), value: 1n }),
      ).to.be.revert(ethers);
    });

    it('has no string or bytes inputs that could carry personal data', async () => {
      const { registry } = await networkHelpers.loadFixture(deployFixture);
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
    });
  });
});
