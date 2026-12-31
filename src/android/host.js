// @ts-check
'use strict';
/** The phone as the services see it (main/host.js describes what a host is), and its way to new versions. */
const U = require('../core/update');

/** @param {import('./native').NativeBridge} native @returns {import('../main/host').Host} */
function androidHost(native) {
  const { version, folders } = native.info;
  /** @param {any} filters */
  const extensions = (filters) => (filters ?? []).flatMap((/** @type {any} */ f) => f.extensions);
  return {
    kind: 'android',
    version,
    packaged: true,
    paths: folders,
    openFiles: ({ title = '', filters, multi = false, defaultPath = '' }) => native.call('openFiles', { title, extensions: extensions(filters), multi, folder: defaultPath }),
    saveFile: ({ filters, defaultPath = '' }) => native.call('saveFile', { name: defaultPath.split('/').pop() || 'file', extensions: extensions(filters) }),
    pickFolder: ({ title = '' }) => native.call('pickFolder', { title }),
    async openExternal(url) { await native.call('openExternal', { url }); },
    updater: () => new AndroidUpdater(native, version),
  };
}

/** Looks for a newer release here; fetching and installing it is the home screen's job (update/Updater.kt). */
class AndroidUpdater {
  /** @param {import('./native').NativeBridge} native @param {string} current */
  constructor(native, current) {
    this.native = native;
    this.current = current;
  }

  async check() {
    const { status, body } = await this.native.call('latestRelease');
    if (status === 404) throw Object.assign(new Error('no release yet'), { code: 'update_none' });
    if (status !== 200) throw Object.assign(new Error(`GitHub answered ${status}`), { code: 'update_check' });
    const r = JSON.parse(body);
    const latest = String(r.tag_name || '').replace(/^v/, '');
    const asset = U.pickAsset(r.assets || [], 'android');
    return {
      current: this.current, latest, notes: U.releaseNotes(r.body), page: String(r.html_url || ''), kind: 'android',
      // A release without an APK is no news for a phone.
      newer: Boolean(asset) && U.compareVersions(latest, this.current) > 0 && !r.draft && !r.prerelease,
      asset: asset ? { name: asset.name, size: /** @type {any} */ (asset).size } : null,
    };
  }

  async install() {
    await this.native.call('openUpdates');
    return { quitting: false, message: '업데이트 창을 열었어요.' };
  }
}

module.exports = { androidHost, AndroidUpdater };
