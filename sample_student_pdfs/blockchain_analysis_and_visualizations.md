# GradNet Blockchain Implementation Analysis, Audit & Visualization Guide

---

## 1. Architectural Findings from Codebase Inspection

1. **Contract Version Discrepancy (`backend/contracts/AlumniSBT.sol` vs. `backend/hardhat/contracts/AlumniSBT.sol`):**
   - `backend/contracts/AlumniSBT.sol` defines an ERC-721 `ERC721URIStorage` draft (`_safeMint`, disabled approvals/transfers).
   - However, the ABI/bytecode (`AlumniSBT.abi.json` / `AlumniSBT.bin`) and live Sepolia contract at `0xA933495081FD7c1FD6b3E8499eEe846DFdba48Eb` correspond to the minimal mapping-based contract in `backend/hardhat/contracts/AlumniSBT.sol` (`storeDocumentHash(bytes32)`, `isDocumentHashStored(bytes32)`, `mintSBT(address,string,bytes32)`, `tokenOwner`, `tokenUri`).
2. **Dual-Mode Execution (`backend/services/contractService.js`):**
   - Runs in `on-chain` mode when `DEPLOYER_PRIVATE_KEY`, `SEPOLIA_RPC_URL`, `SBT_CONTRACT_ADDRESS`, and `AlumniSBT.abi.json` are valid; otherwise degrades cleanly to `local_hash_store.json`.
   - Historical Sepolia receipts show **`4`** contract deployments (`1,009,934` gas each) on 2026-09-17 prior to settling on `0xA9334950...`.
3. **Campaign & Event Payment Handling (`campaignRoutes.js`, `eventRoutes.js`, MetaMask Pages):**
   - Frontend converts INR amounts using static `.env` `NEXT_PUBLIC_INR_PER_ETH` (`200000` INR/ETH), invokes `signer.sendTransaction({ to: paymentAddress, value })` in MetaMask, waits for receipt, and posts `txHash` to Express.
   - Server routes validate transaction receipt status (`receipt.status === 1`) and recipient address (`tx.to === PAYMENT_ADDRESS`) before persisting `Campaign.donations` or `Event.registeredUsers`.
   - **Code Defect Identified in `eventRoutes.js` (lines 163–165):** Paid event registration attempts `contractService.mintSBT(walletAddress, '', ethers.utils.id(...))` **without** first calling `storeDocumentHash(docHash)`. On-chain `AlumniSBT.sol` line 47 enforces `require(documentHashExists[docHash], "Document hash not stored")`, causing on-chain mints to revert if a paid event registration triggers (`0` paid event registrations currently exist in MongoDB).

---

## 2. Dataset Quality Audit (Missing Values, Duplicates & Inconsistencies)

Verified via programmatic check over all `219` rows (`0` duplicate `transaction_id`, `0` duplicate non-empty `transaction_hash`, `0` arithmetic cost mismatches, `0` confirmation-time mismatches):

1. **Structural & Historical Missingness (`actual`, `n = 99`):**
   - `submission_timestamp` and `confirmation_time_seconds` are missing in **`99/99` (`100%`)** of actual records because Sepolia block receipts record only inclusion `block.timestamp`, and GradNet writes `Notification`/`Campaign` DB timestamps strictly post-confirmation.
   - `confirmation_timestamp` is missing in **`25/99` (`25.3%`)** of actual records (`local_hash_store.hashes` stores bare bytes32 hash strings without timestamps).
   - `gas_used`, `gas_price`, `block_number`, and `transaction_hash` are absent across all **`60/99` (`60.6%`)** `local` records by design.
   - `transaction_cost_inr` is empty in **`100%`** of rows because no historical market ETH/INR oracle rate is recorded (`NEXT_PUBLIC_INR_PER_ETH=200000` is a static client estimator only).
