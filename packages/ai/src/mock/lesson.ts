import type {
  AgentBatch,
  LessonBuildInput,
  LessonBuildResult,
  LessonExtractInput,
  LessonRaw,
  LessonSection,
} from '@dozabaneh/shared';

/**
 * Deterministic stand-ins for the study-lesson tasks (ADR-049): built only from the input, valid against the task
 * checks, so tests and the offline demo can build a whole lesson without an engine. The words are placeholders.
 */
const sentence = /[.!?…]$/u;

export function mockLessonExtract(batch: AgentBatch<LessonExtractInput>): LessonRaw {
  const { pages, tracks } = batch.input;
  const lines = pages.flatMap((p) =>
    p.text
      .split('\n')
      .map((t) => t.trim())
      .filter((t) => t.length > 3)
      .map((t) => ({ page: p.id, kind: p.kind, text: t.replace(/^[–—-]\s*/u, '') })),
  );
  const said = lines.filter((l) => l.kind === 'book' && sentence.test(l.text)).slice(0, 6);
  const words = [
    ...new Set(lines.flatMap((l) => l.text.split(/[\s,.!?;:()«»"]+/u)).filter((w) => /^\p{L}{4,}$/u.test(w))),
  ];
  const workbook = lines.filter((l) => l.kind === 'workbook').slice(0, 4);
  const first = pages[0]?.id ?? 'book-001';
  return {
    title: batch.input.lesson.title.target || `Lesson ${batch.input.lesson.number}`,
    dialogues: said.length
      ? [
          {
            id: 'd1',
            page: said[0]?.page ?? first,
            cdTrack: tracks[0]?.ref ?? null,
            lines: said.map((l, i) => ({ speaker: i % 2 ? 'B' : 'A', text: l.text })),
          },
        ]
      : [],
    grammarBoxes: [
      {
        page: first,
        title: 'Grammaire',
        content: lines
          .slice(0, 2)
          .map((l) => l.text)
          .join('\n'),
      },
    ],
    vocabulary: words.slice(0, 8),
    savoirDire: said.length ? [{ function: 'Saluer', examples: said.slice(0, 2).map((l) => l.text) }] : [],
    pronunciation: null,
    exercises: workbook.length
      ? [
          {
            number: '1',
            page: workbook[0]?.page ?? first,
            source: 'workbook',
            title: 'Exercice 1',
            instruction: workbook[0]?.text ?? '',
            cdTrack: null,
            items: workbook.slice(1).map((l) => l.text),
            options: null,
          },
        ]
      : [],
    images: [],
    uncertain: [],
  };
}

const spoken = (text: string, i = 0) => ({
  text,
  ipa:
    text
      .toLowerCase()
      .replace(/[^\p{L}\s]/gu, '')
      .trim() || 'a',
  pron: `تلفظ ${i + 1}`,
  tr: `ترجمهٔ «${text.slice(0, 24)}»`,
  tr2: `(${text.slice(0, 24)})`,
});

export function mockLessonBuild(batch: AgentBatch<LessonBuildInput>): LessonBuildResult {
  const { part, raw, lesson } = batch.input;
  const lines = raw.dialogues[0]?.lines ?? [{ speaker: null, text: lesson.title.target || 'Bonjour !' }];
  const sample = lines[0]?.text ?? 'Bonjour !';
  const title = (tr: string, target = '') => ({ tr, target });
  const sections: LessonSection[] = [];
  let objectives: LessonBuildResult['objectives'];
  switch (part) {
    case 'frame':
      objectives = [0, 1, 2, 3, 4, 5].map((i) => ({
        text: `هدف ${i + 1} درس ${lesson.number}`,
        example: lines[i % lines.length]?.text ?? sample,
      }));
      sections.push(
        {
          type: 'recall',
          title: title('یادتان هست؟'),
          items: [{ prompt: 'سلام را چطور می‌گویید؟', answer: 'Bonjour', answerTr: 'سلام' }],
        },
        {
          type: 'intro',
          title: title('کشف کنید', 'Découvrez'),
          body: `این درس دربارهٔ «${lesson.title.tr || lesson.title.target}» است.`,
        },
      );
      break;
    case 'dialogue':
      sections.push({
        type: 'dialogue',
        title: title('مکالمه', 'Dialogue'),
        ...(raw.dialogues[0]?.page ? { bookRef: raw.dialogues[0].page } : {}),
        ...(raw.dialogues[0]?.cdTrack ? { cdTrack: raw.dialogues[0].cdTrack } : {}),
        gist: { question: 'این گفتگو کجا انجام می‌شود؟', answer: 'در یک موقعیت روزمره.' },
        lines: lines.map((l, i) => ({
          ...spoken(l.text, i),
          ...(l.speaker ? { speaker: title(`گوینده ${l.speaker}`, l.speaker) } : {}),
          ...(i === 0 ? { note: 'نکتهٔ معلم دربارهٔ این خط.' } : {}),
        })),
      });
      break;
    case 'words': {
      const words = raw.vocabulary.length ? raw.vocabulary : ['bonjour', 'merci'];
      sections.push(
        {
          type: 'expressions',
          title: title('عبارت‌های کاربردی', 'Savoir dire'),
          groups: [{ title: title('سلام و احوال‌پرسی', 'Saluer'), items: [spoken(sample)] }],
        },
        {
          type: 'vocab',
          title: title('واژگان درس', 'Vocabulaire'),
          groups: [
            {
              title: title('واژه‌های تازه'),
              items: words
                .slice(0, 8)
                .map((w, i) => ({ term: w, ipa: w.toLowerCase(), pron: `واژه ${i + 1}`, tr: `معنی ${w}` })),
            },
          ],
        },
      );
      break;
    }
    case 'grammar':
      sections.push({
        type: 'grammar',
        title: title('گرامر', 'Grammaire'),
        discover: {
          examples: lines.slice(0, 2).map((l) => l.text),
          question: 'چه چیز مشترکی می‌بینید؟',
          answer: 'ساختار یکسان است.',
        },
        body: 'قاعدهٔ این درس با مثال کتاب.',
        table: { columns: ['ساختار', 'مثال کتاب', 'کاربرد'], rows: [['C’est + …', sample, 'معرفی']] },
        notes: ['نکتهٔ کوتاه.'],
        warnings: [{ wrong: 'au est de', right: "à l'est de", why: 'پیش از صدادار.' }],
        examples: [spoken(sample)],
      });
      break;
    case 'pronunciation':
      sections.push({
        type: 'pronunciation',
        title: title('تلفظ', 'Prononcez'),
        body: 'قاعدهٔ تلفظ.',
        items: [{ text: sample }],
      });
      break;
    case 'book_exercises':
      sections.push({
        type: 'exercise',
        id: 'ex-1',
        kind: 'mcq',
        source: 'book',
        label: 'تمرین ۱',
        instruction: { tr: 'گزینهٔ درست را انتخاب کنید.' },
        items: [{ prompt: 'کدام درست است؟', options: [sample, 'Au revoir'], answer: 0, explain: 'طبق مکالمه.' }],
      });
      break;
    case 'extra_exercises':
      sections.push(
        {
          type: 'exercise',
          id: 'x-dict',
          kind: 'dictation',
          source: 'extra',
          label: 'دیکته',
          instruction: { tr: 'آنچه می‌شنوید بنویسید.' },
          items: lines.slice(0, 5).map((l, i) => ({ prompt: `جملهٔ ${i + 1}`, answer: l.text, say: l.text })),
        },
        {
          type: 'exercise',
          id: 'x-tr',
          kind: 'translate',
          source: 'extra',
          label: 'ترجمه',
          instruction: { tr: 'به زبان کتاب ترجمه کنید.' },
          items: [{ prompt: 'سلام!', prompt2: 'Hello!', answer: 'Bonjour !' }],
        },
        {
          type: 'exercise',
          id: 'x-free',
          kind: 'free_production',
          source: 'extra',
          label: 'نوبت شما',
          instruction: { tr: 'سفر دوروزه به اصفهان و کاشان را شرح دهید.' },
          items: [{ prompt: 'روز اول کجا می‌روید؟', answer: null }],
        },
      );
      break;
    case 'summary':
      sections.push({
        type: 'summary',
        bullets: [{ label: 'ساختار اصلی', text: sample }],
        closing: 'اگر توانستید این‌ها را بگویید، درس را گرفته‌اید.',
        canDo: ['سلام کنم'],
      });
      break;
  }
  return { ...(objectives ? { objectives } : {}), sections, uncertain: [] };
}
