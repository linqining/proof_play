// 庄位立绘 · SVG 精工占位版
// [ASSET-SLOT] ImageGen 恢复或购入付费素材后，将本组件整体替换为
//   <img src="/images/dealer.png" className="pointer-events-none h-[170px] w-[140px] select-none" alt="" />
// 语义纪律：不用验证绿（仅已验证）/ 资金金（仅真钱）；装色 slate + 白衬衫 + 冰蓝点缀
// 构图：正脸、直视镜头、对称居中、半身（腰以下被皮轨遮挡，同 MTT 庄位）

export function DealerFigure({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 140 172"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="df-hair" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#DCC9A4" />
          <stop offset="1" stopColor="#B79C72" />
        </linearGradient>
        <linearGradient id="df-skin" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F7DCC8" />
          <stop offset="1" stopColor="#EEC5AA" />
        </linearGradient>
        <linearGradient id="df-blouse" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#DEE5EE" />
        </linearGradient>
        <linearGradient id="df-vest" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3B4C66" />
          <stop offset="1" stopColor="#1E293B" />
        </linearGradient>
        <radialGradient id="df-glow" cx="0.5" cy="0.42" r="0.62">
          <stop offset="0" stopColor="#BFDBFE" stopOpacity="0.55" />
          <stop offset="1" stopColor="#BFDBFE" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* 背后冰蓝光晕：与 aurora 背景衔接 */}
      <ellipse cx="70" cy="66" rx="66" ry="62" fill="url(#df-glow)" />

      {/* 头发（后层）+ 丸子头 */}
      <circle cx="70" cy="15" r="9.5" fill="url(#df-hair)" />
      <rect x="63" y="22" width="14" height="4" rx="2" fill="#334155" opacity="0.85" />
      <ellipse cx="70" cy="40" rx="25" ry="24" fill="url(#df-hair)" />

      {/* 耳 + 冰蓝耳钉 */}
      <circle cx="48.5" cy="46" r="4.2" fill="#EAC0A4" />
      <circle cx="91.5" cy="46" r="4.2" fill="#EAC0A4" />
      <circle cx="48.5" cy="52" r="1.7" fill="#93C5FD" />
      <circle cx="91.5" cy="52" r="1.7" fill="#93C5FD" />

      {/* 脸 */}
      <ellipse cx="70" cy="44" rx="20.5" ry="22.5" fill="url(#df-skin)" />

      {/* 刘海（前层，两侧垂落） */}
      <path
        d="M49.5 38 Q54 20 70 20 Q86 20 90.5 38 Q88 27 78 25.5 Q82 30 80 33 Q74 24 63 26 Q53 28 49.5 38 Z"
        fill="url(#df-hair)"
      />
      <path d="M49 38 Q46.5 46 48 54 Q51.5 46 51.5 39 Z" fill="url(#df-hair)" />
      <path d="M91 38 Q93.5 46 92 54 Q88.5 46 88.5 39 Z" fill="url(#df-hair)" />

      {/* 五官：闭目微笑的极简线条（半扁平，避免恐怖谷） */}
      <path d="M58 40.5 Q62.5 38.5 66.5 40.5" stroke="#A88B60" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M73.5 40.5 Q77.5 38.5 82 40.5" stroke="#A88B60" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M58.5 46.5 Q62.5 50 66.5 46.5" stroke="#334155" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M73.5 46.5 Q77.5 50 81.5 46.5" stroke="#334155" strokeWidth="1.7" strokeLinecap="round" />
      <ellipse cx="56.5" cy="52" rx="4" ry="2.4" fill="#EFA0A0" opacity="0.4" />
      <ellipse cx="83.5" cy="52" rx="4" ry="2.4" fill="#EFA0A0" opacity="0.4" />
      <path d="M64.5 56.5 Q70 61 75.5 56.5" stroke="#C2726B" strokeWidth="1.8" strokeLinecap="round" />

      {/* 颈 */}
      <rect x="63.5" y="62" width="13" height="14" rx="6" fill="#EAC0A4" />

      {/* 白衬衫身躯 */}
      <path d="M28 172 C28 116 44 92 70 88 C96 92 112 116 112 172 Z" fill="url(#df-blouse)" />
      {/* 立领 */}
      <path d="M62.5 88 L70 99 L56.5 95 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="0.8" />
      <path d="M77.5 88 L70 99 L83.5 95 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="0.8" />

      {/* 领结 */}
      <path d="M70 97 L57.5 90.5 L57.5 103.5 Z" fill="#0F172A" />
      <path d="M70 97 L82.5 90.5 L82.5 103.5 Z" fill="#0F172A" />
      <path d="M59.5 93.5 L64 96 M59.5 100.5 L64 98" stroke="#334155" strokeWidth="0.9" />
      <path d="M80.5 93.5 L76 96 M80.5 100.5 L76 98" stroke="#334155" strokeWidth="0.9" />
      <circle cx="70" cy="97" r="3.4" fill="#1E293B" stroke="#475569" strokeWidth="0.8" />

      {/* 藏青马甲（左右片，中央露衬衫 V 口） */}
      <path d="M30 172 C32 126 44 100 61 91 L69.5 106 L53 172 Z" fill="url(#df-vest)" />
      <path d="M110 172 C108 126 96 100 79 91 L70.5 106 L87 172 Z" fill="url(#df-vest)" />
      <path d="M61 91 L69.5 106 L64 108 L55.5 95 Z" fill="#475569" opacity="0.9" />
      <path d="M79 91 L70.5 106 L76 108 L84.5 95 Z" fill="#475569" opacity="0.9" />
      <circle cx="60.5" cy="132" r="1.7" fill="#94A3B8" />
      <circle cx="62.5" cy="145" r="1.7" fill="#94A3B8" />
      <circle cx="79.5" cy="132" r="1.7" fill="#94A3B8" />
      <circle cx="77.5" cy="145" r="1.7" fill="#94A3B8" />

      {/* DEALER 徽牌（左襟，白底 D 字母） */}
      <circle cx="52.5" cy="116" r="6" fill="#F8FAFC" stroke="#334155" strokeWidth="1" />
      <text x="52.5" y="119.2" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#0F172A" fontFamily="Sora, sans-serif">
        D
      </text>

      {/* 交叠的双手（袖口白 + 手背肤色；腕部以下将被皮轨遮住） */}
      <path d="M36 148 Q52 138 66 141 L66 150 Q50 149 38 156 Z" fill="url(#df-blouse)" />
      <path d="M104 148 Q88 138 74 141 L74 150 Q90 149 102 156 Z" fill="url(#df-blouse)" />
      <ellipse cx="62" cy="144.5" rx="11" ry="5.5" fill="url(#df-skin)" transform="rotate(-7 62 144.5)" />
      <ellipse cx="78" cy="146.5" rx="11" ry="5.5" fill="url(#df-skin)" transform="rotate(6 78 146.5)" />
      <path d="M55 143 h14 M71 145.5 h14" stroke="#DCAE90" strokeWidth="0.9" strokeLinecap="round" opacity="0.8" />
    </svg>
  )
}
