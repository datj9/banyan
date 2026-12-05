import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { makeT, type Lang } from '@/lib/i18n';

export type ViewMode = 'card' | 'table';

interface UiPrefsCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  viewMode: ViewMode;
  setViewMode: (v: ViewMode) => void;
  t: (key: string) => string;
}

const Ctx = createContext<UiPrefsCtx | null>(null);

function readPersisted<T extends string>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  return (window.localStorage.getItem(key) as T | null) ?? fallback;
}

export function UiPrefsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => readPersisted<Lang>('hr_lang', 'en'));
  const [viewMode, setViewModeState] = useState<ViewMode>(() =>
    readPersisted<ViewMode>('hr_view', 'card'),
  );

  useEffect(() => {
    window.localStorage.setItem('hr_lang', lang);
  }, [lang]);
  useEffect(() => {
    window.localStorage.setItem('hr_view', viewMode);
  }, [viewMode]);

  const setLang = useCallback((l: Lang) => setLangState(l), []);
  const setViewMode = useCallback((v: ViewMode) => setViewModeState(v), []);

  const value = useMemo<UiPrefsCtx>(
    () => ({
      lang,
      setLang,
      viewMode,
      setViewMode,
      t: makeT(lang),
    }),
    [lang, viewMode, setLang, setViewMode],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function useCtx(): UiPrefsCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUiPrefs outside UiPrefsProvider');
  return v;
}

export function useLang(): Lang {
  return useCtx().lang;
}
export function useSetLang(): (l: Lang) => void {
  return useCtx().setLang;
}
export function useViewMode(): ViewMode {
  return useCtx().viewMode;
}
export function useSetViewMode(): (v: ViewMode) => void {
  return useCtx().setViewMode;
}
export function useT(): (k: string) => string {
  return useCtx().t;
}
