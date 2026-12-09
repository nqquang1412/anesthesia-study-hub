pub mod citation_resolver;
pub mod term_index;

pub use citation_resolver::{
    ParsedCitation, ResolvedCitation, parse_reference_source, resolve_citation_against_books,
};
pub use term_index::{
    KnowledgeError, KnowledgeIndex, KnowledgeIndexStats, MatchedTermSpan, TermEvidenceItem,
    TermSourceKind,
};
