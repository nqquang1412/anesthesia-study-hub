import { describe, expect, it } from 'vitest';
import {
  hasValidClozeMarkup,
  parseClozeSegments,
  toggleClozeTokenAt,
  tokenizeClozeInteractive,
  unwrapClozeBlankAt,
  wrapSelectionAsCloze,
} from './cloze';

describe('parseClozeSegments', () => {
  it('parses_text_and_cloze_blanks_with_optional_hints_and_nfc_normalization', () => {
    const nfdAnswer = 'Ta\u0306ng huye\u0302\u0301t a\u0301p'.normalize('NFD');
    const template = `Dấu hiệu sớm: {{c1::${nfdAnswer}::mạch}} và {{c2::Naloxone}}.`;

    const segments = parseClozeSegments(template);
    expect(segments).toEqual([
      { kind: 'text', text: 'Dấu hiệu sớm: ' },
      {
        kind: 'blank',
        text: `{{c1::${nfdAnswer}::mạch}}`,
        index: 1,
        answer: nfdAnswer.normalize('NFC'),
        hint: 'mạch',
      },
      { kind: 'text', text: ' và ' },
      {
        kind: 'blank',
        text: '{{c2::Naloxone}}',
        index: 2,
        answer: 'Naloxone',
      },
      { kind: 'text', text: '.' },
    ]);
  });

  it('keeps_malformed_or_unclosed_markers_as_literal_text_without_dropping_characters', () => {
    const raw = 'Trước {{c0::sai}} giữa {{c1::}} cuối {{c1::chưa đóng';
    expect(parseClozeSegments(raw)).toEqual([{ kind: 'text', text: raw }]);
    expect(parseClozeSegments('')).toEqual([]);
  });
});

describe('wrapSelectionAsCloze', () => {
  it('wraps_selection_with_explicit_or_auto_incremented_cloze_index', () => {
    const source = 'Propofol làm giảm sức cản mạch hệ thống.';
    const wrappedFirst = wrapSelectionAsCloze(source, 0, 8);
    expect(wrappedFirst).toBe('{{c1::Propofol}} làm giảm sức cản mạch hệ thống.');

    const secondStart = wrappedFirst.indexOf('sức cản mạch');
    const secondEnd = secondStart + 'sức cản mạch'.length;
    expect(wrapSelectionAsCloze(wrappedFirst, secondStart, secondEnd)).toBe(
      '{{c1::Propofol}} làm giảm {{c2::sức cản mạch}} hệ thống.',
    );

    expect(wrapSelectionAsCloze(source, 8, 0, 3)).toBe(
      '{{c3::Propofol}} làm giảm sức cản mạch hệ thống.',
    );
  });

  it('preserves_outer_whitespace_and_ignores_empty_or_whitespace_selection', () => {
    expect(wrapSelectionAsCloze('Tiêm Propofol tĩnh mạch', 4, 14, 1)).toBe(
      'Tiêm {{c1::Propofol}} tĩnh mạch',
    );
    expect(wrapSelectionAsCloze('Tiêm Propofol', 4, 5, 1)).toBe('Tiêm Propofol');
    expect(wrapSelectionAsCloze('Tiêm Propofol', 4, 4, 1)).toBe('Tiêm Propofol');
  });
});

describe('hasValidClozeMarkup', () => {
  it('validates_cloze_markup_matching_rust_rules', () => {
    expect(hasValidClozeMarkup('Thuốc đối kháng là {{c1::Naloxone}}.')).toBe(true);
    expect(hasValidClozeMarkup('Liều nạp {{c1::2,5 mg/kg::Dantrolene}}')).toBe(true);

    expect(hasValidClozeMarkup('')).toBe(false);
    expect(hasValidClozeMarkup('Chỉ có văn bản thường')).toBe(false);
    expect(hasValidClozeMarkup('{{c0::Naloxone}}')).toBe(false);
    expect(hasValidClozeMarkup('{{c1::   }}')).toBe(false);
    expect(hasValidClozeMarkup('{{c1::chưa đóng')).toBe(false);
    expect(hasValidClozeMarkup('{{c1::{{c2::lồng}}}}')).toBe(false);
    expect(hasValidClozeMarkup('{{c1::hợp lệ}} nhưng {{c0::lỗi}}')).toBe(false);
  });
});

describe('tokenizeClozeInteractive & toggleClozeTokenAt', () => {
  it('tokenizes_vietnamese_words_dosages_ions_and_existing_blanks_preserving_offsets', () => {
    const template = 'Bolus {{c1::Dantrolene}} 2,5 mg/kg, theo dõi EtCO₂ và K+.';
    const tokens = tokenizeClozeInteractive(template);
    const wordsAndBlanks = tokens.filter((t) => t.kind !== 'other');

    expect(wordsAndBlanks.map((t) => [t.kind, t.answer ?? t.text])).toEqual([
      ['word', 'Bolus'],
      ['blank', 'Dantrolene'],
      ['word', '2,5'],
      ['word', 'mg/kg'],
      ['word', 'theo'],
      ['word', 'dõi'],
      ['word', 'EtCO₂'],
      ['word', 'và'],
      ['word', 'K+'],
    ]);
    for (const tok of tokens) {
      expect(template.slice(tok.start, tok.end)).toBe(tok.text);
    }
  });

  it('toggles_word_to_cloze_and_unwraps_blank_cleanly', () => {
    const base = 'Bolus Lipid Emulsion 20% tĩnh mạch.';
    const t0 = tokenizeClozeInteractive(base);
    const lipid = t0.find((t) => t.text === 'Lipid')!;
    const s1 = toggleClozeTokenAt(base, lipid.start, lipid.end);
    expect(s1).toBe('Bolus {{c1::Lipid}} Emulsion 20% tĩnh mạch.');

    const t1 = tokenizeClozeInteractive(s1);
    const pct = t1.find((t) => t.text === '20%')!;
    const s2 = toggleClozeTokenAt(s1, pct.start, pct.end);
    expect(s2).toBe('Bolus {{c1::Lipid}} Emulsion {{c2::20%}} tĩnh mạch.');

    const t2 = tokenizeClozeInteractive(s2);
    const blank1 = t2.find((t) => t.kind === 'blank' && t.answer === 'Lipid')!;
    const s3 = toggleClozeTokenAt(s2, blank1.start, blank1.end);
    expect(s3).toBe('Bolus Lipid Emulsion {{c2::20%}} tĩnh mạch.');
    expect(unwrapClozeBlankAt(s3, 99, 100)).toBe(s3);
  });
});
