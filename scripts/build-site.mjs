#!/usr/bin/env node
/**
 * Zero-dependency static site generator for Core Data Deslop (coredatadeslop.com).
 * Apple Developer Tutorials ("Develop in Swift") inspired UX/UI with sticky
 * Xcode-style Avoid / Use code preview per section, SF Pro / SF Mono typography,
 * and a single-pass tokenizer for Swift & XML syntax highlighting.
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const SKILL_DIR = path.join(ROOT, "skills", "coredatadeslop");
const SKILL_MD = path.join(SKILL_DIR, "SKILL.md");
const REFS_DIR = path.join(SKILL_DIR, "references");
const SITE_DIR = path.join(ROOT, "site");
const EXAMPLES_JSON = path.join(SITE_DIR, "examples.json");
const DIST_DIR = path.join(ROOT, "dist");

const REPO_URL = "https://github.com/nuno-vieira/coredatadeslop";
const SITE_NAME = "Core Data Deslop";
const BRAND_DOMAIN = "coredatadeslop.com";
const SITE_URL = `https://${BRAND_DOMAIN}`;
const OG_IMAGE_URL = `${SITE_URL}/og-image.png`;
const OG_IMAGE_ALT =
  "Core Data Deslop — The 30 commandments of Core Data & SwiftData modeling, Swift 6 concurrency, safe migrations, and fast queries";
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
  { slug: "swiftdata", file: "pack/swiftdata.md", title: "SwiftData (iOS 17–27)", badge: "iOS 17–27", summary: "#Predicate crash traps, @Model landmines & inheritance, @ModelActor, CloudKit rules, @Attribute(.codable), ResultsObserver & HistoryObserver" },
  { slug: "cloudkit", file: "pack/cloudkit.md", title: "CloudKit Sync", badge: "CloudKit", summary: "NSPersistentCloudKitContainer schema rules, immutable Production schema, EventChangedMessage [iOS 27+], history purging traps" },
  { slug: "swiftui-and-uikit", file: "pack/swiftui-and-uikit.md", title: "SwiftUI & UIKit", badge: "UI", summary: "@FetchRequest, @SectionedFetchRequest, NSFetchedResultsController + Diffable Data Sources keyed by NSManagedObjectID" },
  { slug: "testing-and-diagnostics", file: "pack/testing-and-diagnostics.md", title: "Testing & Diagnostics", badge: "Testing", summary: "Shared NSManagedObjectModel, SQLite /dev/null vs NSInMemoryStoreType, multi-version migration fixtures, ConcurrencyDebug & SQLDebug" },
];

const RULE_FILENAMES = {
  1: "Invoice+Validation.swift",
  2: "Article+Derived.swift",
  3: "Model.xcdatamodel",
  4: "PersistenceStack.swift",
  5: "ColorValueTransformer.swift",
  6: "Article+CoreDataProperties.swift",
  7: "Model v2.xcdatamodel",
  8: "MigrationPlan.swift",
  9: "DeferredMigrationTask.swift",
  10: "StoreLifecycle.swift",
  11: "TestPersistenceStack.swift",
  12: "PersistentContainer+Load.swift",
  13: "AppPersistentContainer.swift",
  14: "ContextConfiguration.swift",
  15: "QueryGeneration.swift",
  16: "EditorChildContext.swift",
  17: "BackgroundSync.swift",
  18: "ObjectIDHandoff.swift",
  19: "AsyncContextPerform.swift",
  20: "ArticleDTO.swift",
  21: "RemoteChangeObserver.swift",
  22: "Context+SaveIfNeeded.swift",
  23: "SaveErrorHandling.swift",
  24: "Article+Lifecycle.swift",
  25: "BatchDelete.swift",
  26: "PersistentHistoryProcessor.swift",
  27: "ArticleFeedFetch.swift",
  28: "ArticleMetrics.swift",
  29: "ChunkedImport.swift",
  30: "ArticleSearchFetch.swift",
};

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMd(str) {
  let out = escapeHtml(str);
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const isExt = /^https?:\/\//i.test(url);
    const attrs = isExt ? ' target="_blank" rel="noreferrer noopener"' : "";
    return `<a href="${url}"${attrs}>${label}</a>`;
  });
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");
  return out;
}

const SWIFT_KEYWORDS = new Set([
  "import", "class", "final", "struct", "enum", "actor", "protocol", "extension",
  "typealias", "associatedtype", "func", "init", "deinit", "subscript", "let", "var",
  "override", "static", "private", "public", "internal", "fileprivate", "open", "package",
  "nonisolated", "isolated", "sending", "async", "await", "try", "throw", "throws",
  "rethrows", "catch", "do", "if", "else", "guard", "for", "in", "while", "repeat",
  "switch", "case", "default", "break", "continue", "fallthrough", "return", "defer",
  "where", "as", "is", "nil", "true", "false", "self", "Self", "super", "some", "any",
  "weak", "unowned", "inout", "mutating", "nonmutating", "consuming", "borrowing",
  "convenience", "required", "lazy", "indirect", "willSet", "didSet", "get", "set",
  "operator", "prefix", "postfix", "infix", "precedencegroup",
]);

const SYSTEM_TYPES = new Set([
  // Swift stdlib & concurrency
  "Any", "AnyObject", "AnyClass", "AnyHashable", "Void", "Never", "Bool", "String",
  "Substring", "Character", "Int", "Int8", "Int16", "Int32", "Int64", "UInt", "UInt8",
  "UInt16", "UInt32", "UInt64", "Float", "Double", "Decimal", "Array", "Set", "Dictionary",
  "Optional", "Result", "Error", "LocalizedError", "Equatable", "Hashable", "Comparable",
  "Codable", "Encodable", "Decodable", "Identifiable", "Sendable", "CustomStringConvertible",
  "CodingKey", "KeyPath", "WritableKeyPath", "ReferenceWritableKeyPath", "PartialKeyPath",
  "Task", "TaskGroup", "ThrowingTaskGroup", "AsyncStream", "AsyncSequence", "Actor",
  "MainActor", "GlobalActor", "SerialExecutor", "UnownedSerialExecutor", "UnownedJob",
  "CheckedContinuation", "UnsafeContinuation", "Duration", "ContinuousClock",
  // Foundation & Apple frameworks
  "Date", "URL", "Data", "UUID", "Calendar", "Locale", "TimeZone", "NotificationCenter",
  "Notification", "FileManager", "Bundle", "Thread", "DispatchQueue", "DispatchGroup",
  "CocoaError", "ValueTransformer", "JSONEncoder", "JSONDecoder", "PropertyListEncoder",
  "ProcessInfo", "UserDefaults", "Logger",
  // SwiftData & SwiftUI
  "ModelContainer", "ModelContext", "ModelConfiguration", "Schema", "PersistentIdentifier",
  "FetchDescriptor", "SortDescriptor", "Predicate", "HistoryDescriptor", "HistoryTransaction",
  "HistoryInsert", "HistoryUpdate", "HistoryDelete", "HistoryToken", "HistoryObserver",
  "ResultsObserver", "SchemaMigrationPlan", "MigrationStage", "VersionedSchema",
  "PersistentModel", "Relationship", "Attribute", "View", "Button", "List", "Text",
  "NavigationStack", "Binding", "State", "Environment", "Scene", "App", "Color", "Image",
  "AnyView", "ForEach", "Section", "FetchRequest", "SectionedFetchRequest", "FetchedResults",
  "SectionedFetchResults",
]);

function isSystemType(ident) {
  if (SYSTEM_TYPES.has(ident)) return true;
  // Apple framework prefixes (Core Data, CloudKit, UIKit, BackgroundTasks, Foundation, etc.)
  return /^(?:NS|CK|UI|BG|CF|CG|CA|OS|WK)[A-Z]/.test(ident);
}

function isPascalCase(ident) {
  return /^[A-Z][A-Za-z0-9_]*$/.test(ident) && /[a-z]/.test(ident);
}

function emitSpan(cls, text) {
  if (!text) return "";
  if (!cls) return escapeHtml(text);
  // Keep spans per-line so renderCodeLines can safely split on "\n"
  return text
    .split("\n")
    .map((seg) => (seg ? `<span class="${cls}">${escapeHtml(seg)}</span>` : ""))
    .join("\n");
}

function tokenizeSwift(code) {
  const n = code.length;
  let i = 0;
  let out = "";
  let prevSig = ""; // previous significant token text (e.g. ".", "func", "class")

  const peekNonWs = (from) => {
    let j = from;
    while (j < n && (code[j] === " " || code[j] === "\t")) j++;
    return j < n ? code[j] : "";
  };

  while (i < n) {
    const ch = code[i];

    // 1. Line comment (// or ///)
    if (ch === "/" && code[i + 1] === "/") {
      const start = i;
      while (i < n && code[i] !== "\n") i++;
      out += emitSpan("tok-cmt", code.slice(start, i));
      continue;
    }

    // 2. Nested block comment (/* ... */)
    if (ch === "/" && code[i + 1] === "*") {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (code[i] === "/" && code[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (code[i] === "*" && code[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      out += emitSpan("tok-cmt", code.slice(start, i));
      continue;
    }

    // 3. String literal ("..." or """...""") with recursive \(...) interpolation
    if (ch === '"') {
      const isMulti = code.slice(i, i + 3) === '"""';
      const delimLen = isMulti ? 3 : 1;
      let segStart = i;
      i += delimLen;

      while (i < n) {
        if (isMulti && code.slice(i, i + 3) === '"""') {
          i += 3;
          break;
        }
        if (!isMulti && code[i] === '"') {
          i++;
          break;
        }
        if (!isMulti && code[i] === "\n") {
          break;
        }
        if (code[i] === "\\") {
          if (code[i + 1] === "(") {
            // Flush string text up to \(
            out += emitSpan("tok-str", code.slice(segStart, i));
            out += emitSpan("tok-interp", "\\(");
            i += 2;
            const exprStart = i;
            let parenDepth = 1;
            let inInnerStr = false;
            while (i < n && parenDepth > 0) {
              const c = code[i];
              if (inInnerStr) {
                if (c === "\\") i += 2;
                else {
                  if (c === '"') inInnerStr = false;
                  i++;
                }
              } else {
                if (c === '"') {
                  inInnerStr = true;
                  i++;
                } else if (c === "(") {
                  parenDepth++;
                  i++;
                } else if (c === ")") {
                  parenDepth--;
                  if (parenDepth === 0) break;
                  i++;
                } else {
                  i++;
                }
              }
            }
            out += tokenizeSwift(code.slice(exprStart, i));
            if (code[i] === ")") {
              out += emitSpan("tok-interp", ")");
              i++;
            }
            segStart = i;
            continue;
          }
          i += 2;
          continue;
        }
        i++;
      }
      out += emitSpan("tok-str", code.slice(segStart, i));
      prevSig = '"';
      continue;
    }

    // 4. Attributes (@MainActor, @Model, @concurrent, @unchecked) & Macros/Directives (#Predicate, #Unique, #available)
    if ((ch === "@" || ch === "#") && /[A-Za-z_]/.test(code[i + 1] || "")) {
      const start = i;
      i++;
      while (i < n && /[A-Za-z0-9_]/.test(code[i])) i++;
      const tok = code.slice(start, i);
      out += emitSpan(ch === "#" ? "tok-macro" : "tok-attr", tok);
      prevSig = tok;
      continue;
    }

    // 5. Shorthand closure parameters ($0, $1, ...)
    if (ch === "$" && /[0-9]/.test(code[i + 1] || "")) {
      const start = i;
      i++;
      while (i < n && /[0-9]/.test(code[i])) i++;
      const tok = code.slice(start, i);
      out += escapeHtml(tok);
      prevSig = tok;
      continue;
    }

    // 6. Numeric literals (decimal, underscore-separated, hex, binary, floats)
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_]/.test(code[i - 1]))) {
      const start = i;
      if (ch === "0" && /[xXbBoO]/.test(code[i + 1] || "")) {
        i += 2;
        while (i < n && /[0-9A-Fa-f_]/.test(code[i])) i++;
      } else {
        while (i < n && /[0-9_]/.test(code[i])) i++;
        if (code[i] === "." && /[0-9]/.test(code[i + 1] || "")) {
          i++;
          while (i < n && /[0-9_]/.test(code[i])) i++;
        }
        if (/[eE]/.test(code[i] || "")) {
          i++;
          if (/[+-]/.test(code[i] || "")) i++;
          while (i < n && /[0-9_]/.test(code[i])) i++;
        }
      }
      const tok = code.slice(start, i);
      out += emitSpan("tok-num", tok);
      prevSig = tok;
      continue;
    }

    // 6. Identifiers, keywords, types, declarations, calls, and member properties
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_]/.test(code[i])) i++;
      const tok = code.slice(start, i);
      const nextCh = peekNonWs(i);

      if (prevSig === ".") {
        // Member access: enum case, property, or method call
        if (tok === "self" || tok === "Type" || tok === "Protocol") {
          out += emitSpan("tok-kw", tok);
        } else if (nextCh === "(" || nextCh === "{") {
          out += emitSpan("tok-fn", tok);
        } else if (isSystemType(tok)) {
          out += emitSpan("tok-ty", tok);
        } else if (isPascalCase(tok)) {
          out += emitSpan("tok-pty", tok);
        } else {
          out += emitSpan("tok-prop", tok);
        }
      } else if (prevSig === "func") {
        out += emitSpan("tok-decl", tok);
      } else if (
        prevSig === "class" ||
        prevSig === "struct" ||
        prevSig === "enum" ||
        prevSig === "actor" ||
        prevSig === "protocol" ||
        prevSig === "typealias"
      ) {
        out += emitSpan("tok-pty", tok);
      } else if (SWIFT_KEYWORDS.has(tok)) {
        out += emitSpan("tok-kw", tok);
      } else if (isSystemType(tok)) {
        out += emitSpan("tok-ty", tok);
      } else if (isPascalCase(tok)) {
        out += emitSpan("tok-pty", tok);
      } else if (nextCh === "(") {
        // Free function call like precondition(...), fatalError(...), print(...)
        out += emitSpan("tok-fn", tok);
      } else if (nextCh === ":") {
        // External argument label or dictionary/switch label — keep neutral foreground like Xcode
        out += escapeHtml(tok);
      } else {
        out += escapeHtml(tok);
      }

      prevSig = tok;
      continue;
    }

    // 7. Whitespace and punctuation
    out += escapeHtml(ch);
    if (ch !== " " && ch !== "\t" && ch !== "\n" && ch !== "\r") {
      prevSig = ch;
    }
    i++;
  }

  return out;
}

