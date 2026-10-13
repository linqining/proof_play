import React from 'react';
import { Link } from 'react-router-dom';
import styled from 'styled-components';
import useScrollToTopOnPageLoad from '../hooks/useScrollToTopOnPageLoad';
import { useContentContext } from '../context/content/contentContext';

/**
 * 404（design/client C5）：巨型灰数字 + 标题 + 五条快捷出口，
 * 浮在 neutral-50 冷色页面上的一张半透玻璃卡，无任何异品牌水印装饰。
 */

const Wrap = styled.main`
  min-height: 100dvh;
  background: var(--pp-neutral-50);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4rem 2rem;
  text-align: center;
  color: var(--pp-ink);
  font-family: var(--pp-font-body);
`;

/** 玻璃卡面：--pp-glass-strong + 18px 折射 + 1px 内高光边 + --pp-shadow-glass。 */
const Block = styled.div`
  max-width: 560px;
  width: 100%;
  padding: 2.75rem 2rem 3rem;
  background: var(--pp-glass-strong);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  border-radius: var(--pp-radius-lg);
  box-shadow: var(--pp-shadow-glass);
`;

const Big404 = styled.div`
  font-family: var(--pp-font-heading);
  font-variant-numeric: tabular-nums;
  font-size: clamp(96px, 20vw, 200px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.04em;
  color: var(--pp-border);
`;

const Title = styled.h2`
  font-family: var(--pp-font-heading);
  font-size: 1.4rem;
  font-weight: 700;
  color: var(--pp-ink);
  margin: 0.75rem 0 0.35rem;
`;

const Desc = styled.p`
  font-size: 0.9rem;
  color: var(--pp-ink-muted);
  margin: 0 0 1.75rem;
`;

const Exits = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5rem;
`;

/** 出口胶囊：白底细线 + 全圆角，悬停用主色蓝（绿色只留给「已验证」语义）。 */
const Exit = styled(Link)`
  padding: 0.45rem 0.9rem;
  border: 1px solid var(--pp-border-strong);
  border-radius: var(--pp-radius-full);
  background: var(--pp-surface);
  color: var(--pp-ink-soft);
  font-family: var(--pp-font-heading);
  font-size: 0.85rem;
  font-weight: 600;
  text-decoration: none;
  transition:
    background-color var(--pp-dur-fast) var(--pp-ease),
    border-color var(--pp-dur-fast) var(--pp-ease),
    color var(--pp-dur-fast) var(--pp-ease);

  &:hover {
    border-color: var(--pp-primary);
    background: var(--pp-primary-100);
    color: var(--pp-primary-700);
  }
`;

const ExitPrimary = styled(Exit)`
  border-color: var(--pp-primary);
  background: var(--pp-primary);
  color: #ffffff;

  &:hover {
    color: #ffffff;
    background: var(--pp-primary-700);
    border-color: var(--pp-primary-700);
  }
`;

const NotFoundPage: React.FC = () => {
  const { getLocalizedString } = useContentContext();
  useScrollToTopOnPageLoad();

  return (
    <Wrap>
      <Block>
        <Big404>404</Big404>
        <Title>{getLocalizedString('notfound-heading_txt')}</Title>
        <Desc>{getLocalizedString('notfound-content_txt')}</Desc>
        <Exits>
          <ExitPrimary as={Link} to="/">
            {getLocalizedString('homepage_nav-home')}
          </ExitPrimary>
          <Exit as={Link} to="/lobby">
            {getLocalizedString('navbar_lobby_btn')}
          </Exit>
          <Exit as={Link} to="/dashboard">
            {getLocalizedString('navbar-dashboard_btn')}
          </Exit>
          <Exit as={Link} to="/game-rules">
            {getLocalizedString('main_page-open_rules')}
          </Exit>
        </Exits>
      </Block>
    </Wrap>
  );
};

export default NotFoundPage;
