// test/FreelanceEscrow.test.js
// Run: npx hardhat test

const { expect }       = require("chai");
const { ethers }       = require("hardhat");
const { loadFixture }  = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { time }         = require("@nomicfoundation/hardhat-toolbox/network-helpers");

// ─────────────────────────────────────────────────────────────
//  TEST FIXTURE — deploys a fresh contract before each test
// ─────────────────────────────────────────────────────────────
async function deployEscrowFixture() {
  const [owner, client, freelancer, arbiter, stranger] = await ethers.getSigners();

  const Factory  = await ethers.getContractFactory("FreelanceEscrow");
  const contract = await Factory.connect(client).deploy(
    freelancer.address,
    arbiter.address,
    "Build Portfolio Website",
    "A responsive 5-page portfolio",
    7,   // 7 day deadline
    5    // 5% arbiter fee
  );
  await contract.waitForDeployment();

  const ONE_ETH = ethers.parseEther("1.0");
  return { contract, client, freelancer, arbiter, stranger, ONE_ETH };
}

// ─────────────────────────────────────────────────────────────
//  TEST SUITES
// ─────────────────────────────────────────────────────────────
describe("FreelanceEscrow", function () {

  // ── Deployment ──────────────────────────────────────────
  describe("Deployment", function () {
    it("Sets client, freelancer, arbiter correctly", async function () {
      const { contract, client, freelancer, arbiter } = await loadFixture(deployEscrowFixture);
      expect(await contract.client()).to.equal(client.address);
      expect(await contract.freelancer()).to.equal(freelancer.address);
      expect(await contract.arbiter()).to.equal(arbiter.address);
    });

    it("Starts in AWAITING_PAYMENT state", async function () {
      const { contract } = await loadFixture(deployEscrowFixture);
      expect(await contract.currentState()).to.equal(0); // AWAITING_PAYMENT
    });

    it("Reverts if client == freelancer", async function () {
      const [, client] = await ethers.getSigners();
      const Factory = await ethers.getContractFactory("FreelanceEscrow");
      await expect(
        Factory.connect(client).deploy(client.address, client.address, "Job", "Desc", 7, 5)
      ).to.be.revertedWith("Client = freelancer");
    });

    it("Reverts if arbiter fee > 10%", async function () {
      const [, client, freelancer, arbiter] = await ethers.getSigners();
      const Factory = await ethers.getContractFactory("FreelanceEscrow");
      await expect(
        Factory.connect(client).deploy(freelancer.address, arbiter.address, "Job", "Desc", 7, 11)
      ).to.be.revertedWith("Fee max 10%");
    });
  });

  // ── Deposit ──────────────────────────────────────────────
  describe("Deposit", function () {
    it("Client can deposit ETH", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await expect(contract.connect(client).deposit({ value: ONE_ETH }))
        .to.emit(contract, "FundsDeposited")
        .withArgs(client.address, ONE_ETH, await time.latest() + 1);
    });

    it("Moves state to AWAITING_DELIVERY after deposit", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      expect(await contract.currentState()).to.equal(1); // AWAITING_DELIVERY
    });

    it("Non-client cannot deposit", async function () {
      const { contract, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await expect(
        contract.connect(freelancer).deposit({ value: ONE_ETH })
      ).to.be.revertedWith("Only client");
    });

    it("Cannot deposit 0 ETH", async function () {
      const { contract, client } = await loadFixture(deployEscrowFixture);
      await expect(contract.connect(client).deposit({ value: 0 }))
        .to.be.revertedWith("Must send ETH");
    });

    it("Stores totalAmount correctly", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      expect(await contract.totalAmount()).to.equal(ONE_ETH);
    });
  });

  // ── Work submission ──────────────────────────────────────
  describe("Work submission", function () {
    it("Freelancer can submit work note", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(freelancer).submitWork("Delivered at ipfs://Qm..."))
        .to.emit(contract, "WorkSubmitted");
      expect(await contract.submittedWorkNote()).to.equal("Delivered at ipfs://Qm...");
    });

    it("Non-freelancer cannot submit work", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(client).submitWork("fake"))
        .to.be.revertedWith("Only freelancer");
    });
  });

  // ── Confirm work ──────────────────────────────────────────
  describe("Confirm work", function () {
    it("Client confirms → freelancer receives full amount", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });

      const before = await ethers.provider.getBalance(freelancer.address);
      await contract.connect(client).confirmWork();
      const after  = await ethers.provider.getBalance(freelancer.address);

      expect(after - before).to.equal(ONE_ETH);
      expect(await contract.currentState()).to.equal(3); // COMPLETE
    });

    it("Non-client cannot confirm work", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(freelancer).confirmWork())
        .to.be.revertedWith("Only client");
    });
  });

  // ── Refund ────────────────────────────────────────────────
  describe("Refund", function () {
    it("Client can request refund", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });

      const before = await ethers.provider.getBalance(client.address);
      const tx     = await contract.connect(client).refund();
      const receipt = await tx.wait();
      const gasUsed = receipt.gasUsed * tx.gasPrice;
      const after  = await ethers.provider.getBalance(client.address);

      expect(after + gasUsed - before).to.be.closeTo(ONE_ETH, ethers.parseEther("0.001"));
      expect(await contract.currentState()).to.equal(4); // REFUNDED
    });

    it("Non-client cannot refund", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(freelancer).refund())
        .to.be.revertedWith("Only client");
    });
  });

  // ── Dispute system ────────────────────────────────────────
  describe("Dispute system", function () {
    it("Freelancer can raise dispute", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(freelancer).raiseDispute("Client not responding"))
        .to.emit(contract, "DisputeRaised")
        .withArgs(freelancer.address, "Client not responding", await time.latest() + 1);
      expect(await contract.currentState()).to.equal(2); // IN_DISPUTE
    });

    it("Client can raise dispute", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(client).raiseDispute("Work is incomplete");
      expect(await contract.currentState()).to.equal(2); // IN_DISPUTE
    });

    it("Stranger cannot raise dispute", async function () {
      const { contract, client, stranger, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(stranger).raiseDispute("hack"))
        .to.be.revertedWith("Only client or freelancer");
    });

    it("Arbiter splits funds 70/30 in freelancer's favour", async function () {
      const { contract, client, freelancer, arbiter, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(freelancer).raiseDispute("Work done but client refuses");

      const arbiterBefore    = await ethers.provider.getBalance(arbiter.address);
      const freelancerBefore = await ethers.provider.getBalance(freelancer.address);
      const clientBefore     = await ethers.provider.getBalance(client.address);

      const tx = await contract.connect(arbiter).arbiterDecide(70, "Freelancer delivered 70% of scope");
      await tx.wait();

      // Arbiter fee = 5% of 1 ETH = 0.05 ETH
      // Remaining   = 0.95 ETH
      // Freelancer  = 70% of 0.95 = 0.665 ETH
      // Client      = 30% of 0.95 = 0.285 ETH

      const arbiterAfter    = await ethers.provider.getBalance(arbiter.address);
      const freelancerAfter = await ethers.provider.getBalance(freelancer.address);
      const clientAfter     = await ethers.provider.getBalance(client.address);

      expect(freelancerAfter - freelancerBefore).to.equal(ethers.parseEther("0.665"));
      expect(clientAfter     - clientBefore).to.equal(ethers.parseEther("0.285"));
      // Arbiter receives fee minus gas
      expect(arbiterAfter - arbiterBefore).to.be.closeTo(
        ethers.parseEther("0.05"),
        ethers.parseEther("0.005")
      );
      expect(await contract.currentState()).to.equal(3); // COMPLETE
    });

    it("Arbiter ruling 100% to freelancer marks COMPLETE", async function () {
      const { contract, client, freelancer, arbiter, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(client).raiseDispute("Dispute");
      await contract.connect(arbiter).arbiterDecide(100, "Full work delivered");
      expect(await contract.currentState()).to.equal(3); // COMPLETE
    });

    it("Arbiter ruling 0% to freelancer marks REFUNDED", async function () {
      const { contract, client, freelancer, arbiter, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(client).raiseDispute("Dispute");
      await contract.connect(arbiter).arbiterDecide(0, "No work done");
      expect(await contract.currentState()).to.equal(4); // REFUNDED
    });

    it("Non-arbiter cannot call arbiterDecide", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(client).raiseDispute("Dispute");
      await expect(contract.connect(client).arbiterDecide(50, "ruling"))
        .to.be.revertedWith("Only arbiter");
    });
  });

  // ── Milestones ────────────────────────────────────────────
  describe("Milestones", function () {
    it("Client can add milestones and release them", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });

      // Add two milestones totalling 1 ETH
      await contract.connect(client).addMilestone("Design phase",      ethers.parseEther("0.4"));
      await contract.connect(client).addMilestone("Development phase", ethers.parseEther("0.6"));

      expect(await contract.getMilestoneCount()).to.equal(2);

      // Release first milestone
      const before = await ethers.provider.getBalance(freelancer.address);
      await contract.connect(client).releaseMilestone(0);
      const after = await ethers.provider.getBalance(freelancer.address);
      expect(after - before).to.equal(ethers.parseEther("0.4"));

      // Verify released flag
      const m = await contract.getMilestone(0);
      expect(m[2]).to.be.true;
    });

    it("Cannot release same milestone twice", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await contract.connect(client).addMilestone("Phase 1", ethers.parseEther("0.5"));
      await contract.connect(client).releaseMilestone(0);
      await expect(contract.connect(client).releaseMilestone(0))
        .to.be.revertedWith("Already released");
    });
  });

  // ── Circuit breaker ───────────────────────────────────────
  describe("Circuit breaker (pause)", function () {
    it("Arbiter can pause and unpause", async function () {
      const { contract, client, freelancer, arbiter, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });

      await contract.connect(arbiter).pause();
      expect(await contract.paused()).to.be.true;

      // Confirm work should fail while paused
      await expect(contract.connect(client).confirmWork())
        .to.be.revertedWith("Contract is paused");

      await contract.connect(arbiter).unpause();
      expect(await contract.paused()).to.be.false;

      // Now it should work
      await expect(contract.connect(client).confirmWork()).to.not.be.reverted;
    });

    it("Non-arbiter cannot pause", async function () {
      const { contract, client } = await loadFixture(deployEscrowFixture);
      await expect(contract.connect(client).pause())
        .to.be.revertedWith("Only arbiter");
    });
  });

  // ── Deadline ──────────────────────────────────────────────
  describe("Deadline handling", function () {
    it("Allows claimAfterDeadline once deadline passes", async function () {
      const { contract, client, freelancer, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });

      // Fast-forward 8 days
      await time.increase(8 * 24 * 60 * 60);

      const before = await ethers.provider.getBalance(client.address);
      const tx     = await contract.connect(client).claimAfterDeadline();
      await tx.wait();
      const after  = await ethers.provider.getBalance(client.address);

      expect(after).to.be.gt(before);
      expect(await contract.currentState()).to.equal(4); // REFUNDED
    });

    it("Cannot claim before deadline", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      await expect(contract.connect(client).claimAfterDeadline())
        .to.be.revertedWith("Deadline not passed");
    });

    it("Client can extend deadline", async function () {
      const { contract, client, ONE_ETH } = await loadFixture(deployEscrowFixture);
      await contract.connect(client).deposit({ value: ONE_ETH });
      const before = await contract.deadline();
      await contract.connect(client).extendDeadline(3);
      const after  = await contract.deadline();
      expect(after - before).to.equal(3n * 86400n);
    });
  });

});