# FreelanceEscrow — Capstone Project
## Decentralized 3-Party Escrow System on Ethereum

> **Stack:** Solidity 0.8.19 · Hardhat · Remix IDE · MetaMask · ethers.js v5 · Sepolia Testnet

---

## Project Structure

```
FreelanceEscrow/
│
├── contracts/
│   └── FreelanceEscrow.sol      ← Main smart contract (deploy this)
│
├── scripts/
│   ├── deploy.js                ← Hardhat deployment script
│   └── interact.js              ← CLI tool to read contract state
│
├── test/
│   └── FreelanceEscrow.test.js  ← Full test suite (Hardhat + Chai)
│
├── frontend/
│   ├── index.html               ← Main website
│   ├── css/
│   │   └── style.css            ← Stylesheet
│   └── js/
│       ├── abi.js               ← Contract ABI + bytecode placeholder
│       └── app.js               ← MetaMask + ethers.js logic
│
├── src/
│   ├── artifacts/               ← Auto-generated after compile (gitignored)
│   └── deployment.json          ← Saved after deploy (auto-generated)
│
├── hardhat.config.js            ← Hardhat configuration
├── package.json                 ← Node dependencies
├── .env.example                 ← Environment variable template
├── .gitignore
└── README.md                    ← This file
```

---

## What This Project Does

A **three-party escrow** system for freelancer/client payments on Ethereum.

| Party | Role |
|---|---|
| **Client** | Deploys contract, deposits ETH, confirms work or refunds |
| **Freelancer** | Does the work, submits delivery proof on-chain |
| **Arbiter** | Trusted mediator — splits funds in a dispute, earns a fee |

### State Machine

```
AWAITING_PAYMENT (0)
        │  deposit()
        ▼
AWAITING_DELIVERY (1)
   │           │           │
confirmWork() refund()  raiseDispute()
   │           │           │
   ▼           ▼           ▼
COMPLETE(3) REFUNDED(4) IN_DISPUTE(2)
                           │        │
                  arbiterDecide()  arbiterDecide()
                     (pct>0)         (pct=0)
                           │           │
                           ▼           ▼
                       COMPLETE(3)  REFUNDED(4)
```

### Security Features
- Re-entrancy protection (checks-effects-interactions)
- Access control modifiers (`onlyClient`, `onlyFreelancer`, `onlyArbiter`)
- State machine prevents calling functions out of order
- Arbiter cannot be client or freelancer (conflict of interest check)
- Emergency pause (circuit breaker) by arbiter
- Full audit trail via on-chain events
- Milestone-based payment releases

---

## STEP-BY-STEP SETUP

