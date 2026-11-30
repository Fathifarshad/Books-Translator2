import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../../components/Icon';
import { SectionTabs } from '../../components/SectionTabs';
import { useIsOwner } from '../auth/access';
import '../../styles/lessons.css';

/**
 * Frame of every «درسنامه آموزشی» page: the app's header with the section tabs, and the module's own tokens on
 * everything below (`data-module="lessons"`, BRAND_GUIDE §2).
 */
export function LessonsShell({ children, crumbs }: { children: ReactNode; crumbs?: ReactNode }) {
  const { t } = useTranslation();
  const isOwner = useIsOwner();
  return (
    <div className="min-h-dvh bg-bg" data-module="lessons">
      <header className="border-b border-border bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-5 py-3">
          <Link to="/lessons" className="flex items-center gap-2">
            <span className="inline-flex size-9 items-center justify-center rounded-lg bg-[var(--sl-primary)] text-[var(--sl-on-primary)]">
              <Icon name="book" />
            </span>
            <span>
              <span className="block text-lg font-bold">{t('app.name')}</span>
              <span className="block text-xs text-muted">{t('lessons.tagline')}</span>
            </span>
          </Link>
          <SectionTabs />
          {isOwner ? (
            <Link
              to="/settings"
              className="ms-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-row-hover hover:text-text"
            >
              <Icon name="settings" size={16} />
              {t('app.settings')}
            </Link>
          ) : null}
        </div>
        {crumbs ? (
          <div className="mx-auto max-w-6xl px-5 pb-2 text-xs text-muted" data-testid="breadcrumbs">
            {crumbs}
          </div>
        ) : null}
      </header>
      <main id="main" className="mx-auto max-w-6xl px-5 py-8">
        {children}
      </main>
    </div>
  );
}
