import React, { useContext } from 'react';
import Container from '../components/layout/Container';
import HeadingWithLogo from '../components/typography/HeadingWithLogo';
import Button from '../components/buttons/Button';
import { Link } from 'react-router-dom';
import Markdown from 'react-markdown';
import styled from 'styled-components';
import useScrollToTopOnPageLoad from '../hooks/useScrollToTopOnPageLoad';
import { useContentContext } from '../context/content/contentContext';

interface StaticPageProps {
  title: string;
  content: string;
}

/** 冷色页面底（neutral-50）：正文不再直接铺在白纸上；顶部按吸顶导航栏避让。 */
const Page = styled.div`
  min-height: 100dvh;
  background: var(--pp-neutral-50);
  color: var(--pp-ink);
  font-family: var(--pp-font-body);
  padding: calc(${({ theme }) => theme.other.navHeight} + 1.5rem) 1rem 2.5rem;
`;

/** 玻璃文档面板：半透白 + 18px 折射 + 内高光边 + 16px 主圆角。 */
const Sheet = styled.div`
  max-width: 860px;
  margin: 0 auto;
  background: var(--pp-glass-strong);
  backdrop-filter: blur(18px) saturate(1.15);
  -webkit-backdrop-filter: blur(18px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  border-radius: var(--pp-radius-lg);
  box-shadow: var(--pp-shadow-glass);

  p,
  li {
    color: var(--pp-ink-soft);
  }

  h1,
  h2,
  h3,
  h4 {
    font-family: var(--pp-font-heading);
    color: var(--pp-ink);
  }
`;

/** 回程按钮按玻璃胶囊处理（全圆角），语义仍是 secondary 描边态。 */
const BackButton = styled(Button)`
  border-radius: var(--pp-radius-full);
`;

const StaticPage: React.FC<StaticPageProps> = ({ title, content }) => {
  const { getLocalizedString } = useContentContext();
  useScrollToTopOnPageLoad();

  return (
    <Page>
      <Sheet>
        <Container
          display="block"
          padding="2rem 2rem 2.5rem 2rem"
          contentCenteredMobile
        >
          <HeadingWithLogo textCentered>{title}</HeadingWithLogo>
          <Markdown>{content}</Markdown>
        </Container>
      </Sheet>
      <Container
        display="flex"
        justifyContent="center"
        contentCenteredMobile
        margin="2rem auto"
      >
        <BackButton as={Link} to="/" secondary small>
          {getLocalizedString('static_page-back_btn_txt')}
        </BackButton>
      </Container>
    </Page>
  );
};

export default StaticPage;
