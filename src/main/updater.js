// @ts-check
'use strict';
/**
 * Updates from GitHub Releases, without a separate update server:
 *   check    -> GET /repos/<repo>/releases/latest, compare with this version
 *   download -> the file that fits how this copy was installed, checked against GitHub's sha256
 *   install  -> Windows installer: run it and quit; portable/AppImage: start the new file beside
 *               the old one and quit; deb: open it in the software installer; dev: open the page
 *
 * STUDIO_UPDATE_URL points the check at another "latest release" JSON (for trying it out locally).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { app, net, shell } = require('electron');
const U = require('../core/update');

const REPO = 'TETRA-ROBOT/hovis-studio';

class Updater {
  /** @param {(event: string, payload: any) => void} send */
  constructor(send) {
    this.send = send;
    this.url = process.env.STUDIO_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
    this.kind = process.env.STUDIO_UPDATE_KIND
      || U.installKind({ platform: process.platform, packaged: app.isPackaged, env: process.env });
    /** @type {any} */
    this.release = null;
    /** @type {string | null} */
    this.file = null;
    this.busy = false;
  }

  /** @returns {Promise<{ current: string, latest: string, newer: boolean, notes: string, page: string, kind: string, asset: { name: string, size: number } | null }>} */
  async check() {
    const res = await net.fetch(this.url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'HOVIS-Studio' } });
    if (res.status === 404) throw Object.assign(new Error('no release yet'), { code: 'update_none' });
    if (!res.ok) throw Object.assign(new Error(`GitHub answered ${res.status}`), { code: 'update_check' });
    const r = await res.json();
    const latest = String(r.tag_name || '').replace(/^v/, '');
    const current = app.getVersion();
    const asset = U.pickAsset(r.assets || [], this.kind);
    this.release = { ...r, latest, asset };
    if (this.file && !path.basename(this.file).includes(latest)) this.file = null;
    return {
      current, latest, newer: U.compareVersions(latest, current) > 0 && !r.draft && !r.prerelease,
      notes: U.releaseNotes(r.body), page: String(r.html_url || `https://github.com/${REPO}/releases/latest`),
      kind: this.kind, asset: asset ? { name: asset.name, size: asset.size } : null,
    };
  }

  /** Where the new file goes: beside a portable app or AppImage, else Downloads (deb) or temp (installer). */
  target(name) {
    if (this.kind === 'win-portable') return path.join(process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.env.PORTABLE_EXECUTABLE_FILE || ''), name);
    if (this.kind === 'appimage') return path.join(path.dirname(process.env.APPIMAGE || ''), name);
    if (this.kind === 'deb') return path.join(app.getPath('downloads'), name);
    return path.join(app.getPath('temp'), 'hovis-studio-update', name);
  }

  /** Only files from this project's releases (or the local test server) are fetched and run. @param {string} url */
  trusted(url) {
    if (process.env.STUDIO_UPDATE_URL) return url.startsWith(new URL(process.env.STUDIO_UPDATE_URL).origin + '/');
    return url.startsWith(`https://github.com/${REPO}/releases/download/`);
  }

  async download() {
    const asset = this.release?.asset;
    if (!asset) throw Object.assign(new Error('no file for this computer'), { code: 'update_no_file' });
    if (!this.trusted(String(asset.browser_download_url))) throw Object.assign(new Error('untrusted download'), { code: 'update_untrusted' });
    const file = this.target(asset.name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const res = await net.fetch(asset.browser_download_url, { headers: { 'User-Agent': 'HOVIS-Studio' } });
    if (!res.ok || !res.body) throw Object.assign(new Error(`download answered ${res.status}`), { code: 'update_download' });
    const total = Number(res.headers.get('content-length')) || asset.size || 0;
    const hash = crypto.createHash('sha256');
    const part = `${file}.part`;
    const out = fs.createWriteStream(part);
    let received = 0;
    let shown = 0;
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        received += value.length;
        if (!out.write(value)) await new Promise((r) => out.once('drain', r));
        if (Date.now() - shown > 150) {
          shown = Date.now();
          this.send('update', { state: 'downloading', received, total });
        }
      }
      await new Promise((resolve, reject) => out.end((/** @type {any} */ e) => (e ? reject(e) : resolve(undefined))));
    } catch (err) {
      out.destroy();
      fs.rmSync(part, { force: true });
      throw Object.assign(new Error(String(err)), { code: 'update_download' });
    }
    const want = U.sha256Of(asset.digest);
    if ((asset.size && received !== asset.size) || (want && hash.digest('hex') !== want)) {
      fs.rmSync(part, { force: true });
      throw Object.assign(new Error('the file came broken'), { code: 'update_broken' });
    }
    fs.rmSync(file, { force: true });
    fs.renameSync(part, file);
    if (this.kind === 'appimage') fs.chmodSync(file, 0o755);
    this.send('update', { state: 'downloaded', received, total: received });
    this.file = file;
    return file;
  }

  /** @returns {Promise<{ quitting: boolean, message: string, file?: string }>} */
  async install() {
    if (this.busy) throw Object.assign(new Error('busy'), { code: 'update_busy' });
    if (!this.release) await this.check();
    if (this.kind === 'dev' || !this.release.asset) {
      await shell.openExternal(String(this.release.html_url || `https://github.com/${REPO}/releases/latest`));
      return { quitting: false, message: '릴리즈 페이지를 열었어요.' };
    }
    this.busy = true;
    try {
      const file = this.file && fs.existsSync(this.file) ? this.file : await this.download();
      if (this.kind === 'deb') {
        const err = await shell.openPath(file);
        if (err) shell.showItemInFolder(file);
        return { quitting: false, file, message: '설치 창에서 설치를 누르고, 끝나면 앱을 다시 켜 주세요.' };
      }
      const args = this.kind === 'appimage' && process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [];
      spawn(file, args, { detached: true, stdio: 'ignore', cwd: path.dirname(file) }).unref();
      setTimeout(() => app.quit(), 400);
      return {
        quitting: true, file,
        message: this.kind === 'win-setup' ? '설치 프로그램을 켰어요. 앱을 닫을게요.' : '새 버전을 켰어요. 이 창은 닫을게요.',
      };
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { Updater, REPO };
