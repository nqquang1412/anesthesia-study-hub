use std::fmt;
use std::sync::Arc;

use resvg::tiny_skia;
use resvg::usvg::{self, FontFamily, fontdb};

use crate::svg::SvgError;
use crate::svg::validator::{StrictSvgLimits, validate_strict_svg_profile};

/// Canonical renderer profile identifier pairing in-process `resvg` + bundled
/// `Arimo` fonts with `gmhs-svg-v1`.
pub const RENDERER_PROFILE_ID: &str = "resvg-inproc-arimo-gmhs-svg-v1";

const ARIMO_REGULAR_TTF: &[u8] = include_bytes!("../../assets/fonts/svg/Arimo-Regular.ttf");
const ARIMO_BOLD_TTF: &[u8] = include_bytes!("../../assets/fonts/svg/Arimo-Bold.ttf");

const MAX_FONT_BYTES: usize = 8 * 1024 * 1024;
const MAX_DIMENSION: u32 = 4096;
const MAX_PIXELS: u64 = 16_777_216;
const MAX_OUTPUT_PNG_BYTES: usize = 16 * 1024 * 1024;
const MIN_SCALE_PERMILLE: u32 = 500;
const MAX_SCALE_PERMILLE: u32 = 3000;

/// Rendered RGBA PNG bytes and verified pixel dimensions from [`AshSvgRenderer`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenderedSvgPng {
    pub png_bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// In-process offline SVG-to-PNG rasterizer backed by an isolated `fontdb::Database`
/// containing only caller-verified bundled `Arimo` fonts (weights 400 and 700).
#[derive(Clone)]
pub struct AshSvgRenderer {
    fontdb: Arc<fontdb::Database>,
}

impl fmt::Debug for AshSvgRenderer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AshSvgRenderer")
            .field("face_count", &self.fontdb.faces().count())
            .finish()
    }
}

fn contains_arimo_family_with_weight(db: &fontdb::Database, expected_weight: u16) -> bool {
    db.faces().any(|face| {
        face.weight.0 == expected_weight
            && face.style == fontdb::Style::Normal
            && face
                .families
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("Arimo"))
    })
}

fn build_font_resolver() -> usvg::FontResolver<'static> {
    usvg::FontResolver {
        select_font: Box::new(|font: &usvg::Font, fontdb: &mut Arc<fontdb::Database>| {
            let mut families: Vec<fontdb::Family<'_>> =
                Vec::with_capacity(font.families().len() + 1);
            for family in font.families() {
                match family {
                    FontFamily::Named(name) if name.eq_ignore_ascii_case("Arial") => {
                        families.push(fontdb::Family::Name("Arimo"));
                    }
                    FontFamily::SansSerif => {
                        families.push(fontdb::Family::Name("Arimo"));
                    }
                    FontFamily::Serif => families.push(fontdb::Family::Serif),
                    FontFamily::Cursive => families.push(fontdb::Family::Cursive),
                    FontFamily::Fantasy => families.push(fontdb::Family::Fantasy),
                    FontFamily::Monospace => families.push(fontdb::Family::Monospace),
                    FontFamily::Named(name) => families.push(fontdb::Family::Name(name.as_str())),
                }
            }
            families.push(fontdb::Family::Name("Arimo"));

            let query = fontdb::Query {
                families: &families,
                weight: fontdb::Weight(font.weight()),
                stretch: font.stretch().into(),
                style: font.style().into(),
            };
            fontdb.query(&query)
        }),
        select_fallback: usvg::FontResolver::default_fallback_selector(),
    }
}

fn build_rejecting_href_resolver() -> usvg::ImageHrefResolver<'static> {
    usvg::ImageHrefResolver {
        resolve_data: Box::new(|_mime, _data, _opts| None),
        resolve_string: Box::new(|_href, _opts| None),
    }
}

