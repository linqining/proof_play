import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Dashboard from '../../pages/Dashboard';
import SecretPokerHomePage from '../../pages/SecretPokerHomePage';
import Play from '../../pages/Play';
import ProtectedRoute from './ProtectedRoute';
import StaticPage from '../../pages/StaticPage';
import NotFoundPage from '../../pages/NotFoundPage';
import contentContext from '../../context/content/contentContext';
import SecretPokerLobby from '../../pages/SecretPokerLobby';
import GameRules from '../../pages/GameRules';
import Privacy from '../../pages/Privacy';

const RoutesComponent: React.FC = () => {
  const { staticPages } = useContext(contentContext)!;
  // CMS 里若有 privacy 这条静态页，就以它为准；没有才用仓内这份兜底
  // （#82：CookieBanner 的「了解隐私」按钮一直指 /privacy，而本仓没有
  //  Contentful 凭据 → 静态页路由一条都不注册 → 那个按钮必然进 404）。
  const cmsHasPrivacy = (staticPages ?? []).some((page) => page.slug === 'privacy');

  return (
    <Routes>
      <Route path="/" element={<SecretPokerHomePage />} />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <Dashboard />
          </ProtectedRoute>
        }
      />
      {!cmsHasPrivacy && (
        <Route
          path="/privacy"
          element={
            /* 公开路由： Cookie 横幅在未登录的首访就会出现，
               把它指向一个要求登录的页面等于换个死法。 */
            <Privacy />
          }
        />
      )}
      {staticPages &&
        staticPages.map((page) => (
          <Route
            key={page.slug}
            path={`/${page.slug}`}
            element={<StaticPage title={page.title} content={page.content} />}
          />
        ))}
      <Route
        path="/play"
        element={
          <ProtectedRoute>
            <Play />
          </ProtectedRoute>
        }
      />
      <Route path="/lobby" element={<SecretPokerLobby />} />
      {/* 规则与公平性页：大厅的「Rules」卡片与 404 页出口都指这里，
          以前这条路由根本不存在（点进去 = 404，而 404 的出口又是这条死链）。
          公开路由——读规则不该被要求先登录。 */}
      <Route path="/game-rules" element={<GameRules />} />
      {/* 旧的 /game/:gameId 独立牌桌页是改版前的死页（站内已无任何入口，
          实盘牌桌统一走 /play）。保留 URL 只为重定向，不再渲染旧设计。 */}
      <Route path="/game/:gameId" element={<Navigate to="/lobby" replace />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
};

import { useContext } from 'react';

export default RoutesComponent;