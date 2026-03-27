// frontend/js/app.js
// Main application — MetaMask + ethers.js + FreelanceEscrow contract

// ═══════════════════════════════════════════════════════
//  GLOBAL STATE
// ═══════════════════════════════════════════════════════
let provider, signer, userAddress;
let currentContract = null;
const SEPOLIA_CHAIN_ID = "0xaa36a7"; // 11155111

const STATE_NAMES   = ["Awaiting Payment","Awaiting Delivery","In Dispute","Complete","Refunded"];
const STATE_CLASSES = ["s0","s1","s2","s3","s4"];

// ═══════════════════════════════════════════════════════
//  TAB NAVIGATION
// ═══════════════════════════════════════════════════════
document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab,.tab-panel").forEach(el => el.classList.remove("active"));
    tab.classList.add("active");
    document.getElementById("tab-" + tab.dataset.tab).classList.add("active");
  });
});

// ═══════════════════════════════════════════════════════
//  TOAST & LOG
// ═══════════════════════════════════════════════════════
function toast(msg, type = "info") {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "show " + type;
  setTimeout(() => t.className = "", 4000);
}

function log(msg, type = "info") {
  const el = document.getElementById("txLog");
  const empty = el.querySelector(".log-empty");
  if (empty) empty.remove();
  const d = document.createElement("div");
  d.className = "log-entry " + type;
  d.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.prepend(d);
}

function clearLog() {
  document.getElementById("txLog").innerHTML = '<div class="log-empty">Log cleared</div>';
}

// ═══════════════════════════════════════════════════════
//  WALLET CONNECTION
// ═══════════════════════════════════════════════════════
async function connectWallet() {
  if (!window.ethereum) { toast("MetaMask not installed!", "error"); return; }
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });

    // Switch to Sepolia
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_CHAIN_ID }] });
    } catch (e) {
      if (e.code === 4902) {
        await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{
          chainId: SEPOLIA_CHAIN_ID,
          chainName: "Sepolia Testnet",
          nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://rpc.sepolia.org"],
          blockExplorerUrls: ["https://sepolia.etherscan.io"]
        }]});
      }
    }

    provider    = new ethers.providers.Web3Provider(window.ethereum);
    signer      = provider.getSigner();
    userAddress = await signer.getAddress();

    const btn = document.getElementById("connectBtn");
    btn.classList.add("connected");
    document.getElementById("walletDot").classList.add("green");
    document.getElementById("walletText").textContent = shortAddr(userAddress);
    document.getElementById("networkBadge").classList.remove("hidden");

    log(`Wallet connected: ${userAddress}`, "success");
    toast("Connected to Sepolia!", "success");
  } catch (e) {
    toast("Connection failed: " + e.message, "error");
    log("Connect error: " + e.message, "error");
  }
}

