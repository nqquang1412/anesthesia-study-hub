import type { Catalog, IsoDrugClass, Kind } from '../model';
import { findMentionedDrugs } from './drugMatcher';

export type ResourceMatchScope = 'page' | 'chapter';

export interface RelatedResourceLink {
  itemId: string;
  title: string;
  kind: Kind;
  isoClass?: IsoDrugClass;
  highAlert?: boolean;
  matchScope: ResourceMatchScope;
}

export interface FindRelatedResourcesInput {
  pageTexts: readonly (string | null | undefined)[];
  chapterTexts: readonly (string | null | undefined)[];
  items: Catalog['items'];
  maxCount?: number;
}

const BUILTIN_RESOURCE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  // 10 OSCE flowcharts (verified itemIds from crates/ash-core/src/resources/r1|r2|r3/*.json)
  'dd84ca13-dbb3-5627-b384-95d68ed5fb1d': [
    'local anesthetic systemic toxicity',
    'local anaesthetic systemic toxicity',
    'ngo doc thuoc te',
    'intralipid',
    'nhu tuong lipid',
    'lipid emulsion',
    'lipid 20',
    'ngung tim do thuoc te',
    'bupivacaine toxicity',
    'ropivacaine toxicity',
  ],
  'e1ce958a-6456-5281-8b3c-4c9d024f5f5c': [
    'malignant hyperthermia',
    'sot cao ac tinh',
    'dantrolene',
    'dantrolen',
    'ryanodine',
    'ryr1',
  ],
  '17f28e85-e1e1-5404-9c35-436cdf55cc13': [
    'difficult airway',
    'duong tho kho',
    'cico',
    'cannot intubate',
    'fona',
    'cricothyroidotomy',
    'mo mang nhan giap',
    'das 2015',
    'das 2025',
    'dat noi khi quan kho',
  ],
  '41a2e6db-f127-52d8-8ae1-dc98f71f3976': [
    'anaphylaxis',
    'phan ve',
    'soc phan ve',
    'tryptase',
    'rcuk',
    'anaphylactic shock',
  ],
  'e9cba968-a130-599f-ad3e-93a2c724bfdb': [
    'cardiac arrest',
    'ngung tuan hoan',
    'ngung tim',
    'acls',
    'pulseless',
    'rung that',
    'vo tam thu',
    'asystole',
    'hoat dong dien vo mach',
  ],
  '90a562cb-8aa5-5067-a8f9-e3e97a68e610': [
    'laryngospasm',
    'co that thanh quan',
    'larson notch',
    'dau larson',
  ],
  '9aed4c9d-caa9-54b2-a4db-a4daf7302e51': [
    'bronchospasm',
    'co that phe quan',
    'status asthmaticus',
    'hen phe quan cap',
  ],
  '8239567e-4e04-5a57-8afb-4f10596ee6a0': [
    'high spinal',
    'total spinal',
    'te tuy song cao',
    'te tuy song toan bo',
    'high neuraxial',
  ],
  '8beffcd7-681d-5f16-9141-f346614f967d': [
    'major hemorrhage',
    'major haemorrhage',
    'massive hemorrhage',
    'massive transfusion',
    'xuat huyet nang',
    'chay mau o at',
    'truyen mau khoi luong lon',
    'rotem',
  ],
  'd4d6c3c3-4cb7-55d6-a482-0aa1a2ec8034': [
    'esophageal intubation',
    'oesophageal intubation',
    'unrecognized esophageal',
    'dat nham thuc quan',
    'noi khi quan thuc quan',
    'puma',
  ],
  // 20 Scores & Formulas (verified itemIds from crates/ash-core/src/resources/r1|r2|r3/*.json)
  '09df0180-a11a-5626-ab45-3e957188ef34': [
    'apfel',
    'ponv',
    'buon non va non sau mo',
    'non sau phau thuat',
  ],
  '54cf7133-0b26-5d09-bdc2-bc5b87d410ea': [
    'stop-bang',
    'stop bang',
    'obstructive sleep apnea',
    'ngung tho khi ngu',
    'osa',
  ],
  '5a635641-0ca2-5ad5-9d06-37aeb3beb344': [
    'rcri',
    'revised cardiac risk',
    'lee index',
    'chi so nguy co tim mach',
  ],
  'ca885ca6-269b-58cc-baaf-e45adc495a08': [
    'qsofa',
    'quick sofa',
    'sepsis-3',
    'nhiem khuan huyet',
  ],
  '7f477efa-f74c-5c90-9d8d-8718567c9200': [
    'frail scale',
    'frailty',
    'thang diem suy yeu',
  ],
  'e9f83a79-f52d-5678-b207-a71c48c68d8a': [
    'devine',
    'ideal body weight',
    'can nang ly tuong',
    'ibw',
  ],
  'dfcfc746-fdc6-5c07-a2cd-eafcc0ba040e': [
    'adjusted body weight',
    'can nang hieu chinh',
    'abw',
  ],
  '1a4b2bc9-e80f-5ef4-8037-dc645aaf934e': [
    'nhu tuong lipid',
    'lipid 20%',
    'lipid 20',
    'intralipid',
    'lipid emulsion',
    'ngo doc thuoc te',
  ],
  '26c4db88-c4f9-44d2-ac8c-74334b1402ac': [
    'aldrete',
    'tieu chuan xuat phong hoi tinh',
    'pacu discharge',
  ],
  '45bc20a6-2a46-4f17-8630-d4d1e8bd7341': [
    'ariscat',
    'bien chung ho hap sau mo',
    'postoperative pulmonary complication',
  ],
  '078580a8-2044-431a-af89-ea474bde2d48': [
    'caprini',
    'huyet khoi tinh mach sau',
    'vte risk',
    'thuyen tac huyet khoi',
  ],
  '1d8ba907-daf8-40aa-8673-d334965bd108': [
    'child-pugh',
    'child pugh',
    'child-turcotte',
    'xo gan',
    'suy gan',
  ],
  '78f45108-7572-4d5c-88f8-9ffb49c5adcb': [
    'cockcroft-gault',
    'cockcroft gault',
    'creatinine clearance',
    'do thanh thai creatinin',
  ],
  '2ce66019-b046-4c82-967a-a0a25b62ad7e': [
    'el-ganzouri',
    'el ganzouri',
    'egri',
    'mallampati',
    'khoang cam giap',
  ],
  '92bc8032-eda7-4903-a34e-a0a49a10cc22': [
    'glasgow coma',
    'thang diem glasgow',
    'gcs',
  ],
  '9309746b-8a41-4b09-9e5e-65400d1e77df': [
    'holliday-segar',
    'holliday segar',
    'quy tac 4-2-1',
    '4-2-1 rule',
    'dich duy tri',
  ],
  'f0f3df31-552e-4c94-afd6-ba0e4b010df0': [
    'lung-protective',
    'lung protective',
    'thong khi bao ve phoi',
    'tidal volume',
    'ardsnet',
  ],
  'e33cca1f-3bec-43bd-b578-53525f5dd740': [
    'mabl',
    'maximum allowable blood loss',
    'luong mau mat toi da cho phep',
    'allowable blood loss',
  ],
  '2f28d72f-8fa4-44d9-b878-be1cf59b50f2': [
    'parkland',
    'bong nang',
    'bu dich bong',
    'burn resuscitation',
    'tbsa',
  ],
  '17596b65-6f03-4b55-ba03-10c1fdadb5e9': [
    'bom tiem dien',
    'van mach',
    'syringe pump',
    'mcg/kg/min',
    'mcg/kg/phut',
    'toc do truyen van mach',
  ],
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

