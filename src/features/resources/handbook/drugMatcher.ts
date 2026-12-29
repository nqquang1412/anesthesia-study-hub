import type { IsoDrugClass } from '../model';

export interface CatalogDrugEntry {
  itemId: string;
  title: string;
  isoClass?: IsoDrugClass;
  highAlert?: boolean;
}

export interface MentionedDrug {
  itemId: string;
  shortName: string;
  title: string;
  isoClass?: IsoDrugClass;
  highAlert?: boolean;
}

const EXTRA_DRUG_ALIASES: Record<string, readonly string[]> = {
  propofol: ['diprivan'],
  succinylcholine: ['suxamethonium'],
  norepinephrine: ['noradrenaline', 'noradrenalin', 'levophed'],
  'tranexamic acid': ['txa', 'axit tranexamic', 'acid tranexamic'],
  lidocaine: ['lignocaine', 'xylocaine', 'lidocain'],
  bupivacaine: ['marcaine', 'bupivacain'],
  ephedrine: ['ephedrin'],
  phenylephrine: ['phenylephrin'],
  atropine: ['atropin'],
  morphine: ['morphin'],
  rocuronium: ['esmeron', 'zemuron'],
  cisatracurium: ['nimbex'],
  sugammadex: ['bridion'],
  dexmedetomidine: ['precedex', 'dexmedetomidin'],
  ondansetron: ['zofran'],
  remifentanil: ['ultiva'],
  midazolam: ['dormicum', 'versed'],
  etomidate: ['etomidat'],
  ketamine: ['ketamin'],
  neostigmine: ['neostigmin'],
  fentanyl: ['fentanil'],
};

function foldAscii(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractShortName(title: string): string {
  const beforeDot = title.split('·')[0]?.trim() ?? title.trim();
  const base = beforeDot.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return base || beforeDot;
}

function buildAliasesForDrug(entry: CatalogDrugEntry): string[] {
  const beforeDot = entry.title.split('·')[0]?.trim() ?? entry.title.trim();
  const aliases = new Set<string>();

  const primary = foldAscii(extractShortName(entry.title));
  if (primary.length >= 3) aliases.add(primary);

  const parenMatches = beforeDot.matchAll(/\(([^)]+)\)/g);
  for (const m of parenMatches) {
    for (const part of m[1].split(/[,/·]/)) {
      const cleaned = foldAscii(part.trim());
      if (cleaned.length >= 3) aliases.add(cleaned);
    }
  }

  const extras = EXTRA_DRUG_ALIASES[primary];
  if (extras) {
    for (const alias of extras) {
      const cleaned = foldAscii(alias);
      if (cleaned.length >= 3) aliases.add(cleaned);
    }
  }

  return [...aliases];
}

function findFirstAliasIndex(foldedText: string, aliases: readonly string[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const alias of aliases) {
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`);
    const match = pattern.exec(foldedText);
    if (match && match.index < best) {
      best = match.index;
    }
  }
  return best;
}

/**
 * Tìm các thuốc GMHS có trong Sổ tay xuất hiện trong câu hỏi/lời giải MCQ đã mở khóa.
 * Hàm thuần, chỉ so khớp trên văn bản đã giải mã, sắp xếp theo thứ tự xuất hiện đầu tiên.
 */
export function findMentionedDrugs(
  texts: readonly (string | null | undefined)[],
  catalogDrugs: readonly CatalogDrugEntry[],
  maxCount = 6,
): MentionedDrug[] {
  if (catalogDrugs.length === 0 || texts.length === 0) return [];
  const combined = foldAscii(texts.filter(Boolean).join(' \n '));
  if (!combined.trim()) return [];

  const hits: { pos: number; drug: MentionedDrug }[] = [];
  const seen = new Set<string>();

  for (const entry of catalogDrugs) {
    if (seen.has(entry.itemId)) continue;
    const aliases = buildAliasesForDrug(entry);
    const pos = findFirstAliasIndex(combined, aliases);
    if (Number.isFinite(pos)) {
      seen.add(entry.itemId);
      hits.push({
        pos,
        drug: {
          itemId: entry.itemId,
          shortName: extractShortName(entry.title),
          title: entry.title,
          isoClass: entry.isoClass,
          highAlert: entry.highAlert,
        },
      });
    }
  }

  hits.sort((a, b) => a.pos - b.pos || a.drug.shortName.localeCompare(b.drug.shortName, 'vi'));
  return hits.slice(0, maxCount).map((h) => h.drug);
}

/**
 * Tìm một thẻ thuốc trong Sổ tay khớp chính xác hoặc chứa tên thuật ngữ đang tra trong TermInspectorCard.
 */
export function findMatchingDrugForTerm(
  term: string | null | undefined,
  catalogDrugs: readonly CatalogDrugEntry[],
): MentionedDrug | null {
  if (!term || !term.trim() || catalogDrugs.length === 0) return null;
  const matches = findMentionedDrugs([term], catalogDrugs, 1);
  return matches[0] ?? null;
}
