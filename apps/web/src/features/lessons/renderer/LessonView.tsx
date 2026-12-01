import { diffWords, gradeText, type LessonDoc, type Verdict } from '@dozabaneh/lessons';
import type { LessonSection, Spoken } from '@dozabaneh/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../../components/Icon';
import { fmtNum } from '../../../lib/format';
import { isolateRuns, Md } from './Md';

/**
 * A built lesson (BRAND_GUIDE §6, PEDAGOGY.md §3): the one renderer the app, the static site and the PDF use. Every
 * run of the book's language is `<bdi dir="ltr" lang>`; IPA, transliteration and the second translation can be hidden.
 */
export interface Display {
  ipa: boolean;
  pron: boolean;
  tr2: boolean;
}
const DISPLAY_KEY = 'lessons.display';

export function useDisplay(): [Display, (d: Display) => void] {
  const [display, setDisplay] = useState<Display>(() => {
    try {
      return { ipa: true, pron: true, tr2: true, ...JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? '{}') };
    } catch {
      return { ipa: true, pron: true, tr2: true };
    }
  });
  return [
    display,
    (d) => {
      setDisplay(d);
      localStorage.setItem(DISPLAY_KEY, JSON.stringify(d));
    },
  ];
}

interface Ctx {
  lang: string;
  display: Display;
  /** Plays the lesson's CD track for a printed reference («cd1-53»), when one is linked. */
  audioFor: (cdTrack?: string) => ReactNode;
}