// ═══════════════════════════════════════════════════════
//  DEPLOY CONTRACT
// ═══════════════════════════════════════════════════════
async function deployContract() {
  if (!signer) { toast("Connect MetaMask first!", "error"); return; }

  const freelancer = document.getElementById("d-freelancer").value.trim();
  const arbiter    = document.getElementById("d-arbiter").value.trim();
  const title      = document.getElementById("d-title").value.trim();
  const desc       = document.getElementById("d-desc").value.trim();
  const amount     = document.getElementById("d-amount").value;
  const days       = parseInt(document.getElementById("d-days").value);
  const fee        = parseInt(document.getElementById("d-fee").value);

  if (!ethers.utils.isAddress(freelancer)) { toast("Invalid freelancer address!", "error"); return; }
  if (!ethers.utils.isAddress(arbiter))    { toast("Invalid arbiter address!", "error"); return; }
  if (!title)                               { toast("Enter a job title!", "error"); return; }
  if (!amount || parseFloat(amount) <= 0)  { toast("Enter ETH amount!", "error"); return; }
  if (CONTRACT_BYTECODE === "PASTE_BYTECODE_FROM_REMIX_HERE") {
    toast("⚠ Paste bytecode from Remix in js/abi.js first!", "error");
    log("ERROR: Bytecode not set. See js/abi.js instructions.", "error");
    return;
  }

  try {
    log("Deploying contract...", "info");
    toast("Deploying — confirm in MetaMask...", "info");

    const factory  = new ethers.ContractFactory(CONTRACT_ABI, CONTRACT_BYTECODE, signer);
    const contract = await factory.deploy(freelancer, arbiter, title, desc || title, days, fee);
    await contract.deployed();

    const addr = contract.address;
    log(`✅ Deployed: ${addr}`, "success");
    toast("Contract deployed!", "success");

    document.getElementById("deployedAddr").value = addr;
    document.getElementById("deployResult").classList.remove("hidden");

    // Auto-deposit
    log(`Depositing ${amount} ETH...`, "info");
    const tx = await contract.deposit({ value: ethers.utils.parseEther(amount) });
    await tx.wait();
    log(`✅ Deposited ${amount} ETH. TX: ${tx.hash}`, "success");
    toast(`${amount} ETH locked in escrow!`, "success");

    currentContract = contract;

    // Pre-fill the load address in interact tab
    document.getElementById("loadAddr").value  = addr;
    document.getElementById("auditAddr").value = addr;
  } catch (e) {
    log("Deploy error: " + e.message, "error");
    toast("Error: " + e.message, "error");
  }
}

// ═══════════════════════════════════════════════════════
//  LOAD CONTRACT
// ═══════════════════════════════════════════════════════
async function loadContract() {
  if (!signer) { toast("Connect MetaMask first!", "error"); return; }
  const addr = document.getElementById("loadAddr").value.trim();
  if (!ethers.utils.isAddress(addr)) { toast("Invalid address!", "error"); return; }

  try {
    currentContract = new ethers.Contract(addr, CONTRACT_ABI, signer);
    await refreshStatus();
    document.getElementById("auditAddr").value = addr;
    toast("Contract loaded!", "success");
    log(`Contract loaded: ${addr}`, "info");
  } catch (e) {
    toast("Load failed: " + e.message, "error");
    log("Load error: " + e.message, "error");
  }
}

// ═══════════════════════════════════════════════════════
//  REFRESH STATUS
// ═══════════════════════════════════════════════════════
async function refreshStatus() {
  if (!currentContract) return;

  const d = await currentContract.getDetails();
  const state = d[7];

  document.getElementById("statusPanel").classList.remove("hidden");
  document.getElementById("si-title").textContent      = d[3];
  document.getElementById("si-amount").textContent     = ethers.utils.formatEther(d[5]) + " ETH";
  document.getElementById("si-client").textContent     = d[0];
  document.getElementById("si-freelancer").textContent = d[1];
  document.getElementById("si-arbiter").textContent    = d[2];
  document.getElementById("si-deadline").textContent   = new Date(d[6].toNumber() * 1000).toLocaleString();
  document.getElementById("si-fee").textContent        = (await currentContract.arbiterFeePercent()) + "%";
  document.getElementById("si-paused").textContent     = d[8] ? "⚠ YES" : "No";

  const badge = document.getElementById("stateBadge");
  badge.textContent = STATE_NAMES[state] || "Unknown";
  badge.className   = "state-badge " + (STATE_CLASSES[state] || "");

  // Work note
  if (d[9]) {
    document.getElementById("si-worknote").textContent = d[9];
    document.getElementById("workNoteRow").classList.remove("hidden");
  }

  // Milestones
  await renderMilestones();

  // If in dispute, fill dispute tab
  if (state === 2) {
    const disp = await currentContract.getDisputeInfo();
    document.getElementById("disputeInfo").classList.remove("hidden");
    document.getElementById("di-by").textContent     = disp[1];
    document.getElementById("di-reason").textContent = disp[0];
    document.getElementById("di-at").textContent     = new Date(disp[2].toNumber() * 1000).toLocaleString();
  }
}

