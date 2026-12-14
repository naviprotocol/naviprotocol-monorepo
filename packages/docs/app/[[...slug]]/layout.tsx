import { DocsLayout } from 'fumadocs-ui/layouts/docs'
import { baseOptions } from '@/app/layout.config'
import { source } from '@/lib/source'
import Image from 'next/image'

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <DocsLayout
      {...baseOptions}
      tree={source.pageTree}
      sidebar={{
        tabs: [
          {
            title: 'Lending',
            description: 'NAVI Lending SDK',
            url: '/lending',
            icon: <Image src="/assets/logo.png" alt="Lending" width={24} height={24} />
          },
          {
            title: 'Vault',
            description: 'NAVI Vault SDK',
            url: '/vault',
            icon: <Image src="/assets/logo.png" alt="Vault" width={24} height={24} />
          },
          {
            title: 'Astros Aggregator',
            description: 'Swap coins on Sui',
            url: '/swap',
            icon: <Image src="/assets/astros.png" alt="Lending" width={24} height={24} />
          },
          {
            title: 'Astros Bridge',
            description: 'Swap coins cross chain',
            url: '/bridge',
            icon: <Image src="/assets/astros.png" alt="Lending" width={24} height={24} />
          },
          {
            title: 'Astros DCA',
            description: 'Dollar-cost averaging orders on Sui',
            url: '/dca',
            icon: <Image src="/assets/astros.png" alt="Astros DCA" width={24} height={24} />
          },
          {
            title: 'Wallet Client',
            description: 'Wallet client SDK',
            url: '/wallet-client',
            icon: <Image src="/assets/logo.png" alt="Lending" width={24} height={24} />
          },
          {
            title: 'Sui SDK v2 Migration',
            description: 'Upgrade to Sui SDK v2 (Transaction, gRPC/GraphQL clients)',
            url: '/sui-sdk-v2-migration',
            icon: <Image src="/assets/logo.png" alt="Sui SDK v2 Migration" width={24} height={24} />
          },
          {
            title: 'NAVI SDK Migration',
            description: 'migration from navi-sdk package',
            url: '/navi-sdk-migration/lending',
            urls: new Set([
              '/navi-sdk-migration/lending',
              '/navi-sdk-migration/account-manager',
              '/navi-sdk-migration/swap',
              '/navi-sdk-migration/bridge'
            ]),
            icon: <Image src="/assets/logo.png" alt="Lending" width={24} height={24} />
          }
        ]
      }}
    >
      {children}
    </DocsLayout>
  )
}
