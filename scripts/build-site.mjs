#!/usr/bin/env node
/**
 * Zero-dependency static site generator for Core Data Deslop (coredatadeslop.com).
 * Reads skills/coredatadeslop/SKILL.md, references/, and site/examples.json
 * and outputs a clean editorial GitHub Pages bundle to dist/.
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const SKILL_DIR = path.join(ROOT, "skills", "coredatadeslop");
const SKILL_MD = path.join(SKILL_DIR, "SKILL.md");
const REFS_DIR = path.join(SKILL_DIR, "references");
const EXAMPLES_JSON = path.join(ROOT, "site", "examples.json");
const DIST_DIR = path.join(ROOT, "dist");

const REPO_URL = "https://github.com/nuno-vieira/coredatadeslop";
const SITE_NAME = "Core Data Deslop";
const BRAND_DOMAIN = "coredatadeslop.com";
const TAGLINE =
  "The 30 commandments of Core Data & SwiftData modeling, Swift 6 concurrency, safe migrations, and fast queries — updated through iOS 27.";

const CORE_GUIDES = [
  { slug: "model-and-schema", file: "model-and-schema.md", title: "Model & Schema", rules: "1–6", summary: "Invariants, derived & composite attributes, delete rules, unique constraints, secure transformers, types" },
  { slug: "migrations-and-stores", file: "migrations-and-stores.md", title: "Migrations & Stores", rules: "7–11", summary: "Immutable versions, staged [iOS 17+] & deferred [iOS 14+] migrations, cachedModelForPersistentStore [iOS 26.4+], SQLite test parity" },
  { slug: "stack-and-contexts", file: "stack-and-contexts.md", title: "Stack & Contexts", rules: "12–16", summary: "Container setup, async loading, merge policies, transactionAuthor, query generations, App Groups" },
  { slug: "threading-and-concurrency", file: "threading-and-concurrency.md", title: "Threading & Concurrency", rules: "17–21", summary: "Context confinement, iOS 26 Sendable trap, NSManagedObjectID handoff, perform vs performAndWait, iOS 27 Messages" },
  { slug: "saving-and-batches", file: "saving-and-batches.md", title: "Saving & Batches", rules: "22–26", summary: "hasPersistentChangedValues, rollback, lifecycle hooks, NSBatch* requests, Persistent History pipeline" },
  { slug: "fetches-and-performance", file: "fetches-and-performance.md", title: "Fetches & Performance", rules: "27–30", summary: "N+1 prefetching, count(for:) & aggregates, fetchBatchSize, reset(), fetch indexes & canonical search" },
];

const EXTENSION_PACKS = [
  { slug: "swift-concurrency-2026", file: "pack/swift-concurrency-2026.md", title: "Swift Concurrency & 2025–2026 APIs", badge: "iOS 17–27", summary: "iOS 26 Sendable headers, defaultIsolation(MainActor), custom SerialExecutor actors, iOS 27 typed NotificationCenter Messages, _SwiftData_CoreData" },
  { slug: "swiftdata", file: "pack/swiftdata.md", title: "SwiftData (iOS 17–27)", badge: "iOS 17–27", summary: "@Model inheritance, #Unique/#Index, @ModelActor traps, @Attribute(.codable), @Query(sectionBy:), ResultsObserver & HistoryObserver" },
  { slug: "cloudkit", file: "pack/cloudkit.md", title: "CloudKit Sync", badge: "CloudKit", summary: "NSPersistentCloudKitContainer schema rules, immutable Production schema, EventChangedMessage [iOS 27+], history purging traps" },
  { slug: "swiftui-and-uikit", file: "pack/swiftui-and-uikit.md", title: "SwiftUI & UIKit", badge: "UI", summary: "@FetchRequest, @SectionedFetchRequest, NSFetchedResultsController + Diffable Data Sources keyed by NSManagedObjectID" },
  { slug: "testing-and-diagnostics", file: "pack/testing-and-diagnostics.md", title: "Testing & Diagnostics", badge: "Testing", summary: "Shared NSManagedObjectModel, SQLite /dev/null vs NSInMemoryStoreType, multi-version migration fixtures, ConcurrencyDebug & SQLDebug" },
];

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMd(str) {
  let out = escapeHtml(str);
  // Links [text](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const isExt = /^https?:\/\//i.test(url);
    const attrs = isExt ? ' target="_blank" rel="noreferrer noopener"' : "";
    return `<a href="${url}"${attrs}>${label}</a>`;
  });
  // Inline code
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  // Italic
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  return out;
}

/** Lightweight, deterministic Swift / XML / Bash syntax highlighter */
function highlightCode(code, lang = "swift") {
  const escaped = escapeHtml(code);
  if (lang === "xml" || escaped.includes("&lt;attribute") || escaped.includes("&lt;relationship")) {
    return escaped
      .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="tok-cmt">$1</span>')
      .replace(/(&lt;\/?[a-zA-Z0-9_-]+)/g, '<span class="tok-kw">$1</span>')
      .replace(/\b([a-zA-Z0-9_-]+)=(&quot;[^&]*?&quot;)/g, '<span class="tok-attr">$1</span>=<span class="tok-str">$2</span>');
  }
  const tokens = [];
  const stash = (cls, text) => {
    const idx = tokens.length;
    tokens.push(`<span class="${cls}">${text}</span>`);
    return `\u0000${idx}\u0000`;
  };
  let s = escaped;
  // Comments (// ... and <!-- ... -->)
  s = s.replace(/(&lt;!--[\s\S]*?--&gt;)/g, (m) => stash("tok-cmt", m));
  s = s.replace(/(\/\/[^\n]*)/g, (m) => stash("tok-cmt", m));
  // Strings
  s = s.replace(/(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)/g, (m) => stash("tok-str", m));
  // Attributes / directives
  s = s.replace(/(@[A-Za-z_][A-Za-z0-9_]*|#[A-Za-z_][A-Za-z0-9_]*)/g, (m) => stash("tok-attr", m));
  // Keywords
  const kwRe = /\b(import|class|final|struct|enum|actor|protocol|extension|func|init|deinit|let|var|override|static|private|public|internal|nonisolated|isolated|async|await|try|throw|throws|rethrows|catch|do|if|else|guard|for|in|while|switch|case|default|return|defer|where|as|is|nil|true|false|self|Self|super|some|any)\b/g;
  s = s.replace(kwRe, (m) => stash("tok-kw", m));
  // Core Data / SwiftData / Foundation types
  const typeRe = /\b(NSManagedObject|NSManagedObjectContext|NSManagedObjectID|NSManagedObjectModel|NSManagedObjectModelReference|NSPersistentContainer|NSPersistentCloudKitContainer|NSPersistentStoreCoordinator|NSPersistentStoreDescription|NSPersistentHistoryToken|NSPersistentHistoryTransaction|NSPersistentHistoryChangeRequest|NSFetchRequest|NSFetchedResultsController|NSBatchInsertRequest|NSBatchUpdateRequest|NSBatchDeleteRequest|NSBatchDeleteResult|NSStagedMigrationManager|NSCustomMigrationStage|NSLightweightMigrationStage|NSMappingModel|NSCompositeAttributeDescription|NSExpressionDescription|NSExpression|NSSecureUnarchiveFromDataTransformer|ValueTransformer|NSPredicate|NSSortDescriptor|NotificationCenter|CocoaError|ModelContainer|ModelContext|PersistentIdentifier|FetchDescriptor|HistoryDescriptor|ResultsObserver|HistoryObserver|SchemaMigrationPlan|VersionedSchema|Date|String|Int|Int32|Int64|Double|Bool|URL|Data|UUID|Decimal|NSDecimalNumber|Task|Sendable|SerialExecutor|FileManager|MainActor)\b/g;
  s = s.replace(typeRe, (m) => stash("tok-ty", m));
  // Numbers
  s = s.replace(/\b(\d+(?:\.\d+)?)\b/g, (m) => stash("tok-num", m));
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

/** Parse SKILL.md rules grouped by H3 category */
function parseSkillRules(skillText) {
  const rulesSection = skillText.split(/^## Rules$/m)[1].split(/^## Report format$/m)[0];
  const categories = [];
  let current = null;
  for (const line of rulesSection.split(/\r?\n/)) {
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      current = { title: h3[1].trim(), id: slugify(h3[1]), rules: [] };
      categories.push(current);
      continue;
    }
    const rm = line.match(/^(\d+)\.\s+\*\*(.+?)\*\*\s+`\[(audit|design)\]`:\s+(.+)$/);
    if (rm && current) {
      current.rules.push({
        num: Number(rm[1]),
        title: rm[2].trim(),
        tag: rm[3],
        body: rm[4].trim(),
      });
    }
  }
  return categories;
}

/** Render a reference markdown file cleanly to HTML */
function renderMarkdownDoc(mdText, linkResolver) {
  const lines = mdText.split(/\r?\n/);
  const out = [];
  const toc = [];
  let i = 0;
  let inList = null; // "ul" | "ol"

  const closeList = () => {
    if (inList) {
      out.push(`</${inList}>`);
      inList = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fence = line.match(/^```(\w*)/);
    if (fence) {
      closeList();
      const lang = fence[1] || "swift";
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing fence
      const highlighted =
        lang === "swift" || lang === "xml" || lang === ""
          ? highlightCode(codeLines.join("\n"), lang)
          : escapeHtml(codeLines.join("\n"));
      out.push(`<pre class="ds-code"><code>${highlighted}</code></pre>`);
      continue;
    }

    // Markdown table
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\|\s*[-:]+/.test(lines[i + 1].trim())) {
      closeList();
      const parseRow = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      out.push('<div class="ds-table-wrap"><table class="ds-table"><thead><tr>');
      out.push(headers.map((h) => `<th>${inlineMd(linkResolver(h))}</th>`).join(""));
      out.push("</tr></thead><tbody>");
      for (const r of rows) {
        out.push("<tr>" + r.map((c) => `<td>${inlineMd(linkResolver(c))}</td>`).join("") + "</tr>");
      }
      out.push("</tbody></table></div>");
      continue;
    }

    // Headings
    const hm = line.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      closeList();
      const level = hm[1].length;
      const raw = hm[2].trim();
      const id = slugify(raw);
      if (level === 2) toc.push({ title: raw.replace(/`([^`]+)`/g, "$1"), id });
      out.push(`<h${level} id="${id}">${inlineMd(raw)}</h${level}>`);
      i++;
      continue;
    }

    // Unordered list
    const ulm = line.match(/^\s*-\s+(.+)$/);
    if (ulm) {
      if (inList !== "ul") {
        closeList();
        out.push("<ul>");
        inList = "ul";
      }
      out.push(`<li>${inlineMd(linkResolver(ulm[1]))}</li>`);
      i++;
      continue;
    }

    // Ordered list
    const olm = line.match(/^\s*\d+\.\s+(.+)$/);
    if (olm) {
      if (inList !== "ol") {
        closeList();
        out.push("<ol>");
        inList = "ol";
      }
      out.push(`<li>${inlineMd(linkResolver(olm[1]))}</li>`);
      i++;
      continue;
    }

    if (!line.trim()) {
      closeList();
      i++;
      continue;
    }

    // Paragraph
    closeList();
    const para = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|```|\|\s|\s*-\s|\s*\d+\.\s)/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    out.push(`<p>${inlineMd(linkResolver(para.join(" ")))}</p>`);
  }
  closeList();
  return { html: out.join("\n"), toc };
}

const CSS = `
:root {
  --bg: #faf9f6;
  --bg-elev: #ffffff;
  --bg-code: #f4f2ec;
  --border: #e5e2d9;
  --border-strong: #d4cfc2;
  --fg: #262522;
  --fg-heading: #141311;
  --fg-muted: #66635b;
  --accent: #c8281e;
  --accent-soft: #fae8e6;
  --avoid: #c8281e;
  --avoid-bg: #fdf5f4;
  --use: #197a4b;
  --use-bg: #f3faf6;
  --pill-audit-bg: #f1efe8;
  --pill-audit-fg: #4a4842;
  --pill-design-bg: #fef4d6;
  --pill-design-fg: #7a5800;
  --tok-kw: #9b2393;
  --tok-ty: #1c6b82;
  --tok-str: #b33219;
  --tok-cmt: #7c786e;
  --tok-attr: #7d5200;
  --tok-num: #1c50b8;
  --font-serif: "Newsreader", Georgia, "Times New Roman", serif;
  --font-sans: "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: "Geist Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
}

.dark {
  --bg: #111110;
  --bg-elev: #191917;
  --bg-code: #161614;
  --border: #2a2925;
  --border-strong: #3a3833;
  --fg: #d6d3cb;
  --fg-heading: #f5f3ed;
  --fg-muted: #938f85;
  --accent: #f05248;
  --accent-soft: #311a18;
  --avoid: #f05248;
  --avoid-bg: #1e1413;
  --use: #3cc17f;
  --use-bg: #111e18;
  --pill-audit-bg: #23221f;
  --pill-audit-fg: #c2beb4;
  --pill-design-bg: #2d250f;
  --pill-design-fg: #fbc40e;
  --tok-kw: #ff7ab2;
  --tok-ty: #78c2d4;
  --tok-str: #ff8a6b;
  --tok-cmt: #7e7b72;
  --tok-attr: #fbc40e;
  --tok-num: #98b4ff;
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 4.5rem; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 15.5px;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
}

a { color: var(--fg-heading); text-decoration-color: var(--border-strong); text-underline-offset: 3px; }
a:hover { color: var(--accent); text-decoration-color: var(--accent); }

/* Top Bar */
.ds-bar {
  position: sticky; top: 0; z-index: 30;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg) 90%, transparent);
  backdrop-filter: blur(10px);
}
.ds-bar-inner {
  max-width: 78rem; height: 3.25rem; margin: 0 auto; padding: 0 1.5rem;
  display: flex; align-items: center; justify-content: space-between; gap: 1rem;
}
.ds-mark {
  display: inline-flex; align-items: center; gap: 0.5rem;
  font-size: 0.9375rem; font-weight: 600; letter-spacing: -0.015em;
  color: var(--fg-heading); text-decoration: none;
}
.ds-logo { width: 18px; height: 18px; color: var(--accent); flex: none; }
.ds-bar-right { display: flex; align-items: center; gap: 1.1rem; }
.ds-bar-link { font-size: 0.875rem; color: var(--fg-muted); text-decoration: none; }
.ds-bar-link:hover { color: var(--fg-heading); }

.ds-theme-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--bg-elev);
  color: var(--fg-muted); cursor: pointer;
}
.ds-theme-btn:hover { color: var(--fg-heading); border-color: var(--border-strong); }

/* Shell: 42rem reading column + sticky right TOC */
.ds-shell {
  max-width: 78rem; margin: 0 auto; padding: 3.25rem 1.5rem 5.5rem;
  display: grid; grid-template-columns: minmax(0, 44rem) 14rem;
  justify-content: center; gap: 4rem;
}
@media (max-width: 1020px) {
  .ds-shell { grid-template-columns: minmax(0, 44rem); gap: 0; }
  .ds-toc { display: none; }
}

.ds-article h1 {
  margin: 0 0 0.75rem;
  font-family: var(--font-serif);
  font-size: clamp(2.25rem, 4vw, 3rem);
  font-weight: 500; line-height: 1.08; letter-spacing: -0.025em;
  color: var(--fg-heading);
}
.ds-subtitle {
  margin: 0 0 1.75rem;
  font-size: 1.1rem; line-height: 1.55; color: var(--fg-muted);
}

/* Spec strip */
.ds-spec {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem; margin: 0 0 1.5rem; padding: 0.9rem 0;
  border-top: 1px solid var(--border); border-bottom: 1px solid var(--border);
}
@media (max-width: 640px) { .ds-spec { grid-template-columns: repeat(2, 1fr); } }
.ds-spec dt { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--fg-muted); margin-bottom: 0.15rem; }
.ds-spec dd { margin: 0; font-size: 0.9rem; font-weight: 500; color: var(--fg-heading); }

