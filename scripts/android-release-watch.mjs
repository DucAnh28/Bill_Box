// Installed on the Windows build laptop. Fetch only main into a dedicated clone.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { versionCode, versionFile } from './android-version.mjs';

const repo = 'DucAnh28/Bill_Box';
const remote = 'https://github.com/' + repo + '.git';

export function releaseAction(releases, version, asset) {
  const code = versionCode(version);
  const current = releases.find(r => r.tag_name === 'v' + version);
  if (current && !current.draft) {
    if (!current.assets.some(a => a.name === asset && a.state === 'uploaded' && a.size > 0)) {
      throw new Error('Published release is missing its APK: ' + current.html_url);
    }
    return 'skip';
  }
  for (const release of releases.filter(r => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name))) {
    if (versionCode(release.tag_name.slice(1)) >= code) throw new Error('Version must exceed the published release');
  }
  return current ? 'resume' : 'create';
}

function checkMain(expectedVersion, notes = '') {
  const home = join(process.env.LOCALAPPDATA, 'BillBox', 'android-release');
  mkdirSync(home, {recursive:true});
  const cwd = join(home, 'source');
  const run = (exe, args, dir = cwd) => execFileSync(exe, args, {
    cwd: dir, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
    env: {...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0'},
  }).trim();
  if (!existsSync(join(cwd, '.git'))) run('git', ['clone', '--no-checkout', '--single-branch', '--branch', 'main', remote, cwd], home);
  const git = (...args) => run('git', args);
  const gh = (...args) => run('gh', args);
  const build = version => {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      join(cwd, 'scripts', 'publish-apk-release.ps1'), '-VersionName', version], {
      cwd, stdio: 'inherit', windowsHide: true,
      env: {...process.env, BILLBOX_SIGNING_DIR: join(home, 'signing')},
    });
    return join(cwd, 'web', 'android', 'app', 'build', 'outputs', 'apk', 'release', 'billbox-v' + version + '.apk');
  };
  return publishMain({git, gh, build}, expectedVersion, notes);
}

export function publishMain({git, gh, build}, expectedVersion, notes = '') {
  git('fetch', '--no-tags', remote, '+refs/heads/main:refs/remotes/origin/main');
  const main = git('rev-parse', 'refs/remotes/origin/main');
  let sha = main;
  if (!git('ls-tree', '--name-only', sha, '--', versionFile)) {
    if (expectedVersion) throw new Error('Missing release version on main');
    return 'Waiting for version file on main';
  }
  const version = git('show', sha + ':' + versionFile);
  if (expectedVersion && version !== expectedVersion) throw new Error('Requested version differs from main');
  const code = versionCode(version);
  const tag = 'v' + version;
  const asset = 'billbox-' + tag + '.apk';
  const api = 'repos/' + repo;
  const releases = JSON.parse(gh('api', '--paginate', '--slurp', api + '/releases?per_page=100')).flat();
  const action = releaseAction(releases, version, asset);
  if (action === 'skip') return tag + ' already published';
  if (action === 'resume') {
    // Finish an interrupted draft even if unrelated commits landed on main.
    sha = releases.find(r => r.tag_name === tag).target_commitish;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha)) throw new Error('Draft must pin a commit');
    git('merge-base', '--is-ancestor', sha, main);
    if (git('show', sha + ':' + versionFile) !== version) throw new Error('Draft version mismatch');
  }
  const runs = JSON.parse(gh('api', api + '/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=' + sha)).workflow_runs;
  const latest = runs[0];
  if (!latest || latest.head_sha !== sha || latest.head_branch !== 'main' || latest.event !== 'push' ||
      latest.status !== 'completed' || latest.conclusion !== 'success') return 'Waiting for green main CI at ' + sha;
  // Reject a pre-existing tag that would attach the signed binary to different source.
  const refs = git('ls-remote', remote, 'refs/tags/' + tag, 'refs/tags/' + tag + '^{}').split('\n');
  const target = refs.at(-1).split(/\s/)[0];
  if (target && target !== sha) throw new Error('Remote tag points to different source: ' + tag);
  git('checkout', '--force', '--detach', sha);
  const apk = build(version);
  const { size } = statSync(apk);
  const digest = createHash('sha256').update(readFileSync(apk)).digest('hex');
  if (git('ls-remote', remote, 'refs/heads/main').split(/\s/)[0] !== main) return 'Main advanced during build; retry on next check';
  const args = ['--repo', repo];
  const body = ['VersionCode: ' + code, notes, 'SHA-256: ' + digest].filter(Boolean).join('\n\n');
  if (action === 'create') gh('release', 'create', tag, ...args, '--draft', '--target', sha, '--title', 'BillBox Android ' + tag,
    '--notes', body);
  const draft = JSON.parse(gh('release', 'view', tag, ...args, '--json', 'databaseId,isDraft,targetCommitish'));
  if (!draft.isDraft || draft.targetCommitish !== sha) throw new Error('Release is no longer the expected draft');
  gh('release', 'upload', tag, apk, '--clobber', ...args);
  const assets = JSON.parse(gh('api', api + '/releases/' + draft.databaseId + '/assets'));
  if (!assets.some(a => a.name === asset && a.state === 'uploaded' && a.size === size && a.digest === 'sha256:' + digest)) {
    throw new Error('Uploaded draft failed APK verification');
  }
  gh('release', 'edit', tag, ...args, '--notes', body, '--draft=false', '--latest');
  return 'Published ' + tag + ' at ' + sha;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(checkMain(...process.argv.slice(2)));
}