// ═══════════════════════════════════════════════════════
//  MILESTONES
// ═══════════════════════════════════════════════════════
async function renderMilestones() {
  const list = document.getElementById("milestoneList");
  list.innerHTML = "";
  const count = await currentContract.getMilestoneCount();
  if (count.toNumber() === 0) {
    list.innerHTML = '<p style="font-size:13px;color:var(--muted);margin-bottom:12px">No milestones added yet.</p>';
    return;
  }
  for (let i = 0; i < count.toNumber(); i++) {
    const m   = await currentContract.getMilestone(i);
    const div = document.createElement("div");
    div.className = "milestone-item" + (m[2] ? " released" : "");
    div.innerHTML = `
      <span class="ms-desc">${m[0]}</span>
      <span class="ms-amount">${ethers.utils.formatEther(m[1])} ETH</span>
      <span class="ms-status">${m[2] ? "✅ Released" : "⏳ Pending"}</span>
      ${!m[2] ? `<button class="btn btn-success" style="width:auto;margin-top:0;padding:6px 14px;font-size:12px" onclick="releaseMilestone(${i})">Release</button>` : ""}
    `;
    list.appendChild(div);
  }
}

async function addMilestone() {
  if (!currentContract) { toast("Load a contract first!", "error"); return; }
  const desc   = document.getElementById("ms-desc").value.trim();
  const amount = document.getElementById("ms-amount").value;
  if (!desc || !amount) { toast("Fill in description and amount!", "error"); return; }
  try {
    log("Adding milestone...", "info");
    const tx = await currentContract.addMilestone(desc, ethers.utils.parseEther(amount));
    await tx.wait();
    log(`✅ Milestone added: ${desc}`, "success");
    toast("Milestone added!", "success");
    document.getElementById("ms-desc").value   = "";
    document.getElementById("ms-amount").value = "";
    await renderMilestones();
  } catch (e) { handleErr(e); }
}

