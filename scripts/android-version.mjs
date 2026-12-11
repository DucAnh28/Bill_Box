import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const versionFile = 'web/android/VERSION';

export function versionCode(version) {
  if (!/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$/.test(version)) {
    throw new Error('Expected X.Y.Z with minor and patch in 0..99');
  }
  const [major, minor, patch] = version.split('.').map(Number);
  const code = major * 10000 + minor * 100 + patch;
  if (code < 1 || code > 2100000000) throw new Error('Version outside Android versionCode range');
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const current = readFileSync(versionFile, 'utf8').trim();
  const code = versionCode(current);
  const base = process.argv[2];
  if (base && !/^0+$/.test(base)) {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    if (git('ls-tree', '--name-only', base, '--', versionFile)) {
      const previous = git('show', base + ':' + versionFile);
      if (code < versionCode(previous)) throw new Error('Android version decreased from ' + previous);
    }
  }
  console.log(code);
}
