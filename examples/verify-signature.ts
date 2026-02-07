/**
 * Verify a Crossmint smart wallet signature on-chain via EIP-1271
 *
 * This example demonstrates how to verify that a signature produced by
 * EVMWallet.signTypedData() is valid on-chain using the smart wallet's
 * isValidSignature() function (EIP-1271).
 *
 * Useful for debugging signature issues before submitting to Rain's contracts.
 *
 * Usage:
 *   npx ts-node examples/verify-signature.ts
 *
 * Dependencies:
 *   npm install @crossmint/wallets-sdk viem ethers
 */

import { EVMWallet } from "@crossmint/wallets-sdk";
import { createPublicClient, hashTypedData, http, type Hex } from "viem";
import { base } from "viem/chains";
import { hexlify, randomBytes } from "ethers";

const EIP1271_MAGIC_VALUE = "0x1626ba7e";

const isValidSignatureABI = [
  {
    name: "isValidSignature",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "hash", type: "bytes32" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ name: "", type: "bytes4" }],
  },
] as const;

export async function verifySignature(
  wallet: InstanceType<typeof EVMWallet>,
  rpcUrl: string
) {
  const publicClient = createPublicClient({
    chain: base,
    transport: http(rpcUrl),
  });

  const walletAddress = wallet.address as Hex;
  const salt = hexlify(randomBytes(32)) as Hex;

  // Example typed data (Rain Withdraw format)
  const domain = {
    name: "Collateral",
    version: "2" as const,
    chainId: 8453,
    verifyingContract: "0x0000000000000000000000000000000000000001" as Hex, // replace with actual
    salt,
  };

  const types = {
    Withdraw: [
      { name: "user", type: "address" as const },
      { name: "asset", type: "address" as const },
      { name: "amount", type: "uint256" as const },
      { name: "recipient", type: "address" as const },
      { name: "nonce", type: "uint256" as const },
    ],
  };

  const message = {
    user: walletAddress,
    asset: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F" as Hex,
    amount: BigInt(100),
    recipient: walletAddress,
    nonce: BigInt(0),
  };

  console.log(`[1] Signing typed data with EVMWallet...`);
  const { signature } = await wallet.signTypedData({
    domain,
    types,
    primaryType: "Withdraw",
    message,
    chain: "base",
  });

  console.log(`[2] Signature: ${signature.slice(0, 40)}...`);

  // Compute the typed data hash (what Rain's contract would compute)
  const typedDataHash = hashTypedData({
    domain,
    types,
    primaryType: "Withdraw",
    message,
  });

  console.log(`[3] Typed data hash: ${typedDataHash}`);

  // Verify on-chain via EIP-1271
  console.log(`[4] Calling isValidSignature on smart wallet ${walletAddress}...`);

  try {
    const result = await publicClient.readContract({
      address: walletAddress,
      abi: isValidSignatureABI,
      functionName: "isValidSignature",
      args: [typedDataHash, signature as Hex],
    });

    const isValid = result === EIP1271_MAGIC_VALUE;
    console.log(`[5] isValidSignature returned: ${result}`);
    console.log(`[5] Valid: ${isValid}`);

    return isValid;
  } catch (error) {
    console.error(`[5] Verification failed:`, error);

    // Try viem's verifyTypedData as fallback (handles ERC-6492)
    try {
      const isValid = await publicClient.verifyTypedData({
        address: walletAddress,
        domain,
        types,
        primaryType: "Withdraw",
        message,
        signature: signature as Hex,
      });
      console.log(`[5] verifyTypedData result: ${isValid}`);
      return isValid;
    } catch (fallbackError) {
      console.error(`[5] Fallback verification also failed:`, fallbackError);
      return false;
    }
  }
}
