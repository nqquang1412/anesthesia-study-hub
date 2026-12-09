use ash_core::svg::{
    AshSvgRenderer, RENDERER_PROFILE_ID, STRICT_SVG_PROFILE_ID, StrictSvgLimits, SvgError,
    ValidatedSvgDocument, validate_strict_svg_profile,
};

fn svg_fixture(inner: &str) -> Vec<u8> {
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10">{inner}</svg>"#
    )
    .into_bytes()
}

#[test]
fn validates_and_renders_static_svg_with_vietnamese_arial_text_via_arimo() {
    assert_eq!(STRICT_SVG_PROFILE_ID, "gmhs-svg-v1");
    assert_eq!(RENDERER_PROFILE_ID, "resvg-inproc-arimo-gmhs-svg-v1");

    let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120" role="img" aria-label="Airway capnography">
  <rect x="8" y="6" width="304" height="14" rx="4" fill="#147d73"/>
  <text x="16" y="56" fill="#102633" font-family="Arial" font-size="22" font-weight="400">Đường thở khó</text>
  <text x="16" y="96" fill="#102633" font-family="Arial" font-size="22" font-weight="700">EtCO2 35 mmHg</text>
</svg>"##
        .as_bytes();

    let validated = validate_strict_svg_profile(svg, &StrictSvgLimits::default())
        .expect("valid Vietnamese Arial SVG should pass gmhs-svg-v1");
    assert_eq!(
        validated,
        ValidatedSvgDocument {
            width: 320,
            height: 120,
            aria_label: Some("Airway capnography".to_owned()),
            has_text_elements: true,
        }
    );

    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo fonts must initialize");
    let rendered = renderer
        .render_svg_to_png(svg, 1500)
        .expect("SVG must render at 1.5x scale");

    assert_eq!(rendered.width, 480);
    assert_eq!(rendered.height, 180);
    assert!(
        rendered
            .png_bytes
            .starts_with(b"\x89PNG\r\n\x1a\n"),
        "output must have PNG signature"
    );

    let decoded = image::load_from_memory(&rendered.png_bytes)
        .expect("PNG output must decode cleanly")
        .to_rgba8();
    assert_eq!(decoded.dimensions(), (480, 180));

    // Verify both regular (400) Vietnamese text and bold (700) text rendered opaque dark glyphs
    // onto the transparent background region below the top header bar (y >= 45).
    let mut regular_dark_pixels = 0usize;
    for y in 48..98 {
        for x in 16..460 {
            let px = decoded.get_pixel(x, y);
            if px[3] > 0 && px[0] < 80 && px[1] < 80 && px[2] < 80 {
                regular_dark_pixels += 1;
            }
        }
    }
    assert!(
        regular_dark_pixels > 100,
        "expected Arimo Regular Vietnamese glyphs in text region, got {regular_dark_pixels} dark pixels"
    );

    let mut bold_dark_pixels = 0usize;
    for y in 108..162 {
        for x in 16..460 {
            let px = decoded.get_pixel(x, y);
            if px[3] > 0 && px[0] < 80 && px[1] < 80 && px[2] < 80 {
                bold_dark_pixels += 1;
            }
        }
    }
    assert!(
        bold_dark_pixels > 100,
        "expected Arimo Bold text glyphs in second text region, got {bold_dark_pixels} dark pixels"
    );
}

