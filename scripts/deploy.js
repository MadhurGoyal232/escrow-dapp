// scripts/deploy.js
// Run: npx hardhat run scripts/deploy.js --network sepolia

const hre = require("hardhat");
const fs  = require("fs");
const path = require("path");

async function main() {
  console.log("\n═══════════════════════════════════════════");
  console.log("  FreelanceEscrow — Deployment Script");
  console.log("═══════════════════════════════════════════\n");

  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with account:", deployer.address);

  const balance = await hre.ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", hre.ethers.formatEther(balance), "ETH\n");

  // ── Deployment parameters ──────────────────────────────────
  // Replace these with real addresses when deploying to Sepolia
  const FREELANCER_ADDRESS  = "0x0000000000000000000000000000000000000001"; // replace
  const ARBITER_ADDRESS     = "0x0000000000000000000000000000000000000002"; // replace
  const JOB_TITLE           = "Build Portfolio Website";
  const JOB_DESCRIPTION     = "Design and develop a 5-page responsive portfolio website";
  const DEADLINE_DAYS       = 7;
  const ARBITER_FEE_PERCENT = 5; // 5% fee if dispute occurs

  console.log("Deployment parameters:");
  console.log("  Freelancer :", FREELANCER_ADDRESS);
  console.log("  Arbiter    :", ARBITER_ADDRESS);
  console.log("  Job        :", JOB_TITLE);
  console.log("  Deadline   :", DEADLINE_DAYS, "days");
  console.log("  Arbiter fee:", ARBITER_FEE_PERCENT, "%\n");

  // ── Deploy ─────────────────────────────────────────────────
  console.log("Deploying contract...");
  const Factory  = await hre.ethers.getContractFactory("FreelanceEscrow");
  const contract = await Factory.deploy(
    FREELANCER_ADDRESS,
    ARBITER_ADDRESS,
    JOB_TITLE,
    JOB_DESCRIPTION,
    DEADLINE_DAYS,
    ARBITER_FEE_PERCENT
  );
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  console.log("✅ Contract deployed at:", address);

  // ── Save deployment info ───────────────────────────────────
  const network = hre.network.name;
  const info = {
    network,
    contractAddress: address,
    deployer:        deployer.address,
    freelancer:      FREELANCER_ADDRESS,
    arbiter:         ARBITER_ADDRESS,
    jobTitle:        JOB_TITLE,
    deployedAt:      new Date().toISOString(),
    txHash:          contract.deploymentTransaction()?.hash
  };

  const outDir  = path.join(__dirname, "../src");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(
    path.join(outDir, "deployment.json"),
    JSON.stringify(info, null, 2)
  );
  console.log("\n📄 Deployment info saved to src/deployment.json");

  // ── Verify instructions ────────────────────────────────────
  if (network === "sepolia") {
    console.log("\n📋 To verify on Etherscan, run:");
    console.log(`   npx hardhat verify --network sepolia ${address} \\`);
    console.log(`   "${FREELANCER_ADDRESS}" \\`);
    console.log(`   "${ARBITER_ADDRESS}" \\`);
    console.log(`   "${JOB_TITLE}" \\`);
    console.log(`   "${JOB_DESCRIPTION}" \\`);
    console.log(`   ${DEADLINE_DAYS} ${ARBITER_FEE_PERCENT}`);
  }

  console.log("\n═══════════════════════════════════════════");
  console.log("  Deployment complete!");
  console.log("═══════════════════════════════════════════\n");
}

main().catch((err) => {
  console.error("Deployment failed:", err);
  process.exitCode = 1;
});