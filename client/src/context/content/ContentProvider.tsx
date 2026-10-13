import React, { useCallback, useMemo, useState, useEffect } from 'react';
import ContentContext, { ContentContextType } from './contentContext';
import useContentful from '../../hooks/useContentful';
import { useLocaContext } from '../localization/locaContext';

import en from '../localization/locales/en.json';
import zh from '../localization/locales/zh.json';
import de from '../localization/locales/de.json';

// Locale JSON 允许两种形状：扁平键与嵌套对象树。历史上唯一那棵嵌套树是
// `whitepaper.*`（随白皮书页面于 2026-10-13 撤下，现在三语包里全是扁平键）。
// 类型仍保持 permissive、查键仍在运行时走树，而不是在模块加载时摊平：CMS 串
// 与 `getLocalizedString('a.b.c')` 这类调用不该因为"暂时没树"而改变行为。
const localTranslations: Record<string, unknown> = { en, zh, de };

interface ContentProviderProps {
  children: React.ReactNode;
}

/** 开发模式下每个缺失 key 只提示一次，避免每次渲染都刷 console。 */
const missingKeyWarned = new Set<string>();
const warnMissingOnce = (key: string, lang: string) => {
  const id = `${lang}:${key}`;
  if (missingKeyWarned.has(id)) return;
  missingKeyWarned.add(id);
  console.warn(`[i18n] "${key}" 缺 ${lang} 文案，已回落英文`);
};

const ContentProvider: React.FC<ContentProviderProps> = ({ children }) => {
  const { lang } = useLocaContext();
  const contentfulClient = useContentful();

  const [isLoading, setIsLoading] = useState(true);
  const [staticPages, setStaticPages] = useState<ContentContextType['staticPages']>(null);
  const [localizedStrings, setLocalizedStrings] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    setIsLoading(true);

    fetchContent().finally(() => {
      setIsLoading(false);
    });
    // eslint-disable-next-line
  }, [lang]);

  const fetchContent = (): Promise<void> => {
    if (!contentfulClient) {
      return Promise.resolve();
    }

    return Promise.all([
      contentfulClient
        .getEntries({ content_type: 'key', locale: lang })
        .then((res) => {
          const localizedStrings: Record<string, string> = {};

          res.items.forEach(
            (item) =>
              (localizedStrings[(item.fields as { keyName: string }).keyName] =
                (item.fields as { value: { fields: { value: string } } }).value.fields.value),
          );

          setLocalizedStrings(localizedStrings);
        })
        .catch(() => {
          setLocalizedStrings({});
        }),
      contentfulClient
        .getEntries({ content_type: 'staticPage', locale: lang })
        .then((res) => {
          setStaticPages(
            res.items.map((item) => {
              const fields = item.fields as { slug: string; title: string; content: { fields: { value: string } } };
              return {
                slug: fields.slug,
                title: fields.title,
                content: fields.content.fields.value,
              };
            }),
          );
        }),
    ]).then(() => undefined);
  };

  /**
   * Resolve a translation key. Supports dot-notation by walking into the
   * nested JSON structure (历史上只有 `whitepaper.*` 用到这条，现在三语包全扁平).
   * Falls back to English when a key
   * is missing in the active locale (the raw key is only shown when even English
   * lacks it), so missing keys stay visible in QA without breaking the page.
   *
   * 用 useCallback 钉住身份（只随 lang / CMS 串变化）：socket 监听器等 effect
   * 会把这个函数关进闭包，若每次渲染都换一个新身份，切语言后新到的广播仍按
   * 旧语言出文案；反过来把它直接放进依赖数组又会每次渲染重注册监听。
   */
  const getLocalizedString = useCallback((key: string): string => {
    if (localizedStrings && localizedStrings[key]) {
      return localizedStrings[key];
    }
    const walk = (dict: unknown): string | undefined => {
      const parts = key.split('.');
      let cur: any = dict;
      for (const p of parts) {
        if (cur && typeof cur === 'object' && p in cur) {
          cur = cur[p];
        } else {
          return undefined;
        }
      }
      return typeof cur === 'string' ? cur : undefined;
    };
    const localDict = localTranslations[lang] as unknown as Record<string, unknown> | undefined;
    const hit = localDict ? walk(localDict) : undefined;
    if (hit !== undefined) {
      return hit;
    }
    // 缺 key 时**回落到英文**，而不是把内部键名印在界面上。
    //
    // 以前返回 `key` 本身：德语包比英语包少 172 条（首页/钱包/筹码凭证那批），
    // 于是 de 用户在真实页面上看到的是 `homepage_hero-btn-join`、
    // `game_rc_gross-pot` 这种串——不是"少个翻译"，是把实现细节当文案卖出去。
    // 回落英文是可读的降级；同时开发模式下逐 key 提示一次，让缺口仍然可见
    // （静默回落会掩盖问题，这条纪律和本仓库"认不出来的枚举原样回显"同源）。
    if (lang !== 'en') {
      const fallback = walk(localTranslations.en);
      if (fallback !== undefined) {
        if (import.meta.env.DEV) {
          warnMissingOnce(key, lang);
        }
        return fallback;
      }
    }
    return key;
  }, [lang, localizedStrings]);

  const value = useMemo(
    () => ({ isLoading, staticPages, getLocalizedString }),
    [isLoading, staticPages, getLocalizedString],
  );

  return (
    <ContentContext.Provider value={value}>
      {children}
    </ContentContext.Provider>
  );
};

export default ContentProvider;