### Prerequisites
- [Node.js](https://nodejs.org) v18+
- [MetaMask](https://metamask.io) browser extension
- [Git](https://git-scm.com) (optional)

---

### Step 1 — Install dependencies

```bash
npm install
```

---

### Step 2 — Set up environment variables

```bash
cp .env.example .env
```

Open `.env` and fill in:
- `PRIVATE_KEY` — your MetaMask private key (MetaMask → Account Details → Export)
- `SEPOLIA_RPC_URL` — get free from [Alchemy](https://alchemy.com) or [Infura](https://infura.io)
- `ETHERSCAN_API_KEY` — get free from [Etherscan](https://etherscan.io)

---

### Step 3 — Compile the contract

```bash
npm run compile
```

This generates ABI + bytecode in `src/artifacts/`.

---

### Step 4 — Run tests

```bash
npm test
```

Expected output: all tests passing (deployment, deposit, confirm, refund, dispute, arbiter, milestones, deadline).

---

### Step 5 — Get Sepolia test ETH

1. Go to [https://sepoliafaucet.com](https://sepoliafaucet.com)
2. Enter your MetaMask wallet address
3. Wait ~1 minute for test ETH to arrive

---

### Step 6 — Deploy to Sepolia

Edit `scripts/deploy.js` and set your addresses:
```js
const FREELANCER_ADDRESS  = "0x..."; // freelancer's wallet
const ARBITER_ADDRESS     = "0x..."; // arbiter's wallet
```

Then run:
```bash
npm run deploy:sepolia
```

The contract address is saved to `src/deployment.json`.

---

### Step 7 — Connect the frontend

1. Open `frontend/js/abi.js`
2. Find the line: `const CONTRACT_BYTECODE = "PASTE_BYTECODE_FROM_REMIX_HERE";`
3. After compiling in Remix: Solidity Compiler → Compilation Details → copy the `object` field under BYTECODE
4. Replace the placeholder with `"0x" + that hex string`
5. Open `frontend/index.html` in Chrome

---

### Step 8 — Use via Remix (alternative to Hardhat)

1. Go to [https://remix.ethereum.org](https://remix.ethereum.org)
2. Create `FreelanceEscrow.sol` and paste the contract code
3. Compile with Solidity 0.8.19
4. Deploy & Run → Environment: **Injected Provider - MetaMask**
5. Fill constructor args and deploy
6. Copy deployed contract address into the frontend

---

### Step 9 — Verify on Etherscan

```bash
npm run verify
```

Or manually:
```bash
npx hardhat verify --network sepolia <CONTRACT_ADDRESS> \
  "<FREELANCER>" "<ARBITER>" "<TITLE>" "<DESC>" <DAYS> <FEE>
```

---

## Using the Frontend

### As a Client
1. Connect MetaMask (top right)
2. Fill in "Deploy New Escrow" form with freelancer + arbiter addresses
3. Click Deploy → confirm both MetaMask popups (deploy + deposit)
4. Share the contract address with freelancer and arbiter

### As a Freelancer
1. Get contract address from client
2. Paste in "Interact" tab → Load
3. When work is done, click "Submit Work Note"
4. If client doesn't respond, raise a dispute or claim after deadline

### As an Arbiter
1. Get contract address
2. Go to "Dispute / Arbiter" tab
3. When dispute is raised, use the slider to set freelancer's share (0-100%)
4. Write your ruling and click Submit Ruling

### Audit Trail
- Go to "Audit Trail" tab
- Paste contract address and click Load History
- See every action ever taken, with timestamps and transaction hashes

---

## Smart Contract Functions

### Client functions
| Function | Description |
|---|---|
| `deposit()` | Lock ETH in escrow (payable) |
| `confirmWork()` | Release full payment to freelancer |
| `refund()` | Return ETH to client |
| `addMilestone(desc, amount)` | Add a milestone |
| `releaseMilestone(index)` | Release a specific milestone payment |
| `extendDeadline(days)` | Add more days to deadline |
| `raiseDispute(reason)` | Escalate to arbiter |

### Freelancer functions
| Function | Description |
|---|---|
| `submitWork(note)` | Record delivery note on-chain |
| `raiseDispute(reason)` | Escalate if client unresponsive |
| `claimAfterDeadline()` | Trigger refund after deadline |

### Arbiter functions
| Function | Description |
|---|---|
| `arbiterDecide(pct, ruling)` | Split funds (pct = freelancer %) |
| `pause()` | Emergency stop all transactions |
| `unpause()` | Resume transactions |

### View functions (free, no gas)
| Function | Returns |
|---|---|
| `getDetails()` | Full contract summary |
| `getMilestoneCount()` | Number of milestones |
| `getMilestone(index)` | Single milestone details |
| `getDisputeInfo()` | Dispute reason + who raised it |
| `getBalance()` | ETH currently locked |
| `timeRemaining()` | Seconds until deadline |

---

## Events (Audit Trail)

| Event | Triggered when |
|---|---|
| `ContractCreated` | Contract deployed |
| `FundsDeposited` | ETH locked in escrow |
| `WorkSubmitted` | Freelancer submits delivery note |
| `WorkConfirmed` | Client confirms, freelancer paid |
| `RefundIssued` | ETH returned to client |
| `DisputeRaised` | Either party raises dispute |
| `ArbiterRuled` | Arbiter makes decision |
| `MilestoneReleased` | Single milestone paid out |
| `ContractPaused` | Emergency pause activated |
| `ContractUnpaused` | Contract resumed |
| `DeadlineExtended` | Deadline pushed back |

---

## Frequently Asked Questions

**Q: What happens if nobody does anything?**
After the deadline, either party can call `claimAfterDeadline()` to refund the client.

**Q: Can the arbiter steal the money?**
No — the arbiter can only split funds between client and freelancer. They can only take their pre-agreed fee percentage (set at deployment, max 10%).

**Q: What if I don't need an arbiter?**
Set the arbiter fee to 0%. The arbiter still needs an address but won't earn anything unless called.

**Q: Is this safe for real money?**
This is a capstone project. For production use, get a security audit from a firm like Trail of Bits or OpenZeppelin.

---

*Capstone Project — Blockchain & Smart Contracts*
*Ethereum Sepolia Testnet · Solidity 0.8.19*