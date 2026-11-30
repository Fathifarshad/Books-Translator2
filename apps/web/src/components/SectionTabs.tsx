import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';

/**
 * The app's two sections (ADR-049): translation and «درسنامه آموزشی». Shown in the header of both home pages; each
 * section keeps its own look below it.
 */
export function SectionTabs() {
  const { t } = useTranslation();
  const tab = ({ isActive }: { isActive: boolean }) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
      isActive ? 'bg-surface text-text shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-muted hover:text-text'
    }`;
  return (
    <nav
      aria-label={t('sections.label')}
      className="flex items-center gap-1 rounded-xl bg-row-hover p-1"
      data-testid="section-tabs"
    >
      <NavLink to="/" end className={tab}>
        {t('sections.translate')}
      </NavLink>
      <NavLink to="/lessons" className={tab}>
        {t('sections.lessons')}
      </NavLink>
    </nav>
  );
}
