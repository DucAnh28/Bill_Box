#!/usr/bin/env node
// Kiểm tra bảng mã UTF-8 & lỗi font tiếng Việt (mojibake, ký tự điều khiển, mất dấu '?')
// cho commit message, PR title/body, hoặc file văn bản. Xem docs/conventions/git.md.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Ký tự điều khiển ASCII (cho phép \t \x09, \n \x0A, \r \x0D; bắt \b \x08 v.v.)
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;

// Lỗi UTF-8 bị đọc sai sang Latin-1 / Windows-1252 rồi lưu lại thành UTF-8
const MOJIBAKE_PATTERNS = [
  {
    name: 'UTF-8 tiếng Việt bị dịch sai Latin-1/CP1252 (nhóm \u00C3)',
    re: /\u00C3[\u0080-\u00BF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178]/g,
  },
  {
    name: 'Ký tự đ/Đ bị dịch sai (nhóm \u00C4)',
    re: /\u00C4[\u0080-\u00BF\u017D\u017E\u2018-\u2022]/g,
  },
  {
    name: 'Nguyên âm có dấu tiếng Việt bị vỡ thành chuỗi 2-3 ký tự (nhóm á+\u00BA/\u00BB)',
    re: /\u00E1[\u00BA\u00BB]/g,
  },
  {
    name: 'Ký tự ư/ơ/Ư bị dịch sai (nhóm \u00C6)',
    re: /\u00C6[\u00B0\u00A1\u00A0\u00AF]/g,
  },
  {
    name: 'Dấu gạch ngang/ngoặc kép UTF-8 bị vỡ CP1252 (nhóm \u00E2)',
    re: /\u00E2[\u20AC\u2020\u0153\u201D\u2013\u2014\u2022\u2122]/g,
  },
];

// Bắt dấu '?' chen giữa chữ hoặc '??' dính liền chữ trong văn bản thường (bỏ qua code/URL)
const QUESTION_INSIDE_WORD_RE = /\p{L}\?+\p{L}/gu;
const MULTI_QUESTION_AFTER_WORD_RE = /\p{L}\?{2,}/gu;

function stripCodeAndUrls(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/https?:\/\/[^\s)\]]+/g, ' ');
}

function snippetAt(text, index) {
  const start = Math.max(0, index - 16);
  const end = Math.min(text.length, index + 24);
  return JSON.stringify(text.slice(start, end));
}

function inspectText(text, label, hasRawBom = false) {
  const issues = [];

  if (hasRawBom || text.startsWith('\uFEFF')) {
    issues.push({ label, reason: 'Chứa UTF-8 BOM ở đầu nội dung (nên lưu UTF-8 không BOM)', sample: '"\\uFEFF..."' });
  }

  const rIdx = text.indexOf('\uFFFD');
  if (rIdx !== -1) {
    issues.push({ label, reason: 'Chứa ký tự thay thế lỗi encoding (U+FFFD)', sample: snippetAt(text, rIdx) });
  }

  for (const m of text.matchAll(CONTROL_CHARS_RE)) {
    const code = m[0].charCodeAt(0).toString(16).padStart(2, '0').toUpperCase();
    issues.push({
      label,
      reason: `Chứa ký tự điều khiển ASCII (0x${code}) — thường do PowerShell/escape \\b trong chuỗi`,
      sample: snippetAt(text, m.index ?? 0),
    });
    break;
  }

  for (const { name, re } of MOJIBAKE_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m) {
      issues.push({ label, reason: name, sample: snippetAt(text, m.index) });
    }
  }

  const prose = stripCodeAndUrls(text);
  for (const re of [QUESTION_INSIDE_WORD_RE, MULTI_QUESTION_AFTER_WORD_RE]) {
    re.lastIndex = 0;
    const m = re.exec(prose);
    if (m) {
      issues.push({
        label,
        reason: "Dấu '?' xuất hiện giữa/liền từ — dấu hiệu mất dấu tiếng Việt do console encoding",
        sample: snippetAt(prose, m.index),
      });
      break;
    }
  }

  return issues;
}

function printUsage() {
  console.log('Cách dùng:');
  console.log('  node scripts/check-text-encoding.mjs --file <đường-dẫn>');
  console.log('  node scripts/check-text-encoding.mjs --commit [HEAD|sha]');
  console.log('  node scripts/check-text-encoding.mjs --pr <số-PR>');
  console.log('  node scripts/check-text-encoding.mjs --text "<chuỗi>"');
}

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  printUsage();
  process.exit(args.length === 0 ? 1 : 0);
}

const mode = args[0];
const value = args[1];

try {
  let checks = [];

  if (mode === '--file') {
    if (!value) throw new Error('Thiếu đường dẫn sau --file');
    const buf = readFileSync(value);
    const hasRawBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    checks = [{ label: `file ${value}`, text: buf.toString('utf8'), hasRawBom }];
  } else if (mode === '--commit') {
    const rev = value || 'HEAD';
    const msg = execFileSync('git', ['show', '-s', '--format=%B', rev], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!msg.trim()) throw new Error(`Commit ${rev} có message rỗng`);
    checks = [{ label: `commit ${rev}`, text: msg, hasRawBom: false }];
  } else if (mode === '--pr') {
    if (!value) throw new Error('Thiếu số PR sau --pr');
    const raw = execFileSync('gh', ['pr', 'view', String(value), '--json', 'title,body'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const pr = JSON.parse(raw);
    checks = [
      { label: `PR #${value} title`, text: pr.title ?? '', hasRawBom: false },
      { label: `PR #${value} body`, text: pr.body ?? '', hasRawBom: false },
    ];
  } else if (mode === '--text') {
    if (value === undefined) throw new Error('Thiếu chuỗi sau --text');
    checks = [{ label: 'text', text: value, hasRawBom: false }];
  } else {
    printUsage();
    process.exit(1);
  }

  const allIssues = checks.flatMap((c) => inspectText(c.text, c.label, c.hasRawBom));

  if (allIssues.length > 0) {
    console.error('\n✖ Phát hiện lỗi font/encoding UTF-8:');
    for (const issue of allIssues) {
      console.error(`  - [${issue.label}] ${issue.reason} -> ${issue.sample}`);
    }
    console.error('  Xem hướng dẫn khắc phục trên PowerShell 5.1: docs/conventions/git.md § 4\n');
    process.exit(1);
  }

  const summary = checks.map((c) => c.label).join(', ');
  console.log(`✔ Font & UTF-8 encoding OK (${summary}).`);
} catch (err) {
  console.error(`✖ Không kiểm tra được encoding: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
