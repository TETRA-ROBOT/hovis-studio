// @ts-check
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../src/core/update');

test('versions: numbers compare as numbers, a release beats its own beta', () => {
  assert.ok(U.compareVersions('v0.10.0', '0.9.9') > 0);
  assert.ok(U.compareVersions('0.4.0', 'v0.4.1') < 0);
  assert.equal(U.compareVersions('v1.2.3', '1.2.3'), 0);
  assert.ok(U.compareVersions('0.5.0', '0.5.0-beta.1') > 0);
  assert.ok(U.compareVersions('0.5.0-beta.2', '0.5.0-beta.1') > 0);
  assert.ok(U.compareVersions('nonsense', '0.0.1') < 0);
  assert.equal(U.parseVersion('v0.4'), null);
});

test('install kind follows how the app was installed', () => {
  const kind = (platform, packaged, env = {}) => U.installKind({ platform, packaged, env });
  assert.equal(kind('win32', false), 'dev');
  assert.equal(kind('win32', true), 'win-setup');
  assert.equal(kind('win32', true, { PORTABLE_EXECUTABLE_FILE: 'C:\\x\\HOVIS.exe' }), 'win-portable');
  assert.equal(kind('linux', true, { APPIMAGE: '/home/a/HOVIS.AppImage' }), 'appimage');
  assert.equal(kind('linux', true), 'deb');
  assert.equal(kind('darwin', true), 'dev');
});

test('each kind picks its own file from the release', () => {
  const assets = ['HOVIS.Studio-Setup-0.5.0.exe', 'HOVIS.Studio-Portable-0.5.0.exe', 'HOVIS.Studio-0.5.0-x86_64.AppImage', 'hovis-studio_0.5.0_amd64.deb', 'HOVIS.Studio-Android-0.5.0.apk']
    .map((name) => ({ name }));
  assert.equal(U.pickAsset(assets, 'win-setup')?.name, 'HOVIS.Studio-Setup-0.5.0.exe');
  assert.equal(U.pickAsset(assets, 'win-portable')?.name, 'HOVIS.Studio-Portable-0.5.0.exe');
  assert.equal(U.pickAsset(assets, 'appimage')?.name, 'HOVIS.Studio-0.5.0-x86_64.AppImage');
  assert.equal(U.pickAsset(assets, 'deb')?.name, 'hovis-studio_0.5.0_amd64.deb');
  assert.equal(U.pickAsset(assets, 'dev'), null);
  assert.equal(U.pickAsset([], 'deb'), null);
});

test('release notes keep what changed and drop the shared download table', () => {
  const body = '## 바뀐 점\r\n- 업데이트 기능\n\n## 내려받기 / Downloads\n| a | b |\n';
  assert.equal(U.releaseNotes(body), '## 바뀐 점\n- 업데이트 기능');
  assert.equal(U.releaseNotes('## 내려받기\n표'), '');
  assert.equal(U.releaseNotes('x'.repeat(20), 10), `${'x'.repeat(10)}…`);
  assert.equal(U.sha256Of(`sha256:${'A'.repeat(64)}`), 'a'.repeat(64));
  assert.equal(U.sha256Of('md5:00'), null);
});
