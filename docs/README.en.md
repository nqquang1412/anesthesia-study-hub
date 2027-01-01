<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./design/github/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./design/github/wordmark-light.svg">
    <img alt="Anesthesia Study Hub RS" src="./design/github/wordmark-light.svg" height="76">
  </picture>

  <p><strong>A 100% offline study workspace for Anesthesiology residents and exam prep on Windows Portable &amp; Android</strong></p>

  <p>
    <a href="../README.md">Tiếng Việt</a> · <strong>English</strong>
    &nbsp;|&nbsp;
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/latest">Download v0.7.0</a> ·
    <a href="./guides/huong-dan-nguoi-hoc.md">Learner Guide (VI)</a> ·
    <a href="#engineering--ai-agents">Technical Docs</a>
  </p>

  <p>
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0"><img src="https://img.shields.io/badge/release-v0.7.0-1F4AA8?style=flat" alt="Release v0.7.0"></a>
    <a href="https://github.com/nqquang1412/anesthesia-study-hub/actions/workflows/ci.yml"><img src="https://img.shields.io/badge/CI-GitHub%20Actions-287951?style=flat" alt="CI"></a>
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Android%20arm64-1D4E6E?style=flat" alt="Platforms">
    <img src="https://img.shields.io/badge/stack-Tauri%20v2%20%C2%B7%20Rust%20%C2%B7%20PDFium-18202B?style=flat" alt="Stack">
    <img src="https://img.shields.io/badge/safety-100%25%20Offline%20%C2%B7%20non--CDS-8A4A10?style=flat" alt="Offline non-CDS">
  </p>
</div>

## Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./design/github/overview-en.svg">
  <source media="(prefers-color-scheme: light)" srcset="./design/github/overview-en.svg">
  <img alt="Anesthesia Study Hub RS v0.7.0 Overview" src="./design/github/overview-en.svg" width="100%">
</picture>

**Anesthesia Study Hub RS** brings an **FSRS-5 QBank**, a **650+ MB PDF textbook reader (`PDFium`)**, **cross-book `SQLite FTS5` search**, **PDF-cropped Image Occlusion flashcards**, and **`51` OSCE & Handbook study items** into one lightweight personal application with zero cloud server requirement.

> [!IMPORTANT]
> **Medical Safety (`non-CDS` & `Zero-PHI`):** This software is strictly for personal medical study and exam preparation. It is **not** a clinical decision support system, does **not** replace clinical protocols, stores zero patient records, and bundles no copyrighted textbooks or question banks.

## Highlights in `v0.7.0`

- **Editorial `10/10` 650+ MB PDF reading beside your QBank (`Split View`):** Out-of-heap rendering via `PDFium` (`ashpdf://`), right-rail highlight annotation drawer on wide tablets, persistent `BookFolioCache` printed-page indexing, and instant cross-book `Ctrl+K` search (accented and unaccented Vietnamese).
- **Closed-loop `FSRS-5` memory workflow (`Truth-telling UI`):** Clear separation between **Tutor**, **Exam**, and **Practice** (RAM-only scratch sessions), plus bidirectional **Exam Results / Weak-Spot / OSCE `"Need Review"` ↔ `FSRS-5` Flashcards** (`Has N cards` badge, `Uncarded` filter, and reverse jump to source question & PDF page).
- **Built-in `51` OSCE & Handbook items + `Image Occlusion`:** Includes `21` `ISO 26825:2020` color-coded drug cards, `12` MDCalc-style educational calculators, resource pinning, and Basic / Cloze / Image Occlusion cards cropped directly from textbook pages.
- **Fast startup (`React.lazy < 500 kB`), Vietnamese IME safety & two-layer sync:** Shortcuts yield cleanly while composing with `Telex` / `VNI`; hardened Android media staging cleanup, automatic daily ZIP backups (7 retained), and two-way sync via local **`ash_sync_v1.zip`** or **Google Drive (`drive.file`)**.

## Quick Download & Run

