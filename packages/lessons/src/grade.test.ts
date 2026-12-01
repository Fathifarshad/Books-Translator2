import { describe, expect, it } from 'vitest';
import { diffWords, gradeText, normalizeAnswer } from './grade';

describe('checking answers', () => {
  it('ignores case, apostrophe style, spacing, guillemets and the final mark', () => {
    expect(normalizeAnswer('  C’est au NORD de l’île . ')).toBe("c'est au nord de l'île");
    expect(normalizeAnswer('«Vous avez une chambre ?»')).toBe('vous avez une chambre');
    expect(gradeText("c'est au nord de l'ile", ["C'est au nord de l'île."])).toBe('almost');
    expect(gradeText('C’est au nord de l’île', ["C'est au nord de l'île."])).toBe('correct');
    expect(gradeText('au est de', ["à l'est de"])).toBe('incorrect');
    expect(gradeText('', ['x'])).toBe('incorrect');
  });

  it('accepts any of the accepted answers', () => {
    expect(gradeText('On va au restaurant', ['Nous allons au restaurant', 'On va au restaurant'])).toBe('correct');
  });

  it('shows a dictation word by word', () => {
    expect(diffWords('je suis a Nantes', 'Je suis à Nantes.')).toEqual([
      { word: 'je', kind: 'ok' },
      { word: 'suis', kind: 'ok' },
      { word: 'a', kind: 'wrong', expected: 'à' },
      { word: 'nantes', kind: 'ok' },
    ]);
    expect(diffWords('je Nantes', 'je suis à Nantes').map((d) => d.kind)).toEqual(['ok', 'missing', 'missing', 'ok']);
    expect(diffWords('je suis bien à Nantes', 'je suis à Nantes').map((d) => d.kind)).toEqual([
      'ok',
      'ok',
      'extra',
      'ok',
      'ok',
    ]);
  });
});
