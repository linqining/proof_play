import { useNavigate } from 'react-router-dom'
import * as S from './SecretPokerHomePage.styles'
import {
  Lock, Users, Zap, Eye, Shuffle, ArrowRight,
  Award, TrendingUp, Globe, Clock, Sparkles, CheckCircle2, Wallet, Gamepad2, FileText,
} from 'lucide-react'
import { motion, useInView } from 'framer-motion'
import { useRef, useState, useEffect, useCallback, useMemo } from 'react'
import { useContentContext } from '../context/content/contentContext'
import UnclaimedFundsBanner from '../components/funds/UnclaimedFundsBanner'
import {
  MONAD_TESTNET_CHAIN_ID_DEC,
  MONAD_TESTNET_CHAIN_PARAMS,
} from '../starknet/monadWallet'

/**
 * 首页（营销页）· 方案 C「玻璃实验室」
 * ------------------------------------------------------------------
 * 结构照搬 design/proofplay-site/src/pages/landing.tsx 的分段：
 *   hero（文案 + 玻璃相框主视觉）→ 证明带 → 支柱/特性 → 收益 → 分步流程
 *   → 尾部 CTA → Monad 窄带 → 页脚。
 * 语义纪律：营销页没有真实「已验证」事件，所以本页不使用验证绿；
 * Monad 紫只在 MonadBand 那一段出现；金色同理不上营销页。
 * 文案全部走 i18n（getLocalizedString），链名/链号取 monadWallet 的真实常量。
 */

function FadeIn({ children, delay = 0, direction = 'up' }: { children: React.ReactNode; delay?: number; direction?: 'up' | 'down' | 'left' | 'right' }) {
  const ref = useRef(null)
  const isInView = useInView(ref, { once: true, margin: '-100px' })

  const directions = {
    up: { y: 60, x: 0 },
    down: { y: -60, x: 0 },
    left: { y: 0, x: 60 },
    right: { y: 0, x: -60 },
  }

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, ...directions[direction] }}
      animate={isInView ? { opacity: 1, y: 0, x: 0 } : {}}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  )
}

function StaggerContainer({ children }: { children: React.ReactNode }) {
  const ref = useRef(null)
  const isInView = useInView(ref, { once: true, margin: '-80px' })

  return (
    <S.StaggerGrid
      ref={ref}
      initial="hidden"
      animate={isInView ? 'visible' : 'hidden'}
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.1 } },
      }}
    >
      {children}
    </S.StaggerGrid>
  )
}

function StaggerItem({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 24 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } },
      }}
      className={className}
      style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
    >
      {children}
    </motion.div>
  )
}

