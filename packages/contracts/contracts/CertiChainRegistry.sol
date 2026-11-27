// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title CertiChainRegistry
 * @notice Tamper-evident registry of certificate fingerprints.
 * @dev PRIVACY: this contract stores ONLY opaque 32-byte hashes and timestamps.
 *      No names, emails or other personal data are ever written on-chain.
 *
 *      - certIdHash = keccak256(utf8(certificate code)), e.g. keccak256("CC-7K3M-9QX2-WD4P")
 *      - dataHash   = SHA-256 of the canonical, salted certificate data (computed off-chain)
 *      - fileHash   = SHA-256 of the issued PDF file bytes
 *      - issuerId   = keccak256 of the issuing institution's internal id
 *
 *      Records are immutable: they can be issued once and revoked once, never edited
 *      or deleted. Corrections are made by revoking and issuing a new certificate.
 */
contract CertiChainRegistry is AccessControl, Pausable {
    /// @notice Role allowed to issue and revoke certificates (the platform's custodial wallet).
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");

    /// @notice Maximum number of certificates accepted by a single `issueBatch` call.
    uint256 public constant MAX_BATCH_SIZE = 100;

    struct Certificate {
        bytes32 dataHash;
        bytes32 fileHash;
        bytes32 issuerId;
        uint64 issuedAt; // 0 means "does not exist"
        uint64 revokedAt; // 0 means "active"
    }

    struct CertificateInput {
        bytes32 certIdHash;
        bytes32 dataHash;
        bytes32 fileHash;
        bytes32 issuerId;
    }

    mapping(bytes32 certIdHash => Certificate) private _certificates;
    mapping(bytes32 fileHash => bytes32 certIdHash) private _certIdByFileHash;

    event CertificateIssued(
        bytes32 indexed certIdHash,
        bytes32 indexed issuerId,
        bytes32 dataHash,
        bytes32 fileHash,
        uint64 issuedAt
    );
    event CertificateRevoked(bytes32 indexed certIdHash, bytes32 indexed issuerId, uint64 revokedAt);

    error ZeroAddress();
    error ZeroValue();
    error CertificateAlreadyExists(bytes32 certIdHash);
    error FileHashAlreadyRegistered(bytes32 fileHash);
    error CertificateNotFound(bytes32 certIdHash);
    error CertificateAlreadyRevoked(bytes32 certIdHash);
    error EmptyBatch();
    error BatchTooLarge(uint256 size, uint256 maxSize);

    /**
     * @param admin  Receives DEFAULT_ADMIN_ROLE (manages roles, pauses). Should be a separate,
     *               rarely-used wallet — never the server's hot wallet.
     * @param issuer Receives ISSUER_ROLE. Pass address(0) to grant it later.
     */
    constructor(address admin, address issuer) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        if (issuer != address(0)) _grantRole(ISSUER_ROLE, issuer);
    }

    // ───────────────────────────── Issuer actions ─────────────────────────────

    /// @notice Anchor a single certificate.
    function issue(
        bytes32 certIdHash,
        bytes32 dataHash,
        bytes32 fileHash,
        bytes32 issuerId
    ) external onlyRole(ISSUER_ROLE) whenNotPaused {
        _issue(certIdHash, dataHash, fileHash, issuerId);
    }

    /**
     * @notice Anchor up to MAX_BATCH_SIZE certificates atomically.
     * @dev All-or-nothing: if any item is invalid or a duplicate, the whole call reverts.
     *      This keeps retries simple — the caller re-checks `exists` and resubmits only
     *      the certificates that are still missing.
     */
    function issueBatch(CertificateInput[] calldata items) external onlyRole(ISSUER_ROLE) whenNotPaused {
        uint256 length = items.length;
        if (length == 0) revert EmptyBatch();
        if (length > MAX_BATCH_SIZE) revert BatchTooLarge(length, MAX_BATCH_SIZE);

        for (uint256 i = 0; i < length; ++i) {
            CertificateInput calldata item = items[i];
            _issue(item.certIdHash, item.dataHash, item.fileHash, item.issuerId);
        }
    }

    /// @notice Permanently revoke an issued certificate.
    function revoke(bytes32 certIdHash) external onlyRole(ISSUER_ROLE) whenNotPaused {
        Certificate storage cert = _certificates[certIdHash];
        if (cert.issuedAt == 0) revert CertificateNotFound(certIdHash);
        if (cert.revokedAt != 0) revert CertificateAlreadyRevoked(certIdHash);

        uint64 revokedAt = uint64(block.timestamp);
        cert.revokedAt = revokedAt;
        emit CertificateRevoked(certIdHash, cert.issuerId, revokedAt);
    }

    // ───────────────────────────── Admin actions ──────────────────────────────

    /// @notice Emergency stop for issuing and revoking. Reads keep working.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ─────────────────────────────── Read API ─────────────────────────────────

    /// @notice Returns the record for `certIdHash`. `issuedAt == 0` means it does not exist.
    function getCertificate(bytes32 certIdHash) external view returns (Certificate memory) {
        return _certificates[certIdHash];
    }

    /// @notice Look up a certificate by the SHA-256 of its PDF (used for PDF-upload verification).
    /// @return certIdHash Zero if the file is unknown.
    /// @return certificate The matching record (all zero if unknown).
    function getCertificateByFileHash(
        bytes32 fileHash
    ) external view returns (bytes32 certIdHash, Certificate memory certificate) {
        certIdHash = _certIdByFileHash[fileHash];
        certificate = _certificates[certIdHash];
    }

    function exists(bytes32 certIdHash) external view returns (bool) {
        return _certificates[certIdHash].issuedAt != 0;
    }

    /// @notice True if the certificate exists and has not been revoked.
    /// @dev Expiry is enforced off-chain (it is covered by `dataHash`).
    function isActive(bytes32 certIdHash) external view returns (bool) {
        Certificate storage cert = _certificates[certIdHash];
        return cert.issuedAt != 0 && cert.revokedAt == 0;
    }

    // ─────────────────────────────── Internal ─────────────────────────────────

    function _issue(bytes32 certIdHash, bytes32 dataHash, bytes32 fileHash, bytes32 issuerId) private {
        if (certIdHash == bytes32(0) || dataHash == bytes32(0) || fileHash == bytes32(0) || issuerId == bytes32(0)) {
            revert ZeroValue();
        }
        if (_certificates[certIdHash].issuedAt != 0) revert CertificateAlreadyExists(certIdHash);
        if (_certIdByFileHash[fileHash] != bytes32(0)) revert FileHashAlreadyRegistered(fileHash);

        uint64 issuedAt = uint64(block.timestamp);
        _certificates[certIdHash] = Certificate({
            dataHash: dataHash,
            fileHash: fileHash,
            issuerId: issuerId,
            issuedAt: issuedAt,
            revokedAt: 0
        });
        _certIdByFileHash[fileHash] = certIdHash;

        emit CertificateIssued(certIdHash, issuerId, dataHash, fileHash, issuedAt);
    }
}
