import { invoke } from '@tauri-apps/api/core';
import type { NormalizedRect } from '../../../lib/tauriApi';
import type { Source, Step } from '../model';

type Key = { itemId: string; revisionId: string };
export type Cited = {
  sourceId: string;
  value: string;
  anchorIds: string[];
  corroborated?: boolean;
  supplementary?: boolean;
};
type Level = 'primary' | 'additional';
export type Dose = {
  rowId: string;
  displayGroup: string;
  purpose: string;
  population: string;
  route: string;
  column: 'first' | 'second' | 'supplementary';
  level: Level;
  amount: Cited;
  unit: string | null;
  notes: Cited[];
};
type Timing = {
  condition: string;
  level: Level;
  time: Cited;
  unit: string | null;
  qualitative: boolean;
  notes: Cited[];
};
export type Expression =
  | { kind: 'symbol'; id: string }
  | { kind: 'coefficient'; value: string; unit: string | null; anchorIds: string[] }
  | { kind: 'sqrt'; operand: Expression }
  | { kind: 'cases'; branches: { condition: string; expression: Expression; anchorIds: string[] }[] }
  | { kind: 'binary'; op: 'add' | 'subtract' | 'multiply' | 'divide'; left: Expression; right: Expression };
export type Lookup = { label: string; value: string; anchorIds: string[] };
export type GuidelineRec = {
  section: string;
  statement: Cited;
  strength?: string;
  textbookAnchorIds?: string[];
};
export type Content =
  | {
      kind: 'drug';
      class: Cited;
      forms: Cited[];
      doses: Dose[];
      onset: Timing[];
      duration: Timing[];
      cautions: Cited[];
      missing: string[];
    }
  | {
      kind: 'formula';
      result: string;
      expression: Expression;
      symbols: { id: string; label: string; unit: string | null; domain: string; anchorIds: string[] }[];
      unit: string | null;
      limits: Cited[];
      reference: Lookup[];
    }
  | { kind: 'score'; criteria: Lookup[]; total: string; interpretations: Lookup[] }
  | { kind: 'flowchart'; nodes: Step[] }
  | {
      kind: 'guideline';
      organization: string;
      publishedYear: number;
      supersedes?: string;
      keyUpdates: Cited[];
      recommendations: GuidelineRec[];
      thresholds?: Lookup[];
      pitfalls?: Cited[];
    };

export type QuickSummary = Key & {
  kind: Content['kind'];
  title: string;
  aliases: string[];
  group: string;
  r1: (Key & { sha256: string; targetKind?: 'osce' | 'score' | 'formula' }) | null;
};

export type QuickCatalog = { items: QuickSummary[]; skipped: number; pausedRun?: string };
export type QuickTarget = Key & { kind: 'quick' };
// Chỉ dùng để ghi nhãn. Đích và khung luôn lấy lại qua quick_source.
export type PageLabel = Pick<Edition, 'editionId' | 'edition' | 'language'> & { number: number };
export type QuickDetail = QuickSummary & {
  reviewedOn: string;
  language: 'vi';
  scope: string;
  sources: Source[];
  anchors: { anchorId: string; sourceId: string; location: string; labels?: PageLabel[] }[];
  content: Content;
};

export type QuickPage = {
  pdfPage: number;
  pageIndex: number;
  printedLabel: string | null;
  translationNote: string | null;
  rects: NormalizedRect[];
};
type Edition = { editionId: string; title: string; edition: string; language: 'vi' | 'en' };
export type QuickMatch = Edition & (
  | { status: 'verified'; bookId: string; fileSha256: string; pageCount: number; pages: QuickPage[] }
  | {
      status: 'notInLibrary' | 'differentEdition' | 'missingFile' | 'invalidFile' | 'digestMismatch'
        | 'invalidPdf' | 'pageCountMismatch' | 'invalidPage' | 'changed';
    }
);
export type QuickSource = {
  storeGeneration: number;
  status: 'citationOnly' | 'editions';
  results: QuickMatch[];
};

export const quickList = () => invoke<QuickCatalog>('quick_list');
export const quickGet = ({ itemId, revisionId }: Key) =>
  invoke<QuickDetail>('quick_get', { itemId, revisionId });
export const quickSource = ({ itemId, revisionId }: Key, anchorId: string) =>
  invoke<QuickSource>('quick_source', { itemId, revisionId, anchorId });

export type QuickPreview = {
  handleId: string;
  bookId: string;
  fileSha256: string;
  storeGeneration: number;
  pageCount: number;
  firstPageWidthPt: number;
  firstPageHeightPt: number;
};

export function previewSource(
  { itemId, revisionId }: Key,
  anchorId: string,
  choice: { editionId: string; bookId?: string } | undefined,
  current: QuickPreview | undefined,
) {
  return invoke<QuickSource & { preview?: QuickPreview }>('quick_source', {
    itemId, revisionId, anchorId,
    preview: {
      editionId: choice?.editionId, bookId: choice?.bookId,
      currentBookId: current?.bookId, currentHandleId: current?.handleId, currentGeneration: current?.storeGeneration,
    },
  });
}