.ds-actions { display: flex; flex-wrap: wrap; gap: 0.65rem; margin-bottom: 2.75rem; }
.ds-btn {
  display: inline-flex; align-items: center; gap: 0.45rem;
  padding: 0.5rem 0.95rem; border-radius: 7px; font-size: 0.875rem; font-weight: 500;
  text-decoration: none; cursor: pointer; border: 1px solid var(--border-strong);
  background: var(--bg-elev); color: var(--fg-heading); font-family: inherit;
}
.ds-btn:hover { border-color: var(--fg-heading); color: var(--fg-heading); }
.ds-btn-primary {
  background: var(--fg-heading); color: var(--bg); border-color: var(--fg-heading);
}
.ds-btn-primary:hover { opacity: 0.9; color: var(--bg); }

/* Section headers */
.ds-section { margin-top: 3.5rem; padding-top: 1.5rem; border-top: 1px solid var(--border); }
.ds-section-head {
  display: flex; align-items: baseline; justify-content: space-between; gap: 1rem;
  margin-bottom: 1.5rem;
}
.ds-section h2 {
  margin: 0; font-family: var(--font-serif); font-size: 1.75rem; font-weight: 500;
  letter-spacing: -0.02em; color: var(--fg-heading);
}
.ds-range { font-family: var(--font-mono); font-size: 0.8rem; color: var(--fg-muted); }

