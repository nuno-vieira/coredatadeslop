#!/usr/bin/env node
/**
 * Zero-dependency repository validator for coredatadeslop.
 * Checks SKILL.md frontmatter, contiguous 1..N numbered rules, README sync,
 * BFS reachability of every reference file and extension pack, internal links & anchors,
 * zero executable scripts inside the skill folder, and plugin manifests.
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const SKILL_DIR = path.join(ROOT, "skills", "coredatadeslop");
const SKILL_MD = path.join(SKILL_DIR, "SKILL.md");
const REFS_DIR = path.join(SKILL_DIR, "references");
const README_MD = path.join(ROOT, "README.md");
const CLAUDE_MANIFEST = path.join(ROOT, ".claude-plugin", "marketplace.json");
const OPENAI_YAML = path.join(SKILL_DIR, "agents", "openai.yaml");
const EXAMPLES_JSON = path.join(ROOT, "site", "examples.json");

const RULE_RE = /^(\d+)\.\s+\*\*(.+?)\*\*\s+`\[(audit|design)\]`:/gm;

function walkFiles(dir, extFilter) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full, extFilter));
    else if (!extFilter || full.endsWith(extFilter)) out.push(full);
  }
  return out.sort();
}

function slugifyHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^\w\s-]/g, "")
    .replace(/ /g, "-");
}

function extractAnchors(mdText) {
  const anchors = new Set();
  const counts = new Map();
  let inCode = false;
  for (const line of mdText.split(/\r?\n/)) {
    if (/^`{3,}/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const m = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (m) {
      const base = slugifyHeading(m[2]);
      const seen = counts.get(base) || 0;
      anchors.add(seen === 0 ? base : `${base}-${seen}`);
      counts.set(base, seen + 1);
    }
  }
  return anchors;
}

function stripCodeBlocks(mdText) {
  const out = [];
  let inCode = false;
  const lines = mdText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^`{3,}/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (!inCode) out.push({ lineno: i + 1, line });
  }
  return out;
}

function validate() {
  const errors = [];

  if (!fs.existsSync(SKILL_MD)) {
    return { errors: [`Missing ${path.relative(ROOT, SKILL_MD)}`], stats: {} };
  }

  const skillText = fs.readFileSync(SKILL_MD, "utf8");
  const skillLines = skillText.split(/\r?\n/).length;
  if (skillLines > 500) {
    errors.push(`SKILL.md exceeds 500 lines (${skillLines})`);
  }

  // 1. Frontmatter validation
  const fmMatch = skillText.match(/^---\n([\s\S]*?)\n---\n/);
  if (!fmMatch) {
    errors.push("SKILL.md missing YAML frontmatter block");
  } else {
    const fm = fmMatch[1];
    const nameM = fm.match(/^name:\s*(.+)$/m);
    const descM = fm.match(/^description:\s*(.+)$/m);
    const licM = fm.match(/^license:\s*(.+)$/m);

    if (!nameM) {
      errors.push("SKILL.md frontmatter missing 'name'");
    } else {
      const name = nameM[1].trim().replace(/^["']|["']$/g, "");
      if (name !== path.basename(SKILL_DIR)) {
        errors.push(`SKILL.md name '${name}' != directory '${path.basename(SKILL_DIR)}'`);
      }
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        errors.push(`Invalid skill name '${name}'`);
      }
    }

    if (!descM) {
      errors.push("SKILL.md frontmatter missing 'description'");
    } else {
      const desc = descM[1].trim().replace(/^["']|["']$/g, "");
      if (!desc) errors.push("SKILL.md description is empty");
      if (desc.length > 1024) errors.push(`SKILL.md description exceeds 1024 chars (${desc.length})`);
      if (desc.includes("`")) errors.push("SKILL.md description must not contain inline code backticks");
    }

    if (!licM) {
      errors.push("SKILL.md frontmatter missing 'license'");
    }
  }

  // 2. Contiguous numbered rules in SKILL.md (1..N) & README sync
  const body = fmMatch ? skillText.slice(fmMatch[0].length) : skillText;
  const rules = [...body.matchAll(RULE_RE)].map((m) => ({ num: Number(m[1]), title: m[2] }));
  if (rules.length === 0) {
    errors.push("SKILL.md has no numbered rules matching '<n>. **Title** `[audit|design]`:'");
  } else {
    const nums = rules.map((r) => r.num);
    const expected = Array.from({ length: rules.length }, (_, i) => i + 1);
    if (JSON.stringify(nums) !== JSON.stringify(expected)) {
      errors.push(`SKILL.md rule numbering is not contiguous 1..${rules.length}: ${nums.join(",")}`);
    }
    if (fs.existsSync(README_MD)) {
      const readme = fs.readFileSync(README_MD, "utf8");
      const section = readme.split(/^## Rules$/m)[1]?.split(/^## /m)[0] ?? "";
      const listed = [...section.matchAll(/^(\d+)\.\s+(.+)$/gm)].map((m) => `${m[1]}. ${m[2].trim()}`);
      const expectedList = rules.map((r) => `${r.num}. ${r.title}`);
      if (JSON.stringify(listed) !== JSON.stringify(expectedList)) {
        const first = expectedList.findIndex((t, i) => listed[i] !== t);
        errors.push(`README.md rule list differs from SKILL.md at '${expectedList[first] ?? listed[first]}'`);
      }
    }
    if (fs.existsSync(EXAMPLES_JSON)) {
      const examples = JSON.parse(fs.readFileSync(EXAMPLES_JSON, "utf8"));
      for (const r of rules) {
        if (!examples[String(r.num)]) {
          errors.push(`site/examples.json missing Avoid/Use example for rule #${r.num}`);
        }
      }
    }
  }

  // 3. No executable scripts inside skill folder
  const disallowedScripts = walkFiles(SKILL_DIR).filter((f) => /\.(?:mjs|cjs|js|ts|py|sh)$/.test(f));
  for (const s of disallowedScripts) {
    errors.push(`Unexpected executable script inside skill folder: ${path.relative(ROOT, s)}`);
  }

  // 4. Collect Markdown files & BFS reachability + link/anchor validation
  const refFiles = walkFiles(REFS_DIR, ".md");
  const mdFiles = [SKILL_MD, ...refFiles];
  if (fs.existsSync(README_MD)) mdFiles.push(README_MD);

  const anchorsCache = new Map();
  for (const f of mdFiles) {
    anchorsCache.set(path.resolve(f), extractAnchors(fs.readFileSync(f, "utf8")));
  }

  const visited = new Set([path.resolve(SKILL_MD)]);
  const directFromSkill = new Set();
  const queue = [path.resolve(SKILL_MD)];
  const linkRe = /\[[^\]]+\]\(([^)]+)\)/g;

  function checkLinks(srcPath, trackBfs) {
    const relSrc = path.relative(ROOT, srcPath);
    const isSkillMd = path.resolve(srcPath) === path.resolve(SKILL_MD);
    for (const { lineno, line } of stripCodeBlocks(fs.readFileSync(srcPath, "utf8"))) {
      let m;
      linkRe.lastIndex = 0;
      while ((m = linkRe.exec(line)) !== null) {
        const target = m[1].trim();
        if (/^(?:https?:|mailto:)/i.test(target)) continue;
        if (target.startsWith("#")) {
          const anchor = target.slice(1);
          if (!anchorsCache.get(path.resolve(srcPath))?.has(anchor)) {
            errors.push(`${relSrc}:${lineno}: broken local anchor '${target}'`);
          }
          continue;
        }
        const [relPart, anchor] = target.split("#");
        const resolved = path.resolve(path.dirname(srcPath), relPart);
        if (!fs.existsSync(resolved)) {
          errors.push(`${relSrc}:${lineno}: broken link '${target}'`);
          continue;
        }
        if (anchor && anchorsCache.has(resolved) && !anchorsCache.get(resolved).has(anchor)) {
          errors.push(`${relSrc}:${lineno}: broken anchor '${target}'`);
        }
        if (isSkillMd) directFromSkill.add(resolved);
        if (trackBfs && !visited.has(resolved)) {
          visited.add(resolved);
          if (resolved.endsWith(".md")) queue.push(resolved);
        }
      }
    }
  }

  while (queue.length > 0) {
    checkLinks(queue.shift(), true);
  }
  if (fs.existsSync(README_MD)) {
    checkLinks(README_MD, false);
  }

  for (const ref of refFiles) {
    if (!visited.has(path.resolve(ref))) {
      errors.push(`Orphan reference file not reachable from SKILL.md: ${path.relative(ROOT, ref)}`);
    }
    if (!directFromSkill.has(path.resolve(ref))) {
      errors.push(`Reference file not directly linked from SKILL.md: ${path.relative(ROOT, ref)}`);
    }
  }

  // 5. Cross-harness manifests
  if (!fs.existsSync(CLAUDE_MANIFEST)) {
    errors.push("Missing .claude-plugin/marketplace.json");
  } else {
    const data = JSON.parse(fs.readFileSync(CLAUDE_MANIFEST, "utf8"));
    for (const plugin of data.plugins || []) {
      for (const skillPath of plugin.skills || []) {
        if (!fs.existsSync(path.join(ROOT, skillPath, "SKILL.md"))) {
          errors.push(`.claude-plugin/marketplace.json: missing SKILL.md under '${skillPath}'`);
        }
      }
    }
  }

  if (!fs.existsSync(OPENAI_YAML)) {
    errors.push("Missing skills/coredatadeslop/agents/openai.yaml");
  } else {
    const oy = fs.readFileSync(OPENAI_YAML, "utf8");
    for (const key of ["display_name:", "short_description:", "default_prompt:"]) {
      if (!oy.includes(key)) errors.push(`agents/openai.yaml missing '${key}'`);
    }
  }

  const extensionPacks = refFiles.filter((f) => path.relative(REFS_DIR, f).startsWith("pack" + path.sep));
  return {
    errors,
    stats: {
      skillLines,
      ruleCount: rules.length,
      refCount: refFiles.length,
      extensionPackCount: extensionPacks.length,
    },
  };
}

const { errors, stats } = validate();
if (errors.length > 0) {
  console.error("VALIDATION FAILED:");
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `OK: coredatadeslop valid (${stats.skillLines} lines in SKILL.md, ${stats.ruleCount} rules, ${stats.refCount} reference docs, ${stats.extensionPackCount} extension packs)`
);
