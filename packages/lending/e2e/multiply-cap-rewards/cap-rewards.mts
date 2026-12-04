import { readFileSync, writeFileSync } from 'node:fs'
import { getUserAvailableLendingRewards, MARKETS } from '../../src/index'

const WALLET = '0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db'
const caps = JSON.parse(readFileSync(process.argv[2], 'utf8')).filter((r: any) => r.wallet === WALLET)
const markets = Object.values(MARKETS) as any[]
const brief = (rs: any[]) => rs.map((r) => ({ market: r.market, asset: r.assetCoinType.split('::').pop(), reward: r.rewardCoinType.split('::').pop(), amount: r.userClaimableReward, address: r.address, emodeId: r.emodeId }))

const walletRewards = brief(await getUserAvailableLendingRewards(WALLET, { markets }))
console.log('SDK in this checkout, wallet query:', walletRewards.length, 'rows')
const covered = new Set(walletRewards.map((r) => r.address))
const perCap: any[] = []
for (const c of caps) {
  const rows = brief(await getUserAvailableLendingRewards(c.cap, { markets }))
  perCap.push({ key: c.key, cap: c.cap, inWalletQuery: covered.has(c.cap), rows })
  console.log(c.key, c.cap.slice(0, 14), 'rows=' + rows.length, 'inWalletQuery=' + covered.has(c.cap), rows.map((r) => r.market + ':' + r.asset + '->' + r.reward + '=' + r.amount).join(', '))
}
writeFileSync(process.argv[3], JSON.stringify({ wallet: WALLET, at: new Date().toISOString(), walletRewards, perCap }, null, 2))