/* Install tabs */
.ds-tabs { display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border); margin-bottom: 0.75rem; }
.ds-tab {
  padding: 0.45rem 0.8rem; border: none; background: transparent; cursor: pointer;
  font-family: inherit; font-size: 0.84rem; font-weight: 500; color: var(--fg-muted);
  border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.ds-tab[aria-selected="true"] { color: var(--fg-heading); border-bottom-color: var(--accent); }
.ds-cmd-box {
  display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
  padding: 0.75rem 0.9rem; border-radius: 8px;
  background: var(--bg-code); border: 1px solid var(--border);
  font-family: var(--font-mono); font-size: 0.84rem; overflow-x: auto;
}
.ds-copy {
  flex: none; padding: 0.25rem 0.6rem; border-radius: 5px;
  border: 1px solid var(--border-strong); background: var(--bg-elev);
  color: var(--fg-muted); font-size: 0.75rem; font-family: inherit; cursor: pointer;
}
.ds-copy:hover { color: var(--fg-heading); }

/* Rules */
.ds-rule { margin-bottom: 2.5rem; }
.ds-rule-head { display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.45rem; }
.ds-rule-title { margin: 0; font-size: 1.05rem; font-weight: 600; color: var(--fg-heading); line-height: 1.35; }
.ds-rule-meta { display: inline-flex; align-items: center; gap: 0.45rem; flex: none; }
.ds-pill {
  font-family: var(--font-mono); font-size: 0.68rem; padding: 0.12rem 0.42rem;
  border-radius: 4px; font-weight: 500;
}
.ds-pill-audit { background: var(--pill-audit-bg); color: var(--pill-audit-fg); }
.ds-pill-design { background: var(--pill-design-bg); color: var(--pill-design-fg); }
.ds-anchor {
  font-family: var(--font-mono); font-size: 0.78rem; color: var(--fg-muted); text-decoration: none;
}
.ds-anchor:hover { color: var(--accent); }
.ds-rule-body { margin: 0 0 0.85rem; color: var(--fg); }
.ds-rule-body code, .ds-doc code {
  font-family: var(--font-mono); font-size: 0.84em;
  background: var(--bg-code); padding: 0.1em 0.35em; border-radius: 4px;
}

/* Avoid / Use diff panes */
.ds-diff { display: flex; flex-direction: column; gap: 0.6rem; }
.ds-pane {
  border-radius: 6px; border: 1px solid var(--border); overflow: hidden;
  background: var(--bg-code);
}
.ds-pane-avoid { border-left: 2.5px solid var(--avoid); background: var(--avoid-bg); }
.ds-pane-use { border-left: 2.5px solid var(--use); background: var(--use-bg); }
.ds-pane-head {
  padding: 0.42rem 0.85rem; font-size: 0.78rem; border-bottom: 1px solid var(--border);
  display: flex; align-items: baseline; gap: 0.4rem; flex-wrap: wrap;
}
.ds-pane-avoid .ds-pane-label { color: var(--avoid); font-weight: 600; }
.ds-pane-use .ds-pane-label { color: var(--use); font-weight: 600; }
.ds-pane-caption { color: var(--fg-muted); }
.ds-pane pre, .ds-code {
  margin: 0; padding: 0.75rem 0.85rem; overflow-x: auto;
  font-family: var(--font-mono); font-size: 0.8rem; line-height: 1.55;
}
.ds-code {
  border: 1px solid var(--border); border-radius: 7px; background: var(--bg-code);
  margin: 1rem 0;
}

/* Syntax tokens */
.tok-kw { color: var(--tok-kw); }
.tok-ty { color: var(--tok-ty); }
.tok-str { color: var(--tok-str); }
.tok-cmt { color: var(--tok-cmt); font-style: italic; }
.tok-attr { color: var(--tok-attr); }
.tok-num { color: var(--tok-num); }

/* Cards for guides & packs */
.ds-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.8rem; }
@media (max-width: 640px) { .ds-grid { grid-template-columns: 1fr; } }
.ds-card {
  display: flex; flex-direction: column; gap: 0.3rem;
  padding: 0.9rem 1rem; border-radius: 8px;
  border: 1px solid var(--border); background: var(--bg-elev);
  text-decoration: none; transition: border-color 140ms;
}
.ds-card:hover { border-color: var(--accent); }
.ds-card-top { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.ds-card-title { font-weight: 600; font-size: 0.94rem; color: var(--fg-heading); }
.ds-card-badge { font-family: var(--font-mono); font-size: 0.7rem; color: var(--fg-muted); }
.ds-card-desc { font-size: 0.83rem; color: var(--fg-muted); line-height: 1.45; }

/* Right Sticky TOC */
.ds-toc { position: sticky; top: 4.75rem; align-self: start; font-size: 0.81rem; }
.ds-toc-title {
  font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.08em;
  color: var(--fg-muted); margin-bottom: 0.65rem;
}
.ds-toc ul { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--border); }
.ds-toc li { margin: 0; }
.ds-toc a {
  display: block; padding: 0.28rem 0 0.28rem 0.85rem;
  color: var(--fg-muted); text-decoration: none; border-left: 2px solid transparent; margin-left: -1px;
}
.ds-toc a:hover, .ds-toc a.active { color: var(--fg-heading); border-left-color: var(--accent); }