export function LessonView({
  lesson,
  lang,
  audioFor,
  onPage,
}: {
  lesson: LessonDoc;
  lang: string;
  audioFor: Ctx['audioFor'];
  /** The book page of the section being read (the book panel follows it). */
  onPage?: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const [display, setDisplay] = useDisplay();
  const ctx: Ctx = { lang, display, audioFor };
  const root = useRef<HTMLDivElement>(null);

  // The section nearest the top of the screen decides the book page shown beside it (BRAND_GUIDE §5.2).
  useEffect(() => {
    const el = root.current;
    if (!el || !onPage || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        const page = top?.target.getAttribute('data-page');
        if (page) onPage(page);
      },
      { rootMargin: '0px 0px -60% 0px' },
    );
    for (const s of el.querySelectorAll('[data-page]')) observer.observe(s);
    return () => observer.disconnect();
  }, [onPage]);

  const toggle = (key: keyof Display) => setDisplay({ ...display, [key]: !display[key] });

  return (
    <div ref={root} className="space-y-5" data-testid="lesson-view">
      <fieldset className="flex flex-wrap items-center gap-2 text-xs">
        <legend className="sr-only">{t('lessons.view.display')}</legend>
        <span className="text-muted">{t('lessons.view.show')}</span>
        {(['ipa', 'pron', 'tr2'] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={display[k]}
            onClick={() => toggle(k)}
            className="rounded-full border border-border px-2.5 py-0.5 text-muted aria-pressed:border-[var(--sl-primary)] aria-pressed:bg-[var(--sl-primary-soft)] aria-pressed:text-text"
          >
            {t(`lessons.view.${k}`)}
          </button>
        ))}
      </fieldset>

      {lesson.objectives.length ? (
        <Card>
          <p className="font-bold">{t('lessons.lesson.goals')}</p>
          <ul className="mt-2 space-y-1.5" data-testid="objectives">
            {lesson.objectives.map((o) => (
              <li key={o.text} className="flex gap-2 leading-relaxed">
                <span className="text-[var(--sl-accent)]" aria-hidden>
                  ‣
                </span>
                <span>
                  {isolateRuns(o.text, lang)}
                  {o.example ? (
                    <>
                      {': «'}
                      <bdi dir="ltr" lang={lang} className="sl-target">
                        {o.example}
                      </bdi>
                      {'»'}
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <TipBox>{t('lessons.view.howTo')}</TipBox>

      {lesson.sections.map((section, i) => (
        <SectionView
          // biome-ignore lint/suspicious/noArrayIndexKey: a lesson is a fixed list; the same text can repeat
          key={`${section.type}-${i}`}
          section={section}
          ctx={ctx}
          index={i}
        />
      ))}

      {lesson.uncertain.length ? (
        <details className="rounded-xl border border-dashed border-border p-4 text-sm text-muted">
          <summary className="cursor-pointer">
            {t('lessons.view.uncertain', { n: fmtNum(lesson.uncertain.length) })}
          </summary>
          <ul className="mt-2 list-disc ps-5">
            {lesson.uncertain.map((u) => (
              <li key={u}>{isolateRuns(u, lang)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

// ── Building blocks (BRAND_GUIDE §6) ─────────────────────────────────────────────────────────────────────────

function Card({ children, page, testid }: { children: ReactNode; page?: string | undefined; testid?: string }) {
  return (
    <section
      className="rounded-xl border border-border bg-surface p-5"
      {...(page ? { 'data-page': page } : {})}
      {...(testid ? { 'data-testid': testid } : {})}
    >
      {children}
    </section>
  );
}

export function SectionHeader({ title, lang }: { title: { tr: string; target?: string | undefined }; lang: string }) {
  return (
    <header className="mb-4 border-b-2 border-[var(--sl-accent)]/70 pb-2">
      <h2 className="text-xl font-bold">{title.tr}</h2>
      {title.target ? (
        <p className="sl-target text-sm text-muted">
          <bdi dir="ltr" lang={lang}>
            {title.target}
          </bdi>
        </p>
      ) : null}
    </header>
  );
}

export function NoteBox({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2 rounded-lg border-s-[3px] border-[var(--sl-note-edge)] bg-[var(--sl-note-bg)] px-3 py-2 text-sm leading-relaxed">
      {children}
    </div>
  );
}

export function TipBox({ children }: { children: ReactNode }) {
  return (
    <div className="sl-tip flex items-start gap-2 p-3 text-sm leading-relaxed">
      <span aria-hidden>💡</span>
      <div>{children}</div>
    </div>
  );
}

function WarningBox({ children }: { children: ReactNode }) {
  return (
    <div className="sl-warning flex items-start gap-2 p-3 text-sm">
      <Icon name="warning" size={16} className="mt-0.5 shrink-0 text-[var(--sl-warning-edge)]" />
      <div>{children}</div>
    </div>
  );
}

function Reveal({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="mt-1 text-sm">{children}</div>
  ) : (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="mt-1 text-sm text-[var(--sl-primary)] hover:underline"
    >
      {label}
    </button>
  );
}

/** A sentence of the book's language with its reading and translations. */
function SpokenView({ s, ctx, big = false }: { s: Partial<Spoken> & { text: string }; ctx: Ctx; big?: boolean }) {
  const { display, lang } = ctx;
  return (
    <div>
      <p className={`sl-target ${big ? 'text-xl' : 'text-lg'} leading-snug`} dir="ltr" lang={lang}>
        <bdi>{s.text}</bdi>
      </p>
      {(display.ipa && s.ipa) || (display.pron && s.pron) ? (
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm">
          {display.pron && s.pron ? <span className="text-muted">{s.pron}</span> : null}
          {display.ipa && s.ipa ? (
            <span dir="ltr" className="font-mono text-[13px] text-[var(--sl-ipa)]">
              [{s.ipa}]
            </span>
          ) : null}
        </p>
      ) : null}
      {s.tr ? <p className="mt-0.5 leading-relaxed">{isolateRuns(s.tr, lang)}</p> : null}
      {display.tr2 && s.tr2 ? (
        <p className="text-sm text-muted" dir="ltr">
          {s.tr2}
        </p>
      ) : null}
    </div>
  );
}

// ── Sections ─────────────────────────────────────────────────────────────────────────────────────────────────

function SectionView({ section, ctx, index }: { section: LessonSection; ctx: Ctx; index: number }) {
  const { t } = useTranslation();
  const { lang } = ctx;
  switch (section.type) {
    case 'recall':
      return (
        <Card testid="section-recall">
          <SectionHeader title={section.title} lang={lang} />
          <p className="text-sm text-muted">{t('lessons.view.recallHint')}</p>
          <ol className="mt-3 list-decimal space-y-3 ps-5">
            {section.items.map((item) => (
              <li key={item.prompt}>
                {isolateRuns(item.prompt, lang)}
                <Reveal label={t('lessons.view.showAnswer')}>
                  <bdi dir="ltr" lang={lang} className="sl-target text-base">
                    {item.answer}
                  </bdi>
                  {item.answerTr ? <span className="text-muted"> — {item.answerTr}</span> : null}
                </Reveal>
              </li>
            ))}
          </ol>
        </Card>
      );
    case 'intro':
      return (
        <Card testid="section-intro">
          <SectionHeader title={section.title} lang={lang} />
          <Md text={section.body} lang={lang} className="leading-loose" />
        </Card>
      );
    case 'dialogue':
      return <DialogueView section={section} ctx={ctx} />;
    case 'expressions':
      return (
        <Card testid="section-expressions">
          <SectionHeader title={section.title} lang={lang} />
          {section.groups.map((g) => (
            <div key={g.title.tr} className="mt-4">
              <h3 className="font-bold text-[var(--sl-primary)]">
                {g.title.tr}
                {g.title.target ? (
                  <>
                    {' — '}
                    <bdi dir="ltr" lang={lang} className="sl-target font-normal">
                      {g.title.target}
                    </bdi>
                  </>
                ) : null}
              </h3>
              <ul className="mt-2 grid gap-3 sm:grid-cols-2">
                {g.items.map((item) => (
                  <li key={item.text} className="rounded-lg border border-border bg-bg p-3">
                    <SpokenView s={item} ctx={ctx} />
                    {item.note ? <NoteBox>{isolateRuns(item.note, lang)}</NoteBox> : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      );
    case 'grammar':
      return (
        <Card page={section.bookRef} testid="section-grammar">
          <SectionHeader title={section.title} lang={lang} />
          {section.discover ? (
            <div className="sl-tip mb-4 p-3 text-sm" data-testid="discover">
              <p className="font-bold">{t('lessons.view.discover')}</p>
              <ul className="mt-1 space-y-0.5">
                {section.discover.examples.map((e) => (
                  <li key={e} className="sl-target" dir="ltr" lang={lang}>
                    <bdi>{e}</bdi>
                  </li>
                ))}
              </ul>
              <p className="mt-2">{isolateRuns(section.discover.question, lang)}</p>
              <Reveal label={t('lessons.view.showAnswer')}>{isolateRuns(section.discover.answer, lang)}</Reveal>
            </div>
          ) : null}
          <Md text={section.body} lang={lang} className="leading-loose" />
          {section.table ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    {section.table.columns.map((c) => (
                      <th key={c} className="border border-border bg-row-hover px-3 py-2 text-start font-bold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {section.table.rows.map((row) => (
                    <tr key={row.join('|')}>
                      {row.map((cell, k) => (
                        <td
                          // biome-ignore lint/suspicious/noArrayIndexKey: a lesson is a fixed list; the same text can repeat
                          key={`${k}-${cell}`}
                          className="border border-border px-3 py-2 align-top"
                        >
                          {isolateRuns(cell, lang)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {section.notes.length ? (
            <ul className="mt-3 space-y-1 text-sm">
              {section.notes.map((n) => (
                <li key={n} className="flex gap-2">
                  <span className="font-bold text-[var(--sl-accent)]">!</span>
                  <span>{isolateRuns(n, lang)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {section.warnings.length ? (
            <div className="mt-3 space-y-2">
              {section.warnings.map((w) => (
                <WarningBox key={w.wrong}>
                  <bdi dir="ltr" lang={lang} className="sl-target">
                    {w.wrong}
                  </bdi>{' '}
                  ❌ ←{' '}
                  <bdi dir="ltr" lang={lang} className="sl-target">
                    {w.right}
                  </bdi>{' '}
                  ✅ — {isolateRuns(w.why, lang)}
                </WarningBox>
              ))}
            </div>
          ) : null}
          {section.examples.length ? (
            <div className="mt-4 rounded-lg bg-bg p-3">
              <p className="mb-2 text-sm font-bold">{t('lessons.view.examples')}</p>
              <ul className="space-y-3">
                {section.examples.map((e) => (
                  <li key={e.text}>
                    <SpokenView s={e} ctx={ctx} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      );
    case 'vocab':
      return (
        <Card testid="section-vocab">
          <SectionHeader title={section.title} lang={lang} />
          {section.groups.map((g) => (
            <div key={g.title.tr} className="mt-4">
              <h3 className="font-bold text-[var(--sl-primary)]">{g.title.tr}</h3>
              <ul className="mt-2 grid gap-3 sm:grid-cols-2">
                {g.items.map((v) => (
                  <li key={v.term} className="rounded-lg border border-border bg-bg p-3">
                    <SpokenView s={{ ...v, text: v.term }} ctx={ctx} />
                    {v.pos || v.gender ? (
                      <span className="mt-1 inline-block rounded bg-row-hover px-1.5 text-xs text-muted">
                        {[v.pos, v.gender ? t(`lessons.view.gender.${v.gender}`) : ''].filter(Boolean).join(' · ')}
                      </span>
                    ) : null}
                    {v.note ? <NoteBox>{isolateRuns(v.note, lang)}</NoteBox> : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      );
    case 'pronunciation':
      return (
        <Card page={section.bookRef} testid="section-pronunciation">
          <SectionHeader title={section.title} lang={lang} />
          {ctx.audioFor(section.cdTrack)}
          <Md text={section.body} lang={lang} className="leading-loose" />
          <ul className="mt-3 space-y-3">
            {section.items.map((item) => (
              <li key={item.text}>
                <SpokenView s={item} ctx={ctx} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{t('lessons.view.shadowHint')}</p>
        </Card>
      );
    case 'exercise':
      return <ExerciseView section={section} ctx={ctx} key={index} />;
    case 'summary':
      return <SummaryView section={section} ctx={ctx} />;
  }
}

function DialogueView({ section, ctx }: { section: Extract<LessonSection, { type: 'dialogue' }>; ctx: Ctx }) {
  const { t } = useTranslation();
  const { lang } = ctx;
  // Listening first (PEDAGOGY §2-1): with a gist question, the text stays hidden until the learner asks for it.
  const [shown, setShown] = useState(!section.gist);
  return (
    <Card page={section.bookRef} testid="section-dialogue">
      <SectionHeader title={section.title} lang={lang} />
      {ctx.audioFor(section.cdTrack)}
      {section.gist ? (
        <div className="sl-tip mt-3 p-3 text-sm" data-testid="gist">
          <p className="font-bold">{t('lessons.view.listenFirst')}</p>
          <p className="mt-1">{isolateRuns(section.gist.question, lang)}</p>
          <Reveal label={t('lessons.view.showAnswer')}>{isolateRuns(section.gist.answer, lang)}</Reveal>
        </div>
      ) : null}
      {shown ? (
        <ol className="mt-4 space-y-5" data-testid="dialogue-lines">
          {section.lines.map((line, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a lesson is a fixed list; the same text can repeat
              key={`${i}-${line.text}`}
            >
              {line.speaker ? (
                <p className="mb-0.5 text-xs text-muted">
                  {line.speaker.tr}
                  {line.speaker.target ? (
                    <>
                      {' — '}
                      <bdi dir="ltr" lang={lang}>
                        {line.speaker.target}
                      </bdi>
                    </>
                  ) : null}
                </p>
              ) : null}
              <SpokenView s={line} ctx={ctx} big />
              {line.note ? (
                <NoteBox>
                  <Md text={line.note} lang={lang} />
                </NoteBox>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <button
          type="button"
          onClick={() => setShown(true)}
          className="sl-btn-primary mt-4 rounded-lg px-3.5 py-2 text-sm font-medium"
          data-testid="show-text"
        >
          {t('lessons.view.showText')}
        </button>
      )}
    </Card>
  );
}

type Answers = Record<number, string>;

/** An exercise (PRD §7.4): choices checked exactly, written answers normalized, a dictation shown word by word. */
function ExerciseView({ section, ctx }: { section: Extract<LessonSection, { type: 'exercise' }>; ctx: Ctx }) {
  const { t } = useTranslation();
  const { lang } = ctx;
  const [answers, setAnswers] = useState<Answers>({});
  const [checked, setChecked] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const choice = section.kind === 'mcq' || section.kind === 'true_false';
  const set = (i: number, v: string) => {
    setAnswers((a) => ({ ...a, [i]: v }));
    setChecked(false);
  };
  const verdict = (i: number): Verdict | null => {
    const item = section.items[i];
    const given = answers[i];
    if (!item || given === undefined || item.answer === null) return null;
    if (choice || section.kind === 'match') return String(item.answer) === given ? 'correct' : 'incorrect';
    return gradeText(given, [String(item.answer), ...(item.accept ?? [])]);
  };
  const keyOf = (i: number) => {
    const item = section.items[i];
    if (!item || item.answer === null) return null;
    if (choice && typeof item.answer === 'number') return item.options?.[item.answer] ?? null;
    if (section.kind === 'match' && typeof item.answer === 'number') return section.pairs?.[item.answer] ?? null;
    return String(item.answer);
  };

  return (
    <Card page={section.bookRef} testid="section-exercise">
      <header className="mb-3">
        <h2 className="text-lg font-bold">
          {section.label}
          {section.cdTrack ? <span className="ms-2 text-sm font-normal text-muted">({section.cdTrack})</span> : null}
        </h2>
        <p className="mt-1">{isolateRuns(section.instruction.tr, lang)}</p>
        {section.instruction.target ? (
          <p className="sl-target text-sm text-muted" dir="ltr" lang={lang}>
            <bdi>{section.instruction.target}</bdi>
          </p>
        ) : null}
      </header>
      {section.source === 'book' ? ctx.audioFor(section.cdTrack) : null}
      {section.hint ? <TipBox>{isolateRuns(section.hint, lang)}</TipBox> : null}
      <ol className="mt-3 space-y-3">
        {section.items.map((item, i) => {
          const v = checked ? verdict(i) : null;
          const ring =
            v === 'correct'
              ? 'border-[var(--sl-ready)]'
              : v === 'almost'
                ? 'border-[var(--sl-draft)]'
                : v === 'incorrect'
                  ? 'border-danger'
                  : 'border-border';
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a lesson is a fixed list; the same text can repeat
              key={`${i}-${item.prompt}`}
              className={`rounded-lg border ${ring} bg-bg p-3`}
              data-testid="exercise-item"
            >
              {section.kind === 'dictation' ? (
                // The sentence is heard, never shown before checking (the voice reads `say`).
                <p className="text-sm text-muted">{t('lessons.view.dictationLine', { n: fmtNum(i + 1) })}</p>
              ) : (
                <p>{isolateRuns(item.prompt, lang)}</p>
              )}
              {item.prompt2 ? (
                <p className="text-sm text-muted" dir="ltr">
                  {item.prompt2}
                </p>
              ) : null}
              {choice && item.options ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {item.options.map((o, k) => (
                    <button
                      key={o}
                      type="button"
                      aria-pressed={answers[i] === String(k)}
                      onClick={() => set(i, String(k))}
                      className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm aria-pressed:border-[var(--sl-primary)] aria-pressed:bg-[var(--sl-primary-soft)]"
                    >
                      {isolateRuns(o, lang)}
                    </button>
                  ))}
                </div>
              ) : section.kind === 'match' && section.pairs ? (
                <select
                  className="mt-2 rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
                  value={answers[i] ?? ''}
                  onChange={(e) => set(i, e.target.value)}
                  aria-label={t('lessons.view.choose')}
                >
                  <option value="">{t('lessons.view.choose')}</option>
                  {section.pairs.map((p, k) => (
                    <option key={p} value={String(k)}>
                      {p}
                    </option>
                  ))}
                </select>
              ) : section.kind === 'translate' || section.kind === 'free_production' ? (
                <textarea
                  className="mt-2 min-h-16 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
                  dir="ltr"
                  lang={lang}
                  value={answers[i] ?? ''}
                  onChange={(e) => set(i, e.target.value)}
                  aria-label={t('lessons.view.yourAnswer')}
                />
              ) : (
                <input
                  className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
                  dir="ltr"
                  lang={lang}
                  value={answers[i] ?? ''}
                  placeholder={section.kind === 'dictation' ? t('lessons.view.writeWhatYouHear') : ''}
                  onChange={(e) => set(i, e.target.value)}
                  aria-label={t('lessons.view.yourAnswer')}
                />
              )}
              {v ? (
                <p
                  className={`mt-1 text-sm ${v === 'correct' ? 'text-[var(--sl-ready)]' : v === 'almost' ? 'text-[var(--sl-draft)]' : 'text-danger'}`}
                >
                  {v === 'correct' ? '✓ ' : v === 'almost' ? '≈ ' : '✗ '}
                  {t(`lessons.view.verdict.${v}`)}
                  {item.explain && v !== 'correct' ? <> — {isolateRuns(item.explain, lang)}</> : null}
                </p>
              ) : null}
              {checked && section.kind === 'dictation' && answers[i] && typeof item.answer === 'string' ? (
                <p className="mt-1 flex flex-wrap gap-1 text-sm" dir="ltr" data-testid="dictation-diff">
                  {diffWords(answers[i] ?? '', item.answer).map((d, k) => (
                    <span
                      // biome-ignore lint/suspicious/noArrayIndexKey: a lesson is a fixed list; the same text can repeat
                      key={`${k}-${d.word}`}
                      className={
                        d.kind === 'ok'
                          ? ''
                          : d.kind === 'missing'
                            ? 'text-[var(--sl-draft)] underline'
                            : 'text-danger line-through'
                      }
                    >
                      {d.kind === 'wrong' ? `${d.word}→${d.expected}` : d.word}
                    </span>
                  ))}
                </p>
              ) : null}
              {showKey && keyOf(i) ? (
                <p className="mt-1 text-sm text-muted">
                  {t('lessons.view.answer')}{' '}
                  <bdi dir="ltr" lang={lang} className="sl-target">
                    {keyOf(i)}
                  </bdi>
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        {section.kind !== 'free_production' ? (
          <button
            type="button"
            onClick={() => setChecked(true)}
            className="sl-btn-primary rounded-lg px-3.5 py-1.5 text-sm font-medium"
            data-testid="exercise-check"
          >
            {t('lessons.view.check')}
          </button>
        ) : (
          <p className="text-xs text-muted">{t('lessons.view.feedbackSoon')}</p>
        )}
        <button
          type="button"
          onClick={() => {
            setAnswers({});
            setChecked(false);
            setShowKey(false);
          }}
          className="rounded-lg border border-border px-3 py-1.5 text-sm"
        >
          {t('lessons.view.clear')}
        </button>
        {section.items.some((it) => it.answer !== null) ? (
          <button
            type="button"
            onClick={() => setShowKey((s) => !s)}
            className="rounded-lg px-3 py-1.5 text-sm text-muted hover:text-text"
          >
            {showKey ? t('lessons.view.hideAnswers') : t('lessons.view.showAnswers')}
          </button>
        ) : null}
      </div>
    </Card>
  );
}

function SummaryView({ section, ctx }: { section: Extract<LessonSection, { type: 'summary' }>; ctx: Ctx }) {
  const { t } = useTranslation();
  const { lang } = ctx;
  return (
    <section className="sl-success p-5" data-testid="section-summary">
      <h2 className="text-lg font-bold">{t('lessons.view.summary')}</h2>
      <ul className="mt-3 space-y-2">
        {section.bullets.map((b) => (
          <li key={b.label} className="flex gap-2 leading-relaxed">
            <span className="text-[var(--sl-ready)]" aria-hidden>
              ‣
            </span>
            <span>
              <strong>{isolateRuns(b.label, lang)}:</strong> {isolateRuns(b.text, lang)}
            </span>
          </li>
        ))}
      </ul>
      <Md text={section.closing} lang={lang} className="mt-3 text-sm leading-loose" />
      {section.canDo.length ? (
        <fieldset className="mt-4">
          <legend className="font-bold">{t('lessons.view.canDo')}</legend>
          <ul className="mt-2 space-y-1">
            {section.canDo.map((c) => (
              <li key={c}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="accent-[var(--sl-ready)]" />
                  {isolateRuns(c, lang)}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
    </section>
  );
}