2. **Domain-Level Duplicate Minting Observed in Source Data:**
   - Inside `backend/data/local_hash_store.json`, **`24` minted SBTs reference only `9` unique `docHash` values** (`15` repeat mints on identical hashes, e.g., `tokenId`s `2–5` & `7` sharing `0xae328694...`, and `tokenId`s `11, 12, 20–24` sharing `0x56246f46...`).
   - Inside MongoDB `Notification` logs for on-chain Sepolia `mintSBT`, **`11` logged mints map to only `3` unique `docHash` values** (`8` repeat mints across `tokenId` `2–5` on `0x79c9b1c7...` and `tokenId` `6–11` on `0xfe591112...`). Neither `AlumniSBT.sol` nor `contractService.js` enforces 1-SBT-per-`docHash` uniqueness.
3. **Cross-Source State Inconsistencies:**
   - **Token ID Namespace Overlap & Sync Drift:** `local_hash_store.json` records `tokenId 1–24` (`2025-09-22` to `2025-10-06`), MongoDB `Notification` logs older `local` mints up to `tokenId 38` (`2026-09-15`–`17`), and Sepolia `SbtMinted` logs `tokenId 1–12` (`2026-09-19` to `2026-11-26`), leaving DB `Campaign` / `AdminRecord` state only partially synchronized with Sepolia.
   - **Campaign DB vs. Sepolia Self-Transfers:** Both real `Campaign` donations (`Sports`: DB `0.01`, Sepolia `0.00000005 ETH`; `farewell Party`: DB `0.0001`, Sepolia `0.0000000005 ETH`) executed on `2026-09-15` had identical `from` and `to` (`0x60d79ECf...`), reflecting testnet self-transfer testing.
   - **Sepolia Gas Regime Step Change (Sept vs. Nov 2026):** Between block `11,785,896` (`2026-09-26`) and block `12,218,972` (`2026-11-26`) on the same `0xA9334950...` contract and identical calldata sizes (`74` & `266` hex chars), `storeDocumentHash` gas jumped `~2.72x` (`47,805–47,817` -> `129,837` gas) and `mintSBT` gas jumped `~2.47x` (`60,519–77,619` -> `149,739` gas), while `effectiveGasPrice` declined from `~2.48–2.62 Gwei` to `1.50 Gwei`.

---

## 3. Quantitative Statistical Summary (`actual` vs. `simulated`)

### A. Actual Historical Records (`n = 99`: `39` Sepolia on-chain + `60` local fallback, `100%` success)

| Transaction Type | Execution Mode | `n` | Gas Used (Mean / Median / Min–Max) | Gas Price (Gwei, Med / Range) | Cost in ETH (Mean / Median / Std) |
|---|---|---:|---|---|---|
| `contract_deployment` | `on-chain` | `4` | `1,009,934` / `1,009,934` / `1,009,934–1,009,934` | `2.5698` (`2.5022–2.5827`) | `0.00258154` / `0.00259537` / `0.00003682` |
| `hash_registration` | `on-chain` | `14` | `59,533.3` / `47,817` / `47,805–129,837` (SD `29,784.8`) | `2.5487` (`1.5000–2.6165`) | `0.00013233` / `0.00012309` / `0.00002658` |
| `sbt_mint` | `on-chain` | `12` | `69,379.0` / `60,519` / `60,519–149,739` (SD `25,779.9`) | `2.5481` (`1.5000–2.8776`) | `0.00016497` / `0.00015584` / `0.00002329` |
| `campaign_donation` | `on-chain` | `2` | `21,000` / `21,000` / `21,000–21,000` | `2.5732` (`2.5438–2.6026`) | `0.00005404` / `0.00005404` / `0.00000087` |
| `eth_transfer` | `on-chain` | `7` | `21,000` / `21,000` / `21,000–21,000` | `2.5230` (`0.000000018–2.6112`) | `0.00004160` / `0.00005298` / `0.00002167` |
| `hash_registration` | `local` | `25` | `N/A` (`0` gas) | `N/A` | `0` |
| `sbt_mint` | `local` | `35` | `N/A` (`0` gas) | `N/A` | `0` |

*Aggregate On-Chain Cost (`actual`, `n = 39`)*: Mean = `0.00037327 ETH` (skewed by `4` deployments), Median = `0.00012463 ETH`, IQR = `0.00004031 ETH` (`Q1 = 0.00011741`, `Q3 = 0.00015773 ETH`).

### B. Controlled Simulated Experiments (`n = 120`: `104` success, `16` failed [`13.3%` failure rate across modeled failure cases])

