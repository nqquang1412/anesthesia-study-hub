pub mod citation_resolver;
pub mod study_links;
pub mod term_index;

pub use citation_resolver::{
    ParsedCitation, ResolvedCitation, parse_reference_source, parse_reference_sources,
    resolve_citation_against_books, resolve_citation_against_books_in_dir,
    split_reference_sources,
};
pub use study_links::{
    BookFlashcardStudyLink, BookQuestionStudyLink, BookStudyLinksSeed, BookStudyLinksSnapshot,
    finalize_book_study_links, list_book_study_links, load_book_study_links_seed,
};
pub use term_index::{
    KnowledgeError, KnowledgeIndex, KnowledgeIndexStats, MatchedTermSpan, TermEvidenceItem,
    TermSourceKind,
};
