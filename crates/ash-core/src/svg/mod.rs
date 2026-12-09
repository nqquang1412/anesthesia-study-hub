pub mod renderer;
pub mod validator;

pub use renderer::{AshSvgRenderer, RENDERER_PROFILE_ID, RenderedSvgPng};
pub use validator::{
    STRICT_SVG_PROFILE_ID, StrictSvgLimits, ValidatedSvgDocument, validate_strict_svg_profile,
};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SvgError {
    #[error("svg validation failed: {0}")]
    Validation(&'static str),
    #[error("invalid font data: {0}")]
    InvalidFontData(&'static str),
    #[error("invalid svg target dimensions")]
    InvalidDimensions,
    #[error("svg parse failed")]
    ParseFailed,
    #[error("svg pixmap allocation failed")]
    PixmapAllocFailed,
    #[error("svg png encode failed")]
    EncodeFailed,
    #[error("svg png output exceeds maximum size")]
    OutputTooLarge,
}