/// Computes bounded `(target_w, target_h)` from intrinsic SVG dimensions and
/// `scale_permille` clamped to `[500, 3000]`.
///
/// If scaled dimensions exceed `MAX_DIMENSION` (4096) or `MAX_PIXELS` (16_777_216),
/// both axes are scaled down proportionally so aspect ratio is preserved and
/// pixmap allocation never panics or OOMs (for example, `4000x4000` at
/// `scale_permille = 3000` clamps cleanly to `(4096, 4096)`).
fn compute_target_dimensions(
    intrinsic_w: u32,
    intrinsic_h: u32,
    scale_permille: u32,
) -> Result<(u32, u32), SvgError> {
    if intrinsic_w == 0 || intrinsic_h == 0 {
        return Err(SvgError::InvalidDimensions);
    }
    let clamped_scale = u64::from(scale_permille.clamp(MIN_SCALE_PERMILLE, MAX_SCALE_PERMILLE));
    let mut target_w = ((u64::from(intrinsic_w) * clamped_scale) + 500) / 1000;
    let mut target_h = ((u64::from(intrinsic_h) * clamped_scale) + 500) / 1000;
    target_w = target_w.max(1);
    target_h = target_h.max(1);

    let max_dim = u64::from(MAX_DIMENSION);
    if target_w > max_dim || target_h > max_dim {
        if target_w >= target_h {
            target_h = (target_h * max_dim / target_w).max(1);
            target_w = max_dim;
        } else {
            target_w = (target_w * max_dim / target_h).max(1);
            target_h = max_dim;
        }
    }

    let pixels = target_w.saturating_mul(target_h);
    if pixels > MAX_PIXELS {
        let scale_down = ((MAX_PIXELS as f64) / (pixels as f64)).sqrt();
        target_w = ((target_w as f64 * scale_down).floor() as u64).max(1);
        target_h = ((target_h as f64 * scale_down).floor() as u64).max(1);
    }

    let w = u32::try_from(target_w).map_err(|_| SvgError::InvalidDimensions)?;
    let h = u32::try_from(target_h).map_err(|_| SvgError::InvalidDimensions)?;
    if w == 0
        || h == 0
        || w > MAX_DIMENSION
        || h > MAX_DIMENSION
        || u64::from(w) * u64::from(h) > MAX_PIXELS
    {
        return Err(SvgError::InvalidDimensions);
    }
    Ok((w, h))
}

impl AshSvgRenderer {
    /// Initializes an isolated renderer using the statically bundled `Arimo-Regular.ttf`
    /// and `Arimo-Bold.ttf` fonts. Never loads system fonts.
    pub fn new_with_bundled_arimo() -> Result<Self, SvgError> {
        Self::from_font_bytes(ARIMO_REGULAR_TTF, ARIMO_BOLD_TTF)
    }

    /// Initializes an isolated renderer from explicit `Arimo` regular (400) and
    /// bold (700) TrueType byte buffers. Never calls `load_system_fonts()`.
    pub fn from_font_bytes(regular_ttf: &[u8], bold_ttf: &[u8]) -> Result<Self, SvgError> {
        if regular_ttf.is_empty() || bold_ttf.is_empty() {
            return Err(SvgError::InvalidFontData("empty font buffer"));
        }
        if regular_ttf.len() > MAX_FONT_BYTES || bold_ttf.len() > MAX_FONT_BYTES {
            return Err(SvgError::InvalidFontData("font buffer exceeds 8 MiB"));
        }

        let mut db = fontdb::Database::new();
        db.load_font_data(regular_ttf.to_vec());
        let after_regular = db.faces().count();
        if after_regular == 0 || !contains_arimo_family_with_weight(&db, 400) {
            return Err(SvgError::InvalidFontData(
                "regular font must contain normal Arimo weight 400",
            ));
        }

        db.load_font_data(bold_ttf.to_vec());
        let after_bold = db.faces().count();
        if after_bold <= after_regular || !contains_arimo_family_with_weight(&db, 700) {
            return Err(SvgError::InvalidFontData(
                "bold font must contain normal Arimo weight 700",
            ));
        }

        db.set_sans_serif_family("Arimo");
        db.set_serif_family("Arimo");
        db.set_monospace_family("Arimo");
        db.set_cursive_family("Arimo");
        db.set_fantasy_family("Arimo");

        Ok(Self {
            fontdb: Arc::new(db),
        })
    }