/**
 * Single-pass tokenizer for Swift & XML.
 * Never mutates/re-scans emitted spans, eliminating placeholder collisions.
 */
function highlightCode(code, lang = "swift") {
  if (lang === "plain" || lang === "bash" || lang === "sh" || lang === "text" || lang === "console") {
    return escapeHtml(code);
  }
  const isXml =
    lang === "xml" ||
    code.trimStart().startsWith("<!--") ||
    /<(?:attribute|relationship|entity)\b/.test(code);

  if (isXml) {
    const xmlTokenRe = /(<!--[\s\S]*?-->)|(<\/?[A-Za-z0-9_:-]+)|(\/?>)|([A-Za-z0-9_:-]+)=("[^"]*")/g;
    let result = "";
    let last = 0;
    for (const m of code.matchAll(xmlTokenRe)) {
      if (m.index > last) result += escapeHtml(code.slice(last, m.index));
      if (m[1]) {
        result += emitSpan("tok-cmt", m[1]);
      } else if (m[2]) {
        result += emitSpan("tok-kw", m[2]);
      } else if (m[3]) {
        result += emitSpan("tok-kw", m[3]);
      } else if (m[4]) {
        result += `${emitSpan("tok-attr", m[4])}=${emitSpan("tok-str", m[5])}`;
      }
      last = m.index + m[0].length;
    }
    if (last < code.length) result += escapeHtml(code.slice(last));
    return result;
  }

  return tokenizeSwift(code);
}

/** Render code lines with subtle Xcode-style gutter line numbers */
function renderCodeLines(code, lang = "swift") {
  const highlighted = highlightCode(code, lang);
  const lines = highlighted.split("\n");
  return lines
    .map(
      (line, idx) =>
        `<span class="code-line"><span class="line-no" aria-hidden="true">${idx + 1}</span><span class="line-src">${line || " "}</span></span>`
    )
    .join("");
}

function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\w\s-]/g, "")
    .replace(/ /g, "-");
}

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

