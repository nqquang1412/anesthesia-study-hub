pub mod citation_resolver;
pub mod term_index;

pub use citation_resolver::{
    ParsedCitation, ResolvedCitation, parse_reference_source, parse_reference_sources,
    resolve_citation_against_books, split_reference_sources,
};
pub use term_index::{
    KnowledgeError, KnowledgeIndex, KnowledgeIndexStats, MatchedTermSpan, TermEvidenceItem,
    TermSourceKind,
};
