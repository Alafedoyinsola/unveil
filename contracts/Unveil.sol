// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Unveil — sealed-delivery escrow for USDC on Arc, with the work stored on Walrus.
/// @notice A buyer locks USDC. The seller encrypts the work and stores it on Walrus.
///         The file key is split in two:
///           - share B is sealed to the buyer's public key at delivery (only the buyer can open it);
///           - share A is hash-locked here and revealed on-chain in the same transaction
///             that pays the seller.
///         Payment and access change hands atomically, and the revealed share is useless
///         to anyone but the buyer.
/// @dev On Arc, USDC is the native gas token, so escrow is held as msg.value (18 decimals).
contract Unveil {
    enum Status { None, Funded, Delivered, Accepted, Released, Refunded }

    struct Job {
        // parties and money
        address client;
        address freelancer;
        uint256 amount;
        // timing
        uint64 createdAt;
        uint64 deliverBy;
        uint32 reviewWindow;
        uint64 deliveredAt;
        uint64 acceptedAt;
        Status status;
        // brief
        string title;
        string briefBlobId;      // Walrus blob: JSON brief written by the client
        bytes buyerPubKey;       // 33-byte compressed secp256k1 key the buyer derived from a wallet signature
        // delivery
        string cipherBlobId;     // Walrus blob: AES-256-GCM ciphertext of the work
        string previewBlobId;    // Walrus blob: public preview (optional)
        string morseRef;         // Morse entry for the sealed work: "morse:<publication>/<collection>/<entryId>" (Sui record)
        bytes32 contentHash;     // sha256 of the plaintext work, checked by the buyer after opening
        bytes32 shareAHash;      // keccak256(shareA): hash-lock released at payment
        bytes ephemeralPubKey;   // seller's one-time ECDH key, used to seal share B to the buyer
        bytes32 sealedShareB;    // shareB XOR keccak256(ECDH(ephemeral, buyer))
        // settlement
        bytes32 shareA;          // revealed by unveil()
    }

    uint256 public constant REVEAL_WINDOW = 2 days;
    uint32 public constant MIN_REVIEW = 60;
    uint32 public constant MAX_REVIEW = 30 days;

    uint256 public jobCount;
    mapping(uint256 => Job) private _jobs;

    event JobCreated(uint256 indexed id, address indexed client, address indexed freelancer, uint256 amount, string title);
    event Delivered(uint256 indexed id, string cipherBlobId, string previewBlobId, string morseRef, bytes32 contentHash);
    event Accepted(uint256 indexed id);
    event Rejected(uint256 indexed id);
    event Unveiled(uint256 indexed id, bytes32 shareA, uint256 amount);
    event Refunded(uint256 indexed id, uint256 amount);

    error BadInput();
    error NotClient();
    error NotFreelancer();
    error WrongStatus();
    error TooLate();
    error TooEarly();
    error BadShare();
    error TransferFailed();

    function createJob(
        address freelancer,
        string calldata title,
        string calldata briefBlobId,
        bytes calldata buyerPubKey,
        uint64 deliverBy,
        uint32 reviewWindow
    ) external payable returns (uint256 id) {
        if (
            msg.value == 0 || freelancer == address(0) || freelancer == msg.sender ||
            buyerPubKey.length != 33 || deliverBy <= block.timestamp ||
            reviewWindow < MIN_REVIEW || reviewWindow > MAX_REVIEW || bytes(title).length == 0
        ) revert BadInput();

        id = ++jobCount;
        Job storage j = _jobs[id];
        j.client = msg.sender;
        j.freelancer = freelancer;
        j.amount = msg.value;
        j.createdAt = uint64(block.timestamp);
        j.deliverBy = deliverBy;
        j.reviewWindow = reviewWindow;
        j.status = Status.Funded;
        j.title = title;
        j.briefBlobId = briefBlobId;
        j.buyerPubKey = buyerPubKey;
        emit JobCreated(id, msg.sender, freelancer, msg.value, title);
    }

    function deliver(
        uint256 id,
        string calldata cipherBlobId,
        string calldata previewBlobId,
        string calldata morseRef,
        bytes32 contentHash,
        bytes32 shareAHash,
        bytes calldata ephemeralPubKey,
        bytes32 sealedShareB
    ) external {
        Job storage j = _jobs[id];
        if (msg.sender != j.freelancer) revert NotFreelancer();
        if (j.status != Status.Funded) revert WrongStatus();
        if (block.timestamp > j.deliverBy) revert TooLate();
        if (bytes(cipherBlobId).length == 0 || ephemeralPubKey.length != 33 || shareAHash == bytes32(0)) revert BadInput();

        j.cipherBlobId = cipherBlobId;
        j.previewBlobId = previewBlobId;
        j.morseRef = morseRef;
        j.contentHash = contentHash;
        j.shareAHash = shareAHash;
        j.ephemeralPubKey = ephemeralPubKey;
        j.sealedShareB = sealedShareB;
        j.deliveredAt = uint64(block.timestamp);
        j.status = Status.Delivered;
        emit Delivered(id, cipherBlobId, previewBlobId, morseRef, contentHash);
    }

    /// @notice Buyer approves the delivery after looking at the preview.
    function accept(uint256 id) external {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotClient();
        if (j.status != Status.Delivered) revert WrongStatus();
        j.status = Status.Accepted;
        j.acceptedAt = uint64(block.timestamp);
        emit Accepted(id);
    }

    /// @notice Buyer declines within the review window. The money goes back and the work stays sealed.
    function reject(uint256 id) external {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotClient();
        if (j.status != Status.Delivered) revert WrongStatus();
        if (block.timestamp > uint256(j.deliveredAt) + j.reviewWindow) revert TooLate();
        emit Rejected(id);
        _refund(id, j);
    }

    /// @notice Reveals share A and pays the seller in one transaction.
    ///         Allowed after acceptance, or once the review window passes in silence.
    function unveil(uint256 id, bytes32 shareA) external {
        Job storage j = _jobs[id];
        bool accepted = j.status == Status.Accepted;
        bool lapsed = j.status == Status.Delivered && block.timestamp > uint256(j.deliveredAt) + j.reviewWindow;
        if (!accepted && !lapsed) revert WrongStatus();
        if (keccak256(abi.encodePacked(shareA)) != j.shareAHash) revert BadShare();

        j.shareA = shareA;
        j.status = Status.Released;
        uint256 amount = j.amount;
        emit Unveiled(id, shareA, amount);
        (bool ok, ) = j.freelancer.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Buyer gets the money back if nothing was delivered on time,
    ///         or if the seller never unveiled after the deal was done.
    function refund(uint256 id) external {
        Job storage j = _jobs[id];
        if (msg.sender != j.client) revert NotClient();
        if (j.status == Status.Funded) {
            if (block.timestamp <= j.deliverBy) revert TooEarly();
        } else if (j.status == Status.Accepted) {
            if (block.timestamp <= uint256(j.acceptedAt) + REVEAL_WINDOW) revert TooEarly();
        } else if (j.status == Status.Delivered) {
            if (block.timestamp <= uint256(j.deliveredAt) + j.reviewWindow + REVEAL_WINDOW) revert TooEarly();
        } else {
            revert WrongStatus();
        }
        _refund(id, j);
    }

    function getJob(uint256 id) external view returns (Job memory) {
        return _jobs[id];
    }

    function _refund(uint256 id, Job storage j) private {
        j.status = Status.Refunded;
        uint256 amount = j.amount;
        emit Refunded(id, amount);
        (bool ok, ) = j.client.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
