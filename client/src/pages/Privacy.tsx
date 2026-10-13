import { Link } from 'react-router-dom';
import styled from 'styled-components';
import { ArrowLeft, CheckCircle2, Clock, FileText, Globe, Lock } from 'lucide-react';
import { useContentContext } from '../context/content/contentContext';

/**
 * 数据与隐私页（/privacy）· 方案 C「玻璃实验室」
 * ------------------------------------------------------------------
 * 存在理由：CookieBanner 的次要按钮一直是 `<Link to="/privacy">`，而路由表里
 * 从来没有这条路由 —— 静态页只来自 Contentful，本仓没有任何 Contentful 凭据
 * （`clientConfig.ts` 读 `VITE_CONTENTFUL_SPACE_ID`/`_ACCESS_TOKEN`，
 * `.env.development.local` 没有、`.env.example` 留空），于是 `staticPages`
 * 恒为 null、静态页路由一条都不会注册。实机证据：浏览器打开 `/privacy`
 * 落进 `*` → 404 页。首次访问的每个页面都会看到这个按钮，等于把一个
 * 承诺「了解详情」的入口关在死链里（与 #71 同一类缺陷）。
 *
 * 内容纪律：**只写代码里查得到的事实**，不抄模板条款。下面每一条都能指回实现：
 *   会话字段 ← `texas/src/models.rs`（`User { id, name, address, created,
 *     locked_chips }`，`Database` 是 `Arc<RwLock<HashMap>>` 纯内存，注释即
 *     「不落盘」；筹码权威在链上 note 余额）
 *   浏览器侧 ← `helpers/getToken.ts`、`hooks/useAuth.ts`、`main.tsx` 与
 *     `context/localization/LocaProvider.tsx`（`lang`）、`starknet/*` 里的
 *     会话密钥与底牌标记
 *   Cookie ← `layouts/_MainLayout.tsx` + `hooks/useCookie.ts`（名字
 *     `cookies-accepted`、值 `1`、365 天、`path=/`，只在点同意时写；实机
 *     `document.cookie` 里另能看到服务商的 `privy-session`/`privy-token`，
 *     所以本页不写"未经同意不写任何 cookie"这种话 —— 那条不成立）
 *   第三方 ← `hooks/useContentful.ts`（Contentful）、Privy（`starknet/privyMonad.ts`）、
 *     RPC 提供商（`starknet/monadWallet.ts`）、GA（`clientConfig.ts` 的
 *     `VITE_GOOGLE_ANALYTICS_TRACKING_ID`，未配置即不加载）
 *   链上公开且不可撤销 ← Monad 公共链的存款/出金交易与批次结算根
 *     （`contracts/monad` 的 `settledRoots`/`batchFactOf` 是公开可读映射）
 * 没有核验过的信息（联系邮箱、注册地址、数据控制者法定名称）一律不写，
 * 并在页尾以 note 明说"由部署方在上线时补充"—— 宁缺不编，与大厅同一纪律。
 */

const Page = styled.div`
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: calc(${({ theme }) => theme.other.navHeight} + 1rem) 1.5rem 2.5rem;
  background: var(--pp-neutral-50);
  color: var(--pp-ink);
  font-family: var(--pp-font-body);

  @media screen and (max-width: 468px) {
    padding: calc(${({ theme }) => theme.other.navHeight} + 0.5rem) 1rem 2rem;
  }
`;

const Inner = styled.div`
  width: 100%;
  max-width: 900px;
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
`;

const Masthead = styled.header`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.9rem 1rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass);
  backdrop-filter: blur(16px) saturate(1.15);
  -webkit-backdrop-filter: blur(16px) saturate(1.15);
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const Title = styled.h1`
  margin: 0;
  font-family: var(--pp-font-heading);
  font-size: 1.15rem;
  letter-spacing: 0.01em;
  color: var(--pp-ink);
`;

const Sub = styled.p`
  margin: 0.35rem 0 0;
  font-size: 0.82rem;
  line-height: 1.5;
  color: var(--pp-ink-soft);
  max-width: 52ch;
`;

const Back = styled(Link)`
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.4rem 0.75rem;
  border-radius: var(--pp-radius-full);
  border: 1px solid var(--pp-glass-border);
  background: transparent;
  color: var(--pp-ink-soft);
  font-size: 0.78rem;
  text-decoration: none;
  white-space: nowrap;

  &:hover {
    color: var(--pp-primary-700);
    border-color: var(--pp-primary-300);
  }
`;

const Card = styled.section`
  padding: 0.9rem 1rem 1rem;
  border-radius: var(--pp-radius-lg);
  background: var(--pp-glass-strong, rgba(255, 255, 255, 0.88));
  border: 1px solid var(--pp-glass-border);
  box-shadow: var(--pp-shadow-glass);
`;

const CardTitle = styled.h2`
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0 0 0.7rem;
  font-family: var(--pp-font-heading);
  font-size: 0.72rem;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--pp-ink-faint);
`;

const Lead = styled.p`
  margin: 0 0 0.7rem;
  font-size: 0.86rem;
  line-height: 1.6;
  color: var(--pp-ink);
`;

const Bullets = styled.ul`
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
`;

const Bullet = styled.li`
  display: grid;
  grid-template-columns: 1rem 1fr;
  gap: 0.55rem;
  align-items: start;
  font-size: 0.86rem;
  line-height: 1.55;

  /* 图标是结构记号，用主色蓝；验证绿只留给「已验证」语义 */
  svg {
    margin-top: 0.15rem;
    color: var(--pp-primary-500);
  }
