/**
 * 座位环布几何：把「这张桌有几个座」变成舞台坐标。
 *
 * 基准环取自设计稿
 * design/proofplay-table/src/flows/flow-1-game-loop/flow1-game-loop.tsx 的
 * `SEAT_OFFSETS`（9 座沿台缘环布：底 3 / 右 2 / 顶 2 / 左 2）：
 *   1 底中（主视角）· 2 底右 · 3 右下 · 4 右上 · 5 顶右 · 6 顶左 ·
 *   7 左上 · 8 左下 · 9 底左
 * 移植到 PlayLedger 的坐标系——锚点是毡面舞台（FeltBody）的百分比，
 * TableStage 设计分辨率 1600×900，1% x = 16px：
 *   台心 (50, 46)，长半轴 rx 43、短半轴 ry 38（百分比）。
 * 换算：设计稿偏移 (dx, dy) 归一化到 ±1（dx/412、dy/198）后乘半径。
 *
 * 座数不再写死：`tableSeatCount(table.maxPlayers)` 决定环上有几个点，
 * 9 座直接用基准环原值，其余座数按同一台心/半径等分椭圆排布
 * （5 座的结果与旧布局逐点相差 <3%，观感不变；座数 >9 时新座位依旧可达）。
 */

/** 服务端不下发 maxPlayers 时的兜底（与 texas 侧 MAX_PLAYERS_PER_TABLE 当前值一致）。 */
export const DEFAULT_MAX_PLAYERS = 9;
/** 设计基准环覆盖到 9 人桌；环生成器对更多座也保持每个座位可点。 */
export const MIN_TABLE_SEATS = 2;
export const MAX_TABLE_SEATS = 12;

export interface SeatPoint {
  x: number;
  y: number;
}

/** 毡面台心（下注纸签的收敛点）。 */
export const FELT_CENTER: SeatPoint = { x: 50, y: 46 };

const RX = 43;
const RY = 38;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** 设计稿 9 座基准环（SEAT_OFFSETS 逐点移植）。 */
const RING_9: SeatPoint[] = [
  { x: 50.0, y: 84.0 }, // 1 底中 · 主视角位
  { x: 74.0, y: 84.0 }, // 2 底右
  { x: 93.0, y: 71.3 }, // 3 右下
  { x: 93.0, y: 28.3 }, // 4 右上
  { x: 74.0, y: 12.2 }, // 5 顶右
  { x: 26.0, y: 12.2 }, // 6 顶左
  { x: 7.0, y: 28.3 }, // 7 左上
  { x: 7.0, y: 71.3 }, // 8 左下
  { x: 26.0, y: 84.0 }, // 9 底左
];

/** 等分环：座 1 落在底中，其后沿台缘经过右侧→顶部→左侧回到右下（与基准环同序）。 */
function ellipseRing(seats: number): SeatPoint[] {
  const points: SeatPoint[] = [];
  for (let k = 0; k < seats; k++) {
    // 屏幕角（y 轴向下）：90° = 正下方；递减 = 向右侧上行
    const phi = ((90 - (k * 360) / seats) * Math.PI) / 180;
    points.push({
      x: round1(FELT_CENTER.x + RX * Math.cos(phi)),
      y: round1(FELT_CENTER.y + RY * Math.sin(phi)),
    });
  }
  return points;
}

/** 这张桌应该排几个座位（服务端 maxPlayers 优先，异常值回退 9）。 */
export function tableSeatCount(maxPlayers?: number | null): number {
  const raw = Number(maxPlayers);
  if (!Number.isFinite(raw) || raw < MIN_TABLE_SEATS) return DEFAULT_MAX_PLAYERS;
  return Math.min(MAX_TABLE_SEATS, Math.floor(raw));
}

/**
 * 座位号（服务端 1 起）→ 毡面百分比坐标。
 * 返回值只包含 1..seats，调用方据此渲染座位，不再自行写死座数。
 */
export function seatRingPositions(maxPlayers?: number | null): Record<number, SeatPoint> {
  const seats = tableSeatCount(maxPlayers);
  const ring = seats === RING_9.length ? RING_9 : ellipseRing(seats);
  const positions: Record<number, SeatPoint> = {};
  ring.forEach((p, i) => {
    positions[i + 1] = p;
  });
  return positions;
}

/** 环上的座位号列表（升序），渲染循环直接用它。 */
export function seatRingIds(maxPlayers?: number | null): number[] {
  return Object.keys(seatRingPositions(maxPlayers))
    .map(Number)
    .sort((a, b) => a - b);
}

/**
 * 下注纸签位：座位→台心连线的 `toward` 处（0 = 贴着座位，1 = 台心）。
 * 与旧布局同式（toward 0.45），座数变化时自动跟随。
 */
export function betRingPositions(
  seats: Record<number, SeatPoint>,
  /** 0.45 时底排/顶排的筹码会落在台心堆栈（彩池卡 y≈327–418）里，
      1280×720 实机走查发现筹码直接压在拆解行文字上；收到 0.22 后
      筹码停在座位与台心之间的空档。 */
  toward = 0.22,
): Record<number, SeatPoint> {
  const bets: Record<number, SeatPoint> = {};
  Object.entries(seats).forEach(([id, p]) => {
    bets[Number(id)] = {
      x: round1(p.x + toward * (FELT_CENTER.x - p.x)),
      y: round1(p.y + toward * (FELT_CENTER.y - p.y)),
    };
  });
  return bets;
}
