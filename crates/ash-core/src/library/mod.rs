pub mod cross_book;
pub mod folio_locator;
pub mod pdf_engine;
pub mod search;
pub mod store;
pub mod tile_cache;

pub use folio_locator::{FOLIO_CACHE_FILE, PageResolutionSource, ResolvedPdfPage};
pub use pdf_engine::{
    CitationPageLookupRequest, DEFAULT_TEXT_LAYOUT_CACHE_PAGES, DEFAULT_TILE_CACHE_MAX_BYTES,
    MAX_LINKS_PER_PAGE, MAX_OPEN_DOCUMENTS, MAX_TOC_DEPTH, MAX_TOC_ITEMS, PdfBookMetadata,
    PdfCharBox, PdfEngine, PdfError, PdfLinkTarget, PdfMemoryStats, PdfPageLink, PdfPageMetrics,
    PdfPageTextLayout, PdfTocItem, open_and_verify_pdf_file, sanitize_pdf_external_url,
};
pub use search::{NormalizedRect, PdfSearchBatchResult, PdfSearchHit};
pub use store::{
    BookImportResult, CreateHighlightInput, HIGHLIGHT_COLORS, LIBRARY_BOOK_FTS_ENTITY_KIND,
    LIBRARY_BOOKMARK_FTS_ENTITY_KIND, LIBRARY_HIGHLIGHT_FTS_ENTITY_KIND, LibraryBookRecord,
    LibraryBookmarkRecord, LibraryHighlightRecord, LibraryStoreError, NormalizedHighlightRect,
    ReadingPositionRecord, TOMBSTONE_TTL_MS, UpdateBookMetadataInput, UpdateHighlightInput,
    create_bookmark, create_highlight, delete_bookmark, delete_highlight, delete_library_book,
    get_library_book, get_reading_position, import_pdf_book_from_path, list_bookmarks,
    list_highlights, list_library_books, register_imported_pdf_in_library,
    suggest_highlight_term_tags, update_bookmark, update_highlight, update_library_book_metadata,
    upsert_reading_position,
};
pub use tile_cache::{TileCacheKey, TileLruCache, TileRegion};