`;

const Fields = styled.dl`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.55rem 0.9rem;
  margin: 0 0 0.7rem;
`;

const Field = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.15rem;

  dt {
    font-size: 0.68rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--pp-ink-faint);
  }

  dd {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.5;
    color: var(--pp-ink);
  }
`;

const Note = styled.p`
  margin: 0.7rem 0 0;
  font-size: 0.72rem;
  line-height: 1.5;
  color: var(--pp-ink-faint);
`;

// locale key 清单（三语各一份；缺 key 由 ContentProvider 回落英文，
// 界面会印出键名 —— Privacy.keys.test.ts 就是把这件事当红测试钉住）
const SECTIONS = [
  { key: 'session', icon: Lock, bullets: ['priv_session_b1', 'priv_session_b2', 'priv_session_b3'] },
  { key: 'browser', icon: FileText, bullets: ['priv_browser_b1', 'priv_browser_b2', 'priv_browser_b3'] },
  { key: 'third', icon: Globe, bullets: ['priv_third_b1', 'priv_third_b2', 'priv_third_b3'] },
  { key: 'chain', icon: CheckCircle2, bullets: ['priv_chain_b1', 'priv_chain_b2', 'priv_chain_b3'] },
  { key: 'delete', icon: Clock, bullets: ['priv_delete_b1', 'priv_delete_b2', 'priv_delete_b3'] },
] as const;

/** 页面用到的全部 key（标题/正文/字段名/note），给覆盖测试当清单来源。 */
export const PRIVACY_KEYS: string[] = [
  'priv_heading',
  'priv_sub',
  'priv_back',
  'priv_session_title',
  'priv_session_lead',
  'priv_f_id',
  'priv_f_id_v',
  'priv_f_name',
  'priv_f_name_v',
  'priv_f_created',
  'priv_f_created_v',
  'priv_f_locked',
  'priv_f_locked_v',
  'priv_session_note',
  'priv_browser_title',
  'priv_browser_lead',
  'priv_cookie_title',
  'priv_cookie_lead',
  'priv_third_title',
  'priv_third_lead',
  'priv_chain_title',
  'priv_chain_lead',
  'priv_delete_title',
  'priv_delete_lead',
  'priv_note',
  ...SECTIONS.flatMap((s) => [...s.bullets]),
];

export default function Privacy() {
  const { getLocalizedString: t } = useContentContext();

  return (
    <Page>
      <Inner>
        <Masthead>
          <div>
            <Title className="pp-font-heading">{t('priv_heading')}</Title>
            <Sub>{t('priv_sub')}</Sub>
          </div>
          <Back to="/">
            <ArrowLeft size={14} />
            {t('priv_back')}
          </Back>
        </Masthead>

        <Card>
          <CardTitle>
            <Lock size={14} />
            {t('priv_session_title')}
          </CardTitle>
          <Lead>{t('priv_session_lead')}</Lead>
          <Fields>
            <Field>
              <dt>{t('priv_f_id')}</dt>
              <dd>{t('priv_f_id_v')}</dd>
            </Field>
            <Field>
              <dt>{t('priv_f_name')}</dt>
              <dd>{t('priv_f_name_v')}</dd>
            </Field>
            <Field>
              <dt>{t('priv_f_created')}</dt>
              <dd>{t('priv_f_created_v')}</dd>
            </Field>
            <Field>
              <dt>{t('priv_f_locked')}</dt>
              <dd>{t('priv_f_locked_v')}</dd>
            </Field>
          </Fields>
          <Bullets>
            {SECTIONS[0].bullets.map((k) => (
              <Bullet key={k}>
                <CheckCircle2 size={14} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
          <Note>{t('priv_session_note')}</Note>
        </Card>

        <Card>
          <CardTitle>
            <FileText size={14} />
            {t('priv_browser_title')}
          </CardTitle>
          <Lead>{t('priv_browser_lead')}</Lead>
          <Bullets>
            {SECTIONS[1].bullets.map((k) => (
              <Bullet key={k}>
                <CheckCircle2 size={14} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
          <CardTitle style={{ marginTop: '1rem' }}>
            <FileText size={14} />
            {t('priv_cookie_title')}
          </CardTitle>
          <Lead style={{ marginBottom: 0 }}>{t('priv_cookie_lead')}</Lead>
        </Card>

        <Card>
          <CardTitle>
            <Globe size={14} />
            {t('priv_third_title')}
          </CardTitle>
          <Lead>{t('priv_third_lead')}</Lead>
          <Bullets>
            {SECTIONS[2].bullets.map((k) => (
              <Bullet key={k}>
                <CheckCircle2 size={14} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
        </Card>

        <Card>
          <CardTitle>
            <CheckCircle2 size={14} />
            {t('priv_chain_title')}
          </CardTitle>
          <Lead>{t('priv_chain_lead')}</Lead>
          <Bullets>
            {SECTIONS[3].bullets.map((k) => (
              <Bullet key={k}>
                <CheckCircle2 size={14} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
        </Card>

        <Card>
          <CardTitle>
            <Clock size={14} />
            {t('priv_delete_title')}
          </CardTitle>
          <Lead>{t('priv_delete_lead')}</Lead>
          <Bullets>
            {SECTIONS[4].bullets.map((k) => (
              <Bullet key={k}>
                <CheckCircle2 size={14} />
                <span>{t(k)}</span>
              </Bullet>
            ))}
          </Bullets>
          <Note>{t('priv_note')}</Note>
        </Card>
      </Inner>
    </Page>
  );
}
