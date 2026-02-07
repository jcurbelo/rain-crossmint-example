/**
 * Rain V2 Withdrawal with Crossmint Smart Wallet
 *
 * Complete example: sign an admin authorization and execute a withdrawal
 * using a Crossmint EVM smart wallet on Base.
 *
 * Prerequisites:
 *   - Crossmint smart wallet deployed on-chain
 *   - Smart wallet registered as admin on Rain's Collateral contract
 *   - Rain API credentials
 *
 * Usage:
 *   npx ts-node examples/withdraw.ts
 *
 * Dependencies:
 *   npm install @crossmint/wallets-sdk viem ethers axios
 */

import { EVMWallet } from "@crossmint/wallets-sdk";
import { createPublicClient, http, type Hex } from "viem";
import { base } from "viem/chains";
import { hexlify, randomBytes } from "ethers";
import axios from "axios";

// ============================================================
// Configuration - Replace with your values
// ============================================================

const CONFIG = {
  // Rain API
  RAIN_API_URL: "https://api.raincards.xyz",
  RAIN_API_KEY: "your-rain-api-key",
  RAIN_USER_ID: "your-rain-user-id",

  // Chain
  CHAIN: "base" as const,
  CHAIN_ID: 8453,
  RPC_URL: "https://mainnet.base.org",

  // Contracts - get these from Rain
  COORDINATOR_ADDRESS: "0x..." as Hex, // Rain Coordinator on Base

  // Withdrawal params
  TOKEN: "usdc",
  AMOUNT: "100", // in cents
  RECIPIENT: "0x..." as Hex,
};

// ============================================================
// ABI fragments
// ============================================================

const CollateralABI = [
  {
    name: "adminNonce",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

const CoordinatorABI = [
  {
    name: "withdrawAsset",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_collateralProxy", type: "address" },
      { name: "_assetAddress", type: "address" },
      { name: "_amountInCents", type: "uint256" },
      { name: "_recipient", type: "address" },
      { name: "_expiresAt", type: "uint256" },
      { name: "_executorPublisherSalt", type: "bytes32" },
      { name: "_executorPublisherSig", type: "bytes" },
      { name: "_adminSalts", type: "bytes32[]" },
      { name: "_adminSignatures", type: "bytes[]" },
      { name: "_directTransfer", type: "bool" },
    ],
    outputs: [],
  },
] as const;

// ============================================================
// Main withdrawal flow
// ============================================================

export async function executeWithdrawal(wallet: InstanceType<typeof EVMWallet>) {
  const publicClient = createPublicClient({
    chain: base,
    transport: http(CONFIG.RPC_URL),
  });

  const walletAddress = wallet.address;

  console.log(`[1/4] Requesting withdrawal signature from Rain API...`);

  // -------------------------------------------------------
  // Step 1: Get executor/publisher signature from Rain's API
  // -------------------------------------------------------
  const signatureResponse = await axios.get(
    `${CONFIG.RAIN_API_URL}/v1/issuing/users/${CONFIG.RAIN_USER_ID}/signatures/withdrawals`,
    {
      headers: { "Api-Key": CONFIG.RAIN_API_KEY },
      params: {
        token: CONFIG.TOKEN,
        amount: CONFIG.AMOUNT,
        adminAddress: walletAddress,
        recipientAddress: CONFIG.RECIPIENT,
        chainId: String(CONFIG.CHAIN_ID),
      },
    }
  );

  const [
    collateralProxy,
    assetAddress,
    amountInCents,
    recipient,
    expiresAt,
    executorPublisherSalt,
    executorPublisherSig,
  ] = signatureResponse.data.parameters;

  console.log(`[1/4] Collateral proxy: ${collateralProxy}`);

  // -------------------------------------------------------
  // Step 2: Get admin nonce from Rain's Collateral contract
  // -------------------------------------------------------
  console.log(`[2/4] Reading adminNonce from Collateral contract...`);

  const adminNonce = await publicClient.readContract({
    address: collateralProxy as Hex,
    abi: CollateralABI,
    functionName: "adminNonce",
  });

  console.log(`[2/4] Admin nonce: ${adminNonce}`);

  // -------------------------------------------------------
  // Step 3: Generate salt and sign admin authorization
  // -------------------------------------------------------
  console.log(`[3/4] Signing admin authorization (EIP-712 + EIP-1271)...`);

  // Generate a random salt for this signature
  const adminSalt = hexlify(randomBytes(32));

  const { signature: adminSignature } = await wallet.signTypedData({
    domain: {
      name: "Collateral",
      version: "2",
      chainId: CONFIG.CHAIN_ID,
      verifyingContract: collateralProxy as Hex,
      salt: adminSalt as Hex, // random salt goes in the EIP-712 domain
    },
    types: {
      Withdraw: [
        { name: "user", type: "address" },
        { name: "asset", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "recipient", type: "address" },
        { name: "nonce", type: "uint256" },
      ],
    },
    primaryType: "Withdraw",
    message: {
      user: walletAddress as Hex,
      asset: assetAddress as Hex,
      amount: BigInt(amountInCents),
      recipient: recipient as Hex,
      nonce: adminNonce, // from Collateral.adminNonce(), NOT the wallet nonce
    },
    chain: CONFIG.CHAIN,
  });

  console.log(`[3/4] Admin signature: ${adminSignature.slice(0, 20)}...`);

  // -------------------------------------------------------
  // Step 4: Execute the withdrawal transaction
  // -------------------------------------------------------
  console.log(`[4/4] Executing withdrawAsset transaction...`);

  const { hash } = await wallet.sendTransaction({
    to: CONFIG.COORDINATOR_ADDRESS,
    abi: CoordinatorABI,
    functionName: "withdrawAsset",
    args: [
      collateralProxy as Hex,
      assetAddress as Hex,
      BigInt(amountInCents),
      recipient as Hex,
      BigInt(expiresAt),
      `0x${Buffer.from(executorPublisherSalt, "base64").toString("hex")}` as Hex,
      executorPublisherSig as Hex,
      [adminSalt as Hex],
      [adminSignature],
      true, // directTransfer
    ],
  });

  console.log(`[4/4] Transaction hash: ${hash}`);
  return hash;
}