function buildKeywordsForItem(item: Catalog['items'][number]): string[] {
  const mapped = BUILTIN_RESOURCE_KEYWORDS[item.itemId];
  if (mapped && mapped.length > 0) {
    return mapped.map(foldAscii);
  }
  const beforeSep = item.title.split(/[·—]/)[0]?.trim() ?? item.title.trim();
  const base = foldAscii(beforeSep.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim());
  return base.length >= 4 ? [base] : [];
}

function findFirstKeywordIndex(foldedText: string, keywords: readonly string[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const kw of keywords) {
    if (!kw) continue;
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(kw)}(?![a-z0-9])`);
    const match = pattern.exec(foldedText);
    if (match && match.index < best) {
      best = match.index;
    }
  }
  return best;
}

function kindPriority(kind: Kind, highAlert?: boolean): number {
  if (kind === 'osce') return 0;
  if (kind === 'drug') return highAlert ? 1 : 2;
  return 3;
}

interface RankedHit {
  scopeOrder: number;
  kindOrder: number;
  pos: number;
  link: RelatedResourceLink;
}

/**
 * Đối chiếu xác định danh mục OSCE / thuốc ISO 26825 / thang điểm & công thức với
 * văn bản nhẹ đã có sẵn trong RAM (highlights, tiêu đề chương, preview QBank/Flashcard).
 * Hàm thuần, 0 gọi PDFium, 0 IPC mới, bỏ qua mục đang xung đột đồng bộ.
 */
export function findRelatedResources({
  pageTexts,
  chapterTexts,
  items,
  maxCount = 6,
}: FindRelatedResourcesInput): RelatedResourceLink[] {
  const limit = Math.max(0, Math.trunc(maxCount));
  if (limit === 0 || items.length === 0) return [];

  const eligible = items.filter((item) => !item.conflict);
  if (eligible.length === 0) return [];

  const pageFolded = foldAscii(pageTexts.filter(Boolean).join(' \n '));
  const chapterFolded = foldAscii(chapterTexts.filter(Boolean).join(' \n '));
  if (!pageFolded.trim() && !chapterFolded.trim()) return [];

  const drugs = eligible.filter((item) => item.kind === 'drug');
  const nonDrugs = eligible.filter((item) => item.kind !== 'drug');

  const seen = new Set<string>();
  const ranked: RankedHit[] = [];

  if (pageFolded.trim() && drugs.length > 0) {
    const hits = findMentionedDrugs(pageTexts, drugs, drugs.length);
    hits.forEach((hit, idx) => {
      seen.add(hit.itemId);
      ranked.push({
        scopeOrder: 0,
        kindOrder: kindPriority('drug', hit.highAlert),
        pos: idx,
        link: {
          itemId: hit.itemId,
          title: hit.title,
          kind: 'drug',
          isoClass: hit.isoClass,
          highAlert: hit.highAlert,
          matchScope: 'page',
        },
      });
    });
  }

  if (chapterFolded.trim() && drugs.length > 0) {
    const hits = findMentionedDrugs(chapterTexts, drugs, drugs.length);
    hits.forEach((hit, idx) => {
      if (seen.has(hit.itemId)) return;
      seen.add(hit.itemId);
      ranked.push({
        scopeOrder: 1,
        kindOrder: kindPriority('drug', hit.highAlert),
        pos: idx,
        link: {
          itemId: hit.itemId,
          title: hit.title,
          kind: 'drug',
          isoClass: hit.isoClass,
          highAlert: hit.highAlert,
          matchScope: 'chapter',
        },
      });
    });
  }

  for (const item of nonDrugs) {
    if (seen.has(item.itemId)) continue;
    const keywords = buildKeywordsForItem(item);
    if (keywords.length === 0) continue;

    const pagePos = pageFolded.trim() ? findFirstKeywordIndex(pageFolded, keywords) : Number.POSITIVE_INFINITY;
    if (Number.isFinite(pagePos)) {
      seen.add(item.itemId);
      ranked.push({
        scopeOrder: 0,
        kindOrder: kindPriority(item.kind),
        pos: pagePos,
        link: {
          itemId: item.itemId,
          title: item.title,
          kind: item.kind,
          matchScope: 'page',
        },
      });
      continue;
    }

    const chapterPos = chapterFolded.trim() ? findFirstKeywordIndex(chapterFolded, keywords) : Number.POSITIVE_INFINITY;
    if (Number.isFinite(chapterPos)) {
      seen.add(item.itemId);
      ranked.push({
        scopeOrder: 1,
        kindOrder: kindPriority(item.kind),
        pos: chapterPos,
        link: {
          itemId: item.itemId,
          title: item.title,
          kind: item.kind,
          matchScope: 'chapter',
        },
      });
    }
  }

  ranked.sort(
    (a, b) =>
      a.scopeOrder - b.scopeOrder ||
      a.kindOrder - b.kindOrder ||
      a.pos - b.pos ||
      a.link.title.localeCompare(b.link.title, 'vi'),
  );

  return ranked.slice(0, limit).map((entry) => entry.link);
}
