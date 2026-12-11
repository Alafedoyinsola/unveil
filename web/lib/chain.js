// Contract ABI and network settings, shared by the app and the end-to-end script.
export const ABI = [
  "function jobCount() view returns (uint256)",
  "function REVEAL_WINDOW() view returns (uint256)",
  "function createJob(address freelancer, string title, string briefBlobId, bytes buyerPubKey, uint64 deliverBy, uint32 reviewWindow) payable returns (uint256)",
  "function deliver(uint256 id, string cipherBlobId, string previewBlobId, string morseRef, bytes32 contentHash, bytes32 shareAHash, bytes ephemeralPubKey, bytes32 sealedShareB)",
  "function accept(uint256 id)",
  "function reject(uint256 id)",
  "function unveil(uint256 id, bytes32 shareA)",
  "function refund(uint256 id)",
  "function getJob(uint256 id) view returns (tuple(address client, address freelancer, uint256 amount, uint64 createdAt, uint64 deliverBy, uint32 reviewWindow, uint64 deliveredAt, uint64 acceptedAt, uint8 status, string title, string briefBlobId, bytes buyerPubKey, string cipherBlobId, string previewBlobId, string morseRef, bytes32 contentHash, bytes32 shareAHash, bytes ephemeralPubKey, bytes32 sealedShareB, bytes32 shareA))",
  "event JobCreated(uint256 indexed id, address indexed client, address indexed freelancer, uint256 amount, string title)",
  "event Delivered(uint256 indexed id, string cipherBlobId, string previewBlobId, string morseRef, bytes32 contentHash)",
  "event Accepted(uint256 indexed id)",
  "event Rejected(uint256 indexed id)",
  "event Unveiled(uint256 indexed id, bytes32 shareA, uint256 amount)",
  "event Refunded(uint256 indexed id, uint256 amount)",
  "error BadInput()",
  "error NotClient()",
  "error NotFreelancer()",
  "error WrongStatus()",
  "error TooLate()",
  "error TooEarly()",
  "error BadShare()",
  "error TransferFailed()",
];

export const STATUS = ["None", "Funded", "Delivered", "Accepted", "Released", "Refunded"];

export const NETWORKS = {
  5042002: {
    name: "Arc Testnet",
    rpc: "https://rpc.testnet.arc.io",
    explorer: "https://testnet.arcscan.app",
    walrus: "testnet",
  },
  31337: {
    name: "Local chain",
    rpc: "http://127.0.0.1:8545",
    explorer: null,
    walrus: "testnet",
  },
};

// Well-known Hardhat development accounts, used only by ?dev= on a local chain.
export const DEV_KEYS = {
  client: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  freelancer: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  stranger: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
};