/* Reference Doc typography */
.ds-doc h2 { font-family: var(--font-serif); font-size: 1.55rem; font-weight: 500; color: var(--fg-heading); margin: 2.25rem 0 0.75rem; padding-top: 1.25rem; border-top: 1px solid var(--border); }
.ds-doc h3 { font-size: 1.05rem; font-weight: 600; color: var(--fg-heading); margin: 1.5rem 0 0.5rem; }
.ds-doc ul, .ds-doc ol { padding-left: 1.35rem; }
.ds-doc li { margin-bottom: 0.35rem; }
.ds-table-wrap { overflow-x: auto; margin: 1rem 0; }
.ds-table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
.ds-table th, .ds-table td { text-align: left; padding: 0.55rem 0.7rem; border-bottom: 1px solid var(--border); vertical-align: top; }
.ds-table th { font-weight: 600; color: var(--fg-heading); background: var(--bg-code); }

/* Footer */
.ds-footer {
  margin-top: 4rem; padding-top: 1.5rem; border-top: 1px solid var(--border);
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.75rem;
  font-size: 0.82rem; color: var(--fg-muted);
}
`;

const LOGO_SVG = `<svg class="ds-logo" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <ellipse cx="12" cy="5.5" rx="8" ry="3"/>
  <path d="M4 5.5v6.5c0 1.66 3.58 3 8 3s8-1.34 8-3V5.5"/>
  <path d="M4 12v6.5c0 1.66 3.58 3 8 3s8-1.34 8-3V12"/>
