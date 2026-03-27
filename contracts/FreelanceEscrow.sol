// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title  FreelanceEscrow
 * @author Capstone Project
 * @notice Trustless escrow for freelancer/client payments with arbiter mediation.
 *
 * ┌─────────────────────────────────────────────────────────────┐
 * │  STATE MACHINE                                              │
 * │                                                             │
 * │  AWAITING_PAYMENT → deposit() → AWAITING_DELIVERY          │
 * │                                      │                     │
 * │                    ┌─────────────────┼──────────────┐      │
 * │                    ▼                 ▼              ▼      │
 * │               confirmWork()      refund()     raiseDispute()│
 * │                    │                 │              │      │
 * │                    ▼                 ▼              ▼      │
 * │               COMPLETE           REFUNDED    IN_DISPUTE    │
 * │                                              │      │      │
 * │                               arbiterRelease()  arbiterRefund()│
 * │                                    │              │       │
 * │                                    ▼              ▼       │
 * │                               COMPLETE         REFUNDED   │
 * └─────────────────────────────────────────────────────────────┘
 *
 * SECURITY FEATURES:
 *  - Re-entrancy guard (manual checks-effects-interactions pattern)
 *  - Access control modifiers on every sensitive function
 *  - State machine prevents calling functions out of order
 *  - Arbiter cannot be client or freelancer (no conflict of interest)
 *  - Emergency pause by arbiter (circuit breaker pattern)
 *  - All actions emit events for full audit trail
 */
