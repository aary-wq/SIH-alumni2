const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

// Load ABI if present
let contractAbi = null;
try {
  contractAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/AlumniSBT.abi.json')));
} catch (e) {
  console.warn('ABI not found. Deploy the contract or place ABI at backend/contracts/AlumniSBT.abi.json');
}

// Provider/signer only used for on-chain mode
let provider = null;
let signer = null;
if (process.env.SEPOLIA_RPC_URL) {
  try {
    provider = new ethers.providers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL);
  } catch (e) {
    provider = null;
  }
}
if (process.env.DEPLOYER_PRIVATE_KEY && provider) {
  try {
    signer = new ethers.Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider);
  } catch (e) {
    signer = null;
  }
}

// Local fallback store (safe mode) — keeps hashes in a local JSON file when on-chain is unavailable
const dataDir = path.join(__dirname, '../data');
const localStorePath = path.join(dataDir, 'local_hash_store.json');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(localStorePath)) {
  fs.writeFileSync(localStorePath, JSON.stringify({ hashes: [], minted: [], lastTokenId: 0 }, null, 2));
}

function readLocalStore() {
  try {
    return JSON.parse(fs.readFileSync(localStorePath));
  } catch (e) {
    return { hashes: [], minted: [], lastTokenId: 0 };
  }
}

function writeLocalStore(obj) {
  fs.writeFileSync(localStorePath, JSON.stringify(obj, null, 2));
}

const useOnChain = !!(signer && process.env.SBT_CONTRACT_ADDRESS && contractAbi);
if (!useOnChain) {
  console.warn('Contract service running in LOCAL FALLBACK mode (no on-chain interactions). To enable on-chain, set DEPLOYER_PRIVATE_KEY, SEPOLIA_RPC_URL, SBT_CONTRACT_ADDRESS and provide ABI.');
}

function getContract() {
  if (!useOnChain) throw new Error('On-chain contract not available');
  return new ethers.Contract(process.env.SBT_CONTRACT_ADDRESS, contractAbi, signer);
}

async function storeDocumentHash(hashHex) {
  if (useOnChain) {
    const contract = getContract();
    const tx = await contract.storeDocumentHash(hashHex);
    const receipt = await tx.wait();
    return receipt;
  }

  // Local fallback: persist to file
  const store = readLocalStore();
  if (!store.hashes.includes(hashHex)) {
    store.hashes.push(hashHex);
    writeLocalStore(store);
    return { local: true, stored: true, hash: hashHex };
  }
  return { local: true, stored: false, message: 'hash already exists', hash: hashHex };
}

async function isDocumentHashStored(hashHex) {
  if (useOnChain) {
    const contract = getContract();
    const result = await contract.isDocumentHashStored(hashHex);
    return Boolean(result);
  }
  const store = readLocalStore();
  return store.hashes.includes(hashHex);
}

async function mintSBT(toAddress, tokenUri, docHash) {
  if (useOnChain) {
    const contract = getContract();
    const tx = await contract.mintSBT(toAddress, tokenUri || '', docHash);
    const receipt = await tx.wait();
    return receipt;
  }

  const store = readLocalStore();
  store.lastTokenId = (store.lastTokenId || 0) + 1;
  const tokenId = store.lastTokenId;
  store.minted.push({ to: toAddress, tokenUri, docHash, tokenId, timestamp: new Date().toISOString() });
  writeLocalStore(store);
  return { local: true, tokenId, to: toAddress, docHash };
}

module.exports = {
  storeDocumentHash,
  isDocumentHashStored,
  mintSBT,
  _internal: {
    useOnChain,
    localStorePath,
  },
};

