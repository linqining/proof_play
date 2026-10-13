import styled from 'styled-components';

/**
 * 下注滑杆底座：玻璃浅槽（方案 C）。旧的墨底实条（#14130f）在浅色玻璃行动栏里
 * 是一整块深色实底，与「大面积半透明 + 细边框」的玻璃语言冲突，故改为
 * slate-100 浅槽 + slate-200 细描边 + 全圆角；进度条本体在 BetSliderInput 里
 * （slate-300 轨道 + 冰蓝 #3B82F6 滑块）。焦点/触控尺寸不变。
 */
export const BetSliderWrapper = styled.div`
  gridColumn: 1 / 5;
  display: flex;
  justify-content: center;
  align-items: center;
  background: rgba(241, 245, 249, 0.9);
  border: 1px solid rgba(226, 232, 240, 0.95);
  border-radius: var(--pp-radius-full);
  padding: 0.5rem 1rem;
`;
