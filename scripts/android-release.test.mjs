import test from 'node:test';
import assert from 'node:assert/strict';
import { versionCode } from './android-version.mjs';
import { needsRelease } from './android-release-plan.mjs';

test('version code ordering and Android limits', () => {
  assert.equal(versionCode('1.0.0'), 10000);
  assert.equal(versionCode('210000.0.0'), 2100000000);
  assert.ok(versionCode('1.1.0') > versionCode('1.0.99'));
  for (const bad of ['0.0.0','1.00.0','1.0.100','1.0','210000.0.1','1.0.0-rc1'])
    assert.throws(() => versionCode(bad));
});

test('only a newer release proceeds; retry recovers the matching draft', () => {
  const asset = 'billbox-v1.0.0.apk';
  const action = releases => needsRelease(releases, '1.0.0', 'sha');
  const release = {tag_name:'v1.0.0', target_commitish:'sha', assets:[{name:asset, state:'uploaded', size:100}]};
  assert.equal(action([]), true);
  assert.equal(action([release]), false);
  assert.equal(action([{...release, draft:true}]), true);
  assert.throws(() => action([{...release, assets:[]}]));
  assert.throws(() => action([{...release, draft:true, target_commitish:'other'}]));
  assert.throws(() => action([{...release, tag_name:'v1.1.0'}]));
});
