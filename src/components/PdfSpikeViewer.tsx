import { invoke } from '@tauri-apps/api/core';
import { Fragment, useEffect, useRef, useState } from 'react';
import { buildPdfTileUrl } from '../lib/protocol';

export interface PdfCharBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPageTextLayout {
  page_index: number;
  width_pt: number;
  height_pt: number;
  spans: PdfCharBox[];
}

export interface PdfSpikeViewerProps {
  bookId: string;
  pageCount: number;
  pageIndex?: number;
  scalePermille?: number;
  onMeasureTtfrMs: (ms: number) => void;
  onMetricsRefresh?: () => void;
  onError?: (message: string) => void;
}

export function PdfSpikeViewer({
  bookId,
  pageCount,
  pageIndex = 0,
  scalePermille = 1500,
  onMeasureTtfrMs,
  onMetricsRefresh,
  onError,
}: PdfSpikeViewerProps) {
  const safePage = Math.max(0, Math.min(pageCount - 1, pageIndex));
  const tileUrl = buildPdfTileUrl(bookId, safePage, scalePermille);
  const [layout, setLayout] = useState<PdfPageTextLayout | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const renderStartedRef = useRef<number>(performance.now());

  useEffect(() => {
    let cancelled = false;
    renderStartedRef.current = performance.now();
    setIsLoading(true);

    invoke<PdfPageTextLayout>('spike_get_page_text_layout', {
      bookId,
      pageIndex: safePage,
    })
      .then((res) => {
        if (!cancelled) {
          setLayout(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onError?.(String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bookId, safePage, scalePermille, onError]);

  const widthPt = layout?.width_pt ?? 612;
  const heightPt = layout?.height_pt ?? 792;
  const widthPct = `${Math.round((scalePermille / 1000) * 100)}%`;

  return (
    <div className="flex w-full justify-center overflow-auto rounded-md border p-4" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}>
      <div
        className="pdf-page-surface relative shrink-0 select-text shadow-sm"
        style={{
          width: widthPct,
          maxWidth: `${Math.round((scalePermille / 1000) * 760)}px`,
          minWidth: '280px',
          aspectRatio: `${widthPt} / ${heightPt}`,
          backgroundColor: '#FFFFFF',
        }}
      >
        <img
          src={tileUrl}
          alt={`Trang PDF ${safePage + 1}`}
          draggable={false}
          onLoad={() => {
            const elapsed = performance.now() - renderStartedRef.current;
            setIsLoading(false);
            onMeasureTtfrMs(elapsed);
            onMetricsRefresh?.();
          }}
          onError={() => {
            setIsLoading(false);
            onError?.(`Không thể nạp ảnh trang ${safePage + 1} qua giao thức ashpdf://`);
          }}
          className="pointer-events-none block h-full w-full select-none"
        />

        <div
          aria-label="Lớp chữ chọn văn bản PDF"
          className="absolute inset-0 overflow-hidden"
        >
          {layout?.spans.map((span, idx) => (
            <Fragment key={`${safePage}-${idx}`}>
              <span
                className="pdf-text-span absolute block overflow-hidden whitespace-pre select-text"
                style={{
                  left: `${span.x * 100}%`,
                  top: `${span.y * 100}%`,
                  width: `${Math.max(span.w * 100, 0.4)}%`,
                  height: `${Math.max(span.h * 100, 0.8)}%`,
                  fontSize: `${Math.max(span.h * 100 * 0.92, 0.5)}cqh`,
                  lineHeight: 1,
                  color: 'transparent',
                }}
              >
                {span.text}
              </span>
              {' '}
            </Fragment>
          ))}
        </div>

        {isLoading && (
          <div
            className="font-mono absolute right-2 top-2 rounded px-2 py-1 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(12, 14, 18, 0.78)',
              color: '#F1F5F9',
            }}
          >
            Đang dựng trang {safePage + 1}...
          </div>
        )}
      </div>
    </div>
  );
}
