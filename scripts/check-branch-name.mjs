#!/usr/bin/env node
// Kiểm tra tên branch theo Conventional Branch 1.1.0 (https://conventionalbranch.org)
// Xem quy chuẩn đầy đủ tại docs/conventions/git.md
import { execSync } from 'node:child_process';

const CONVENTIONAL_BRANCH =
  /^(?:main|master|develop|(?:feature|feat|bugfix|fix|hotfix|release|chore|ai|copilot|cursor|claude|codex)\/[a-z0-9]+(?:\.[a-z0-9]+)*(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)*)$/;

const arg = process.argv[2];
if (arg === '--help' || arg === '-h') {
  console.log('Cách dùng: node scripts/check-branch-name.mjs [tên-branch]');
  process.exit(0);
}

const branch = arg ?? execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();

if (!CONVENTIONAL_BRANCH.test(branch)) {
  console.error(`\n✖ Tên branch "${branch}" không đúng chuẩn Conventional Branch 1.1.0.`);
  console.error('  Định dạng đúng: <type>/<mo-ta-kebab-case>');
  console.error('  Type khuyến nghị: feature | bugfix | hotfix | release | chore (alias feat, fix hợp lệ)');
  console.error('  Ví dụ: feature/phase1-auth-db, bugfix/ledger-390px-overflow, release/v0.1.0');
  console.error('  Xem chi tiết: docs/conventions/git.md\n');
  process.exit(1);
}

if (/^(?:feat|fix)\//.test(branch)) {
  console.log(`✔ Tên branch hợp lệ (${branch}) — khuyến nghị dùng feature/ hoặc bugfix/ cho nhánh mới.`);
} else {
  console.log(`✔ Tên branch hợp lệ: ${branch}`);
}
