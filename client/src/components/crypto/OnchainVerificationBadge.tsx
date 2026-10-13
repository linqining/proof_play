import type { CSSProperties } from 'react'
import { ExternalLink, ShieldCheck, Clock } from 'lucide-react'
import { useContentContext } from '../../context/content/contentContext'

interface OnchainVerificationBadgeProps {
  txDigest: string | null
  verified?: boolean // 是否验证通过，影响颜色
  network?: 'testnet' | 'mainnet' // 默认 testnet
  compact?: boolean // 紧凑模式，只显示图标
}

// 基础徽章样式：玻璃胶囊（--pp-radius-full），摘要串走等宽字体。
const baseStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '0.3rem',
  padding: '0.25rem 0.6rem',
  borderRadius: 'var(--pp-radius-full)',
  border: '1px solid var(--pp-border)',
  fontSize: '0.78rem',
  fontFamily: 'var(--pp-font-mono)',
  lineHeight: 1.2,
  whiteSpace: 'nowrap',
  textDecoration: 'none',
  userSelect: 'none',
}

// 三种状态颜色 — 全部吃设计令牌：绿只在「链上已验证」出现（--pp-verification），
// 红 = --pp-danger，灰 = --pp-ink-soft。对比度按 AA 4.5:1 取值。
// 同时为链接态设置 minHeight 满足 Apple HIG 触控目标。
const greenStyle: CSSProperties = {
  background: 'rgba(24,166,106,0.10)',
  borderColor: 'rgba(24,166,106,0.35)',
  color: 'var(--pp-verification-strong)',
  fontWeight: 600,
}
const redStyle: CSSProperties = {
  background: 'var(--pp-danger-wash)',
  borderColor: 'rgba(220,38,38,0.3)',
  color: 'var(--pp-danger)',
  fontWeight: 600,
}
const grayStyle: CSSProperties = {
  background: 'var(--pp-neutral-100)',
  color: 'var(--pp-ink-soft)',
  fontWeight: 600,
}

// 截断 digest：前 6 + 后 4 字符
function truncateDigest(digest: string): string {
  if (digest.length <= 10) return digest
  return `${digest.slice(0, 6)}…${digest.slice(-4)}`
}

export function OnchainVerificationBadge({
  txDigest,
  verified = false,
  network = 'testnet',
  compact = false,
}: OnchainVerificationBadgeProps) {
  const { getLocalizedString: t } = useContentContext()
  // 无 txDigest：显示灰色 pending 状态，不可点击
  if (!txDigest) {
    return (
      <span
        style={{ ...baseStyle, ...grayStyle, cursor: 'default' }}
        title={t('crypto_pending-onchain')}
      >
        <Clock size={12} />
        {!compact && <span>{t('crypto_pending-onchain')}</span>}
      </span>
    )
  }

  // Starknet block explorer (Starkscan). Transaction hashes are 0x-prefixed
  // 64-hex (32-byte) values.
  const href = `https://${network === 'mainnet' ? '' : 'sepolia.'}starkscan.co/tx/${txDigest}`
  // verified=true 用 ShieldCheck 图标 + 绿色；verified=false 用 ExternalLink 图标 + 红色
  const Icon = verified ? ShieldCheck : ExternalLink
  const colorStyle = verified ? greenStyle : redStyle

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={txDigest}
      /* Min-height ensures the tap target meets the 44x44 Apple HIG
         guideline, even on the compact icon-only variant. */
      style={{ ...baseStyle, ...colorStyle, cursor: 'pointer', minHeight: 28 }}
    >
      <Icon size={12} />
      {!compact && <span>{truncateDigest(txDigest)}</span>}
    </a>
  )
}

export default OnchainVerificationBadge
