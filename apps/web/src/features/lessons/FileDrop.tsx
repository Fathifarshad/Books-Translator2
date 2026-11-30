import { AUDIO_EXTENSIONS, extensionOf, IMAGE_EXTENSIONS, naturalCompare, type SourceKind } from '@dozabaneh/lessons';
import { type DragEvent, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';

/** What each kind accepts in the file picker (the server checks the content again). */
export const ACCEPT: Record<SourceKind, string> = {
  book: ['application/pdf', '.pdf', ...IMAGE_EXTENSIONS.map((e) => `.${e}`)].join(','),
  workbook: ['application/pdf', '.pdf', ...IMAGE_EXTENSIONS.map((e) => `.${e}`)].join(','),
  audio: ['audio/*', ...AUDIO_EXTENSIONS.map((e) => `.${e}`)].join(','),
};

/** Keeps the files a kind can take, in the order people count («p2» before «p10»). */
export function filesFor(kind: SourceKind, files: File[]): File[] {
  const ok =
    kind === 'audio'
      ? (f: File) => (AUDIO_EXTENSIONS as readonly string[]).includes(extensionOf(f.name))
      : (f: File) =>
          extensionOf(f.name) === 'pdf' || (IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(f.name));
  return files
    .filter(ok)
    .sort((a, b) => naturalCompare(a.webkitRelativePath || a.name, b.webkitRelativePath || b.name));
}

interface FileDropProps {
  kind: SourceKind;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  compact?: boolean;
}

/** Drag & drop or pick files (and, for the CD, a whole folder) for one kind of source. */
export function FileDrop({ kind, onFiles, disabled, compact }: FileDropProps) {
  const { t } = useTranslation();
  const [over, setOver] = useState(false);
  const id = useId();
  const take = (list: FileList | null) => {
    const files = filesFor(kind, Array.from(list ?? []));
    if (files.length) onFiles(files);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) take(e.dataTransfer.files);
  };
  return (
    <section
      aria-label={t(`lessons.sources.${kind}`)}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`flex flex-col items-center gap-2 rounded-xl border-2 border-dashed text-center transition-colors ${
        compact ? 'p-4' : 'p-6'
      } ${over ? 'border-[var(--sl-primary)] bg-[var(--sl-primary-soft)]' : 'border-border bg-panel'}`}
      data-testid={`drop-${kind}`}
    >
      <Icon name={kind === 'audio' ? 'play' : 'upload'} size={compact ? 20 : 26} className="text-muted" />
      <p className="text-sm font-medium">{t(`lessons.sources.${kind}`)}</p>
      <p className="text-xs text-muted">{over ? t('upload.dropActive') : t(`lessons.sources.${kind}Hint`)}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <label
          htmlFor={`${id}-files`}
          className={`sl-btn-primary inline-flex cursor-pointer items-center rounded-lg px-3 py-1.5 text-sm font-medium ${
            disabled ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {t('lessons.sources.chooseFiles')}
        </label>
        <input
          id={`${id}-files`}
          type="file"
          multiple
          accept={ACCEPT[kind]}
          className="sr-only"
          disabled={disabled}
          onChange={(e) => {
            take(e.target.files);
            e.target.value = '';
          }}
          data-testid={`input-${kind}`}
        />
        <label
          htmlFor={`${id}-folder`}
          className={`inline-flex cursor-pointer items-center rounded-lg border border-border bg-surface px-3 py-1.5 text-sm ${
            disabled ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {t('lessons.sources.chooseFolder')}
        </label>
        <input
          id={`${id}-folder`}
          type="file"
          className="sr-only"
          disabled={disabled}
          // A folder of CD tracks or page photos in one go (Chromium, Edge, Firefox).
          {...{ webkitdirectory: '', directory: '' }}
          onChange={(e) => {
            take(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
    </section>
  );
}
