import { useState } from 'react';

type UseNavMenuReturn = [
  boolean,
  () => void,
  () => void,
];

const useNavMenu = (): UseNavMenuReturn => {
  const [showNavMenu, setShowNavMenu] = useState(false);

  // 抽屉遮罩为暗纱 + 轻微背景模糊（NavMenuWrapper 上的 blur(2px)）；
  // 这里只负责锁滚动与开合状态，不做样式。
  const openNavMenu = (): void => {
    document.body.style.overflow = 'hidden';
    setShowNavMenu(true);
  };

  const closeNavMenu = (): void => {
    document.body.style.overflow = 'initial';
    setShowNavMenu(false);
  };

  return [showNavMenu, openNavMenu, closeNavMenu];
};

export default useNavMenu;