#[test]
fn rejects_dtd_entities_external_href_script_and_oversized_svg() {
    let limits = StrictSvgLimits::default();
    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo fonts must initialize");

    let dtd_svg = br#"<!DOCTYPE svg [<!ENTITY xxe "boom">]><svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10"/>"#;
    assert_eq!(
        validate_strict_svg_profile(dtd_svg, &limits),
        Err(SvgError::Validation("markup-declaration"))
    );
    assert_eq!(
        renderer.render_svg_to_png(dtd_svg, 1000),
        Err(SvgError::Validation("markup-declaration"))
    );

    let entity_decl_svg = br#"<!ENTITY xxe "boom"><svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10"/>"#;
    assert_eq!(
        validate_strict_svg_profile(entity_decl_svg, &limits),
        Err(SvgError::Validation("markup-declaration"))
    );

    let script_svg = svg_fixture("<script>alert(1)</script>");
    assert_eq!(
        validate_strict_svg_profile(&script_svg, &limits),
        Err(SvgError::Validation("element"))
    );

    for forbidden_elem in [
        r#"<foreignObject width="10" height="10"/>"#,
        r#"<image href="file:///etc/passwd"/>"#,
        r##"<use href="#g1"/>"##,
    ] {
        let candidate = svg_fixture(forbidden_elem);
        assert_eq!(
            validate_strict_svg_profile(&candidate, &limits),
            Err(SvgError::Validation("element")),
            "expected element rejection for {forbidden_elem}"
        );
    }

    let missing_paint_ref = svg_fixture(r##"<rect width="10" height="10" fill="url(#missing)"/>"##);
    assert_eq!(
        validate_strict_svg_profile(&missing_paint_ref, &limits),
        Err(SvgError::Validation("paint-reference"))
    );

    let mut bom_svg = vec![0xEF, 0xBB, 0xBF];
    bom_svg.extend_from_slice(&svg_fixture(""));
    assert_eq!(
        validate_strict_svg_profile(&bom_svg, &limits),
        Err(SvgError::Validation("xml-character"))
    );

    let oversized = vec![b' '; 128 * 1024 + 1];
    assert_eq!(
        validate_strict_svg_profile(&oversized, &limits),
        Err(SvgError::Validation("byte-limit"))
    );

    let deep_svg = svg_fixture(&format!("{}{}", "<g>".repeat(24), "</g>".repeat(24)));
    assert_eq!(
        validate_strict_svg_profile(&deep_svg, &limits),
        Err(SvgError::Validation("depth-limit"))
    );

    let bad_font_family = svg_fixture(
        r##"<text x="1" y="8" font-family="Times New Roman" font-size="8" font-weight="400">x</text>"##,
    );
    assert_eq!(
        validate_strict_svg_profile(&bad_font_family, &limits),
        Err(SvgError::Validation("attribute-value"))
    );

    let fractional_dim =
        br#"<svg xmlns="http://www.w3.org/2000/svg" width="12.5" height="10" viewBox="0 0 20 10"/>"#;
    assert_eq!(
        validate_strict_svg_profile(fractional_dim, &limits),
        Err(SvgError::Validation("dimension"))
    );
}

#[test]
fn renderer_rejects_mismatched_font_buffers_and_enforces_pixel_caps() {
    assert!(matches!(
        AshSvgRenderer::from_font_bytes(b"", b""),
        Err(SvgError::InvalidFontData(_))
    ));
    assert!(matches!(
        AshSvgRenderer::from_font_bytes(b"not-a-ttf", b"not-a-ttf"),
        Err(SvgError::InvalidFontData(_))
    ));

    let arimo_regular = include_bytes!("../assets/fonts/svg/Arimo-Regular.ttf");
    let arimo_bold = include_bytes!("../assets/fonts/svg/Arimo-Bold.ttf");
    assert!(matches!(
        AshSvgRenderer::from_font_bytes(arimo_regular, arimo_regular),
        Err(SvgError::InvalidFontData(_))
    ));
    assert!(matches!(
        AshSvgRenderer::from_font_bytes(arimo_bold, arimo_regular),
        Err(SvgError::InvalidFontData(_))
    ));

    let renderer =
        AshSvgRenderer::new_with_bundled_arimo().expect("bundled Arimo fonts must initialize");

    // 4000x4000 at scale_permille = 3000 would request 12000x12000; renderer must
    // proportionally clamp dimensions so width <= 4096, height <= 4096, and
    // width * height <= 16_777_216 without panicking or OOM.
    let large_square_svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="4000" viewBox="0 0 4000 4000"><rect x="100" y="100" width="3800" height="3800" fill="#147d73"/></svg>"##;
    let rendered = renderer
        .render_svg_to_png(large_square_svg, 3000)
        .expect("overscaled 4000x4000 SVG must clamp cleanly to pixel caps");
    assert_eq!(rendered.width, 4096);
    assert_eq!(rendered.height, 4096);
    assert!((rendered.width as u64) * (rendered.height as u64) <= 16_777_216);
    assert!(rendered.png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));

    let decoded = image::load_from_memory(&rendered.png_bytes)
        .expect("clamped 4096x4096 PNG must decode")
        .to_rgba8();
    assert_eq!(decoded.dimensions(), (4096, 4096));

    // Also verify aspect ratio preservation on non-square overscaled SVGs (4000x2000 @ 3.0x -> 4096x2048).
    let wide_svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="2000" viewBox="0 0 4000 2000"><rect width="4000" height="2000" fill="#102633"/></svg>"##;
    let wide_rendered = renderer
        .render_svg_to_png(wide_svg, 3000)
        .expect("overscaled wide SVG must clamp proportionally");
    assert_eq!(wide_rendered.width, 4096);
    assert_eq!(wide_rendered.height, 2048);
}
