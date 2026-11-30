import type { Ingest, SourceKind } from '@dozabaneh/lessons';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { IconButton, ProgressBar } from '../../components/ui';
import { fmtNum } from '../../lib/format';
import type { PendingFile, UploadState } from './uploads';

/** «۲٫۴ مگابایت»: sizes in the UI language. */
export function useFileSize() {
  const { t } = useTranslation();
  return (bytes: number) => {
    if (bytes >= 1024 * 1024) return t('lessons.size.mb', { n: fmtNum(Math.round((bytes / 1024 / 1024) * 10) / 10) });
    return t('lessons.size.kb', { n: fmtNum(Math.max(1, Math.round(bytes / 1024))) });
  };
}

const KIND_ICON: Record<SourceKind, 'book' | 'edit' | 'play'> = { book: 'book', workbook: 'edit', audio: 'play' };

/** The files chosen before the book is made. */
export function FileList({
  files,
  onRemove,
}: {
  files: PendingFile[];
  onRemove?: ((f: PendingFile) => void) | undefined;
}) {
  const { t } = useTranslation();
  const size = useFileSize();
  if (!files.length) return null;
  return (
    <ul className="mt-4 divide-y divide-border rounded-xl border border-border bg-surface" data-testid="pending-files">
      {files.map((f) => (
        <li key={`${f.kind}:${f.file.name}:${f.file.size}`} className="flex items-center gap-3 px-4 py-2 text-sm">
          <Icon name={KIND_ICON[f.kind]} size={16} className="text-muted" />
          <span className="text-xs text-muted">{t(`lessons.sources.${f.kind}Short`)}</span>
          <bdi className="min-w-0 flex-1 truncate" dir="ltr">
            {f.file.webkitRelativePath || f.file.name}
          </bdi>
          <span className="text-xs text-muted">{size(f.file.size)}</span>
          {onRemove ? (
            <IconButton icon="close" size={14} label={t('lessons.sources.remove')} onClick={() => onRemove(f)} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function UploadProgress({ state }: { state: UploadState }) {
  const { t } = useTranslation();
  return (
    <div className="mt-4 rounded-xl border border-border bg-surface p-4" role="status" data-testid="upload-progress">
      <p className="mb-2 text-sm">
        {t('lessons.upload.sending', { index: fmtNum(state.index), count: fmtNum(state.count) })}{' '}
        <bdi dir="ltr" className="text-muted">
          {state.name}
        </bdi>
      </p>
      <ProgressBar value={state.ratio} label={t('lessons.upload.label')} />
    </div>
  );
}

/** The book's state as a short coloured word (BRAND_GUIDE §2: status-ready/draft/building), never colour alone. */
export function IngestChip({ ingest }: { ingest: Ingest }) {
  const { t } = useTranslation();
  const color =
    ingest.state === 'done'
      ? 'text-[var(--sl-ready)]'
      : ingest.state === 'running'
        ? 'text-[var(--sl-building)]'
        : ingest.state === 'failed'
          ? 'text-danger'
          : 'text-[var(--sl-draft)]';
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${color}`} data-testid="ingest-chip">
      {ingest.state === 'running' ? (
        <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      ) : null}
      {t(`lessons.ingest.state.${ingest.state}`)}
      {ingest.state === 'running' && ingest.total
        ? ` ${t('lessons.ingest.count', { done: fmtNum(ingest.done), total: fmtNum(ingest.total) })}`
        : null}
    </span>
  );
}
