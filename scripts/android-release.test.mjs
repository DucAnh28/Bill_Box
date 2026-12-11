import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { versionCode } from './android-version.mjs';
import { releaseAction, publishMain } from './android-release-watch.mjs';

test('version code ordering and Android limits', () => {
  assert.equal(versionCode('1.0.0'), 10000);
  assert.equal(versionCode('210000.0.0'), 2100000000);
  assert.ok(versionCode('1.1.0') > versionCode('1.0.99'));
  for (const bad of ['0.0.0','1.00.0','1.0.100','1.0','210000.0.1','1.0.0-rc1'])
    assert.throws(() => versionCode(bad));
});

test('only a newer release proceeds; retry recovers the matching draft', () => {
  const asset = 'billbox-v1.0.0.apk';
  const action = releases => releaseAction(releases, '1.0.0', asset);
  const release = {tag_name:'v1.0.0', target_commitish:'sha', assets:[{name:asset, state:'uploaded', size:100}]};
  assert.equal(action([]), 'create');
  assert.equal(action([release]), 'skip');
  assert.equal(action([{...release, draft:true}]), 'resume');
  assert.throws(() => action([{...release, assets:[]}]));
  assert.throws(() => action([{...release, tag_name:'v1.1.0'}]));
});

test('publish only the green main commit after verifying the uploaded draft', () => {
  const file = fileURLToPath(import.meta.url);
  const bytes = readFileSync(file);
  const sha = 'a'.repeat(64);
  let conclusion = 'failure';
  let digest = 'wrong';
  let builds = 0;
  let published = false;
  let draft = false;
  const git = (cmd, ...args) => {
    if (cmd === 'rev-parse') return sha;
    if (cmd === 'ls-tree') return 'web/android/VERSION';
    if (cmd === 'show') return '1.0.0';
    if (cmd === 'ls-remote') return args.includes('refs/heads/main') ? sha : '';
    if (cmd === 'checkout' || cmd === 'merge-base') assert.ok(args.includes(sha));
    return '';
  };
  const gh = (cmd, action, ...args) => {
    if (action === '--paginate') return JSON.stringify([draft ? [{tag_name:'v1.0.0', target_commitish:sha, draft:true}] : []]);
    if (action.includes('/runs?')) return JSON.stringify({workflow_runs:[{head_sha:sha, head_branch:'main', event:'push', status:'completed', conclusion}]});
    if (action.endsWith('/assets')) return JSON.stringify([{name:'billbox-v1.0.0.apk', state:'uploaded', size:bytes.length, digest}]);
    if (action === 'create') { assert.ok(!draft && args.includes('--draft') && args.includes(sha)); draft = true; }
    if (action === 'view') return JSON.stringify({isDraft:draft, targetCommitish:sha, databaseId:5});
    if (action === 'edit') { assert.ok(args.includes('--draft=false')); published = true; }
    return '';
  };
  const check = () => publishMain({git, gh, build:() => { builds++; return file; }});
  assert.match(check(), /Waiting for green/);
  assert.equal(builds, 0);
  conclusion = 'success';
  assert.throws(check, /verification/);
  assert.equal(published, false);
  digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  assert.match(check(), /Published v1.0.0/);
  assert.equal(published, true);
});
