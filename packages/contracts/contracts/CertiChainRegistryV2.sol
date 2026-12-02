// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/**
 * @title CertiChainRegistryV2
 * @notice Tamper-evident registry of certificate fingerprints with institution-scoped signing.
 *
 * @dev What changed from v1 (CertiChainRegistry):
 *      - v1 had one global ISSUER_ROLE: any holder could issue under any issuerId and revoke any
 *        certificate. That is only safe with a single platform wallet.
 *      - v2 binds each institution wallet to exactly one issuerId, with explicit ISSUE and/or
 *        REVOKE permissions. A wallet can only act inside its own institution's namespace, and
 *        every item of a batch is authorised individually.
 *      - The platform's custodial server wallet keeps working through RELAYER_ROLE (the v1
 *        ISSUER_ROLE behaviour), so the existing backend needs no changes.
 *      - Institutions can be suspended on-chain, which blocks issuance by every signer.
 *      - Institution wallets issue only through `issueBatchAttested`, with an EIP-712 authorisation
 *        signed by the platform's ATTESTER_ROLE key over the exact items, issuer and submitting
 *        wallet. This prevents certificate-id / file-hash squatting and mempool front-running:
 *        a wallet cannot reuse, alter or obtain an attestation for records its institution did
 *        not create, so it can never pre-register another institution's pending certificate.
 *        The institution still signs and pays for its own transaction; the attester key alone
 *        can issue nothing.
 *
 *      Unchanged from v1 (compatibility): certificate storage layout, the issue / issueBatch /
 *      revoke signatures, the read API (getCertificate, getCertificateByFileHash, exists,
 *      isActive), the CertificateIssued / CertificateRevoked events, MAX_BATCH_SIZE, pausing.
 *
 *      PRIVACY: certificate data on-chain is ONLY opaque 32-byte hashes and timestamps. The only
 *      other values stored are institution wallet addresses (public by nature) and issuer ids
 *      (keccak256 of an internal id). No names, emails or other personal data.
 *
 *      Records are immutable: issued once, revoked once, never edited or deleted.
 */