function renderMarkdownDoc(mdText, linkResolver) {
  const lines = mdText.split(/\r?\n/);
  const out = [];
  const toc = [];
  let i = 0;
  let inList = null;

  const closeList = () => {
    if (inList) {
      out.push(`</${inList}>`);
      inList = null;
    }
  };

  while (i < lines.length) {
    const line = lines[i];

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
      i++;
      const rawCode = codeLines.join("\n");
      const rendered =
        lang === "swift" || lang === "xml" || lang === ""
          ? renderCodeLines(rawCode, lang)
          : renderCodeLines(rawCode, "plain");
      out.push(
        `<div class="xcode-block"><div class="xcode-block-bar"><span>${escapeHtml(lang || "swift")}</span><button class="apple-copy-btn" type="button" data-copy="${escapeHtml(rawCode)}">Copy</button></div><pre class="xcode-pre"><code>${rendered}</code></pre></div>`
      );
      continue;
    }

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
      out.push('<div class="doc-table-wrap"><table class="doc-table"><thead><tr>');
      out.push(headers.map((h) => `<th>${inlineMd(linkResolver(h))}</th>`).join(""));
      out.push("</tr></thead><tbody>");
      for (const r of rows) {
        out.push("<tr>" + r.map((c) => `<td>${inlineMd(linkResolver(c))}</td>`).join("") + "</tr>");
      }
      out.push("</tbody></table></div>");
      continue;
    }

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
  --bg: #ffffff;
  --bg-secondary: #f5f5f7;
  --bg-card: #ffffff;
  --bg-code: #f5f5f7;
  --bg-code-bar: #ebebef;
  --hero-bg: linear-gradient(135deg, #0d1526 0%, #10203e 52%, #0a1426 100%);
  --border: #d2d2d7;
  --border-subtle: rgba(0, 0, 0, 0.08);
  --fg: #1d1d1f;
  --fg-secondary: #515154;
  --fg-muted: #6e6e73;
  --blue: #0066cc;
  --blue-bright: #0071e3;
  --blue-soft: rgba(0, 113, 227, 0.09);
  --blue-ring: rgba(0, 113, 227, 0.25);
  --red: #d70015;
  --red-soft: rgba(215, 0, 21, 0.07);
  --red-border: rgba(215, 0, 21, 0.24);
  --green: #1b803f;
  --green-soft: rgba(27, 128, 63, 0.07);
  --green-border: rgba(27, 128, 63, 0.25);
  --orange: #b25000;
  --orange-soft: rgba(255, 149, 0, 0.14);
  --line-no: #8e8e93;
  /* Xcode Default Light */
  --tok-kw: #9b2393;
  --tok-ty: #3900a0;
  --tok-pty: #0b4f79;
  --tok-decl: #0f68a0;
  --tok-fn: #326d74;
  --tok-prop: #326d74;
  --tok-str: #c41a16;
  --tok-interp: #1d1d1f;
  --tok-cmt: #5d6c79;
  --tok-attr: #9b2393;
  --tok-macro: #643820;
  --tok-num: #1c00cf;
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", system-ui, sans-serif;
  --font-display: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --radius-lg: 18px;
  --radius-md: 12px;
  --radius-sm: 8px;
  --shadow-card: 0 2px 12px rgba(0, 0, 0, 0.04);
  --shadow-active: 0 8px 28px rgba(0, 113, 227, 0.10);
  --shadow-window: 0 10px 30px rgba(0, 0, 0, 0.08);
}

.dark {
  --bg: #000000;
  --bg-secondary: #161617;
  --bg-card: #1c1c1e;
  --bg-code: #1d1d1f;
  --bg-code-bar: #28282b;
  --hero-bg: linear-gradient(135deg, #0b1322 0%, #112240 52%, #070d18 100%);
  --border: #38383a;
  --border-subtle: rgba(255, 255, 255, 0.10);
  --fg: #f5f5f7;
  --fg-secondary: #d2d2d7;
  --fg-muted: #98989d;
  --blue: #2997ff;
  --blue-bright: #0a84ff;
  --blue-soft: rgba(41, 151, 255, 0.14);
  --blue-ring: rgba(41, 151, 255, 0.35);
  --red: #ff6961;
  --red-soft: rgba(255, 69, 58, 0.11);
  --red-border: rgba(255, 105, 97, 0.28);
  --green: #30d158;
  --green-soft: rgba(48, 209, 88, 0.10);
  --green-border: rgba(48, 209, 88, 0.28);
  --orange: #ff9f0a;
  --orange-soft: rgba(255, 159, 10, 0.16);
  --line-no: #636366;
  /* Xcode Default Dark */
  --tok-kw: #fc5fa3;
  --tok-ty: #d0a8ff;
  --tok-pty: #9ef1dd;
  --tok-decl: #41a1c0;
  --tok-fn: #67b7a4;
  --tok-prop: #67b7a4;
  --tok-str: #fc6a5d;
  --tok-interp: #f5f5f7;
  --tok-cmt: #7f8c98;
  --tok-attr: #fc5fa3;
  --tok-macro: #fd8f3f;
  --tok-num: #d0bf69;
  --shadow-card: 0 2px 12px rgba(0, 0, 0, 0.35);
  --shadow-active: 0 8px 30px rgba(10, 132, 255, 0.18);
  --shadow-window: 0 14px 38px rgba(0, 0, 0, 0.50);
}

*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 4.75rem; overflow-x: clip; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: 16px;
  line-height: 1.58;
  -webkit-font-smoothing: antialiased;
  -webkit-text-size-adjust: 100%;
  text-rendering: optimizeLegibility;
  overflow-x: clip;
}

a { color: var(--blue); text-decoration: none; }
a:hover { text-decoration: underline; }
code {
  font-family: var(--font-mono);
  font-size: 0.86em;
  background: var(--bg-secondary);
  padding: 0.12em 0.38em;
  border-radius: 5px;
  overflow-wrap: break-word;
}

/* Sticky Apple Tutorial Navbar */
.tut-nav {
  position: sticky; top: 0; z-index: 40;
  min-height: 52px;
  border-bottom: 1px solid var(--border-subtle);
  background: color-mix(in srgb, var(--bg) 85%, transparent);
  backdrop-filter: saturate(180%) blur(20px);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
}
.tut-nav-inner {
  max-width: 1220px; height: 52px; margin: 0 auto; padding: 0 24px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.tut-nav-left { display: flex; align-items: center; gap: 14px; min-width: 0; flex: 1; }
.tut-brand {
  display: inline-flex; align-items: center; gap: 9px;
  font-family: var(--font-display); font-size: 17px; font-weight: 600;
  letter-spacing: -0.015em; color: var(--fg); white-space: nowrap;
  flex-shrink: 0;
}
.tut-brand:hover { text-decoration: none; opacity: 0.85; }
.tut-brand-icon {
  width: 24px; height: 24px; border-radius: 6px; flex: none;
  background: linear-gradient(180deg, #2997ff 0%, #0066cc 100%);
  color: #fff; display: inline-flex; align-items: center; justify-content: center;
  box-shadow: 0 1px 3px rgba(0, 102, 204, 0.35);
}
.tut-nav-sep { color: var(--border); font-weight: 300; }
.tut-picker {
  appearance: none; -webkit-appearance: none;
  background: var(--bg-secondary);
  color: var(--fg);
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 5px 28px 5px 10px;
  font-family: inherit; font-size: 13px; font-weight: 500;
  cursor: pointer; max-width: 260px; text-overflow: ellipsis;
  background-image: linear-gradient(45deg, transparent 50%, var(--fg-muted) 50%),
                    linear-gradient(135deg, var(--fg-muted) 50%, transparent 50%);
  background-position: calc(100% - 14px) 52%, calc(100% - 9px) 52%;
  background-size: 5px 5px, 5px 5px;
  background-repeat: no-repeat;
}
.tut-picker:focus { outline: 2px solid var(--blue-ring); }
.tut-mobile-subbar {
  display: none;
  padding: 8px 16px;
  border-top: 1px solid var(--border-subtle);
}
.tut-mobile-subbar .tut-picker {
  display: block; width: 100%; max-width: none;
  padding: 7px 30px 7px 12px; font-size: 13.5px;
}

.tut-nav-right { display: flex; align-items: center; gap: 16px; flex-shrink: 0; }
.tut-nav-link { font-size: 13.5px; color: var(--fg-muted); font-weight: 500; white-space: nowrap; }
.tut-nav-link:hover { color: var(--fg); text-decoration: none; }
.tut-theme-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 999px; flex: none;
  border: 1px solid var(--border-subtle); background: var(--bg-secondary);
  color: var(--fg); cursor: pointer; font-size: 14px;
}
.tut-theme-btn:hover { border-color: var(--border); }

@media (max-width: 720px) {
  html { scroll-padding-top: 6.5rem; }
  .tut-nav-inner { padding: 0 16px; gap: 8px; }
  .tut-brand { font-size: 15px; gap: 7px; }
  .tut-brand-icon { width: 22px; height: 22px; border-radius: 5.5px; }
  .tut-nav-sep, .tut-nav-left .tut-picker { display: none; }
  .tut-mobile-subbar { display: block; }
  .tut-nav-right { gap: 10px; }
  .tut-nav-link { font-size: 13px; }
}

/* Apple Develop in Swift Hero */
.hero-wrap {
  background: var(--hero-bg);
  color: #f5f5f7;
  position: relative;
  overflow: hidden;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.hero-wrap::before {
  content: "";
  position: absolute; inset: -30% -10% auto auto; width: 640px; height: 640px;
  background: radial-gradient(circle, rgba(41, 151, 255, 0.28) 0%, rgba(41, 151, 255, 0) 68%);
  pointer-events: none;
}
.hero-inner {
  max-width: 1220px; margin: 0 auto; padding: 64px 24px 56px;
  position: relative;
}
.hero-eyebrow {
  display: inline-flex; align-items: center; gap: 8px;
  font-size: 13px; font-weight: 600; letter-spacing: 0.02em;
  color: #64d2ff; margin-bottom: 14px;
}
.hero-title {
  margin: 0 0 16px;
  font-family: var(--font-display);
  font-size: clamp(2.4rem, 5vw, 3.5rem);
  font-weight: 700; line-height: 1.07; letter-spacing: -0.028em;
  color: #ffffff; max-width: 18ch;
}
.hero-lead {
  margin: 0 0 28px;
  font-size: 1.18rem; line-height: 1.5; color: #c7d0e0;
  max-width: 60ch;
}
.hero-meta {
  display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 28px;
}
.hero-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 12px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.09);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 13px; font-weight: 500; color: #e8eef7;
}
.hero-actions { display: flex; flex-wrap: wrap; gap: 12px; }
.pill-btn {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 10px 20px; border-radius: 999px;
  font-size: 15px; font-weight: 500; cursor: pointer;
  border: 1px solid transparent; font-family: inherit;
  transition: transform 120ms ease, background 150ms ease, opacity 150ms ease;
}
.pill-btn:hover { text-decoration: none; }
.pill-btn-primary { background: #0071e3; color: #ffffff; }
.pill-btn-primary:hover { background: #0077ed; }
.pill-btn-ghost {
  background: rgba(255, 255, 255, 0.10); color: #ffffff;
  border-color: rgba(255, 255, 255, 0.22);
}
.pill-btn-ghost:hover { background: rgba(255, 255, 255, 0.18); }

/* Container */
.page-container { max-width: 1220px; margin: 0 auto; padding: 0 24px; }

/* Quick Install Band */
.install-band {
  margin: 40px 0 24px;
  padding: 24px 28px;
  border-radius: var(--radius-lg);
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
}
.install-top {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 14px; margin-bottom: 16px;
}
.install-heading {
  margin: 0; font-family: var(--font-display); font-size: 20px; font-weight: 600;
  letter-spacing: -0.015em;
}
.seg-control {
  display: inline-flex; padding: 3px; border-radius: 10px;
  background: color-mix(in srgb, var(--fg) 6%, transparent);
  gap: 2px; flex-wrap: wrap;
}
.seg-btn {
  border: none; background: transparent; cursor: pointer;
  padding: 6px 13px; border-radius: 8px;
  font-family: inherit; font-size: 13px; font-weight: 500; color: var(--fg-muted);
  transition: background 140ms, color 140ms;
}
.seg-btn[aria-selected="true"] {
  background: var(--bg-card); color: var(--fg);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.10);
}
.cmd-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 12px 14px; border-radius: var(--radius-md);
  background: var(--bg-card); border: 1px solid var(--border-subtle);
  font-family: var(--font-mono); font-size: 13.5px; max-width: 100%;
}
.cmd-bar code {
  background: none; padding: 0; font-size: inherit;
  flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap;
  overflow-wrap: normal; word-break: normal;
  -webkit-overflow-scrolling: touch;
}
.apple-copy-btn {
  flex: none; padding: 5px 12px; border-radius: 999px;
  border: 1px solid var(--border); background: var(--bg-card);
  color: var(--blue); font-family: inherit; font-size: 12.5px; font-weight: 500;
  cursor: pointer;
}
.apple-copy-btn:hover { background: var(--blue-soft); border-color: var(--blue); }

