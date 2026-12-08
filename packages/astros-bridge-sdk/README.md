# @naviprotocol/astros-bridge-sdk

[![npm version](https://badge.fury.io/js/%40naviprotocol%2Fastros-bridge-sdk.svg)](https://badge.fury.io/js/%40naviprotocol%2Fastros-bridge-sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

NAVI Astros Bridge SDK is a cross-chain bridge SDK designed for the Sui blockchain. It supports token transfers between different blockchain networks, currently mainly supporting cross-chain operations through bridge providers like Mayan.

## Documentation

For SDK documentation visit http://sdk.naviprotocol.io/bridge

## Features

- 🌉 **Cross-chain Bridging**: Supports token transfers between multiple blockchain networks
- 🔄 **Multi-chain Support**: Supports mainstream blockchains like Sui, Ethereum, Solana
- 💰 **Optimal Paths**: Automatically finds the best cross-chain paths
- 📊 **Real-time Quotes**: Provides real-time cross-chain swap quotes
- 📱 **Easy Integration**: Clean API design, easy to integrate into various applications

## Supported Blockchains

- Sui
- Solana
- Ethereum
- Polygon
- Avalanche
- Arbitrum
- More chains support coming soon...

## Circle CCTP v2

USDC transfers between Ethereum, Arbitrum, Base, Polygon, Avalanche, Solana and Sui can be routed through Circle CCTP v2 (`route.provider === 'CCTP'`). `getQuote` and `swap` handle these routes like any other; pass the recipient as `toAddress` (required for CCTP routes) and `cctpMode: 'fast' | 'standard'` to choose the transfer speed.

- CCTP routes are only returned to clients that declare `cctp=1`. The SDK sends it automatically (`BRIDGE_QUOTE_CAPABILITIES`); if you call `/bridge-swap/find_routes` yourself, add `cctp=1` to the query or you will only get Mayan routes.
- Burning from Solana creates an event account whose rent (about 0.003–0.004 SOL) is paid by the sender; the SDK checks the SOL balance first and throws `CCTP_INSUFFICIENT_SOL` when it is too low.
- Transfers into Sui are claimed by the bridge service. If one stays pending, `claim(txHash)` asks the service to retry.

## Installation

```npm
npm install @naviprotocol/astros-bridge-sdk
```


## Support

- Issues: [GitHub Issues](https://github.com/naviprotocol/naviprotocol-monorepo/issues)