contract FreelanceEscrow {

    // ─────────────────────────────────────────────
    //  TYPES
    // ─────────────────────────────────────────────

    enum State {
        AWAITING_PAYMENT,   // 0 - contract deployed, no funds yet
        AWAITING_DELIVERY,  // 1 - funds locked, work in progress
        IN_DISPUTE,         // 2 - dispute raised, arbiter decides
        COMPLETE,           // 3 - work confirmed, freelancer paid
        REFUNDED            // 4 - refunded to client
    }

    struct Milestone {
        string  description;    // what the freelancer must deliver
        uint256 amount;         // wei allocated to this milestone
        bool    released;       // has this milestone been paid out?
    }

    // ─────────────────────────────────────────────
    //  STATE VARIABLES
    // ─────────────────────────────────────────────

    address public client;
    address public freelancer;
    address public arbiter;         // trusted third-party mediator

    string  public jobTitle;
    string  public jobDescription;
    uint256 public totalAmount;     // total wei locked
    uint256 public deadline;        // unix timestamp
    uint256 public arbiterFeePercent; // arbiter's fee (0-10%)

    State   public currentState;
    bool    public paused;          // circuit breaker

    Milestone[] public milestones;

    // Dispute tracking
    string  public disputeReason;
    address public disputeRaisedBy;
    uint256 public disputeRaisedAt;

    // Work submission by freelancer
    string  public submittedWorkNote;   // freelancer's delivery note
    uint256 public submittedAt;

    // ─────────────────────────────────────────────
    //  EVENTS  (full audit trail on blockchain)
    // ─────────────────────────────────────────────

    event ContractCreated(
        address indexed client,
        address indexed freelancer,
        address indexed arbiter,
        string  jobTitle,
        uint256 deadline
    );
    event FundsDeposited(
        address indexed by,
        uint256 amount,
        uint256 timestamp
    );
    event WorkSubmitted(
        address indexed freelancer,
        string  note,
        uint256 timestamp
    );
    event WorkConfirmed(
        address indexed client,
        address indexed freelancer,
        uint256 amount,
        uint256 timestamp
    );
    event RefundIssued(
        address indexed to,
        uint256 amount,
        string  reason,
        uint256 timestamp
    );
    event DisputeRaised(
        address indexed by,
        string  reason,
        uint256 timestamp
    );
    event ArbiterRuled(
        address indexed arbiter,
        uint256 freelancerAmount,
        uint256 clientAmount,
        string  ruling,
        uint256 timestamp
    );
    event MilestoneReleased(
        uint256 indexed milestoneIndex,
        uint256 amount,
        uint256 timestamp
    );
    event ContractPaused(address indexed by, uint256 timestamp);
    event ContractUnpaused(address indexed by, uint256 timestamp);
    event DeadlineExtended(uint256 newDeadline, uint256 timestamp);

    // ─────────────────────────────────────────────
    //  MODIFIERS
    // ─────────────────────────────────────────────

    modifier onlyClient() {
        require(msg.sender == client, "Only client");
        _;
    }

    modifier onlyFreelancer() {
        require(msg.sender == freelancer, "Only freelancer");
        _;
    }

    modifier onlyArbiter() {
        require(msg.sender == arbiter, "Only arbiter");
        _;
    }

    modifier onlyParties() {
        require(
            msg.sender == client ||
            msg.sender == freelancer ||
            msg.sender == arbiter,
            "Only contract parties"
        );
        _;
    }

    modifier inState(State _state) {
        require(currentState == _state, "Wrong contract state");
        _;
    }

    modifier notPaused() {
        require(!paused, "Contract is paused");
        _;
    }

    // ─────────────────────────────────────────────
    //  CONSTRUCTOR
    // ─────────────────────────────────────────────

    /**
     * @notice Deploy a new escrow agreement.
     * @param _freelancer        Wallet address of the freelancer
     * @param _arbiter           Wallet address of the trusted mediator
     * @param _jobTitle          Short job title
     * @param _jobDescription    Detailed job description
     * @param _deadlineDays      Days until deadline (1-365)
     * @param _arbiterFeePercent Fee arbiter earns if dispute occurs (0-10)
     */
    constructor(
        address _freelancer,
        address _arbiter,
        string memory _jobTitle,
        string memory _jobDescription,
        uint256 _deadlineDays,
        uint256 _arbiterFeePercent
    ) {
        require(_freelancer != address(0), "Invalid freelancer");
        require(_arbiter    != address(0), "Invalid arbiter");
        require(_freelancer != msg.sender, "Client = freelancer");
        require(_arbiter    != msg.sender, "Client = arbiter");
        require(_arbiter    != _freelancer,"Arbiter = freelancer");
        require(_deadlineDays >= 1 && _deadlineDays <= 365, "Deadline 1-365 days");
        require(_arbiterFeePercent <= 10, "Fee max 10%");

        client             = msg.sender;
        freelancer         = _freelancer;
        arbiter            = _arbiter;
        jobTitle           = _jobTitle;
        jobDescription     = _jobDescription;
        deadline           = block.timestamp + (_deadlineDays * 1 days);
        arbiterFeePercent  = _arbiterFeePercent;
        currentState       = State.AWAITING_PAYMENT;

        emit ContractCreated(msg.sender, _freelancer, _arbiter, _jobTitle, deadline);
    }

    // ─────────────────────────────────────────────
    //  CORE FUNCTIONS
    // ─────────────────────────────────────────────

    /**
     * @notice Client deposits ETH to fund the escrow.
     *         Send ETH along with this transaction.
     */
    function deposit()
        external
        payable
        onlyClient
        inState(State.AWAITING_PAYMENT)
        notPaused
    {
        require(msg.value > 0, "Must send ETH");

        totalAmount  = msg.value;
        currentState = State.AWAITING_DELIVERY;

        emit FundsDeposited(msg.sender, msg.value, block.timestamp);
    }

    /**
     * @notice Freelancer submits work with a delivery note.
     *         This is logged on-chain as proof of submission.
     * @param note Description of what was delivered (IPFS hash or text)
     */
    function submitWork(string memory note)
        external
        onlyFreelancer
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        require(bytes(note).length > 0, "Note cannot be empty");
        submittedWorkNote = note;
        submittedAt       = block.timestamp;

        emit WorkSubmitted(msg.sender, note, block.timestamp);
    }

    /**
     * @notice Client approves the work → full payment released to freelancer.
     */
    function confirmWork()
        external
        onlyClient
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        currentState = State.COMPLETE;
        uint256 payout = totalAmount;
        totalAmount = 0; // checks-effects-interactions

        (bool ok,) = payable(freelancer).call{value: payout}("");
        require(ok, "Transfer failed");

        emit WorkConfirmed(client, freelancer, payout, block.timestamp);
    }

    /**
     * @notice Client requests a full refund (before dispute).
     */
    function refund()
        external
        onlyClient
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        currentState = State.REFUNDED;
        uint256 amt = totalAmount;
        totalAmount = 0;

        (bool ok,) = payable(client).call{value: amt}("");
        require(ok, "Refund failed");

        emit RefundIssued(client, amt, "Client requested refund", block.timestamp);
    }

    // ─────────────────────────────────────────────
    //  DISPUTE SYSTEM
    // ─────────────────────────────────────────────

    /**
     * @notice Either party raises a dispute — arbiter will decide.
     * @param reason Explanation of the dispute
     */
    function raiseDispute(string memory reason)
        external
        notPaused
    {
        require(
            msg.sender == client || msg.sender == freelancer,
            "Only client or freelancer"
        );
        require(
            currentState == State.AWAITING_DELIVERY,
            "Can only dispute during delivery"
        );
        require(bytes(reason).length > 0, "Provide a reason");

        currentState     = State.IN_DISPUTE;
        disputeReason    = reason;
        disputeRaisedBy  = msg.sender;
        disputeRaisedAt  = block.timestamp;

        emit DisputeRaised(msg.sender, reason, block.timestamp);
    }

    /**
     * @notice Arbiter rules in favour of the freelancer (full or partial pay).
     * @param freelancerPercent Percentage of funds to give freelancer (0-100)
     * @param ruling            Arbiter's written ruling / explanation
     *
     * Example: freelancerPercent=70 → freelancer gets 70%, client gets 30%
     *          minus arbiter fee taken from total first.
     */
    function arbiterDecide(uint256 freelancerPercent, string memory ruling)
        external
        onlyArbiter
        inState(State.IN_DISPUTE)
        notPaused
    {
        require(freelancerPercent <= 100, "Percent 0-100");
        require(bytes(ruling).length > 0, "Provide ruling");

        uint256 pot           = totalAmount;
        totalAmount           = 0;

        // Arbiter fee comes off the top
        uint256 arbiterFee    = (pot * arbiterFeePercent) / 100;
        uint256 remaining     = pot - arbiterFee;

        uint256 toFreelancer  = (remaining * freelancerPercent) / 100;
        uint256 toClient      = remaining - toFreelancer;

        // Determine final state
        if (freelancerPercent == 0) {
            currentState = State.REFUNDED;
        } else {
            currentState = State.COMPLETE;
        }

        // Transfer arbiter fee
        if (arbiterFee > 0) {
            (bool a,) = payable(arbiter).call{value: arbiterFee}("");
            require(a, "Arbiter fee failed");
        }
        // Transfer to freelancer
        if (toFreelancer > 0) {
            (bool f,) = payable(freelancer).call{value: toFreelancer}("");
            require(f, "Freelancer transfer failed");
        }
        // Transfer remainder to client
        if (toClient > 0) {
            (bool c,) = payable(client).call{value: toClient}("");
            require(c, "Client transfer failed");
        }

        emit ArbiterRuled(arbiter, toFreelancer, toClient, ruling, block.timestamp);
    }

    // ─────────────────────────────────────────────
    //  MILESTONE PAYMENTS
    // ─────────────────────────────────────────────

    /**
     * @notice Client adds a milestone (must be in AWAITING_DELIVERY state).
     *         Total milestone amounts must not exceed totalAmount.
     * @param description What must be delivered
     * @param amount      Wei allocated to this milestone
     */
    function addMilestone(string memory description, uint256 amount)
        external
        onlyClient
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        require(amount > 0, "Amount > 0");
        require(bytes(description).length > 0, "Need description");

        // Ensure total milestones don't exceed locked funds
        uint256 allocated = 0;
        for (uint i = 0; i < milestones.length; i++) {
            allocated += milestones[i].amount;
        }
        require(allocated + amount <= totalAmount, "Exceeds total");

        milestones.push(Milestone({
            description: description,
            amount:      amount,
            released:    false
        }));
    }

    /**
     * @notice Client releases payment for a specific milestone.
     * @param index Milestone index (0-based)
     */
    function releaseMilestone(uint256 index)
        external
        onlyClient
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        require(index < milestones.length, "Invalid index");
        require(!milestones[index].released, "Already released");

        milestones[index].released = true;
        uint256 amt = milestones[index].amount;
        totalAmount -= amt;

        (bool ok,) = payable(freelancer).call{value: amt}("");
        require(ok, "Milestone transfer failed");

        emit MilestoneReleased(index, amt, block.timestamp);
    }

    // ─────────────────────────────────────────────
    //  DEADLINE HANDLING
    // ─────────────────────────────────────────────

    /**
     * @notice After deadline passes with no action, either party can
     *         trigger an automatic refund to the client.
     */
    function claimAfterDeadline()
        external
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        require(block.timestamp > deadline, "Deadline not passed");
        require(
            msg.sender == client || msg.sender == freelancer,
            "Only parties"
        );

        currentState = State.REFUNDED;
        uint256 amt  = totalAmount;
        totalAmount  = 0;

        (bool ok,) = payable(client).call{value: amt}("");
        require(ok, "Transfer failed");

        emit RefundIssued(client, amt, "Deadline passed", block.timestamp);
    }

    /**
     * @notice Client extends the deadline (both parties must agree in real life).
     * @param extraDays Additional days to add
     */
    function extendDeadline(uint256 extraDays)
        external
        onlyClient
        inState(State.AWAITING_DELIVERY)
        notPaused
    {
        require(extraDays >= 1 && extraDays <= 180, "1-180 days");
        deadline += extraDays * 1 days;

        emit DeadlineExtended(deadline, block.timestamp);
    }

    // ─────────────────────────────────────────────
    //  CIRCUIT BREAKER (ARBITER ONLY)
    // ─────────────────────────────────────────────

    /**
     * @notice Arbiter pauses all fund movements in an emergency.
     */
    function pause() external onlyArbiter {
        paused = true;
        emit ContractPaused(msg.sender, block.timestamp);
    }

    /**
     * @notice Arbiter unpauses the contract.
     */
    function unpause() external onlyArbiter {
        paused = false;
        emit ContractUnpaused(msg.sender, block.timestamp);
    }

    // ─────────────────────────────────────────────
    //  VIEW FUNCTIONS (free to call, no gas)
    // ─────────────────────────────────────────────

    function getDetails() external view returns (
        address _client,
        address _freelancer,
        address _arbiter,
        string  memory _jobTitle,
        string  memory _jobDescription,
        uint256 _totalAmount,
        uint256 _deadline,
        uint8   _state,
        bool    _paused,
        string  memory _submittedWorkNote
    ) {
        return (
            client, freelancer, arbiter,
            jobTitle, jobDescription,
            totalAmount, deadline,
            uint8(currentState), paused,
            submittedWorkNote
        );
    }

    function getMilestoneCount() external view returns (uint256) {
        return milestones.length;
    }

    function getMilestone(uint256 index) external view returns (
        string memory description,
        uint256 amount,
        bool released
    ) {
        require(index < milestones.length, "Invalid index");
        Milestone storage m = milestones[index];
        return (m.description, m.amount, m.released);
    }

    function getDisputeInfo() external view returns (
        string  memory reason,
        address raisedBy,
        uint256 raisedAt
    ) {
        return (disputeReason, disputeRaisedBy, disputeRaisedAt);
    }

    function getBalance()       external view returns (uint256) { return address(this).balance; }
    function timeRemaining()    external view returns (uint256) {
        if (block.timestamp >= deadline) return 0;
        return deadline - block.timestamp;
    }
    function isDeadlinePassed() external view returns (bool) { return block.timestamp > deadline; }
}