.prompt-chips {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin-top: 14px; font-size: 13px; color: var(--fg-muted);
}
.prompt-chip {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 11px; border-radius: 999px;
  background: var(--bg-card); border: 1px solid var(--border-subtle);
  color: var(--fg-secondary); font-size: 12.5px; cursor: pointer; font-family: inherit;
}
.prompt-chip:hover { border-color: var(--blue); color: var(--blue); }

/* Tutorial Section (Apple Split-Pane Flow) */
.tut-section {
  padding: 64px 0 32px;
  border-top: 1px solid var(--border-subtle);
}
.tut-section-header {
  display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
  gap: 16px; margin-bottom: 32px;
}
.tut-section-eyebrow {
  font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--blue); margin-bottom: 6px;
}
.tut-section-title {
  margin: 0; font-family: var(--font-display);
  font-size: clamp(1.75rem, 3vw, 2.25rem); font-weight: 700;
  letter-spacing: -0.024em; line-height: 1.15;
}
.tut-section-guide-link {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 14px; font-weight: 500;
  padding: 7px 14px; border-radius: 999px;
  background: var(--blue-soft); color: var(--blue);
}
.tut-section-guide-link:hover { text-decoration: none; filter: brightness(0.95); }

/* 2-Column Split View: Steps left, Sticky Xcode Code Preview right */
.tut-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr);
  gap: 32px;
  align-items: start;
}
.tut-steps-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }

.step-card {
  position: relative;
  min-width: 0;
  max-width: 100%;
  padding: 20px 22px;
  border-radius: var(--radius-md);
  background: var(--bg-card);
  border: 1px solid var(--border-subtle);
  box-shadow: var(--shadow-card);
  cursor: pointer;
  transition: border-color 160ms ease, box-shadow 160ms ease, background 160ms ease;
}
.step-card:hover { border-color: var(--border); }
.step-card.is-active {
  border-color: var(--blue);
  box-shadow: var(--shadow-active);
  background: color-mix(in srgb, var(--blue-soft) 35%, var(--bg-card));
}
.step-card::before {
  content: "";
  position: absolute; left: 0; top: 14px; bottom: 14px; width: 3.5px;
  border-radius: 0 4px 4px 0;
  background: transparent;
  transition: background 160ms ease;
}
.step-card.is-active::before { background: var(--blue-bright); }

.step-top {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin-bottom: 8px;
}
.step-label {
  font-size: 12.5px; font-weight: 600; color: var(--blue);
  letter-spacing: 0.01em;
}
.step-badges { display: inline-flex; align-items: center; gap: 7px; }
.badge-pill {
  font-family: var(--font-mono); font-size: 11px; font-weight: 500;
  padding: 2px 8px; border-radius: 999px;
}
.badge-audit { background: var(--bg-secondary); color: var(--fg-muted); }
.badge-design { background: var(--orange-soft); color: var(--orange); }
.step-hash {
  font-family: var(--font-mono); font-size: 12px; color: var(--fg-muted);
}
.step-title {
  margin: 0 0 8px; font-family: var(--font-display);
  font-size: 17.5px; font-weight: 600; line-height: 1.3;
  letter-spacing: -0.012em; color: var(--fg);
}
.step-body { margin: 0; font-size: 14.5px; line-height: 1.58; color: var(--fg-secondary); }

/* Mobile inline diff (hidden on desktop where sticky right pane shows it) */
.mobile-diff { display: none; margin-top: 14px; min-width: 0; max-width: 100%; }
@media (max-width: 960px) {
  .tut-split { grid-template-columns: minmax(0, 1fr); gap: 20px; }
  .tut-preview-col { display: none; }
  .mobile-diff { display: block; }
  .step-card { cursor: default; padding: 16px; border-radius: 14px; }
  .step-card.is-active {
    border-color: var(--border-subtle);
    box-shadow: var(--shadow-card);
    background: var(--bg-card);
  }
  .step-card.is-active::before { background: transparent; }
  .mobile-diff .xcode-window { box-shadow: none; border-radius: var(--radius-md); }
  .mobile-diff .xcode-chrome { padding: 8px 12px; }
  .mobile-diff .xcode-panes { padding: 10px; gap: 10px; }
}

