//! Đóng gói nén DEFLATE học liệu tĩnh `quick/v1/` tại thời điểm biên dịch để giữ nguyên
//! tệp JSON dễ kiểm toán trong Git và ghim SHA-256 nguyên bản khi nạp, đồng thời giảm
//! ~1,7 MiB dung lượng `.rodata` không nén trong `libash_app.so` trên Android ARM64.
use std::env;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let v1_dir = manifest_dir.join("src/resources/quick/v1");
    let editions_path = v1_dir.join("editions.json");
    let items_dir = v1_dir.join("items");

    println!("cargo:rerun-if-changed={}", editions_path.display());
    println!("cargo:rerun-if-changed={}", items_dir.display());

    let out_path = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR")).join("quick_v1.zip");
    let out_file = fs::File::create(&out_path).expect("create quick_v1.zip");
    let mut writer = zip::ZipWriter::new(out_file);
    let opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .compression_level(Some(9));

    let editions_bytes = fs::read(&editions_path).expect("read quick/v1/editions.json");
    writer
        .start_file("editions.json", opts)
        .expect("start editions.json");
    writer
        .write_all(&editions_bytes)
        .expect("write editions.json");

    let mut entries: Vec<PathBuf> = fs::read_dir(&items_dir)
        .expect("read quick/v1/items")
        .filter_map(|res| res.ok().map(|e| e.path()))
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
        .collect();
    entries.sort();

    for path in entries {
        println!("cargo:rerun-if-changed={}", path.display());
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .expect("utf-8 item filename");
        let bytes = fs::read(&path).expect("read quick item json");
        writer
            .start_file(format!("items/{file_name}"), opts)
            .expect("start item entry");
        writer.write_all(&bytes).expect("write item entry");
    }

    writer.finish().expect("finish quick_v1.zip");
}
