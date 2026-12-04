---
'@naviprotocol/astros-bridge-sdk': minor
---

Add native Circle CCTP v2 USDC transfers between Ethereum, Arbitrum, Base, Polygon, Avalanche, Solana and Sui. Quote requests now declare `cctp=1` in `BRIDGE_QUOTE_CAPABILITIES`, so the bridge API may return a `provider: 'CCTP'` route; `getQuote` accepts an optional `cctpMode` (`'fast' | 'standard'`) and `toAddress`. `swap` executes CCTP routes by burning on the source chain (EVM `depositForBurnWithHook`, Solana `deposit_for_burn(_with_hook)`, Sui `deposit_for_burn` + stablecoin handler) after checking the quote (recipient, domains, amount/fee, freshness), then reports the burn to the bridge API with retries. Transfers into Sui are claimed by the bridge; `claim(txHash)` asks it to retry. New error codes: `CCTP_INVALID_QUOTE`, `CCTP_INSUFFICIENT_SOL`, `CCTP_BURN_UNCONFIRMED` (the burn was sent but not confirmed; the hash is in `txHash`). Mayan routes are unchanged.