contract CertiChainRegistryV2 is AccessControl, Pausable, EIP712 {
    /// @notice Contract interface version (v1 had no version getter).
    uint256 public constant VERSION = 2;

    /// @notice The platform's custodial server wallet. May issue and revoke for any institution
    ///         (it is trusted with the platform's own off-chain authorisation checks).
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    /// @notice Manages institution wallets and on-chain institution suspension (platform admin).
    bytes32 public constant ISSUER_MANAGER_ROLE = keccak256("ISSUER_MANAGER_ROLE");

    /// @notice Platform key that co-authorises institution-wallet issuance (off-chain EIP-712
    ///         signatures only; it never sends transactions and cannot issue by itself).
    bytes32 public constant ATTESTER_ROLE = keccak256("ATTESTER_ROLE");

    /// @notice EIP-712 type of the platform's issuance authorisation.
    bytes32 public constant ISSUE_AUTHORIZATION_TYPEHASH =
        keccak256("IssueAuthorization(address wallet,bytes32 issuerId,bytes32 itemsHash,uint64 deadline)");

    /// @notice Maximum number of certificates accepted by a single `issueBatch` call.
    uint256 public constant MAX_BATCH_SIZE = 100;

    /// @notice Wallet permission bits.
    uint8 public constant PERMISSION_ISSUE = 1;
    uint8 public constant PERMISSION_REVOKE = 2;
    uint8 private constant ALL_PERMISSIONS = PERMISSION_ISSUE | PERMISSION_REVOKE;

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

    /// @dev A wallet belongs to at most one institution (issuerId) at a time.
    struct WalletAuthorization {
        bytes32 issuerId;
        uint8 permissions;
    }

    mapping(bytes32 certIdHash => Certificate) private _certificates;
    mapping(bytes32 fileHash => bytes32 certIdHash) private _certIdByFileHash;
    mapping(address wallet => WalletAuthorization) private _wallets;
    mapping(bytes32 issuerId => bool) private _suspended;

    // Unchanged from v1
    event CertificateIssued(
        bytes32 indexed certIdHash,
        bytes32 indexed issuerId,
        bytes32 dataHash,
        bytes32 fileHash,
        uint64 issuedAt
    );
    event CertificateRevoked(bytes32 indexed certIdHash, bytes32 indexed issuerId, uint64 revokedAt);

    // New in v2. `permissions == 0` means the wallet was de-authorised.
    event WalletAuthorizationChanged(address indexed wallet, bytes32 indexed issuerId, uint8 permissions);
    event IssuerSuspensionChanged(bytes32 indexed issuerId, bool suspended);

    // Unchanged from v1
    error ZeroAddress();
    error ZeroValue();
    error CertificateAlreadyExists(bytes32 certIdHash);
    error FileHashAlreadyRegistered(bytes32 fileHash);
    error CertificateNotFound(bytes32 certIdHash);
    error CertificateAlreadyRevoked(bytes32 certIdHash);
    error EmptyBatch();
    error BatchTooLarge(uint256 size, uint256 maxSize);

    // New in v2
    error NotAuthorized(address account, bytes32 issuerId);
    error IssuerIsSuspended(bytes32 issuerId);
    error InvalidPermissions(uint8 permissions);
    error WalletBoundToOtherIssuer(address wallet, bytes32 currentIssuerId);
    error WalletNotAuthorized(address wallet);
    error PrivilegedAccount(address account);
    error InstitutionWalletCannotHoldRole(address account);
    error RoleConflict(bytes32 role, address account);
    error AttestationExpired(uint64 deadline);
    error InvalidAttestation();

    /**
     * @param admin         DEFAULT_ADMIN_ROLE: manages roles, pauses. A separate, rarely used wallet.
     * @param relayer       RELAYER_ROLE: the API's custodial hot wallet. address(0) to grant later
     *                      (or never, for a wallet-signing-only deployment).
     * @param issuerManager ISSUER_MANAGER_ROLE: authorises institution wallets. address(0) to grant later.
     * @param attester      ATTESTER_ROLE: co-signs institution-wallet issuance. address(0) to grant later.
     * @dev The relayer can never also be the admin or the issuer manager (see `_grantRole`).
     *      EIP-712 domain: name "CertiChainRegistry", version "2", this chain id and contract address,
     *      so an attestation cannot be replayed on another chain or registry.
     */
    constructor(
        address admin,
        address relayer,
        address issuerManager,
        address attester
    ) EIP712("CertiChainRegistry", "2") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        if (relayer != address(0)) _grantRole(RELAYER_ROLE, relayer);
        if (issuerManager != address(0)) _grantRole(ISSUER_MANAGER_ROLE, issuerManager);
        if (attester != address(0)) _grantRole(ATTESTER_ROLE, attester);
    }

    // ───────────────────────────── Certificate actions ─────────────────────────────

    /// @notice Anchor a single certificate. Custodial path: RELAYER_ROLE only (same signature as v1).
    function issue(
        bytes32 certIdHash,
        bytes32 dataHash,
        bytes32 fileHash,
        bytes32 issuerId
    ) external whenNotPaused {
        _requireRelayer(issuerId);
        _issue(certIdHash, dataHash, fileHash, issuerId);
    }

    /**
     * @notice Anchor up to MAX_BATCH_SIZE certificates atomically. Custodial path: RELAYER_ROLE
     *         only (same signature as v1). All-or-nothing: any invalid or duplicate item reverts.
     */
    function issueBatch(CertificateInput[] calldata items) external whenNotPaused {
        _checkBatchSize(items.length);
        for (uint256 i = 0; i < items.length; ++i) {
            CertificateInput calldata item = items[i];
            _requireRelayer(item.issuerId);
            _issue(item.certIdHash, item.dataHash, item.fileHash, item.issuerId);
        }
    }

    /**
     * @notice Institution-wallet issuance of 1..MAX_BATCH_SIZE certificates, co-authorised by the
     *         platform. The caller must hold PERMISSION_ISSUE for its bound issuer, every item must
     *         belong to that issuer, and (v, r, s) must be an ATTESTER_ROLE signature over
     *         IssueAuthorization(msg.sender, issuerId, keccak256(abi.encode(items)), deadline).
     * @dev The attestation binds the exact items AND the submitting wallet, so an observer cannot
     *      copy it (front-running), alter it, or use it from another wallet. All-or-nothing.
     */
    function issueBatchAttested(
        CertificateInput[] calldata items,
        uint64 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external whenNotPaused {
        _checkBatchSize(items.length);
        if (block.timestamp > deadline) revert AttestationExpired(deadline);

        WalletAuthorization memory auth = _wallets[msg.sender];
        bytes32 issuerId = auth.issuerId;
        if (issuerId == bytes32(0) || auth.permissions & PERMISSION_ISSUE == 0) {
            revert NotAuthorized(msg.sender, issuerId == bytes32(0) ? items[0].issuerId : issuerId);
        }
        if (_suspended[issuerId]) revert IssuerIsSuspended(issuerId);

        bytes32 digest = hashIssueAuthorization(msg.sender, issuerId, keccak256(abi.encode(items)), deadline);
        if (!hasRole(ATTESTER_ROLE, ECDSA.recover(digest, v, r, s))) revert InvalidAttestation();

        for (uint256 i = 0; i < items.length; ++i) {
            CertificateInput calldata item = items[i];
            if (item.issuerId != issuerId) revert NotAuthorized(msg.sender, item.issuerId);
            _issue(item.certIdHash, item.dataHash, item.fileHash, item.issuerId);
        }
    }

    /// @notice EIP-712 digest the attester signs for `issueBatchAttested` (for off-chain signers).
    function hashIssueAuthorization(
        address wallet,
        bytes32 issuerId,
        bytes32 itemsHash,
        uint64 deadline
    ) public view returns (bytes32) {
        return
            _hashTypedDataV4(
                keccak256(abi.encode(ISSUE_AUTHORIZATION_TYPEHASH, wallet, issuerId, itemsHash, deadline))
            );
    }

    /**
     * @notice Permanently revoke an issued certificate. Callable by the relayer, or by a wallet
     *         holding PERMISSION_REVOKE for the certificate's own issuer.
     * @dev The relayer may revoke even for a suspended institution (platform incident response);
     *      institution wallets may not.
     */
    function revoke(bytes32 certIdHash) external whenNotPaused {
        Certificate storage cert = _certificates[certIdHash];
        if (cert.issuedAt == 0) revert CertificateNotFound(certIdHash);
        if (cert.revokedAt != 0) revert CertificateAlreadyRevoked(certIdHash);

        bytes32 issuerId = cert.issuerId;
        if (!hasRole(RELAYER_ROLE, msg.sender)) {
            WalletAuthorization memory auth = _wallets[msg.sender];
            if (auth.issuerId != issuerId || auth.permissions & PERMISSION_REVOKE == 0) {
                revert NotAuthorized(msg.sender, issuerId);
            }
            if (_suspended[issuerId]) revert IssuerIsSuspended(issuerId);
        }

        uint64 revokedAt = uint64(block.timestamp);
        cert.revokedAt = revokedAt;
        emit CertificateRevoked(certIdHash, issuerId, revokedAt);
    }

    // ───────────────────────────── Wallet management ──────────────────────────────
    // Deliberately NOT paused: during an incident the issuer manager must still be able to
    // remove or rotate compromised wallets.

    /**
     * @notice Authorise `wallet` to act for `issuerId` with `permissions` (ISSUE and/or REVOKE),
     *         or update the permissions of a wallet already bound to that same issuer.
     * @dev A wallet bound to another issuer must be de-authorised first: wallets are never
     *      silently moved between institutions. Privileged accounts cannot become institution wallets.
     */
    function authorizeWallet(
        address wallet,
        bytes32 issuerId,
        uint8 permissions
    ) external onlyRole(ISSUER_MANAGER_ROLE) {
        if (wallet == address(0)) revert ZeroAddress();
        if (issuerId == bytes32(0)) revert ZeroValue();
        if (permissions == 0 || permissions & ~ALL_PERMISSIONS != 0) revert InvalidPermissions(permissions);
        _requireUnprivileged(wallet);

        bytes32 current = _wallets[wallet].issuerId;
        if (current != bytes32(0) && current != issuerId) revert WalletBoundToOtherIssuer(wallet, current);

        _wallets[wallet] = WalletAuthorization({issuerId: issuerId, permissions: permissions});
        emit WalletAuthorizationChanged(wallet, issuerId, permissions);
    }

    /// @notice Remove all permissions from `wallet`. It immediately loses the ability to issue or revoke.
    function deauthorizeWallet(address wallet) external onlyRole(ISSUER_MANAGER_ROLE) {
        bytes32 issuerId = _wallets[wallet].issuerId;
        if (issuerId == bytes32(0)) revert WalletNotAuthorized(wallet);
        delete _wallets[wallet];
        emit WalletAuthorizationChanged(wallet, issuerId, 0);
    }

    /**
     * @notice Atomically replace `oldWallet` with `newWallet` (same issuer, same permissions),
     *         e.g. when a key is lost or a staff member changes.
     */
    function rotateWallet(address oldWallet, address newWallet) external onlyRole(ISSUER_MANAGER_ROLE) {
        if (newWallet == address(0)) revert ZeroAddress();
        WalletAuthorization memory auth = _wallets[oldWallet];
        if (auth.issuerId == bytes32(0)) revert WalletNotAuthorized(oldWallet);
        bytes32 current = _wallets[newWallet].issuerId;
        if (current != bytes32(0)) revert WalletBoundToOtherIssuer(newWallet, current);
        _requireUnprivileged(newWallet);

        delete _wallets[oldWallet];
        _wallets[newWallet] = auth;
        emit WalletAuthorizationChanged(oldWallet, auth.issuerId, 0);
        emit WalletAuthorizationChanged(newWallet, auth.issuerId, auth.permissions);
    }

    /// @notice Suspend or reinstate an institution on-chain. While suspended, nobody can issue
    ///         under its issuerId and its own wallets cannot revoke.
    function setIssuerSuspended(bytes32 issuerId, bool suspended) external onlyRole(ISSUER_MANAGER_ROLE) {
        if (issuerId == bytes32(0)) revert ZeroValue();
        _suspended[issuerId] = suspended;
        emit IssuerSuspensionChanged(issuerId, suspended);
    }

    // ───────────────────────────── Admin actions ──────────────────────────────────

    /// @notice Emergency stop for issuing and revoking. Reads and wallet management keep working.
    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ─────────────────────────────── Read API ─────────────────────────────────────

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

    /// @notice The institution a wallet is bound to and its permission bits (zero if none).
    function walletAuthorization(address wallet) external view returns (bytes32 issuerId, uint8 permissions) {
        WalletAuthorization memory auth = _wallets[wallet];
        return (auth.issuerId, auth.permissions);
    }

    function isIssuerSuspended(bytes32 issuerId) external view returns (bool) {
        return _suspended[issuerId];
    }

    /// @notice Whether `account` may currently issue under `issuerId` (ignores pause and duplicates).
    ///         Institution wallets additionally need a platform attestation per batch.
    function canIssue(address account, bytes32 issuerId) external view returns (bool) {
        if (issuerId == bytes32(0) || _suspended[issuerId]) return false;
        if (hasRole(RELAYER_ROLE, account)) return true;
        WalletAuthorization memory auth = _wallets[account];
        return auth.issuerId == issuerId && auth.permissions & PERMISSION_ISSUE != 0;
    }

    /// @notice Whether `account` may currently revoke certificates of `issuerId` (ignores pause).
    function canRevoke(address account, bytes32 issuerId) external view returns (bool) {
        if (issuerId == bytes32(0)) return false;
        if (hasRole(RELAYER_ROLE, account)) return true;
        if (_suspended[issuerId]) return false;
        WalletAuthorization memory auth = _wallets[account];
        return auth.issuerId == issuerId && auth.permissions & PERMISSION_REVOKE != 0;
    }

    // ─────────────────────────────── Internal ─────────────────────────────────────

    function _requireRelayer(bytes32 issuerId) private view {
        if (!hasRole(RELAYER_ROLE, msg.sender)) revert NotAuthorized(msg.sender, issuerId);
        if (_suspended[issuerId]) revert IssuerIsSuspended(issuerId);
    }

    function _checkBatchSize(uint256 length) private pure {
        if (length == 0) revert EmptyBatch();
        if (length > MAX_BATCH_SIZE) revert BatchTooLarge(length, MAX_BATCH_SIZE);
    }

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

    /// @dev Institution wallets and privileged roles never mix.
    function _requireUnprivileged(address account) private view {
        if (
            hasRole(DEFAULT_ADMIN_ROLE, account) ||
            hasRole(RELAYER_ROLE, account) ||
            hasRole(ISSUER_MANAGER_ROLE, account) ||
            hasRole(ATTESTER_ROLE, account)
        ) revert PrivilegedAccount(account);
    }

    /**
     * @dev Role separation, enforced on every grant (constructor included):
     *      - an authorised institution wallet can never be granted any role;
     *      - the relayer (hot wallet) can never also be the admin or the issuer manager.
     */
    function _grantRole(bytes32 role, address account) internal override returns (bool) {
        if (_wallets[account].issuerId != bytes32(0)) revert InstitutionWalletCannotHoldRole(account);
        if (role == RELAYER_ROLE) {
            if (hasRole(DEFAULT_ADMIN_ROLE, account) || hasRole(ISSUER_MANAGER_ROLE, account)) {
                revert RoleConflict(role, account);
            }
        } else if (role == DEFAULT_ADMIN_ROLE || role == ISSUER_MANAGER_ROLE) {
            if (hasRole(RELAYER_ROLE, account)) revert RoleConflict(role, account);
        }
        return super._grantRole(role, account);
    }
}