> [!TIP]
> For step-by-step instructions on importing PDF textbooks, QBank `.zip` packs, and Windows ↔ Android syncing, see the full [Learner Guide (Vietnamese)](./guides/huong-dan-nguoi-hoc.md).

- **Windows 10 / 11 (`x64 Portable`):** Download **`ASH-0.7.0-windows-x64.zip`** and **`SHA256SUMS.txt`** from [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0), unzip into a permanent folder, and launch `ash-app.exe` (all user data stays inside `data/` next to the executable, never `%LOCALAPPDATA%`).
- **Android (`arm64-v8a`):** Install **`ASH-0.7.0-android-arm64-v8a.apk`** from [Releases `v0.7.0`](https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.7.0) on phones or tablets *(the `x86_64` APK is for emulators only; data stays isolated under `<filesDir>/ash_data/` with `allowBackup="false"`)*.

```powershell
# Optional SHA-256 verification before launching on Windows
Get-FileHash .\ASH-0.7.0-windows-x64.zip -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

## Engineering & AI Agents

<details>
<summary><strong>Stack, Build Commands &amp; AI-Agent Workflow (<code>.agents/</code>)</strong></summary>

| Layer | Verified Technology |
| :--- | :--- |
| **Host & Crates** | Tauri v2 (`2.13.0`), Rust workspace with `5` crates (`ash-storage`, `ash-core`, `ash-sync`, `ash-android-bridge`, `src-tauri`) |
| **Frontend UI** | React `19.3.1`, TypeScript `5.9.3`, Vite `8.4.2`, Tailwind CSS `4.3.5`, self-hosted `Inter`, `JetBrains Mono` & `Literata` (`0` CDN) |
| **Storage & PDF** | `SQLite Schema v1` (`user_version = 1`, `STRICT`, `WAL`, `FTS5`, `rusqlite 0.44`), `pdfium-render` (`chromium/8193`), `resvg` |
| **Verification** | `cargo test`, `cargo clippy`, `tsc`, Vitest `5.1.2`, Android Gradle JUnit, `gitleaks`, offline `dist/` assertions |

Primary repository language convention (`PO-20`) is **Vietnamese**. Most living documents and governance specs are written in Vietnamese with English medical and technical identifiers:

- [`AGENTS.md`](../AGENTS.md) — Agent entrypoint, `6` architectural invariants, and `.agents/` map (`7` specialist agents, `7` skills, lifecycle hooks)
- [`docs/PRODUCT.md`](./PRODUCT.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/RUNBOOK.md`](./RUNBOOK.md) · [`docs/HANDOFF.md`](./HANDOFF.md) · [`docs/DECISIONS.md`](./DECISIONS.md)
- [`CHANGELOG.md`](../CHANGELOG.md) · [`CONTRIBUTING.md`](../CONTRIBUTING.md) · [`SECURITY.md`](../SECURITY.md) · [`LICENSE`](../LICENSE) *(Personal & Non-Commercial Educational License)*

</details>

## Stay Tuned

<p align="center">
  <a href="https://github.com/nqquang1412/anesthesia-study-hub/releases/tag/v0.6.0">Download v0.6.0</a> ·
  <a href="./guides/huong-dan-nguoi-hoc.md">Learner Guide (VI)</a> ·
  <a href="./PRODUCT.md">Product Spec</a> ·
  <a href="./ARCHITECTURE.md">Architecture</a> ·
  <a href="./RUNBOOK.md">Runbook</a> ·
  <a href="../CHANGELOG.md">Changelog</a>
</p>

If **Anesthesia Study Hub RS** helps your study workflow, consider starring the repository to follow future releases.

<div align="center">
  <a href="https://github.com/nqquang1412/anesthesia-study-hub">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./design/github/star-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./design/github/star-light.svg">
      <img alt="Star Anesthesia Study Hub RS on GitHub" src="./design/github/star-light.svg" width="540">
    </picture>
  </a>
</div>
