import PDFDocument from 'pdfkit';

/**
 * A synthetic language textbook for tests (ADR-049): original text, never a real book. Each page is a list of lines;
 * the first line is set larger, like a page head.
 */
export function textbookPdf(pages: string[][]): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A5', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    pages.forEach((lines, i) => {
      if (i) doc.addPage();
      lines.forEach((line, k) => {
        doc.fontSize(k === 0 ? 18 : 11).text(line, 40, 40 + k * 30);
      });
    });
    doc.end();
  });
}

export const TEXTBOOK = [
  [
    'Sommaire',
    'Unité 1 Rencontres',
    'Leçon 1 Bienvenue ! 3',
    'Leçon 2 Qui est-ce ? 5',
    'Unité 2 Portraits',
    'Leçon 3 Ça va ? 7',
  ],
  ['UNITÉ 1', 'Rencontres', 'Une unité pour se présenter et saluer les gens.'],
  [
    'Leçon 1',
    'Bienvenue !',
    '– Bonjour, je suis Léa.',
    '– Bonjour Léa, moi c’est Hugo.',
    '– Tu habites à Lyon ?',
    '– Non, j’habite à Nantes.',
    'Écoutez le dialogue (cd1-2) et répondez.',
  ],
  ['Leçon 1', 'Savoir dire', 'Saluer quelqu’un et se présenter avec son prénom et sa ville.'],
  ['Leçon 2', 'Qui est-ce ?', 'Regardez les photos et dites qui est sur chaque image du livre.'],
  ['Leçon 2', 'Grammaire', 'Le verbe être au présent avec les pronoms sujets et des exemples.'],
  ['UNITÉ 2', 'Leçon 3', 'Ça va ?', 'Écoutez et répétez les salutations avec les bonnes intonations.'],
  ['Alphabet', 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z et les accents.'],
];

export const WORKBOOK = [
  [
    'Leçon 1',
    'Complétez les phrases avec le bon mot de la liste suivante.',
    'Je suis ___ Nantes.',
    'Tu habites ___ Lyon ?',
  ],
  ['Leçon 2', 'Associez les questions et les réponses de la colonne de droite.'],
  ['Leçon 3', 'Écrivez trois salutations pour le matin, le soir et la nuit.'],
];
