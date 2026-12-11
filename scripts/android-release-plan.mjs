import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { versionCode } from './android-version.mjs';

export function needsRelease(releases, version, sha) {
  const code = versionCode(version);
  const tag = 'v' + version;
  const current = releases.find(release => release.tag_name === tag);
  if (current && !current.draft) {
    const apk = current.assets.find(asset => asset.name === 'billbox-' + tag + '.apk');
    if (!apk || apk.state !== 'uploaded' || !apk.size) throw new Error('Published release is missing its APK');
    return false;
  }
  if (current && current.target_commitish !== sha) throw new Error('Existing draft targets a different commit');
  for (const release of releases) {
    if (!release.draft && !release.prerelease && /^v\d+\.\d+\.\d+$/.test(release.tag_name)
        && versionCode(release.tag_name.slice(1)) >= code) throw new Error('A newer version is already published');
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, version, sha] = process.argv.slice(2);
  console.log(needsRelease(JSON.parse(readFileSync(file, 'utf8')).flat(), version, sha));
}
