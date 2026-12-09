pub mod pdf_engine;
pub mod search;
pub mod tile_cache;

pub use pdf_engine::{
    DEFAULT_TEXT_LAYOUT_CACHE_PAGES, DEFAULT_TILE_CACHE_MAX_BYTES, MAX_OPEN_DOCUMENTS,
    MAX_TOC_DEPTH, MAX_TOC_ITEMS, PdfBookMetadata, PdfCharBox, PdfEngine, PdfError,
    PdfMemoryStats, PdfPageMetrics, PdfPageTextLayout, PdfTocItem,
};
pub use search::{NormalizedRect, PdfSearchBatchResult, PdfSearchHit};
pub use tile_cache::{TileCacheKey, TileLruCache, TileRegion};
