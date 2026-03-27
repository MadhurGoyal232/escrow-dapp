// scripts/interact.js
// Quick CLI tool to interact with a deployed contract
// Run: npx hardhat run scripts/interact.js --network sepolia

const hre = require("hardhat");
const fs  = require("fs");
const path = require("path");

async function main() {
  const [signer] = await hre.ethers.getSigners();

  // Load deployment info
  const deploymentPath = path.join(__dirname, "../src/deployment.json");
  if (!fs.existsSync(deploymentPath)) {
    throw new Error("deployment.json not found. Run deploy.js first.");
  }
  const { contractAddress } = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));

  console.log("\nConnected to contract:", contractAddress);
  console.log("Signer:", signer.address, "\n");

  const contract = await hre.ethers.getContractAt("FreelanceEscrow", contractAddress);

  // ── Read contract state ──────────────────────────────────
  const details = await contract.getDetails();
  const stateNames = ["AWAITING_PAYMENT","AWAITING_DELIVERY","IN_DISPUTE","COMPLETE","REFUNDED"];

  console.log("══ Contract State ══════════════════════════");
  console.log("  Job       :", details[3]);
  console.log("  Client    :", details[0]);
  console.log("  Freelancer:", details[1]);
  console.log("  Arbiter   :", details[2]);
  console.log("  Amount    :", hre.ethers.formatEther(details[5]), "ETH");
  console.log("  State     :", stateNames[details[7]]);
  console.log("  Paused    :", details[8]);
  console.log("  Work note :", details[9] || "(none submitted)");
  console.log("  Deadline  :", new Date(Number(details[6]) * 1000).toLocaleString());

  const milestoneCount = await contract.getMilestoneCount();
  if (milestoneCount > 0) {
    console.log("\n══ Milestones ══════════════════════════════");
    for (let i = 0; i < milestoneCount; i++) {
      const m = await contract.getMilestone(i);
      console.log(`  [${i}] ${m[0]} — ${hre.ethers.formatEther(m[1])} ETH — ${m[2] ? "✅ Released" : "⏳ Pending"}`);
    }
  }

  // ── Dispute info ─────────────────────────────────────────
  if (details[7] == 2) {
    const dispute = await contract.getDisputeInfo();
    console.log("\n══ Dispute ═════════════════════════════════");
    console.log("  Raised by:", dispute[1]);
    console.log("  Reason   :", dispute[0]);
    console.log("  At       :", new Date(Number(dispute[2]) * 1000).toLocaleString());
  }

  console.log("\n✅ Read complete. Edit this script to call write functions.");
}

main().catch(console.error);