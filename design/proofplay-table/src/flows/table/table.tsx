// ProofPlay 牌桌原型 · App Shell
// 设计原型导航（屏幕选择器）：真实产品中牌桌为沉浸单页，此导航仅供评审跳屏
import { Routes, Route, Link, useLocation } from 'react-router-dom'
import { cn } from '@/lib/utils'
import {
  Screen1_Waiting,
  Screen2_Shuffling,
  Screen3_Betting,
  Screen4_Showdown,
  Screen5_HandComplete,
} from '../flow-1-game-loop/flow1-game-loop'
import {
  Screen1_SeatPick,
  Screen2_BuyinSheet,
  Screen3_WalletConfirm,
  Screen4_Seated,
} from '../flow-2-buyin/flow2-buyin'
import {
  Screen1_ProofBadge,
  Screen2_TimelineDrawer,
  Screen3_AllGreen,
} from '../flow-3-proof/flow3-proof'
import {
  Screen1_Lobby,
  Screen2_LobbyEmpty,
} from '../flow-4-lobby/flow4-lobby'
import {
  Screen1_Receipt,
  Screen2_ReceiptVerified,
} from '../flow-5-hand-receipt/flow5-hand-receipt'

const NAV: { group: string; items: { path: string; label: string }[] }[] = [
  {
    group: '① 对局主循环',
    items: [
      { path: '/loop/waiting', label: 'Waiting' },
      { path: '/loop/shuffling', label: 'Shuffling' },
      { path: '/loop/betting', label: 'Betting' },
      { path: '/loop/showdown', label: 'Showdown' },
      { path: '/loop/complete', label: 'Hand Complete' },
    ],
  },
  {
    group: '② 入座买入',
    items: [
      { path: '/buyin/seat', label: 'Seat Pick' },
      { path: '/buyin/sheet', label: 'Buyin Sheet' },
      { path: '/buyin/confirm', label: 'Wallet Confirm' },
      { path: '/buyin/seated', label: 'Seated' },
    ],
  },
  {
    group: '③ 证明核验',
    items: [
      { path: '/proof/badge', label: 'Badge' },
      { path: '/proof/drawer', label: 'Timeline Drawer' },
      { path: '/proof/all-green', label: 'All Green' },
    ],
  },
  {
    group: '④ 牌桌大厅',
    items: [
      { path: '/lobby/tables', label: 'Tables' },
      { path: '/lobby/empty', label: 'Empty Filter' },
    ],
  },
  {
    group: '⑤ 手牌回执',
    items: [
      { path: '/receipt/hand', label: 'Receipt' },
      { path: '/receipt/verified', label: 'Verified' },
    ],
  },
]

export function ProofPlayTableApp() {
  const { pathname } = useLocation()
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      {/* 原型评审导航（非产品 UI） */}
      <nav className="sticky top-0 z-50 flex items-center gap-3 border-b bg-background/80 px-4 py-1.5 backdrop-blur">
        <span className="font-heading text-xs font-bold">proofplay-table</span>
        <span className="text-[10px] text-muted-foreground">原型导航</span>
        <div className="flex items-center gap-1 overflow-x-auto">
          {NAV.map((g) => (
            <div key={g.group} className="flex items-center gap-1">
              <span className="px-1 text-[10px] text-muted-foreground/70">{g.group}</span>
              {g.items.map((it) => (
                <Link
                  key={it.path}
                  to={it.path}
                  className={cn(
                    'rounded px-2 py-0.5 text-[11px] transition-colors',
                    pathname === it.path
                      ? 'bg-primary font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted',
                  )}
                >
                  {it.label}
                </Link>
              ))}
              <span className="mx-1 h-3 w-px bg-border" />
            </div>
          ))}
        </div>
      </nav>

      <div className="flex-1">
        <Routes>
          <Route path="/" element={<Screen1_Waiting />} />
          {/* ① 对局主循环 */}
          <Route path="/loop/waiting" element={<Screen1_Waiting />} />
          <Route path="/loop/shuffling" element={<Screen2_Shuffling />} />
          <Route path="/loop/betting" element={<Screen3_Betting />} />
          <Route path="/loop/showdown" element={<Screen4_Showdown />} />
          <Route path="/loop/complete" element={<Screen5_HandComplete />} />
          {/* ② 入座买入 */}
          <Route path="/buyin/seat" element={<Screen1_SeatPick />} />
          <Route path="/buyin/sheet" element={<Screen2_BuyinSheet />} />
          <Route path="/buyin/confirm" element={<Screen3_WalletConfirm />} />
          <Route path="/buyin/seated" element={<Screen4_Seated />} />
          {/* ③ 证明核验 */}
          <Route path="/proof/badge" element={<Screen1_ProofBadge />} />
          <Route path="/proof/drawer" element={<Screen2_TimelineDrawer />} />
          <Route path="/proof/all-green" element={<Screen3_AllGreen />} />
          {/* ④ 牌桌大厅 */}
          <Route path="/lobby/tables" element={<Screen1_Lobby />} />
          <Route path="/lobby/empty" element={<Screen2_LobbyEmpty />} />
          {/* ⑤ 手牌回执 */}
          <Route path="/receipt/hand" element={<Screen1_Receipt />} />
          <Route path="/receipt/verified" element={<Screen2_ReceiptVerified />} />
        </Routes>
      </div>
    </div>
  )
}
