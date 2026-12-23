# GradNet Blockchain Transaction Performance — Data Dictionary

**Dataset File:** `blockchain_transaction_performance.csv`  
**Total Rows:** `219` (`99` `actual` historical records + `120` `simulated` controlled experiment records)  
**Primary Sources Analyzed:**
- Sepolia Testnet JSON-RPC (`SEPOLIA_RPC_URL`) & Blockscout transaction history for `SBT_CONTRACT_ADDRESS` (`0xA933495081FD7c1FD6b3E8499eEe846DFdba48Eb`) and `PAYMENT_ADDRESS` / Deployer Wallet (`0x60d79ECfFa12005f65Da994a9c5FEC637104db03`)
- GradNet MongoDB collections (`Campaign`, `Event`, `AdminDocument`, `AdminRecord`, `Notification`, `User`)
- Local JSON fallback store (`backend/data/local_hash_store.json`)

---

## Column Specification (`16` Columns)

| # | Column Name | Data Type | Unit / Format | Source / Derivation | Null / Empty Policy | Allowed Values / Example |
|---|---|---|---|---|---|---|
| 1 | `dataset_type` | `string` (enum) | Categorical | Distinguishes authentic extracted historical data from controlled experiment simulations | Never null (`0%` missing) | `actual`, `simulated` |
| 2 | `transaction_id` | `string` | `ACT-001`–`ACT-099` / `SIM-001`–`SIM-120` | Deterministic sequential identifier assigned during ETL extraction (`0` duplicates) | Never null (`0%` missing) | `ACT-001`, `SIM-042` |
| 3 | `transaction_hash` | `string` (hex) | 66-char `0x` + 64 hex chars | Actual: verified Sepolia tx hash from RPC/Blockscout/DB; Simulated: SHA-256 deterministic non-real hash for broadcast txs | Empty (`""`) for `execution_mode = "local"` (`60` actual, `20` simulated) and pre-broadcast MetaMask user rejections (`3` simulated) | `0x9f92b082ab2aa4...` |
| 4 | `transaction_type` | `string` (enum) | Categorical | Classified by method selector (`0xf0c1711f` = `storeDocumentHash`, `0x22aa7b8d` = `mintSBT`, `0x60806040` = contract deploy), DB collection link (`Campaign.donations`, `Event.registeredUsers`), or native ETH transfer (`0x`) | Never null (`0%` missing) | `contract_deployment`, `hash_registration`, `sbt_mint`, `campaign_donation`, `event_payment`, `eth_transfer` |
| 5 | `network` | `string` (enum) | Categorical | Execution environment identifier | Never null (`0%` missing) | `sepolia`, `local-json-fallback`, `local-db-notification-log` |
| 6 | `block_number` | `integer` | Sepolia block height | Actual: EVM block containing tx receipt; Simulated: calibrated block index (`>= 12272000`) | Empty (`""`) for `local` fallback ops and pre-broadcast rejections | `11785695`, `12218973` |
| 7 | `gas_used` | `integer` | Gas units | Actual: `receipt.gasUsed` from EVM receipt; Simulated: calibrated to observed contract gas costs and revert bounds | Empty (`""`) for `local` mode (`0` EVM gas) and pre-broadcast rejections | `21000`, `47817`, `60519`, `129837`, `1009934` |
| 8 | `gas_price` | `integer` | Wei | Actual: `receipt.effectiveGasPrice` (fallback `tx.gasPrice`); Simulated: Sepolia Type-2 fee sampled across observed `1.50–2.87 Gwei` regimes | Empty (`""`) for `local` mode and pre-broadcast rejections | `2481386880` (~2.48 Gwei), `1500000015` (~1.50 Gwei) |
| 9 | `transaction_cost_eth` | `decimal` | ETH (up to 18 decimals) | Derived via exact integer arithmetic: `(gas_used * gas_price) / 10^18`; `"0"` for `local` ops and pre-broadcast aborts | Never null (`0` arithmetical mismatches across all rows) | `0.000157594879346484`, `0` |
| 10 | `transaction_cost_inr` | `decimal` | INR | Reserved for historical ETH-to-INR oracle valuation | Empty (`""`, `100%` missing): Sepolia ETH carries zero FX value and GradNet stores only a static `.env` client estimator (`NEXT_PUBLIC_INR_PER_ETH=200000`), not historical FX oracle rates | `""` |
| 11 | `submission_timestamp` | `datetime` | ISO-8601 UTC | Simulated: controlled submission clock timestamp | Actual: empty (`""`, `100%` missing) because EVM receipts and `local_hash_store.json` omit pre-submission timestamps | `2026-12-01T09:01:41.524Z` |
| 12 | `confirmation_timestamp` | `datetime` | ISO-8601 UTC | Actual on-chain: `block.timestamp`; Actual local: `local_hash_store.minted[].timestamp` or `Notification.createdAt`; Simulated: `submission_timestamp + confirmation_time_seconds` | Empty (`""`) for `25` un-timestamped entries in `local_hash_store.hashes` and `3` simulated pre-broadcast MetaMask rejections | `2026-11-26T21:04:00.000Z` |
| 13 | `confirmation_time_seconds` | `float` | Seconds | Computed strictly as `(confirmation_timestamp - submission_timestamp)` | Actual: empty (`""`, `100%` missing — not fabricated); Simulated: populated except pre-broadcast aborts | `24`, `0.011` |
| 14 | `transaction_status` | `string` (enum) | Categorical | Actual on-chain: `receipt.status === 1` (`"success"`); Actual local: file/DB write result; Simulated: controlled `success` (`104`) / `failed` (`16`) experiments | Never null (`0%` missing) | `success`, `failed` |
| 15 | `failure_reason` | `string` | Text reason | Populated only when `transaction_status == "failed"` using real Solidity `require` strings and Express/Web3 error guards | Empty (`""`) on all `success` rows (`99/99` actual, `104/120` simulated) | `Document hash already exists`, `Document hash not stored`, `User denied transaction signature in MetaMask` |
| 16 | `execution_mode` | `string` (enum) | Categorical | Distinguishes public Sepolia blockchain interactions from local JSON/DB fallback execution | Never null (`0%` missing) | `on-chain`, `local` |