export default function SecretPokerHomePage() {
  const navigate = useNavigate()
  const { getLocalizedString: t } = useContentContext()
  const sectionRefs = useRef<(HTMLElement | null)[]>([])
  const [activeIndex, setActiveIndex] = useState(0)

  const sections = [
    { id: 'hero', label: t('homepage_nav-home') },
    { id: 'features', label: t('homepage_nav-features') },
    { id: 'value', label: t('homepage_nav-benefits') },
    { id: 'how', label: t('homepage_nav-how') },
    { id: 'cta', label: t('homepage_nav-play') },
    { id: 'footer', label: t('homepage_nav-footer') },
  ]

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const index = sectionRefs.current.findIndex((el) => el === entry.target)
            if (index !== -1) {
              setActiveIndex(index)
            }
          }
        })
      },
      { threshold: 0.5 }
    )

    sectionRefs.current.forEach((el) => {
      if (el) observer.observe(el)
    })

    return () => observer.disconnect()
  }, [])

  const handleNavigate = useCallback((index: number) => {
    const el = sectionRefs.current[index]
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' })
    }
  }, [])

  const setSectionRef = useCallback((index: number) => (el: HTMLElement | null) => {
    sectionRefs.current[index] = el
  }, [])

  const proofStages = useMemo(
    () => [
      t('homepage_proofband-shuffle'),
      t('homepage_proofband-deal'),
      t('homepage_proofband-reveal'),
      t('homepage_proofband-settle'),
    ],
    [t],
  )

  return (
    <S.Home className="pp-bg-aurora">
      {/* 未领取资金提醒（登录且金库有筹码时常驻）。吸顶导航栏悬于页面最
          上层，槽位负责让出导航高度（Lobby 宿主自带顶部 padding，
          不需要此槽位）。 */}
      <S.FundsBannerSlot>
        <UnclaimedFundsBanner />
      </S.FundsBannerSlot>

      {/* Hero：左文案 + 右玻璃相框主视觉（对齐 proofplay-site Landing） */}
      <S.Hero ref={setSectionRef(0)}>
        <S.HeroInner>
          <S.HeroCopy>
            <S.HeroBadge
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.05 }}
            >
              <Sparkles size={14} strokeWidth={1.5} />
              <span>{t('homepage_hero-badge')}</span>
            </S.HeroBadge>

            <S.HeroTitle
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, delay: 0.15 }}
            >
              {t('homepage_hero-title-1')}<br />
              <S.GradientText>{t('homepage_hero-title-2')}</S.GradientText>
            </S.HeroTitle>

            <S.HeroDesc
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.3 }}
            >
              {t('homepage_hero-desc-1')}{' '}
              {t('homepage_hero-desc-2')}
            </S.HeroDesc>

            <S.HeroActions
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.42 }}
            >
              <S.BtnPrimary
                $lg
                onClick={() => navigate('/lobby')}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                <Zap size={17} strokeWidth={1.6} />
                {t('homepage_hero-btn-join')}
              </S.BtnPrimary>
              <S.BtnSecondary
                $lg
                onClick={() => handleNavigate(3)}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
              >
                {t('homepage_hero-btn-how')}
                <ArrowRight size={16} strokeWidth={1.6} />
              </S.BtnSecondary>
            </S.HeroActions>

            <S.HeroStats
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.7, delay: 0.6 }}
            >
              <S.Stat>
                <S.StatValue className="pp-num">{t('homepage_stat-server-blind')}</S.StatValue>
                <S.StatLabel>{t('homepage_stat-hidden')}</S.StatLabel>
              </S.Stat>
              <S.StatDivider />
              <S.Stat>
                <S.StatValue className="pp-num">{t('homepage_stat-256bit')}</S.StatValue>
                <S.StatLabel>{t('homepage_stat-e2e')}</S.StatLabel>
              </S.Stat>
              <S.StatDivider />
              <S.Stat>
                <S.StatValue className="pp-num">{t('homepage_stat-100pct')}</S.StatValue>
                <S.StatLabel>{t('homepage_stat-fair')}</S.StatLabel>
              </S.Stat>
            </S.HeroStats>
          </S.HeroCopy>

          <S.HeroMedia as="figure">
            <img
              src="/images/hero-cards-glass.jpg"
              alt={t('homepage_hero-img-alt')}
              width={1400}
              height={723}
              loading="eager"
              decoding="async"
            />
            <S.HeroCaption>{t('homepage_footer-tagline')}</S.HeroCaption>
          </S.HeroMedia>
        </S.HeroInner>
      </S.Hero>

      {/* 证明带：四个阶段各产出一份可复验的证明（本页不使用验证绿） */}
      <FadeIn>
        <S.ProofBand>
          <S.ProofBandLabel className="pp-font-heading">
            {t('homepage_proofband-label')}
          </S.ProofBandLabel>
          {proofStages.map((label) => (
            <S.ProofPill key={label}>{label}</S.ProofPill>
          ))}
          <S.ProofBandNote>{t('homepage_proofband-note')}</S.ProofBandNote>
        </S.ProofBand>
      </FadeIn>

      {/* Features */}
      <S.Section id="features" ref={setSectionRef(1)}>
        <S.Container>
          <FadeIn>
            <S.SectionHeader>
              <S.SectionTag>{t('homepage_features-tag')}</S.SectionTag>
              <S.SectionTitle className="pp-font-heading">
                {t('homepage_features-title')}
              </S.SectionTitle>
              <S.SectionSubtitle>
                {t('homepage_features-subtitle-1')}{' '}
                {t('homepage_features-subtitle-2')}
              </S.SectionSubtitle>
            </S.SectionHeader>
          </FadeIn>
          <StaggerContainer>
            {[
              {
                icon: <Lock size={20} strokeWidth={1.6} />,
                title: t('homepage_feature-encrypted-title'),
                desc: t('homepage_feature-encrypted-desc'),
              },
              {
                icon: <Shuffle size={20} strokeWidth={1.6} />,
                title: t('homepage_feature-shuffle-title'),
                desc: t('homepage_feature-shuffle-desc'),
              },
              {
                icon: <Eye size={20} strokeWidth={1.6} />,
                title: t('homepage_feature-unlock-title'),
                desc: t('homepage_feature-unlock-desc'),
              },
              {
                icon: <Wallet size={20} strokeWidth={1.6} />,
                title: t('homepage_feature-keys-title'),
                desc: t('homepage_feature-keys-desc'),
              },
            ].map((f, i) => (
              <StaggerItem key={i}>
                <S.FeatureCard>
                  <S.FeatureIcon>{f.icon}</S.FeatureIcon>
                  <h3 className="pp-font-heading">{f.title}</h3>
                  <p>{f.desc}</p>
                </S.FeatureCard>
              </StaggerItem>
            ))}
          </StaggerContainer>
        </S.Container>
      </S.Section>

      {/* Benefits */}
      <S.Section id="value" $variant="alt" ref={setSectionRef(2)}>
        <S.Container>
          <FadeIn>
            <S.SectionHeader>
              <S.SectionTag>{t('homepage_benefits-tag')}</S.SectionTag>
              <S.SectionTitle className="pp-font-heading">
                {t('homepage_benefits-title')}
              </S.SectionTitle>
              <S.SectionSubtitle>{t('homepage_benefits-subtitle')}</S.SectionSubtitle>
            </S.SectionHeader>
          </FadeIn>
          <StaggerContainer>
            {[
              {
                icon: <Award size={20} strokeWidth={1.6} />,
                title: t('homepage_benefit-auditable-title'),
                desc: t('homepage_benefit-auditable-desc'),
                stat: t('homepage_benefit-auditable-stat'),
                statLabel: t('homepage_benefit-auditable-label'),
              },
              {
                icon: <Globe size={20} strokeWidth={1.6} />,
                title: t('homepage_benefit-instant-title'),
                desc: t('homepage_benefit-instant-desc'),
                stat: t('homepage_benefit-instant-stat'),
                statLabel: t('homepage_benefit-instant-label'),
              },
              {
                icon: <TrendingUp size={20} strokeWidth={1.6} />,
                title: t('homepage_benefit-fee-title'),
                desc: t('homepage_benefit-fee-desc'),
                stat: t('homepage_benefit-fee-stat'),
                statLabel: t('homepage_benefit-fee-label'),
              },
              {
                icon: <Clock size={20} strokeWidth={1.6} />,
                title: t('homepage_benefit-uptime-title'),
                desc: t('homepage_benefit-uptime-desc'),
                stat: t('homepage_benefit-uptime-stat'),
                statLabel: t('homepage_benefit-uptime-label'),
              },
            ].map((item, i) => (
              <StaggerItem key={i}>
                <S.ValueCard>
                  <S.ValueHeader>
                    <S.ValueIcon>{item.icon}</S.ValueIcon>
                    <S.ValueStat>
                      <S.StatNumber className="pp-num">{item.stat}</S.StatNumber>
                      <S.StatDesc>{item.statLabel}</S.StatDesc>
                    </S.ValueStat>
                  </S.ValueHeader>
                  <h3 className="pp-font-heading">{item.title}</h3>
                  <p>{item.desc}</p>
                </S.ValueCard>
              </StaggerItem>
            ))}
          </StaggerContainer>
        </S.Container>
      </S.Section>

      {/* How It Works */}
      <S.Section id="how" $variant="how" ref={setSectionRef(3)}>
        <S.Container>
          <FadeIn>
            <S.SectionHeader>
              <S.SectionTag>{t('homepage_how-tag')}</S.SectionTag>
              <S.SectionTitle className="pp-font-heading">
                {t('homepage_how-title')}
              </S.SectionTitle>
              <S.SectionSubtitle>{t('homepage_how-subtitle')}</S.SectionSubtitle>
            </S.SectionHeader>
          </FadeIn>
          <S.ProtocolFlow>
            {[
              {
                step: '01',
                title: t('homepage_step-lock-title'),
                desc: t('homepage_step-lock-desc'),
                icon: <Lock size={18} strokeWidth={1.6} />,
              },
              {
                step: '02',
                title: t('homepage_step-shuffle-title'),
                desc: t('homepage_step-shuffle-desc'),
                icon: <Shuffle size={18} strokeWidth={1.6} />,
              },
              {
                step: '03',
                title: t('homepage_step-deal-title'),
                desc: t('homepage_step-deal-desc'),
                icon: <Gamepad2 size={18} strokeWidth={1.6} />,
              },
              {
                step: '04',
                title: t('homepage_step-reveal-title'),
                desc: t('homepage_step-reveal-desc'),
                icon: <Eye size={18} strokeWidth={1.6} />,
              },
              {
                step: '05',
                title: t('homepage_step-community-title'),
                desc: t('homepage_step-community-desc'),
                icon: <Users size={18} strokeWidth={1.6} />,
              },
              {
                step: '06',
                title: t('homepage_step-verify-title'),
                desc: t('homepage_step-verify-desc'),
                icon: <CheckCircle2 size={18} strokeWidth={1.6} />,
              },
            ].map((s, i) => (
              <FadeIn key={i} delay={i * 0.08} direction="up">
                <S.ProtocolStep>
                  <S.StepNumber>
                    <S.StepNum className="pp-num">{s.step}</S.StepNum>
                    <S.StepIcon>{s.icon}</S.StepIcon>
                  </S.StepNumber>
                  <S.StepContent>
                    <h3 className="pp-font-heading">{s.title}</h3>
                    <p>{s.desc}</p>
                  </S.StepContent>
                  {i < 5 && <S.StepLine />}
                </S.ProtocolStep>
              </FadeIn>
            ))}
          </S.ProtocolFlow>
        </S.Container>
      </S.Section>

      {/* CTA */}
      <S.Section $variant="cta" ref={setSectionRef(4)}>
        <S.Container>
          <FadeIn>
            <S.CTAContent>
              <h2 className="pp-font-heading">{t('homepage_cta-title')}</h2>
              <p>{t('homepage_cta-desc')}</p>
              <S.HeroActions>
                <S.BtnPrimary
                  $lg
                  onClick={() => navigate('/lobby')}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                >
                  <Sparkles size={17} strokeWidth={1.6} />
                  {t('homepage_cta-btn')}
                </S.BtnPrimary>
                <S.BtnSecondary
                  $lg
                  onClick={() => navigate('/whitepaper')}
                  whileHover={{ scale: 1.02 }}
                  whileTap={{ scale: 0.98 }}
                >
                  <FileText size={16} strokeWidth={1.6} />
                  {t('homepage_cta-btn-whitepaper')}
                </S.BtnSecondary>
              </S.HeroActions>
            </S.CTAContent>
          </FadeIn>
        </S.Container>
      </S.Section>

      {/* Monad 窄带：全站唯一使用 Monad 紫的段落；链名/链号取真实常量 */}
      <S.MonadBand>
        <S.MonadDot />
        <S.MonadLabel className="pp-font-heading">
          {t('homepage_monad-band-label')}
        </S.MonadLabel>
        <S.MonadMeta>
          {t('homepage_monad-band-meta')
            .replace('{chainName}', MONAD_TESTNET_CHAIN_PARAMS.chainName)
            .replace('{chainId}', String(MONAD_TESTNET_CHAIN_ID_DEC))}
        </S.MonadMeta>
      </S.MonadBand>

      <S.Footer ref={setSectionRef(5)}>
        <S.Container>
          <S.FooterContent>
            <S.FooterBrand>
              <span className="pp-font-heading">{t('homepage_footer-brand')}</span>
              <p>{t('homepage_footer-tagline')}</p>
            </S.FooterBrand>
            <S.FooterLinks>
              <S.FooterLink
                onClick={() => navigate('/lobby')}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
              >
                {t('homepage_footer-lobby')}
              </S.FooterLink>
              <S.FooterLink
                onClick={() => navigate('/whitepaper')}
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
              >
                {t('homepage_footer-whitepaper')}
              </S.FooterLink>
            </S.FooterLinks>
            <S.FooterTech>
              <span>{t('homepage_footer-built-with')}</span>
              <S.TechTags>
                {['Rust', 'React', 'WebAssembly', 'Cryptography'].map((tag) => (
                  <motion.span
                    key={tag}
                    whileHover={{ y: -1 }}
                    transition={{ duration: 0.2 }}
                  >
                    {tag}
                  </motion.span>
                ))}
              </S.TechTags>
            </S.FooterTech>
            <S.FooterRef>
              <span>{t('homepage_footer-based-on')}</span>
              <a href="https://github.com/linqining/mental-poker-rust" target="_blank" rel="noopener noreferrer">
                {t('homepage_footer-ref-text')}
              </a>
            </S.FooterRef>
          </S.FooterContent>
        </S.Container>
      </S.Footer>

      <S.ScrollNav aria-label={t('homepage_nav-home')}>
        {sections.map((s, i) => (
          <S.ScrollDot
            key={s.id}
            $active={i === activeIndex}
            onClick={() => handleNavigate(i)}
            aria-label={s.label}
          >
            <S.ScrollLabel>{s.label}</S.ScrollLabel>
          </S.ScrollDot>
        ))}
      </S.ScrollNav>
    </S.Home>
  )
}
