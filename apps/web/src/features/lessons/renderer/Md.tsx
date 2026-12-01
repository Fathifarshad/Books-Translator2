import type { Root, Text } from 'mdast';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { SKIP, visit } from 'unist-util-visit';

/**
 * A run of Latin-script text (the book's language) inside Persian: from its first letter to its last letter, digit or
 * sentence mark, so «C'est au nord de l'île.» keeps its full stop on the right side (BRAND_GUIDE §4).
 */
const LATIN = /[A-Za-zÀ-ÖØ-öø-ÿŒœ](?:[A-Za-zÀ-ÖØ-öø-ÿŒœ0-9'’\-\s.,!?;:…/+_‿]*[A-Za-zÀ-ÖØ-öø-ÿŒœ0-9.!?…])?/gu;

/** Splits a string into Persian text and isolated LTR runs (for plain strings outside Markdown). */
export function isolateRuns(text: string, lang: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(LATIN)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(
      <bdi key={at} dir="ltr" lang={lang} className="sl-target">
        {m[0]}
      </bdi>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** remark plugin: every Latin run in a text node becomes `<bdi dir="ltr" lang>`. */
function remarkIsolate(lang: string) {
  return () => (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || index === undefined) return;
      LATIN.lastIndex = 0;
      if (!LATIN.test(node.value)) return;
      LATIN.lastIndex = 0;
      const parts: unknown[] = [];
      let last = 0;
      for (const m of node.value.matchAll(LATIN)) {
        const at = m.index ?? 0;
        if (at > last) parts.push({ type: 'text', value: node.value.slice(last, at) });
        parts.push({
          type: 'isolate',
          data: { hName: 'bdi', hProperties: { dir: 'ltr', lang, className: ['sl-target'] } },
          children: [{ type: 'text', value: m[0] }],
        });
        last = at + m[0].length;
      }
      if (last < node.value.length) parts.push({ type: 'text', value: node.value.slice(last) });
      parent.children.splice(index, 1, ...(parts as never[]));
      return [SKIP, index + parts.length];
    });
  };
}

const schema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'bdi'],
  attributes: { ...defaultSchema.attributes, bdi: ['dir', 'lang', 'className'] },
};

/** Markdown in the explanation language with the book's language isolated; sanitized (SPEC §16). */
export function Md({ text, lang, className = '' }: { text: string; lang: string; className?: string }) {
  return (
    <div className={`sl-md ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkIsolate(lang)]} rehypePlugins={[[rehypeSanitize, schema]]}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