    /// Validates `svg_bytes` against `gmhs-svg-v1` and renders it into a PNG buffer.
    ///
    /// `scale_permille` is clamped to `[500, 3000]` (0.5x..3.0x), and target pixel
    /// dimensions are proportionally clamped to `MAX_DIMENSION = 4096` and
    /// `MAX_PIXELS = 16_777_216` so overscaled inputs (such as `4000x4000` at
    /// `scale_permille = 3000`) clamp safely to `(4096, 4096)` without panicking or OOM.
    pub fn render_svg_to_png(
        &self,
        svg_bytes: &[u8],
        scale_permille: u32,
    ) -> Result<RenderedSvgPng, SvgError> {
        let validated = validate_strict_svg_profile(svg_bytes, &StrictSvgLimits::default())?;
        let (target_w, target_h) =
            compute_target_dimensions(validated.width, validated.height, scale_permille)?;

        let svg_str = std::str::from_utf8(svg_bytes).map_err(|_| SvgError::ParseFailed)?;
        let xml_opt = usvg::roxmltree::ParsingOptions {
            allow_dtd: false,
            ..Default::default()
        };
        let xml_tree = usvg::roxmltree::Document::parse_with_options(svg_str, xml_opt)
            .map_err(|_| SvgError::ParseFailed)?;

        let default_size = usvg::Size::from_wh(target_w as f32, target_h as f32)
            .ok_or(SvgError::InvalidDimensions)?;
        let options = usvg::Options {
            resources_dir: None,
            dpi: 96.0,
            font_family: "Arimo".to_owned(),
            font_size: 12.0,
            languages: vec!["en".to_owned()],
            shape_rendering: usvg::ShapeRendering::default(),
            text_rendering: usvg::TextRendering::default(),
            image_rendering: usvg::ImageRendering::default(),
            default_size,
            image_href_resolver: build_rejecting_href_resolver(),
            font_resolver: build_font_resolver(),
            fontdb: Arc::clone(&self.fontdb),
            style_sheet: None,
            max_depth: usvg::DEFAULT_MAX_DEPTH,
        };

        let tree =
            usvg::Tree::from_xmltree(&xml_tree, &options).map_err(|_| SvgError::ParseFailed)?;

        let orig_size = tree.size();
        let fitted = orig_size.scale_to(default_size);
        let transform = tiny_skia::Transform::from_scale(
            fitted.width() / orig_size.width(),
            fitted.height() / orig_size.height(),
        );

        let mut pixmap =
            tiny_skia::Pixmap::new(target_w, target_h).ok_or(SvgError::PixmapAllocFailed)?;
        resvg::render(&tree, transform, &mut pixmap.as_mut());

        let png_bytes = pixmap.encode_png().map_err(|_| SvgError::EncodeFailed)?;
        if png_bytes.is_empty() || png_bytes.len() > MAX_OUTPUT_PNG_BYTES {
            return Err(SvgError::OutputTooLarge);
        }

        Ok(RenderedSvgPng {
            png_bytes,
            width: target_w,
            height: target_h,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_send_sync<T: Send + Sync>() {}

    #[test]
    fn renderer_is_send_and_sync_and_scales_within_bounds() {
        assert_send_sync::<AshSvgRenderer>();
        assert_eq!(compute_target_dimensions(320, 120, 1500), Ok((480, 180)));
        assert_eq!(compute_target_dimensions(100, 100, 100), Ok((50, 50)));
        assert_eq!(compute_target_dimensions(4000, 4000, 3000), Ok((4096, 4096)));
        assert_eq!(compute_target_dimensions(4000, 2000, 3000), Ok((4096, 2048)));
        assert_eq!(
            compute_target_dimensions(0, 100, 1000),
            Err(SvgError::InvalidDimensions)
        );
    }
}
