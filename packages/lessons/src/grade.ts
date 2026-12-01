/**
 * Checking a learner's answer (PRD §7.4, ADR-049): exact for choices, normalized for written answers — case, ’ and ',
 * spacing, «guillemets» and the final mark do not count; accents do (they change words in French: «a» / «à»).
 */
export function normalizeAnswer(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[’‘`´ʼ]/g, "'")
    .replace(/[«»“”"]/g, '')
    .replace(/\s*'\s*/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/\s+([?!:;,.])/g, '$1')
    .replace(/[\s.!?…,;:]+$/u, '')
    .trim()
    .toLowerCase();
}

/** The same without accents: «presque» — the answer is right but for its accents. */
const bare = (s: string) => normalizeAnswer(s).normalize('NFD').replace(/[̀-ͯ]/g, '');

export type Verdict = 'correct' | 'almost' | 'incorrect';

/** Right, right but for accents, or wrong, against every accepted answer. */
export function gradeText(answer: string, accepted: string[]): Verdict {
  const given = normalizeAnswer(answer);
  if (!given) return 'incorrect';
  if (accepted.some((a) => normalizeAnswer(a) === given)) return 'correct';
  if (accepted.some((a) => bare(a) === bare(answer))) return 'almost';
  return 'incorrect';
}

export interface WordDiff {
  word: string;
  /** ok: as expected · wrong: written differently · missing: not written · extra: not expected. */
  kind: 'ok' | 'wrong' | 'missing' | 'extra';
  expected?: string;
}

/** Word-by-word difference of a dictation (longest common subsequence on normalized words). */
export function diffWords(answer: string, expected: string): WordDiff[] {
  const a = normalizeAnswer(answer).split(' ').filter(Boolean);
  const e = normalizeAnswer(expected).split(' ').filter(Boolean);
  // Longest common subsequence table, flat: at(i, j) = LCS length of a[i…] and e[j…].
  const width = e.length + 1;
  const table = new Array<number>((a.length + 1) * width).fill(0);
  const at = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = e.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === e[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const out: WordDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < e.length) {
    if (i < a.length && j < e.length && a[i] === e[j]) {
      out.push({ word: a[i] as string, kind: 'ok' });
      i++;
      j++;
    } else if (i < a.length && j < e.length && at(i + 1, j + 1) === at(i, j)) {
      out.push({ word: a[i] as string, kind: 'wrong', expected: e[j] as string });
      i++;
      j++;
    } else if (j < e.length && (i >= a.length || at(i, j + 1) >= at(i + 1, j))) {
      out.push({ word: e[j] as string, kind: 'missing' });
      j++;
    } else {
      out.push({ word: a[i] as string, kind: 'extra' });
      i++;
    }
  }
  return out;
}