async function releaseMilestone(index) {
  if (!currentContract) return;
  try {
    log(`Releasing milestone ${index}...`, "info");
    const tx = await currentContract.releaseMilestone(index);
    await tx.wait();
    log(`✅ Milestone ${index} released!`, "success");
    toast("Milestone payment sent!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

// ═══════════════════════════════════════════════════════
//  CORE ACTIONS
// ═══════════════════════════════════════════════════════
async function confirmWork() {
  if (!requireContract()) return;
  if (!confirm("Confirm work done? Full ETH will be released to the freelancer.")) return;
  try {
    log("Confirming work...", "info");
    const tx = await currentContract.confirmWork();
    await tx.wait();
    log(`✅ Work confirmed. TX: ${tx.hash}`, "success");
    toast("Payment released to freelancer!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function requestRefund() {
  if (!requireContract()) return;
  if (!confirm("Request refund? ETH will be returned to you (client).")) return;
  try {
    log("Requesting refund...", "info");
    const tx = await currentContract.refund();
    await tx.wait();
    log(`✅ Refunded. TX: ${tx.hash}`, "success");
    toast("Refund successful!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function submitWork() {
  if (!requireContract()) return;
  const note = prompt("Enter your delivery note (or IPFS hash):");
  if (!note) return;
  try {
    log("Submitting work note...", "info");
    const tx = await currentContract.submitWork(note);
    await tx.wait();
    log(`✅ Work submitted on-chain.`, "success");
    toast("Work submitted on blockchain!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function claimAfterDeadline() {
  if (!requireContract()) return;
  try {
    log("Claiming after deadline...", "info");
    const tx = await currentContract.claimAfterDeadline();
    await tx.wait();
    log(`✅ Claimed after deadline. TX: ${tx.hash}`, "success");
    toast("Claimed!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function extendDeadline() {
  if (!requireContract()) return;
  const days = prompt("How many extra days to add? (1-180)");
  if (!days) return;
  try {
    log(`Extending deadline by ${days} days...`, "info");
    const tx = await currentContract.extendDeadline(parseInt(days));
    await tx.wait();
    log(`✅ Deadline extended.`, "success");
    toast("Deadline extended!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

// ═══════════════════════════════════════════════════════
//  DISPUTE & ARBITER
// ═══════════════════════════════════════════════════════
async function raiseDispute() {
  if (!requireContract()) return;
  const reason = document.getElementById("disputeReason").value.trim();
  if (!reason) { toast("Enter a reason!", "error"); return; }
  try {
    log("Raising dispute...", "info");
    const tx = await currentContract.raiseDispute(reason);
    await tx.wait();
    log(`✅ Dispute raised. TX: ${tx.hash}`, "success");
    toast("Dispute raised — arbiter will decide!", "warn");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function arbiterDecide() {
  if (!requireContract()) return;
  const pct    = parseInt(document.getElementById("freelancerPct").value);
  const ruling = document.getElementById("arbiterRuling").value.trim();
  if (!ruling) { toast("Enter your ruling explanation!", "error"); return; }
  if (!confirm(`Ruling: freelancer gets ${pct}%, client gets ${100-pct}%. This is irreversible.`)) return;
  try {
    log(`Arbiter ruling: ${pct}% freelancer...`, "info");
    const tx = await currentContract.arbiterDecide(pct, ruling);
    await tx.wait();
    log(`✅ Ruling submitted. TX: ${tx.hash}`, "success");
    toast("Ruling submitted!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function pauseContract() {
  if (!requireContract()) return;
  if (!confirm("Emergency pause all fund movements?")) return;
  try {
    const tx = await currentContract.pause();
    await tx.wait();
    log("⚠ Contract paused.", "error");
    toast("Contract paused!", "warn");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

async function unpauseContract() {
  if (!requireContract()) return;
  try {
    const tx = await currentContract.unpause();
    await tx.wait();
    log("✅ Contract unpaused.", "success");
    toast("Contract unpaused!", "success");
    await refreshStatus();
  } catch (e) { handleErr(e); }
}

// ═══════════════════════════════════════════════════════
//  AUDIT TRAIL — read all events from blockchain
// ═══════════════════════════════════════════════════════
async function loadAuditTrail() {
  if (!provider) { toast("Connect MetaMask first!", "error"); return; }
  const addr = document.getElementById("auditAddr").value.trim();
  if (!ethers.utils.isAddress(addr)) { toast("Invalid address!", "error"); return; }

  const container = document.getElementById("auditTrail");
  container.innerHTML = '<div class="audit-empty">Loading history from blockchain...</div>';

  try {
    const c = new ethers.Contract(addr, CONTRACT_ABI, provider);

    // Query all known event types
    const eventConfigs = [
      { name: "ContractCreated",  icon: "🚀", cls: "ae-deposit",  label: "Contract created" },
      { name: "FundsDeposited",   icon: "💰", cls: "ae-deposit",  label: "Funds deposited" },
      { name: "WorkSubmitted",    icon: "📤", cls: "ae-submit",   label: "Work submitted" },
      { name: "WorkConfirmed",    icon: "✅", cls: "ae-confirm",  label: "Work confirmed — freelancer paid" },
      { name: "RefundIssued",     icon: "↩",  cls: "ae-refund",   label: "Refund issued" },
      { name: "DisputeRaised",    icon: "⚠",  cls: "ae-dispute",  label: "Dispute raised" },
      { name: "ArbiterRuled",     icon: "⚖",  cls: "ae-arbiter",  label: "Arbiter ruled" },
      { name: "MilestoneReleased",icon: "🏁", cls: "ae-confirm",  label: "Milestone released" },
      { name: "ContractPaused",   icon: "🔒", cls: "ae-pause",    label: "Contract paused" },
      { name: "ContractUnpaused", icon: "🔓", cls: "ae-deposit",  label: "Contract unpaused" },
      { name: "DeadlineExtended", icon: "⏱",  cls: "ae-deposit",  label: "Deadline extended" },
    ];

    let allEntries = [];
    for (const cfg of eventConfigs) {
      try {
        const filter = c.filters[cfg.name]();
        const events = await c.queryFilter(filter, 0, "latest");
        for (const ev of events) {
          const block = await ev.getBlock();
          allEntries.push({ ...cfg, ev, ts: block.timestamp, txHash: ev.transactionHash });
        }
      } catch (_) { /* skip unsupported */ }
    }

    if (allEntries.length === 0) {
      container.innerHTML = '<div class="audit-empty">No events found for this contract</div>';
      return;
    }

    // Sort by timestamp ascending
    allEntries.sort((a, b) => a.ts - b.ts);

    container.innerHTML = "";
    for (const entry of allEntries) {
      const args = entry.ev.args;
      let detail = "";

      switch (entry.name) {
        case "FundsDeposited":    detail = `${ethers.utils.formatEther(args.amount)} ETH by ${shortAddr(args.by)}`; break;
        case "WorkConfirmed":     detail = `${ethers.utils.formatEther(args.amount)} ETH → ${shortAddr(args.freelancer)}`; break;
        case "RefundIssued":      detail = `${ethers.utils.formatEther(args.amount)} ETH → ${shortAddr(args.to)} · "${args.reason}"`; break;
        case "DisputeRaised":     detail = `by ${shortAddr(args.by)} · "${args.reason}"`; break;
        case "ArbiterRuled":      detail = `Freelancer: ${ethers.utils.formatEther(args.freelancerAmount)} ETH, Client: ${ethers.utils.formatEther(args.clientAmount)} ETH`; break;
        case "MilestoneReleased": detail = `Milestone #${args.milestoneIndex} · ${ethers.utils.formatEther(args.amount)} ETH`; break;
        case "WorkSubmitted":     detail = `Note: "${args.note.substring(0,60)}${args.note.length > 60 ? "..." : ""}"`; break;
        case "ContractCreated":   detail = `Job: "${args.jobTitle}"`; break;
        case "DeadlineExtended":  detail = `New deadline: ${new Date(args.newDeadline.toNumber() * 1000).toLocaleString()}`; break;
        default: detail = "";
      }

      const el = document.createElement("div");
      el.className = "audit-entry";
      el.innerHTML = `
        <div class="audit-icon ${entry.cls}">${entry.icon}</div>
        <div class="audit-body">
          <div class="audit-event">${entry.label}</div>
          ${detail ? `<div class="audit-meta">${detail}</div>` : ""}
          <div class="audit-meta"><a href="https://sepolia.etherscan.io/tx/${entry.txHash}" target="_blank" style="color:var(--accent);text-decoration:none">TX: ${shortAddr(entry.txHash)}</a></div>
        </div>
        <div class="audit-ts">${new Date(entry.ts * 1000).toLocaleString()}</div>
      `;
      container.appendChild(el);
    }
    toast(`Loaded ${allEntries.length} events!`, "success");
  } catch (e) {
    container.innerHTML = '<div class="audit-empty">Error loading events: ' + e.message + '</div>';
    log("Audit error: " + e.message, "error");
  }
}

// ═══════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════
function shortAddr(addr) {
  if (!addr) return "—";
  return addr.slice(0,6) + "..." + addr.slice(-4);
}

function requireContract() {
  if (!currentContract) { toast("Load a contract first!", "error"); return false; }
  return true;
}

function handleErr(e) {
  const msg = e?.reason || e?.data?.message || e?.message || "Unknown error";
  log("Error: " + msg, "error");
  toast("Error: " + msg, "error");
}

function copyAddr() {
  const val = document.getElementById("deployedAddr").value;
  navigator.clipboard.writeText(val).then(() => toast("Address copied!", "success"));
}

// ── Auto-reconnect on page load ─────────────────────
window.addEventListener("load", async () => {
  if (window.ethereum) {
    const accounts = await window.ethereum.request({ method: "eth_accounts" });
    if (accounts.length > 0) connectWallet();
    window.ethereum.on("accountsChanged", () => location.reload());
    window.ethereum.on("chainChanged",    () => location.reload());
  }
});