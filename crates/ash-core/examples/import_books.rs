use std::path::PathBuf;
use std::process;
use std::time::{SystemTime, UNIX_EPOCH};

use ash_core::db::open_database;
use ash_core::knowledge::resolve_citation_against_books;
use ash_core::library::{
    DEFAULT_TILE_CACHE_MAX_BYTES, PdfEngine, UpdateBookMetadataInput, import_pdf_book_from_path,
    list_library_books, update_library_book_metadata,
};
use ash_storage::{resolve_windows_data_root, validate_safe_rel_path};
use uuid::Uuid;

struct CliArgs {
    project_root: PathBuf,
    pdfium_path: Option<PathBuf>,
    pdf_path: Option<PathBuf>,
    title: Option<String>,
    authors: Option<String>,
    aliases: Option<Vec<String>>,
    offset: Option<i32>,
    inspect_toc: bool,
    verify_citations: Vec<String>,
}

fn parse_args() -> Result<CliArgs, String> {
    let mut args = std::env::args().skip(1);
    let mut project_root = PathBuf::from(".");
    let mut pdfium_path: Option<PathBuf> = None;
    let mut pdf_path: Option<PathBuf> = None;
    let mut title: Option<String> = None;
    let mut authors: Option<String> = None;
    let mut aliases: Option<Vec<String>> = None;
    let mut offset: Option<i32> = None;
    let mut inspect_toc = false;
    let mut verify_citations = Vec::new();

    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--project-root" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --project-root".to_string())?;
                project_root = PathBuf::from(val);
            }
            "--pdfium" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --pdfium".to_string())?;
                pdfium_path = Some(PathBuf::from(val));
            }
            "--pdf" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --pdf".to_string())?;
                pdf_path = Some(PathBuf::from(val));
            }
            "--title" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --title".to_string())?;
                title = Some(val);
            }
            "--authors" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --authors".to_string())?;
                authors = Some(val);
            }
            "--aliases" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --aliases".to_string())?;
                let parsed: Vec<String> = val
                    .split('|')
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .collect();
                aliases = Some(parsed);
            }
            "--offset" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --offset".to_string())?;
                let parsed = val
                    .parse::<i32>()
                    .map_err(|_| format!("invalid --offset integer: {val}"))?;
                offset = Some(parsed);
            }
            "--inspect-toc" => {
                inspect_toc = true;
            }
            "--verify-citation" => {
                let val = args
                    .next()
                    .ok_or_else(|| "missing value after --verify-citation".to_string())?;
                verify_citations.push(val);
            }
            other => {
                return Err(format!("unknown argument: {other}"));
            }
        }
    }

    Ok(CliArgs {
        project_root,
        pdfium_path,
        pdf_path,
        title,
        authors,
        aliases,
        offset,
        inspect_toc,
        verify_citations,
    })
}