</svg>`;

const THEME_INIT_SCRIPT = `<script>
(function(){
  var s = localStorage.getItem('ds-theme');
  var d = s ? s === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (d) document.documentElement.classList.add('dark');
})();
</script>`;

const CLIENT_SCRIPT = `<script>
document.getElementById('theme-toggle')?.addEventListener('click', function() {
  var dark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('ds-theme', dark ? 'dark' : 'light');
});

document.querySelectorAll('[data-copy]').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var text = btn.getAttribute('data-copy');
    navigator.clipboard.writeText(text).then(function() {
      var orig = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function() { btn.textContent = orig; }, 1400);
    });
  });
});

document.querySelectorAll('.ds-tab').forEach(function(tab) {
  tab.addEventListener('click', function() {
    var id = tab.getAttribute('data-tab');
    document.querySelectorAll('.ds-tab').forEach(function(t) {
      t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
    });
    document.querySelectorAll('.ds-tab-panel').forEach(function(p) {
      p.hidden = p.getAttribute('data-panel') !== id;
    });
  });
});

// Scroll-spy for sticky TOC
(function() {
  var links = Array.from(document.querySelectorAll('.ds-toc a'));
  if (!links.length) return;
  var targets = links.map(function(a) { return document.querySelector(a.getAttribute('href')); }).filter(Boolean);
  var observer = new IntersectionObserver(function(entries) {
    entries.forEach(function(e) {
      if (e.isIntersecting) {
        links.forEach(function(a) { a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id); });
      }
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  targets.forEach(function(t) { observer.observe(t); });
})();
</script>`;

function layout({ title, description, homeHref, rawMdHref, bodyHtml, tocItems }) {
  const tocHtml = tocItems.length
    ? `<aside class="ds-toc" aria-label="On this page">
        <div class="ds-toc-title">On this page</div>
        <ul>${tocItems.map((t) => `<li><a href="#${t.id}">${escapeHtml(t.title)}</a></li>`).join("")}</ul>
      </aside>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,400..600;1,6..72,400&display=swap" rel="stylesheet" />
  ${THEME_INIT_SCRIPT}
  <style>${CSS}</style>
</head>
<body>
  <header class="ds-bar">
    <div class="ds-bar-inner">
      <a class="ds-mark" href="${homeHref}">
        ${LOGO_SVG}
        <span>${SITE_NAME}</span>
      </a>
      <div class="ds-bar-right">
        <a class="ds-bar-link" href="${rawMdHref}">Markdown</a>
        <a class="ds-bar-link" href="${REPO_URL}" target="_blank" rel="noreferrer noopener">GitHub</a>
        <button id="theme-toggle" class="ds-theme-btn" type="button" aria-label="Toggle color theme" title="Toggle light/dark theme">◐</button>
      </div>
    </div>
  </header>

  <div class="ds-shell">
    <main class="ds-article">
      ${bodyHtml}
      <footer class="ds-footer">
        <span>${SITE_NAME} (<code>${BRAND_DOMAIN}</code>) · MIT License</span>
        <span>Core Data &amp; SwiftData · Verified against iOS 27 SDK · <a href="${REPO_URL}" target="_blank" rel="noreferrer noopener">Source on GitHub</a></span>
      </footer>
    </main>
    ${tocHtml}
  </div>
  ${CLIENT_SCRIPT}
</body>
</html>`;
}

function build() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST_DIR, "guides"), { recursive: true });
  fs.mkdirSync(path.join(DIST_DIR, "packs"), { recursive: true });
  fs.writeFileSync(path.join(DIST_DIR, ".nojekyll"), "");

  const skillText = fs.readFileSync(SKILL_MD, "utf8");
  const examples = JSON.parse(fs.readFileSync(EXAMPLES_JSON, "utf8"));
  const categories = parseSkillRules(skillText);

  // Copy raw SKILL.md as index.md, copy references/ for agent link resolution, & generate llms.txt
  fs.writeFileSync(path.join(DIST_DIR, "index.md"), skillText);
  fs.cpSync(REFS_DIR, path.join(DIST_DIR, "references"), { recursive: true });
  const llmsLines = [
    `# ${SITE_NAME} (${BRAND_DOMAIN})`,
    "",
    `> ${TAGLINE}`,
    "",
    "## Skill Entry Point",
    "- [SKILL.md](index.md)",
    "",
    "## Core Reference Guides",
    ...CORE_GUIDES.map((g) => `- [${g.title}](guides/${g.slug}.md): ${g.summary}`),
    "",
    "## Extension Packs",
    ...EXTENSION_PACKS.map((p) => `- [${p.title}](packs/${p.slug}.md): ${p.summary}`),
    "",
  ];
  fs.writeFileSync(path.join(DIST_DIR, "llms.txt"), llmsLines.join("\n"));

  // Build Install tabs
  const installTabs = [
    { id: "skills", label: "npx skills", cmd: "npx skills add nuno-vieira/coredatadeslop" },
    { id: "claude", label: "Claude Code", cmd: "/plugin install coredatadeslop --marketplace nuno-vieira/coredatadeslop" },
    { id: "degit", label: "degit", cmd: "npx degit nuno-vieira/coredatadeslop/skills/coredatadeslop .agents/skills/coredatadeslop" },
    { id: "prompt", label: "Prompt URL", cmd: "Audit our Core Data & SwiftData layer with https://nuno-vieira.github.io/coredatadeslop/index.md" },
  ];

  const examplePrompts = `# PR or branch diff review
Audit the Core Data and SwiftData changes in this branch with coredatadeslop.

# Full persistence audit
Audit our Core Data layer with coredatadeslop and rank confirmed defects.

# Schema, migration & concurrency design
Design a Core Data model, NSStagedMigrationManager plan, and Swift 6 boundary with coredatadeslop.`;

  const installHtml = `
    <section id="install" class="ds-section">
      <div class="ds-section-head">
        <h2>Install</h2>
        <span class="ds-range">Cursor · Claude Code · Codex</span>
      </div>
      <div class="ds-tabs" role="tablist">
        ${installTabs
          .map(
            (t, idx) =>
              `<button class="ds-tab" role="tab" data-tab="${t.id}" aria-selected="${idx === 0 ? "true" : "false"}">${escapeHtml(t.label)}</button>`
          )
          .join("")}
      </div>
      ${installTabs
        .map(
          (t, idx) => `
        <div class="ds-tab-panel" data-panel="${t.id}" ${idx === 0 ? "" : "hidden"}>
          <div class="ds-cmd-box">
            <code>${escapeHtml(t.cmd)}</code>
            <button class="ds-copy" type="button" data-copy="${escapeHtml(t.cmd)}">Copy</button>
          </div>
        </div>`
        )
        .join("")}
      <p style="margin:1.25rem 0 0.45rem; font-size:0.85rem; color:var(--fg-muted); display:flex; justify-content:space-between; align-items:center;">
        <span>Example prompts</span>
        <button class="ds-copy" type="button" data-copy="${escapeHtml(examplePrompts)}">Copy prompts</button>
      </p>
      <pre class="ds-code"><code>${escapeHtml(examplePrompts)}</code></pre>
    </section>
  `;

  // Build rule sections
  const sectionsHtml = categories
    .map((cat) => {
      const first = String(cat.rules[0].num).padStart(2, "0");
      const last = String(cat.rules[cat.rules.length - 1].num).padStart(2, "0");
      const rulesHtml = cat.rules
        .map((r) => {
          const pad = String(r.num).padStart(2, "0");
          const ex = examples[String(r.num)];
          const diffHtml = ex
            ? `<div class="ds-diff">
                <div class="ds-pane ds-pane-avoid">
                  <div class="ds-pane-head">
                    <span class="ds-pane-label">Avoid</span>
                    <span aria-hidden="true">—</span>
                    <span class="ds-pane-caption">${inlineMd(ex.avoidLabel)}</span>
                  </div>
                  <pre><code>${highlightCode(ex.avoid)}</code></pre>
                </div>
                <div class="ds-pane ds-pane-use">
                  <div class="ds-pane-head">
                    <span class="ds-pane-label">Use</span>
                    <span aria-hidden="true">—</span>
                    <span class="ds-pane-caption">${inlineMd(ex.useLabel)}</span>
                  </div>
                  <pre><code>${highlightCode(ex.use)}</code></pre>
                </div>
              </div>`
            : "";

          return `
            <div class="ds-rule" id="rule-${pad}">
              <div class="ds-rule-head">
                <h3 class="ds-rule-title">${r.num}. ${inlineMd(r.title)}</h3>
                <span class="ds-rule-meta">
                  <span class="ds-pill ds-pill-${r.tag}">${r.tag}</span>
                  <a class="ds-anchor" href="#rule-${pad}">#${pad}</a>
                </span>
              </div>
              <p class="ds-rule-body">${inlineMd(r.body)}</p>
              ${diffHtml}
            </div>`;
        })
        .join("");

      return `
        <section id="${cat.id}" class="ds-section">
          <div class="ds-section-head">
            <h2>${escapeHtml(cat.title)}</h2>
            <span class="ds-range">${first}–${last}</span>
          </div>
          ${rulesHtml}
        </section>`;
    })
    .join("");

  // Build Guides & Extension Packs section
  const packsHtml = `
    <section id="reference-guides" class="ds-section">
      <div class="ds-section-head">
        <h2>Core Reference Guides</h2>
        <span class="ds-range">Find &amp; Clear audit filters</span>
      </div>
      <div class="ds-grid">
        ${CORE_GUIDES.map(
          (g) => `
          <a class="ds-card" href="guides/${g.slug}.html">
            <div class="ds-card-top">
              <span class="ds-card-title">${escapeHtml(g.title)}</span>
              <span class="ds-card-badge">Rules ${escapeHtml(g.rules)}</span>
            </div>
            <span class="ds-card-desc">${escapeHtml(g.summary)}</span>
          </a>`
        ).join("")}
      </div>
    </section>

    <section id="extension-packs" class="ds-section">
      <div class="ds-section-head">
        <h2>Extension Packs</h2>
        <span class="ds-range">Swift 6.2 · iOS 26–27 · SwiftData · CloudKit</span>
      </div>
      <div class="ds-grid">
        ${EXTENSION_PACKS.map(
          (p) => `
          <a class="ds-card" href="packs/${p.slug}.html">
            <div class="ds-card-top">
              <span class="ds-card-title">${escapeHtml(p.title)}</span>
              <span class="ds-card-badge">${escapeHtml(p.badge)}</span>
            </div>
            <span class="ds-card-desc">${escapeHtml(p.summary)}</span>
          </a>`
        ).join("")}
      </div>
    </section>
  `;

  const landingBody = `
    <header>
      <h1>${SITE_NAME}</h1>
      <p class="ds-subtitle">${escapeHtml(TAGLINE)}</p>
      <dl class="ds-spec">
        <div><dt>Rules</dt><dd>30 core rules</dd></div>
        <div><dt>Platforms</dt><dd>Core Data &amp; SwiftData (iOS 14–27)</dd></div>
        <div><dt>Extension packs</dt><dd><a href="#extension-packs">5 specialized packs</a></dd></div>
        <div><dt>Source</dt><dd><a href="index.md">Markdown</a> · <a href="llms.txt">llms.txt</a></dd></div>
      </dl>
      <div class="ds-actions">
        <a class="ds-btn ds-btn-primary" href="index.md">View as Markdown ↗</a>
        <button class="ds-btn" type="button" data-copy="npx skills add nuno-vieira/coredatadeslop">Copy install command</button>
        <a class="ds-btn" href="${REPO_URL}" target="_blank" rel="noreferrer noopener">GitHub ↗</a>
      </div>
    </header>
    ${installHtml}
    ${sectionsHtml}
    ${packsHtml}
  `;

  const landingToc = [
    { id: "install", title: "Install" },
    ...categories.map((c) => ({ id: c.id, title: c.title })),
    { id: "reference-guides", title: "Core Reference Guides" },
    { id: "extension-packs", title: "Extension Packs" },
  ];

  fs.writeFileSync(
    path.join(DIST_DIR, "index.html"),
    layout({
      title: `${SITE_NAME} — Core Data & SwiftData rules for iOS 14–27`,
      description: TAGLINE,
      homeHref: "./",
      rawMdHref: "index.md",
      bodyHtml: landingBody,
      tocItems: landingToc,
    })
  );

  // Render Core Guides and Extension Packs
  const rewriteRefLinks = (inPack) => (text) =>
    text.replace(/\]\(([^)]+\.md(?:#[^)]*)?)\)/g, (full, target) => {
      const [filePart, anchor] = target.split("#");
      const hash = anchor ? `#${anchor}` : "";
      const base = path.basename(filePart, ".md");
      if (filePart.startsWith("pack/")) {
        return `](${inPack ? `${base}.html` : `../packs/${base}.html`}${hash})`;
      }
      if (EXTENSION_PACKS.some((p) => p.slug === base)) {
        return `](${inPack ? `${base}.html` : `../packs/${base}.html`}${hash})`;
      }
      if (CORE_GUIDES.some((g) => g.slug === base)) {
        return `](${inPack ? `../guides/${base}.html` : `${base}.html`}${hash})`;
      }
      return full;
    });

  for (const g of CORE_GUIDES) {
    const raw = fs.readFileSync(path.join(REFS_DIR, g.file), "utf8");
    fs.writeFileSync(path.join(DIST_DIR, "guides", `${g.slug}.md`), raw);
    const { html, toc } = renderMarkdownDoc(raw, rewriteRefLinks(false));
    const docBody = `
      <p style="margin:0 0 1.25rem; font-size:0.85rem;"><a href="../">← Back to all 30 rules</a> · <a href="${g.slug}.md">Raw Markdown</a></p>
      <div class="ds-doc">${html}</div>
    `;
    fs.writeFileSync(
      path.join(DIST_DIR, "guides", `${g.slug}.html`),
      layout({
        title: `${g.title} — ${SITE_NAME}`,
        description: g.summary,
        homeHref: "../",
        rawMdHref: `${g.slug}.md`,
        bodyHtml: docBody,
        tocItems: toc,
      })
    );
  }

  for (const p of EXTENSION_PACKS) {
    const raw = fs.readFileSync(path.join(REFS_DIR, p.file), "utf8");
    fs.writeFileSync(path.join(DIST_DIR, "packs", `${p.slug}.md`), raw);
    const { html, toc } = renderMarkdownDoc(raw, rewriteRefLinks(true));
    const docBody = `
      <p style="margin:0 0 1.25rem; font-size:0.85rem;"><a href="../">← Back to all 30 rules</a> · <a href="${p.slug}.md">Raw Markdown</a></p>
      <div class="ds-doc">${html}</div>
    `;
    fs.writeFileSync(
      path.join(DIST_DIR, "packs", `${p.slug}.html`),
      layout({
        title: `${p.title} — ${SITE_NAME}`,
        description: p.summary,
        homeHref: "../",
        rawMdHref: `${p.slug}.md`,
        bodyHtml: docBody,
        tocItems: toc,
      })
    );
  }

  // Simple 404 page
  fs.writeFileSync(
    path.join(DIST_DIR, "404.html"),
    layout({
      title: `Not Found — ${SITE_NAME}`,
      description: TAGLINE,
      homeHref: "./",
      rawMdHref: "index.md",
      bodyHtml: `<h1>Page not found</h1><p class="ds-subtitle">Return to <a href="./">${SITE_NAME}</a> or inspect <a href="index.md">SKILL.md</a>.</p>`,
      tocItems: [],
    })
  );

  console.log(
    `OK: built site in dist/ (index.html, index.md, llms.txt, ${CORE_GUIDES.length} guides, ${EXTENSION_PACKS.length} packs)`
  );
}

build();