| Transaction Type | Mode (`Success` / `Fail`) | Gas Used (Mean / Median / Min–Max) | Cost ETH (Mean / Median) | Confirmation Time (s) (Mean / Median / Min–Max) |
|---|---|---|---|---|
| `hash_registration` | `on-chain` (`26` / `4`) | `80,400.6` / `47,817` / `25,168–129,837` | `0.00015397` / `0.00013359` | `24.20` / `25.5` (`10–40`) |
| `sbt_mint` | `on-chain` (`26` / `4`) | `96,410.0` / `77,619` / `26,517–149,739` | `0.00019189` / `0.00020123` | `23.60` / `24.5` (`10–40`) |
| `campaign_donation` | `on-chain` (`18` / `2`, `1` abort) | `21,000` / `21,000` / `21,000–21,000` | `0.00004469` / `0.00003827` | `26.58` / `26.0` (`14–40`) |
| `event_payment` | `on-chain` (`14` / `6`, `2` aborts) | `22,184.8` / `21,000` / `21,000–26,363` | `0.00004808` / `0.00004712` | `20.44` / `22.0` (`10–39`) |
| `hash_registration` | `local` (`10` / `0`) | `N/A` | `0` | `0.011` / `0.013` (`0.004–0.016`) |
| `sbt_mint` | `local` (`10` / `0`) | `N/A` | `0` | `0.011` / `0.011` (`0.005–0.016`) |

---

## 4. Suggested Statistical Measures & Graphs

### Recommended Statistical Measures
1. **Median & Interquartile Range (IQR = Q3 − Q1):** Required over Mean/SD for `gas_used` and `transaction_cost_eth`, which exhibit strong multi-modal skew across `21,000`-gas ETH transfers, contract interactions (`47,817–149,739`), and `1,009,934`-gas deployments (plus Sept vs. Nov gas repricing).
2. **Arithmetic Mean & Standard Deviation (SD):** Appropriate within homogeneous groups (e.g., Sep-only `mintSBT` gas or simulated `on-chain` block confirmation latency `~20.4–26.6s`).
3. **Success / Failure Proportion & Error Pareto Count:** Stratified strictly by `(dataset_type, transaction_type, execution_mode)` to quantify revert/abort rates (`Document hash not stored`, `Document hash already exists`, MetaMask cancellation).
4. **Spearman Rank Correlation ($\rho$):** To measure correlation between `gas_price` (Gwei) and `confirmation_time_seconds` in `simulated` on-chain data without assuming normality.

### Recommended Graphs (Keep `actual` and `simulated` Visually Separated via Panels/Hue)
1. **Grouped Box / Violin Plot — Gas Consumption by Transaction Type (`dataset_type = actual` vs `simulated`):** Clearly displays `21,000` baseline ETH transfers vs. `AlumniSBT` writes and the bimodal Sept (`~48k–61k`) vs. Nov (`~130k–150k`) step change.
2. **Time-Series Scatter Plot — Sepolia Gas Price (`Gwei`) & Transaction Cost (`ETH`) Over Block Number (`actual`, `n = 39`):** Visualizes the Sept 2026 (`~2.55 Gwei`) to Nov 2026 (`1.50 Gwei`) fee transition alongside the Nov gas-unit jump.
3. **Log-Scale Latency Comparison Bar / CDF — Confirmation Time (`on-chain` Sepolia `~10–40s` vs `local` fallback `~0.004–0.016s`, `simulated`):** Quantifies the `>2,000x` latency tradeoff between decentralized finality and local JSON fallback.
4. **Stacked Outcome & Failure-Reason Pareto Chart (`simulated`, `n = 120` + `actual`, `n = 99`):** Highlights revert hazards (`Document hash not stored` on paid event mints, duplicate hash reverts, MetaMask rejections).
5. **Stacked Bar / Heatmap — Missing-Data & Duplicate-Mint Integrity Audit (`actual`):** Visualizes actual completeness gaps (`submission_timestamp` `100%` missing, `hashes` timestamp `100%` missing) and duplicate `docHash` SBT mint rates (`15/24` local, `8/11` DB-logged on-chain).
