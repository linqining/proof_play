import React, { useState } from 'react';

/**
 * 庄位立绘 —— 素材版（arch plate）+ inline SVG 精工占位版兜底。
 *
 * /images/dealer-plate.png 是从生成图裁出来的「拱形牌位」：
 *   底部 3.8% 整条裁掉（生成标记落在这一带），再按 120/146 的挂载比例居中裁宽，
 *   最后烘焙 alpha —— 顶部半圆拱 + 侧缘 5px 羽化 + 下沿 20% 渐隐，
 *   所以它落在冰蓝绒面上是"溶进台面"而不是一张方片贴图。
 *   尺寸 240×292 = 挂载位 120×146 的 2x，PokerTable 的 DealerMount 统一给宽高。
 * 语义纪律照旧：不用验证绿（绿仅表「已验证」）/ 资金金（金仅表真钱），
 * 装色走 slate + 白衬衫 + 冰蓝点缀；构图正脸、直视镜头、对称居中、半身。
 *
 * 素材缺失或加载失败（离线、构建裁掉 public 等）时回落到下面的 SVG，
 * 牌桌壳不需要改动。
 */
const DEALER_ASSET = '/images/dealer-plate.png';

export const DealerFigure: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className,
  style,
}) => {
  const [failed, setFailed] = useState(false);
  if (failed) return <DealerFigurePlaceholder className={className} style={style} />;
  return (
    <img
      src={DEALER_ASSET}
      alt=""
      className={className}
      style={{ display: 'block', ...style }}
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
};

const DealerFigurePlaceholder: React.FC<{
  className?: string;
  style?: React.CSSProperties;
}> = ({ className, style }) => (
  <svg
    viewBox="0 0 140 172"
    className={className}
    style={style}
    width="140"
    height="172"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient id="pp-df-hair" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#DCC9A4" />
        <stop offset="1" stopColor="#B79C72" />
      </linearGradient>
      <linearGradient id="pp-df-skin" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#F7DCC8" />
        <stop offset="1" stopColor="#EEC5AA" />
      </linearGradient>
      <linearGradient id="pp-df-blouse" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="1" stopColor="#DEE5EE" />
      </linearGradient>
      <linearGradient id="pp-df-vest" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3B4C66" />
        <stop offset="1" stopColor="#1E293B" />
      </linearGradient>
      <radialGradient id="pp-df-glow" cx="0.5" cy="0.42" r="0.62">
        <stop offset="0" stopColor="#BFDBFE" stopOpacity="0.55" />
        <stop offset="1" stopColor="#BFDBFE" stopOpacity="0" />
      </radialGradient>
    </defs>

    {/* 背后冰蓝光晕：与 aurora 背景衔接（不是品牌发光，只是环境光） */}
    <ellipse cx="70" cy="66" rx="66" ry="62" fill="url(#pp-df-glow)" />

    {/* 丸子头 + 发带 */}
    <circle cx="70" cy="11" r="10" fill="url(#pp-df-hair)" />

    {/* 头发（后层） */}
    <ellipse cx="70" cy="40" rx="25" ry="24" fill="url(#pp-df-hair)" />
    <path d="M61 19 Q70 25 79 19 L79.5 24 Q70 30 60.5 24 Z" fill="#334155" opacity="0.9" />

    {/* 耳 + 冰蓝耳钉 */}
    <circle cx="48.5" cy="46" r="4.2" fill="#EAC0A4" />
    <circle cx="91.5" cy="46" r="4.2" fill="#EAC0A4" />
    <circle cx="48.5" cy="52" r="1.7" fill="#93C5FD" />
    <circle cx="91.5" cy="52" r="1.7" fill="#93C5FD" />

    {/* 颈 */}
    <rect x="63.5" y="60" width="13" height="24" rx="6" fill="#EAC0A4" />

    {/* 脸 */}
    <ellipse cx="70" cy="44" rx="20.5" ry="22.5" fill="url(#pp-df-skin)" />

    {/* 刘海 + 两侧垂发 */}
    <path
      d="M48.5 41 Q50 18 70 17 Q90 18 91.5 41 Q89 25 70 24 Q51 25 48.5 41 Z"
      fill="url(#pp-df-hair)"
    />
    <path d="M49 40 Q45.5 48 47.5 57 Q52 48 51.8 40.5 Z" fill="url(#pp-df-hair)" />
    <path d="M91 40 Q94.5 48 92.5 57 Q88 48 88.2 40.5 Z" fill="url(#pp-df-hair)" />

    {/* 五官：闭目微笑极简线条（半扁平，避免恐怖谷） */}
    <path d="M58 40.5 Q62.5 38.5 66.5 40.5" stroke="#A88B60" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M73.5 40.5 Q77.5 38.5 82 40.5" stroke="#A88B60" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M58.5 46.5 Q62.5 50 66.5 46.5" stroke="#334155" strokeWidth="1.7" strokeLinecap="round" />
    <path d="M73.5 46.5 Q77.5 50 81.5 46.5" stroke="#334155" strokeWidth="1.7" strokeLinecap="round" />
    <ellipse cx="56.5" cy="52" rx="4" ry="2.4" fill="#EFA0A0" opacity="0.4" />
    <ellipse cx="83.5" cy="52" rx="4" ry="2.4" fill="#EFA0A0" opacity="0.4" />
    <path d="M64.5 56.5 Q70 61 75.5 56.5" stroke="#C2726B" strokeWidth="1.8" strokeLinecap="round" />

    {/* 白衬衫身躯 + 立领 */}
    <path d="M28 172 C28 112 44 86 70 82 C96 86 112 112 112 172 Z" fill="url(#pp-df-blouse)" />
    <path d="M62.5 82 L70 93 L56 89 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="0.8" />
    <path d="M77.5 82 L70 93 L84 89 Z" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="0.8" />

    {/* 领结 */}
    <path d="M70 91 L58.5 85.5 L58.5 96.5 Z" fill="#0F172A" />
    <path d="M70 91 L81.5 85.5 L81.5 96.5 Z" fill="#0F172A" />
    <path d="M60.5 88 L64.5 90 M60.5 94 L64.5 92" stroke="#334155" strokeWidth="0.9" />
    <path d="M79.5 88 L75.5 90 M79.5 94 L75.5 92" stroke="#334155" strokeWidth="0.9" />
    <circle cx="70" cy="91" r="3.2" fill="#1E293B" stroke="#475569" strokeWidth="0.8" />

    {/* 藏青马甲 + 青果领 + 扣 */}
    <path d="M30 172 C32 122 44 95 61 86 L68 99 L60 172 Z" fill="url(#pp-df-vest)" />
    <path d="M110 172 C108 122 96 95 79 86 L72 99 L80 172 Z" fill="url(#pp-df-vest)" />
    <path d="M61 86 L68 99 L65 101.5 L56.5 88.5 Z" fill="#4B5B76" />
    <path d="M79 86 L72 99 L75 101.5 L83.5 88.5 Z" fill="#4B5B76" />
    <circle cx="63" cy="123" r="1.5" fill="#94A3B8" />
    <circle cx="62" cy="137" r="1.5" fill="#94A3B8" />
    <circle cx="77" cy="123" r="1.5" fill="#94A3B8" />
    <circle cx="78" cy="137" r="1.5" fill="#94A3B8" />

    {/* DEALER 徽牌（左襟，白底 D 字母） */}
    <circle cx="52" cy="108" r="5" fill="#F8FAFC" stroke="#334155" strokeWidth="0.9" />
    <text
      x="52"
      y="110.8"
      textAnchor="middle"
      fontSize="7.5"
      fontWeight="700"
      fill="#0F172A"
      fontFamily="Sora, sans-serif"
    >
      D
    </text>

    {/* 交叠的双臂 + 双手（腕部以下被皮轨遮住） */}
    <path
      d="M36 144 Q52 135 65 138 L65 146 Q50 145 38 152 Z"
      fill="url(#pp-df-blouse)"
      stroke="#C7D2E0"
      strokeWidth="0.9"
    />
    <path
      d="M104 144 Q88 135 75 138 L75 146 Q90 145 102 152 Z"
      fill="url(#pp-df-blouse)"
      stroke="#C7D2E0"
      strokeWidth="0.9"
    />
    <ellipse cx="64" cy="137" rx="10.5" ry="5" fill="url(#pp-df-skin)" transform="rotate(-8 64 137)" />
    <ellipse cx="76" cy="139" rx="10.5" ry="5" fill="url(#pp-df-skin)" transform="rotate(7 76 139)" />
    <path d="M70 137.5 h7 M69.5 140 h7" stroke="#DCAE90" strokeWidth="0.9" strokeLinecap="round" opacity="0.85" />
  </svg>
);

export default DealerFigure;