/* Sticky Right-Hand Xcode Preview Window */
.tut-preview-col {
  position: sticky;
  top: 72px;
}
.xcode-window {
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  background: var(--bg-code);
  box-shadow: var(--shadow-window);
}
.xcode-chrome {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 11px 16px;
  background: var(--bg-code-bar);
  border-bottom: 1px solid var(--border-subtle);
}
.xcode-dots { display: inline-flex; gap: 7px; align-items: center; }
.xcode-dot { width: 11px; height: 11px; border-radius: 999px; }
.dot-r { background: #ff5f56; }
.dot-y { background: #ffbd2e; }
.dot-g { background: #27c93f; }
.xcode-file {
  font-family: var(--font-mono); font-size: 12.5px; font-weight: 500;
  color: var(--fg-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.xcode-step-indicator {
  font-size: 12px; font-weight: 600; color: var(--blue); white-space: nowrap;
}
.xcode-panes { padding: 14px; display: flex; flex-direction: column; gap: 12px; }

.diff-panel {
  min-width: 0; max-width: 100%;
  border-radius: var(--radius-md);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  background: var(--bg-card);
}
.diff-panel-avoid { border-color: var(--red-border); }
.diff-panel-use { border-color: var(--green-border); }
.diff-panel-head {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px;
  padding: 8px 13px;
  font-size: 12.5px;
  border-bottom: 1px solid var(--border-subtle);
}
.diff-panel-avoid .diff-panel-head { background: var(--red-soft); }
.diff-panel-use .diff-panel-head { background: var(--green-soft); }
.diff-tag {
  display: inline-flex; align-items: center; gap: 5px;
  font-weight: 600; white-space: nowrap;
}
.diff-panel-avoid .diff-tag { color: var(--red); }
.diff-panel-use .diff-tag { color: var(--green); }
.diff-caption { color: var(--fg-secondary); font-size: 12.5px; flex: 1 1 160px; min-width: 0; line-height: 1.4; }

.xcode-pre {
  margin: 0; padding: 12px 14px; overflow-x: auto; max-width: 100%;
  font-family: var(--font-mono); font-size: 12.75px; line-height: 1.58;
  background: var(--bg-card); white-space: normal;
  -webkit-overflow-scrolling: touch;
}
.xcode-pre code {
  display: block; background: none; padding: 0; border-radius: 0; font-size: inherit;
  overflow-wrap: normal; word-break: normal;
}
.code-line { display: flex; gap: 14px; }
.line-no {
  flex: none; width: 1.5rem; text-align: right; user-select: none;
  color: var(--line-no); font-size: 11.5px; opacity: 0.7;
}
.line-src { white-space: pre; }

/* Syntax Colors (Xcode Light & Dark) */
.tok-kw { color: var(--tok-kw); font-weight: 500; }
.tok-ty { color: var(--tok-ty); }
.tok-pty { color: var(--tok-pty); }
.tok-decl { color: var(--tok-decl); }
.tok-fn { color: var(--tok-fn); }
.tok-prop { color: var(--tok-prop); }
.tok-str { color: var(--tok-str); }
.tok-interp { color: var(--tok-interp); }
.tok-cmt { color: var(--tok-cmt); font-style: italic; }
.tok-attr { color: var(--tok-attr); font-weight: 500; }
.tok-macro { color: var(--tok-macro); font-weight: 500; }
.tok-num { color: var(--tok-num); }

/* Reference Guides & Extension Packs Grid */
.cards-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
@media (max-width: 900px) { .cards-grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 600px) { .cards-grid { grid-template-columns: 1fr; } }

.apple-card {
  display: flex; flex-direction: column; justify-content: space-between; gap: 10px;
  padding: 20px 22px; border-radius: var(--radius-lg);
  background: var(--bg-secondary); border: 1px solid var(--border-subtle);
  color: var(--fg); transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease;
}
.apple-card:hover {
  text-decoration: none;
  transform: translateY(-2px);
  border-color: var(--blue);
  box-shadow: var(--shadow-active);
}
.apple-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.apple-card-title { font-family: var(--font-display); font-size: 17px; font-weight: 600; color: var(--fg); }
.apple-card-badge {
  font-family: var(--font-mono); font-size: 11px; font-weight: 600;
  padding: 3px 9px; border-radius: 999px;
  background: var(--blue-soft); color: var(--blue); white-space: nowrap;
}
.apple-card-desc { font-size: 14px; color: var(--fg-secondary); line-height: 1.5; }
.apple-card-cta { font-size: 13.5px; font-weight: 500; color: var(--blue); }

/* Reference Doc Subpage Layout */
.doc-shell {
  max-width: 1120px; margin: 0 auto; padding: 40px 24px 80px;
  display: grid; grid-template-columns: minmax(0, 760px) 230px;
  justify-content: center; gap: 48px;
}
.doc-content { min-width: 0; max-width: 100%; }
.mobile-toc {
  display: none;
  margin: 0 0 22px;
  border-radius: var(--radius-md);
  background: var(--bg-secondary);
  border: 1px solid var(--border-subtle);
  overflow: hidden;
}
.mobile-toc summary {
  padding: 11px 14px;
  font-size: 13.5px; font-weight: 600; color: var(--fg);
  cursor: pointer; list-style: none;
  display: flex; align-items: center; justify-content: space-between;
}
.mobile-toc summary::-webkit-details-marker { display: none; }
.mobile-toc summary::after { content: "▾"; color: var(--fg-muted); font-size: 12px; }
.mobile-toc[open] summary::after { content: "▴"; }
.mobile-toc ul {
  list-style: none; margin: 0; padding: 4px 14px 12px;
  border-top: 1px solid var(--border-subtle);
}
.mobile-toc li { margin: 0; }
.mobile-toc a {
  display: block; padding: 6px 0; font-size: 13.5px; color: var(--fg-secondary);
}
@media (max-width: 980px) {
  .doc-shell { grid-template-columns: minmax(0, 1fr); padding: 24px 16px 56px; gap: 0; }
  .doc-toc { display: none; }
  .mobile-toc { display: block; }
}
.doc-breadcrumb {
  display: flex; align-items: center; gap: 8px; font-size: 13.5px;
  color: var(--fg-muted); margin-bottom: 20px;
}
.doc-content h1 {
  margin: 0 0 14px; font-family: var(--font-display);
  font-size: clamp(2rem, 3.6vw, 2.6rem); font-weight: 700; letter-spacing: -0.025em;
}
.doc-content h2 {
  font-family: var(--font-display); font-size: 1.5rem; font-weight: 600;
  letter-spacing: -0.018em; margin: 40px 0 12px; padding-top: 24px;
  border-top: 1px solid var(--border-subtle);
}
.doc-content h3 { font-size: 1.08rem; font-weight: 600; margin: 24px 0 8px; }
.doc-content ul, .doc-content ol { padding-left: 22px; }
.doc-content li { margin-bottom: 6px; color: var(--fg-secondary); }
.doc-content p { color: var(--fg-secondary); }

.xcode-block {
  margin: 18px 0; border-radius: var(--radius-md); overflow: hidden;
  border: 1px solid var(--border-subtle); background: var(--bg-card);
  box-shadow: var(--shadow-card);
}
.xcode-block-bar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 7px 14px; background: var(--bg-code-bar);
  border-bottom: 1px solid var(--border-subtle);
  font-family: var(--font-mono); font-size: 12px; color: var(--fg-muted);
}

.doc-table-wrap { overflow-x: auto; margin: 18px 0; border-radius: var(--radius-md); border: 1px solid var(--border-subtle); }
.doc-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.doc-table th, .doc-table td { text-align: left; padding: 10px 14px; border-bottom: 1px solid var(--border-subtle); vertical-align: top; }
.doc-table th { font-weight: 600; background: var(--bg-secondary); color: var(--fg); }
.doc-table tr:last-child td { border-bottom: none; }

.doc-toc { position: sticky; top: 76px; align-self: start; font-size: 13px; }
.doc-toc-title {
  font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--fg-muted); margin-bottom: 10px;
}
.doc-toc ul { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--border-subtle); }
.doc-toc a {
  display: block; padding: 5px 0 5px 14px; color: var(--fg-muted);
  border-left: 2px solid transparent; margin-left: -1px;
}
.doc-toc a:hover, .doc-toc a.active { color: var(--blue); border-left-color: var(--blue); text-decoration: none; }

/* Footer */
.site-footer {
  margin-top: 64px; padding: 28px 0 48px;
  border-top: 1px solid var(--border-subtle);
  font-size: 13px; color: var(--fg-muted);
}
.site-footer-inner {
  max-width: 1220px; margin: 0 auto; padding: 0 24px;
  display: flex; flex-wrap: wrap; justify-content: space-between; gap: 12px;
}

/* Mobile Layout Refinement (Apple Develop in Swift Responsive Rhythm) */
@media (max-width: 720px) {
  .page-container { padding: 0 16px; }
  .hero-inner { padding: 36px 16px 32px; }
  .hero-eyebrow { font-size: 12px; margin-bottom: 10px; }
  .hero-title { font-size: clamp(2rem, 8.5vw, 2.5rem); margin-bottom: 12px; }
  .hero-lead { font-size: 1rem; line-height: 1.5; margin-bottom: 20px; }
  .hero-meta { gap: 8px; margin-bottom: 22px; }
  .hero-chip { font-size: 12px; padding: 4px 10px; }
  .hero-actions { gap: 10px; }
  .pill-btn { padding: 9px 16px; font-size: 14px; }

  .install-band { margin: 24px 0 8px; padding: 18px 16px; border-radius: 14px; }
  .install-heading { font-size: 17.5px; }
  .seg-control { width: 100%; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .seg-btn { text-align: center; padding: 7px 8px; font-size: 12.5px; }
  .cmd-bar { padding: 10px 12px; font-size: 12.5px; }

  .tut-section { padding: 40px 0 20px; }
  .tut-section-header { margin-bottom: 20px; gap: 10px; }
  .tut-section-title { font-size: 1.65rem; }
  .tut-section-guide-link { font-size: 13px; padding: 6px 12px; }

  .step-title { font-size: 16.5px; }
  .step-body { font-size: 14px; }
  .diff-panel-head { padding: 8px 11px; font-size: 12px; }
  .diff-tag { order: 1; }
  .diff-panel-head .apple-copy-btn { order: 2; padding: 3px 10px; font-size: 11.5px; }
  .diff-caption { order: 3; flex: 1 0 100%; font-size: 12px; }
  .xcode-pre { padding: 10px 12px; font-size: 12px; line-height: 1.52; }
  .code-line { gap: 10px; }
  .line-no { width: 1.15rem; font-size: 11px; }

  .doc-content h1 { font-size: 1.85rem; }
  .doc-content h2 { font-size: 1.32rem; margin: 32px 0 10px; padding-top: 20px; }
  .doc-table { font-size: 13px; }
  .doc-table th, .doc-table td { padding: 8px 10px; }

  .site-footer { margin-top: 40px; padding: 24px 0 36px; }
  .site-footer-inner { padding: 0 16px; flex-direction: column; gap: 6px; }
}
`;

const LOGO_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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

// Install segmented control
document.querySelectorAll('.seg-btn').forEach(function(tab) {
  tab.addEventListener('click', function() {
    var id = tab.getAttribute('data-tab');
    document.querySelectorAll('.seg-btn').forEach(function(t) {
      t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
    });
    document.querySelectorAll('.seg-panel').forEach(function(p) {
      p.hidden = p.getAttribute('data-panel') !== id;
    });
  });
});

// Section jump pickers in navbar (desktop + mobile subbar)
var pickers = Array.from(document.querySelectorAll('.tut-picker'));
if (pickers.length) {
  pickers.forEach(function(picker) {
    picker.addEventListener('change', function() {
      var val = picker.value;
      pickers.forEach(function(p) { p.value = val; });
      var el = document.querySelector(val);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  var secEls = Array.from(document.querySelectorAll('section[data-nav-label]'));
  var secObserver = new IntersectionObserver(function(entries) {
    entries.forEach(function(e) {
      if (e.isIntersecting) {
        var val = '#' + e.target.id;
        pickers.forEach(function(p) { p.value = val; });
      }
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  secEls.forEach(function(s) { secObserver.observe(s); });
}

// Apple Tutorial Split-View Sync: click or scroll a step to update sticky Xcode code pane
document.querySelectorAll('.tut-section[data-section-split]').forEach(function(section) {
  var cards = Array.from(section.querySelectorAll('.step-card'));
  var preview = section.querySelector('.tut-preview-col');
  if (!cards.length || !preview) return;

  function activateCard(card) {
    var ruleNum = card.getAttribute('data-rule');
    cards.forEach(function(c) { c.classList.toggle('is-active', c === card); });
    preview.querySelectorAll('.preview-entry').forEach(function(entry) {
      entry.hidden = entry.getAttribute('data-rule') !== ruleNum;
    });
  }

  cards.forEach(function(card) {
    card.addEventListener('click', function(e) {
      if (e.target.closest('a, button')) return;
      activateCard(card);
    });
  });

  // Auto-sync as the user scrolls through steps on desktop
  var stepObserver = new IntersectionObserver(function(entries) {
    entries.forEach(function(e) {
      if (e.isIntersecting) activateCard(e.target);
    });
  }, { rootMargin: '-28% 0px -52% 0px', threshold: 0.1 });
  cards.forEach(function(c) { stepObserver.observe(c); });

  // Respect direct hash links (#rule-17)
  if (location.hash) {
    var hashCard = section.querySelector(location.hash);
    if (hashCard && hashCard.classList.contains('step-card')) activateCard(hashCard);
  }
});

// Scroll-spy for doc subpage TOC
(function() {
  var links = Array.from(document.querySelectorAll('.doc-toc a'));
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

function renderDiffPanels(ex, ruleNum) {
  if (!ex) return "";
  return `
    <div class="diff-panel diff-panel-avoid">
      <div class="diff-panel-head">
        <span class="diff-tag">✕ Avoid</span>
        <span class="diff-caption">${inlineMd(ex.avoidLabel)}</span>
      </div>
      <pre class="xcode-pre"><code>${renderCodeLines(ex.avoid)}</code></pre>
    </div>
    <div class="diff-panel diff-panel-use">
      <div class="diff-panel-head">
        <span class="diff-tag">✓ Use</span>
        <span class="diff-caption">${inlineMd(ex.useLabel)}</span>
        <button class="apple-copy-btn" type="button" data-copy="${escapeHtml(ex.use)}">Copy</button>
      </div>
      <pre class="xcode-pre"><code>${renderCodeLines(ex.use)}</code></pre>
    </div>
  `;
}

function renderShell({
  title,
  description,
  canonicalPath = "/",
  markdownPath = null,
  jsonLd = null,
  noIndex = false,
  homeHref,
  rawMdHref,
  pickerOptions,
  bodyHtml,
}) {
  const pickerOptionsHtml = pickerOptions?.length
    ? pickerOptions.map((o) => `<option value="#${o.id}">${escapeHtml(o.label)}</option>`).join("")
    : "";
  const pickerHtml = pickerOptionsHtml
    ? `<span class="tut-nav-sep" aria-hidden="true">/</span>
       <select id="section-picker" class="tut-picker" aria-label="Jump to section">
         ${pickerOptionsHtml}
       </select>`
    : "";
  const mobileSubbarHtml = pickerOptionsHtml
    ? `<div class="tut-mobile-subbar">
         <select class="tut-picker" aria-label="Jump to section">
           ${pickerOptionsHtml}
         </select>
       </div>`
    : "";
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;
  const alternateMdTag = markdownPath
    ? `\n  <link rel="alternate" type="text/markdown" href="${SITE_URL}${markdownPath}" />`
    : "";
  const robotsTag = noIndex ? `\n  <meta name="robots" content="noindex" />` : "";
  const jsonLdTag = jsonLd
    ? `\n  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />${robotsTag}
  <meta name="theme-color" content="#0d1526" />
  <link rel="canonical" href="${canonicalUrl}" />${alternateMdTag}
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
  <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${SITE_NAME}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${canonicalUrl}" />
  <meta property="og:image" content="${OG_IMAGE_URL}" />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="${escapeHtml(OG_IMAGE_ALT)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${OG_IMAGE_URL}" />
  <meta name="twitter:image:alt" content="${escapeHtml(OG_IMAGE_ALT)}" />${jsonLdTag}
  ${THEME_INIT_SCRIPT}
  <style>${CSS}</style>
</head>
<body>
  <header class="tut-nav">
    <div class="tut-nav-inner">
      <div class="tut-nav-left">
        <a class="tut-brand" href="${homeHref}">
          <span class="tut-brand-icon">${LOGO_SVG}</span>
          <span>${SITE_NAME}</span>
        </a>
        ${pickerHtml}
      </div>
      <div class="tut-nav-right">
        <a class="tut-nav-link" href="${rawMdHref}">Markdown</a>
        <a class="tut-nav-link" href="${REPO_URL}" target="_blank" rel="noreferrer noopener">GitHub</a>
        <button id="theme-toggle" class="tut-theme-btn" type="button" aria-label="Toggle color theme" title="Toggle light/dark mode">◐</button>
      </div>
    </div>
    ${mobileSubbarHtml}
  </header>

  ${bodyHtml}

  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>${SITE_NAME} (<code>${BRAND_DOMAIN}</code>) · MIT License</span>
      <span>Core Data &amp; SwiftData · Verified against iOS 27 SDK · <a href="${REPO_URL}" target="_blank" rel="noreferrer noopener">Source on GitHub</a></span>
    </div>
  </footer>
  ${CLIENT_SCRIPT}
</body>
</html>`;
}

function build() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST_DIR, "guides"), { recursive: true });
  fs.mkdirSync(path.join(DIST_DIR, "packs"), { recursive: true });
  fs.writeFileSync(path.join(DIST_DIR, ".nojekyll"), "");
  for (const asset of ["favicon.svg", "favicon.png", "apple-touch-icon.png", "og-image.png"]) {
    fs.copyFileSync(path.join(SITE_DIR, asset), path.join(DIST_DIR, asset));
  }

  const skillText = fs.readFileSync(SKILL_MD, "utf8");
  const examples = JSON.parse(fs.readFileSync(EXAMPLES_JSON, "utf8"));
  const categories = parseSkillRules(skillText);

  fs.writeFileSync(path.join(DIST_DIR, "index.md"), skillText);
  fs.cpSync(REFS_DIR, path.join(DIST_DIR, "references"), { recursive: true });

  const llmsLines = [
    `# ${SITE_NAME} (${BRAND_DOMAIN})`,
    "",
    `> ${TAGLINE}`,
    "",
    "Install as an Agent Skill: `npx skills add nuno-vieira/coredatadeslop`",
    "",
    "## Skill Entry Point",
    `- [SKILL.md](${SITE_URL}/index.md): All 30 Core Data & SwiftData rules, Audit Mode, and Design Mode`,
    `- [Full Guide Bundle (llms-full.txt)](${SITE_URL}/llms-full.txt): Complete single-file concatenation of SKILL.md, all 6 core guides, and all 5 extension packs`,
    "",
    "## Core Reference Guides",
    ...CORE_GUIDES.map((g) => `- [${g.title}](${SITE_URL}/guides/${g.slug}.md): ${g.summary}`),
    "",
    "## Extension Packs",
    ...EXTENSION_PACKS.map((p) => `- [${p.title}](${SITE_URL}/packs/${p.slug}.md): ${p.summary}`),
    "",
  ];
  fs.writeFileSync(path.join(DIST_DIR, "llms.txt"), llmsLines.join("\n"));

  const llmsFullParts = [
    `# ${SITE_NAME} — Complete Reference Bundle`,
    "",
    `> ${TAGLINE}`,
    `> Canonical URL: ${SITE_URL}/`,
    `> Source: ${REPO_URL}`,
    "",
    "---",
    "",
    `<!-- Source: ${SITE_URL}/index.md -->`,
    skillText.trim(),
  ];
  for (const g of CORE_GUIDES) {
    const raw = fs.readFileSync(path.join(REFS_DIR, g.file), "utf8").trim();
    llmsFullParts.push("", "---", "", `<!-- Source: ${SITE_URL}/guides/${g.slug}.md -->`, raw);
  }
  for (const p of EXTENSION_PACKS) {
    const raw = fs.readFileSync(path.join(REFS_DIR, p.file), "utf8").trim();
    llmsFullParts.push("", "---", "", `<!-- Source: ${SITE_URL}/packs/${p.slug}.md -->`, raw);
  }
  fs.writeFileSync(path.join(DIST_DIR, "llms-full.txt"), llmsFullParts.join("\n") + "\n");

  const robotsTxt = [
    "User-agent: *",
    "Allow: /",
    "Content-Signal: search=yes, ai-input=yes, ai-train=yes",
    "",
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(DIST_DIR, "robots.txt"), robotsTxt);

  const sitemapUrls = [
    { loc: `${SITE_URL}/`, priority: "1.0" },
    ...CORE_GUIDES.map((g) => ({ loc: `${SITE_URL}/guides/${g.slug}`, priority: "0.9" })),
    ...EXTENSION_PACKS.map((p) => ({ loc: `${SITE_URL}/packs/${p.slug}`, priority: "0.85" })),
    { loc: `${SITE_URL}/index.md`, priority: "0.8" },
    { loc: `${SITE_URL}/llms.txt`, priority: "0.8" },
    { loc: `${SITE_URL}/llms-full.txt`, priority: "0.8" },
  ];
  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...sitemapUrls.map((u) => `  <url><loc>${u.loc}</loc><priority>${u.priority}</priority></url>`),
    "</urlset>",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(DIST_DIR, "sitemap.xml"), sitemapXml);

  const installTabs = [
    { id: "skills", label: "npx skills", cmd: "npx skills add nuno-vieira/coredatadeslop" },
    { id: "claude", label: "Claude Code", cmd: "claude plugin marketplace add nuno-vieira/coredatadeslop && claude plugin install coredatadeslop@coredatadeslop" },
    { id: "degit", label: "degit", cmd: "npx degit nuno-vieira/coredatadeslop/skills/coredatadeslop .agents/skills/coredatadeslop" },
    { id: "prompt", label: "Prompt URL", cmd: "Audit our Core Data & SwiftData layer with https://coredatadeslop.com/index.md" },
  ];

  const promptSamples = [
    { label: "Audit PR diff", text: "Audit the Core Data and SwiftData changes in this branch with coredatadeslop." },
    { label: "Full persistence audit", text: "Audit our Core Data layer with coredatadeslop and rank confirmed defects." },
    { label: "Design schema & migration", text: "Design a Core Data model, NSStagedMigrationManager plan, and Swift 6 boundary with coredatadeslop." },
  ];

  const heroHtml = `
    <section class="hero-wrap">
      <div class="hero-inner">
        <div class="hero-eyebrow">Apple Persistence · Agent Skill &amp; Field Guide</div>
        <h1 class="hero-title">${SITE_NAME}</h1>
        <p class="hero-lead">${escapeHtml(TAGLINE)}</p>
        <div class="hero-meta">
          <span class="hero-chip">30 Core Rules</span>
          <span class="hero-chip">Core Data &amp; SwiftData</span>
          <span class="hero-chip">Swift 6.2 · iOS 14–27</span>
          <span class="hero-chip">5 Extension Packs</span>
        </div>
        <div class="hero-actions">
          <a class="pill-btn pill-btn-primary" href="#${categories[0].id}">Start Walkthrough</a>
          <a class="pill-btn pill-btn-ghost" href="index.md">View as Markdown ↗</a>
          <button class="pill-btn pill-btn-ghost" type="button" data-copy="npx skills add nuno-vieira/coredatadeslop">Copy Install Command</button>
        </div>
      </div>
    </section>
  `;

  const installHtml = `
    <div class="page-container">
      <section id="install" class="install-band" data-nav-label="Install Skill">
        <div class="install-top">
          <h2 class="install-heading">Install for Cursor, Claude Code &amp; Codex</h2>
          <div class="seg-control" role="tablist">
            ${installTabs
              .map(
                (t, idx) =>
                  `<button class="seg-btn" role="tab" data-tab="${t.id}" aria-selected="${idx === 0 ? "true" : "false"}">${escapeHtml(t.label)}</button>`
              )
              .join("")}
          </div>
        </div>
        ${installTabs
          .map(
            (t, idx) => `
          <div class="seg-panel" data-panel="${t.id}" ${idx === 0 ? "" : "hidden"}>
            <div class="cmd-bar">
              <code>${escapeHtml(t.cmd)}</code>
              <button class="apple-copy-btn" type="button" data-copy="${escapeHtml(t.cmd)}">Copy</button>
            </div>
          </div>`
          )
          .join("")}
        <div class="prompt-chips">
          <span>Try a prompt:</span>
          ${promptSamples
            .map(
              (p) =>
                `<button class="prompt-chip" type="button" data-copy="${escapeHtml(p.text)}" title="${escapeHtml(p.text)}">⌘ ${escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
      </section>
    </div>
  `;

  // Split-pane sections matching Apple Develop in Swift tutorials
  const sectionsHtml = categories
    .map((cat, idx) => {
      const guide = CORE_GUIDES[idx];
      const sectionNo = idx + 1;
      const first = String(cat.rules[0].num).padStart(2, "0");
      const last = String(cat.rules[cat.rules.length - 1].num).padStart(2, "0");

      const stepsHtml = cat.rules
        .map((r, rIdx) => {
          const pad = String(r.num).padStart(2, "0");
          const ex = examples[String(r.num)];
          const filename = RULE_FILENAMES[r.num] || `Rule${r.num}.swift`;
          return `
            <article class="step-card ${rIdx === 0 ? "is-active" : ""}" id="rule-${pad}" data-rule="${r.num}">
              <div class="step-top">
                <span class="step-label">Rule ${r.num}</span>
                <span class="step-badges">
                  <span class="badge-pill badge-${r.tag}">${r.tag}</span>
                  <a class="step-hash" href="#rule-${pad}" title="Permalink to Rule ${r.num}">#${pad}</a>
                </span>
              </div>
              <h3 class="step-title">${inlineMd(r.title)}</h3>
              <p class="step-body">${inlineMd(r.body)}</p>
              <div class="mobile-diff">
                <div class="xcode-window">
                  <div class="xcode-chrome">
                    <span class="xcode-dots" aria-hidden="true">
                      <span class="xcode-dot dot-r"></span>
                      <span class="xcode-dot dot-y"></span>
                      <span class="xcode-dot dot-g"></span>
                    </span>
                    <span class="xcode-file">${escapeHtml(filename)}</span>
                  </div>
                  <div class="xcode-panes">${renderDiffPanels(ex, r.num)}</div>
                </div>
              </div>
            </article>`;
        })
        .join("");

      const previewEntriesHtml = cat.rules
        .map((r, rIdx) => {
          const ex = examples[String(r.num)];
          const filename = RULE_FILENAMES[r.num] || `Rule${r.num}.swift`;
          return `
            <div class="preview-entry" data-rule="${r.num}" ${rIdx === 0 ? "" : "hidden"}>
              <div class="xcode-chrome">
                <span class="xcode-dots" aria-hidden="true">
                  <span class="xcode-dot dot-r"></span>
                  <span class="xcode-dot dot-y"></span>
                  <span class="xcode-dot dot-g"></span>
                </span>
                <span class="xcode-file">${escapeHtml(filename)}</span>
                <span class="xcode-step-indicator">Rule ${r.num} of 30</span>
              </div>
              <div class="xcode-panes">
                ${renderDiffPanels(ex, r.num)}
              </div>
            </div>`;
        })
        .join("");

      return `
        <div class="page-container">
          <section id="${cat.id}" class="tut-section" data-section-split="true" data-nav-label="Section ${sectionNo} · ${cat.title}">
            <div class="tut-section-header">
              <div>
                <div class="tut-section-eyebrow">Section ${sectionNo} · Rules ${first}–${last}</div>
                <h2 class="tut-section-title">${escapeHtml(cat.title)}</h2>
              </div>
              ${
                guide
                  ? `<a class="tut-section-guide-link" href="guides/${guide.slug}">Read ${escapeHtml(guide.title)} Guide →</a>`
                  : ""
              }
            </div>
            <div class="tut-split">
              <div class="tut-steps-col">${stepsHtml}</div>
              <div class="tut-preview-col">
                <div class="xcode-window">${previewEntriesHtml}</div>
              </div>
            </div>
          </section>
        </div>`;
    })
    .join("");

  const resourcesHtml = `
    <div class="page-container">
      <section id="reference-guides" class="tut-section" data-nav-label="Core Reference Guides">
        <div class="tut-section-header">
          <div>
            <div class="tut-section-eyebrow">Deep Dives · Audit &amp; Design Filters</div>
            <h2 class="tut-section-title">Core Reference Guides</h2>
          </div>
        </div>
        <div class="cards-grid">
          ${CORE_GUIDES.map(
            (g) => `
            <a class="apple-card" href="guides/${g.slug}">
              <div>
                <div class="apple-card-top">
                  <span class="apple-card-title">${escapeHtml(g.title)}</span>
                  <span class="apple-card-badge">Rules ${escapeHtml(g.rules)}</span>
                </div>
                <p class="apple-card-desc">${escapeHtml(g.summary)}</p>
              </div>
              <span class="apple-card-cta">Open guide →</span>
            </a>`
          ).join("")}
        </div>
      </section>

      <section id="extension-packs" class="tut-section" data-nav-label="Extension Packs">
        <div class="tut-section-header">
          <div>
            <div class="tut-section-eyebrow">Specialized Packs · iOS 17–27</div>
            <h2 class="tut-section-title">Extension Packs</h2>
          </div>
        </div>
        <div class="cards-grid">
          ${EXTENSION_PACKS.map(
            (p) => `
            <a class="apple-card" href="packs/${p.slug}">
              <div>
                <div class="apple-card-top">
                  <span class="apple-card-title">${escapeHtml(p.title)}</span>
                  <span class="apple-card-badge">${escapeHtml(p.badge)}</span>
                </div>
                <p class="apple-card-desc">${escapeHtml(p.summary)}</p>
              </div>
              <span class="apple-card-cta">Open pack →</span>
            </a>`
          ).join("")}
        </div>
      </section>
    </div>
  `;

  const pickerOptions = [
    { id: "install", label: "Install Skill" },
    ...categories.map((c, idx) => ({ id: c.id, label: `Section ${idx + 1} · ${c.title}` })),
    { id: "reference-guides", label: "Core Reference Guides" },
    { id: "extension-packs", label: "Extension Packs" },
  ];

  const landingJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: TAGLINE,
        inLanguage: "en",
      },
      {
        "@type": "SoftwareSourceCode",
        name: SITE_NAME,
        description: TAGLINE,
        url: `${SITE_URL}/`,
        codeRepository: REPO_URL,
        license: "https://opensource.org/licenses/MIT",
        programmingLanguage: "Swift",
        keywords: [
          "Core Data",
          "SwiftData",
          "Swift 6",
          "iOS",
          "macOS",
          "NSStagedMigrationManager",
          "NSPersistentContainer",
          "CloudKit",
          "Agent Skill",
        ],
      },
    ],
  };

  const landingHtml = renderShell({
    title: `${SITE_NAME} — Core Data & SwiftData rules for iOS 14–27`,
    description: TAGLINE,
    canonicalPath: "/",
    markdownPath: "/index.md",
    jsonLd: landingJsonLd,
    homeHref: "./",
    rawMdHref: "index.md",
    pickerOptions,
    bodyHtml: heroHtml + installHtml + sectionsHtml + resourcesHtml,
  });

  // Sanity-check that syntax highlighting didn't corrupt keywords into numbers
  if (landingHtml.includes("\u0000") || !landingHtml.includes('<span class="tok-kw">let</span>')) {
    throw new Error("Syntax highlighter sanity check failed!");
  }

  fs.writeFileSync(path.join(DIST_DIR, "index.html"), landingHtml);

  const rewriteRefLinks = (inPack) => (text) =>
    text.replace(/\]\(([^)]+\.md(?:#[^)]*)?)\)/g, (full, target) => {
      const [filePart, anchor] = target.split("#");
      const hash = anchor ? `#${anchor}` : "";
      const base = path.basename(filePart, ".md");
      if (filePart.startsWith("pack/") || EXTENSION_PACKS.some((p) => p.slug === base)) {
        return `](${inPack ? `${base}` : `../packs/${base}`}${hash})`;
      }
      if (CORE_GUIDES.some((g) => g.slug === base)) {
        return `](${inPack ? `../guides/${base}` : `${base}`}${hash})`;
      }
      return full;
    });

  const renderDocPage = (title, summary, raw, outHtmlPath, outMdPath, rawMdName, canonicalPath, markdownPath, inPack) => {
    fs.writeFileSync(outMdPath, raw);
    const { html, toc } = renderMarkdownDoc(raw, rewriteRefLinks(inPack));
    const tocListItems = toc.map((t) => `<li><a href="#${t.id}">${escapeHtml(t.title)}</a></li>`).join("");
    const tocHtml = toc.length
      ? `<aside class="doc-toc" aria-label="On this page">
           <div class="doc-toc-title">On this page</div>
           <ul>${tocListItems}</ul>
         </aside>`
      : "";
    const mobileTocHtml = toc.length
      ? `<details class="mobile-toc">
           <summary>On this page (${toc.length} sections)</summary>
           <ul>${tocListItems}</ul>
         </details>`
      : "";
    const bodyHtml = `
      <div class="doc-shell">
        <article class="doc-content">
          <div class="doc-breadcrumb">
            <a href="../">← All 30 Rules</a>
            <span aria-hidden="true">·</span>
            <a href="${rawMdName}">Raw Markdown</a>
          </div>
          ${mobileTocHtml}
          ${html}
        </article>
        ${tocHtml}
      </div>`;
    const docJsonLd = {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: `${title} — ${SITE_NAME}`,
      description: summary,
      url: `${SITE_URL}${canonicalPath}`,
      image: OG_IMAGE_URL,
      inLanguage: "en",
      programmingLanguage: "Swift",
      isPartOf: {
        "@type": "WebSite",
        name: SITE_NAME,
        url: `${SITE_URL}/`,
      },
    };
    fs.writeFileSync(
      outHtmlPath,
      renderShell({
        title: `${title} — ${SITE_NAME}`,
        description: summary,
        canonicalPath,
        markdownPath,
        jsonLd: docJsonLd,
        homeHref: "../",
        rawMdHref: rawMdName,
        pickerOptions: [],
        bodyHtml,
      })
    );
  };

  for (const g of CORE_GUIDES) {
    const raw = fs.readFileSync(path.join(REFS_DIR, g.file), "utf8");
    renderDocPage(
      g.title,
      g.summary,
      raw,
      path.join(DIST_DIR, "guides", `${g.slug}.html`),
      path.join(DIST_DIR, "guides", `${g.slug}.md`),
      `${g.slug}.md`,
      `/guides/${g.slug}`,
      `/guides/${g.slug}.md`,
      false
    );
  }

  for (const p of EXTENSION_PACKS) {
    const raw = fs.readFileSync(path.join(REFS_DIR, p.file), "utf8");
    renderDocPage(
      p.title,
      p.summary,
      raw,
      path.join(DIST_DIR, "packs", `${p.slug}.html`),
      path.join(DIST_DIR, "packs", `${p.slug}.md`),
      `${p.slug}.md`,
      `/packs/${p.slug}`,
      `/packs/${p.slug}.md`,
      true
    );
  }

  fs.writeFileSync(
    path.join(DIST_DIR, "404.html"),
    renderShell({
      title: `Not Found — ${SITE_NAME}`,
      description: TAGLINE,
      canonicalPath: "/404",
      noIndex: true,
      homeHref: "./",
      rawMdHref: "index.md",
      pickerOptions: [],
      bodyHtml: `<div class="page-container" style="padding:80px 24px;"><h1>Page not found</h1><p>Return to <a href="./">${SITE_NAME}</a> or inspect <a href="index.md">SKILL.md</a>.</p></div>`,
    })
  );

  console.log(
    `OK: built Apple-styled site in dist/ (index.html, index.md, llms.txt, llms-full.txt, robots.txt, sitemap.xml, ${CORE_GUIDES.length} guides, ${EXTENSION_PACKS.length} packs)`
  );
}

build();