fn current_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn run() -> Result<(), String> {
    let cli = parse_args()?;
    let layout = resolve_windows_data_root(&cli.project_root)
        .map_err(|e| format!("resolve_windows_data_root failed: {e}"))?;
    let db_path = layout.db_dir.join("anesthesia.sqlite");
    let mut conn = open_database(&db_path, &layout.backups_dir)
        .map_err(|e| format!("open_database failed: {e}"))?;

    let effective_pdfium = cli.pdfium_path.or_else(|| {
        let candidate = cli
            .project_root
            .join("src-tauri")
            .join("vendor")
            .join("pdfium")
            .join("win-x64")
            .join("pdfium.dll");
        candidate.is_file().then_some(candidate)
    });

    let pdf_engine = PdfEngine::new(effective_pdfium, DEFAULT_TILE_CACHE_MAX_BYTES)
        .map_err(|e| format!("PdfEngine::new failed: {e}"))?;

    if let Some(pdf_path) = cli.pdf_path.as_deref() {
        let now_ms = current_epoch_ms();
        let imported = import_pdf_book_from_path(&mut conn, &layout, &pdf_engine, pdf_path, now_ms)
            .map_err(|e| format!("import_pdf_book_from_path failed: {e}"))?;

        let mut book = imported.book;
        let wants_meta_update = cli.title.is_some()
            || cli.authors.is_some()
            || cli.aliases.is_some()
            || cli.offset.is_some();

        if wants_meta_update {
            let input = UpdateBookMetadataInput {
                title: cli.title.unwrap_or_else(|| book.title.clone()),
                authors: cli.authors.unwrap_or_else(|| book.authors.clone()),
                citation_aliases: cli.aliases.unwrap_or_else(|| book.citation_aliases.clone()),
                page_label_offset: cli.offset.unwrap_or(book.page_label_offset),
            };
            let update_ms = current_epoch_ms().max(now_ms);
            book = update_library_book_metadata(&mut conn, &book.id, input, update_ms)
                .map_err(|e| format!("update_library_book_metadata failed: {e}"))?;
        }

        let book_uuid =
            Uuid::parse_str(&book.id).map_err(|e| format!("invalid book UUID {}: {e}", book.id))?;
        let safe_rel = validate_safe_rel_path(&book.file_rel_path)
            .map_err(|e| format!("validate_safe_rel_path failed: {e}"))?;
        let disk_path = layout.root.join(safe_rel);
        let file_size = std::fs::metadata(&disk_path)
            .map(|m| m.len())
            .unwrap_or(book.file_size_bytes);

        let _ = pdf_engine
            .open_book(book_uuid, disk_path)
            .map_err(|e| format!("open_book inspect failed: {e}"))?;

        let mut sample_labels = Vec::new();
        for probe in [0u32, 15, 21, 144] {
            if probe < book.page_count
                && let Ok(window) = pdf_engine.get_page_metrics_window(book_uuid, probe, 1)
                && let Some(metric) = window.into_iter().next()
            {
                sample_labels.push(format!("p{}={:?}", probe, metric.label));
            }
        }

        let toc_items = pdf_engine.extract_toc(book_uuid).unwrap_or_default();
        let _ = pdf_engine.close_book(book_uuid);

        println!("IMPORTED_BOOK:");
        println!("  id: {}", book.id);
        println!("  deduplicated: {}", imported.deduplicated);
        println!("  title: {}", book.title);
        println!("  authors: {}", book.authors);
        println!("  page_count: {}", book.page_count);
        println!("  file_size_bytes: {file_size}");
        println!("  page_label_offset: {}", book.page_label_offset);
        println!("  citation_aliases: {:?}", book.citation_aliases);
        println!("  file_rel_path: {}", book.file_rel_path);
        println!("  sample_labels: [{}]", sample_labels.join(", "));
        println!("  toc_top_count: {}", toc_items.len());
        if cli.inspect_toc {
            for (i, item) in toc_items.iter().take(12).enumerate() {
                println!(
                    "    toc[{i}]: {:?} -> page={:?} (children={})",
                    item.title,
                    item.page_index,
                    item.children.len()
                );
            }
        }
    }

    if !cli.verify_citations.is_empty() {
        let books = list_library_books(&conn)
            .map_err(|e| format!("list_library_books failed: {e}"))?;
        println!("VERIFY_CITATIONS (books={}):", books.len());
        for raw_cit in &cli.verify_citations {
            match resolve_citation_against_books(raw_cit, &books, Some(&pdf_engine)) {
                Some(res) => {
                    println!(
                        "  [MATCH] {raw_cit:?} => book={:?} ({}) page_index={} (1-based pdf p.{}) printed={:?} conf={}",
                        res.book_title,
                        res.book_id,
                        res.page_index,
                        res.page_index + 1,
                        res.printed_page,
                        res.confidence
                    );
                }
                None => {
                    println!("  [NONE]  {raw_cit:?}");
                }
            }
        }
    }

    Ok(())
}

fn main() {
    if let Err(err) = run() {
        eprintln!("Error: {err}");
        process::exit(1);
    }
}
