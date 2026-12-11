/**
 * Astros Aggregator Library - Main Entry Point
 *
 * This library provides DEX aggregation functionality for the Sui blockchain.
 * It aggregates liquidity from multiple decentralized exchanges to find the best
 * swap rates and execute trades efficiently.
 *
 * @module AstrosAggregator
 */

// Export quote retrieval functionality
export * from './getQuote'

// Export configuration management
export * from './config'

// Export service endpoint configuration
export * from './services'

// Export swap transaction building utilities
export * from './swapPTB'

// Export utility functions
export * from './utils'

// Contract addresses delivered with the route
export {
  setRouteContractLookup,
  originLookupFromGrpcClient,
  type OriginLookup,
  type PackageLineage,
  type PackageServiceClient,
  type RouteContracts
} from './routeContracts'
