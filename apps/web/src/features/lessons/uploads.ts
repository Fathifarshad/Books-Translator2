import type { SourceKind } from '@dozabaneh/lessons';
import { useCallback, useState } from 'react';
import { errorCode, uploadSource } from './api';

export interface PendingFile {
  kind: SourceKind;
  file: File;
}

export interface UploadState {
  /** File being sent (1-based) and how many there are. */
  index: number;
  count: number;
  name: string;
  /** 0–1 over all files (by size). */
  ratio: number;
}

export interface UploadFailure {
  name: string;
  code: string;
}

/**
 * Sends files to a book one after another (a CD can be hundreds of megabytes: one request per file keeps each
 * within the upload limit and lets one bad file fail alone). Returns the files that could not be sent.
 */
export function useUploader() {
  const [state, setState] = useState<UploadState | null>(null);

  const send = useCallback(async (slug: string, files: PendingFile[]): Promise<UploadFailure[]> => {
    const totalBytes = files.reduce((n, f) => n + f.file.size, 0) || 1;
    let sent = 0;
    const failures: UploadFailure[] = [];
    for (const [i, { kind, file }] of files.entries()) {
      setState({ index: i + 1, count: files.length, name: file.name, ratio: sent / totalBytes });
      try {
        await uploadSource(slug, kind, file, (r) =>
          setState({ index: i + 1, count: files.length, name: file.name, ratio: (sent + r * file.size) / totalBytes }),
        );
      } catch (err) {
        failures.push({ name: file.name, code: errorCode(err) });
      }
      sent += file.size;
    }
    setState(null);
    return failures;
  }, []);

  return { state, send };
}
