// @ts-check
'use strict';
/**
 * Pure helpers for updating from GitHub Releases: compare versions, pick the file that fits this
 * computer, and cut the release notes down to the part written for people.
 */

/** @param {string} v "v0.4.0", "0.4.0" or "0.5.0-beta.1" @returns {{ nums: number[], pre: string } | null} */
function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v || '').trim());
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || '' } : null;
}

/** @returns {number} < 0 when a is older than b, 0 when the same, > 0 when newer; unknown versions count as oldest */
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  for (let i = 0; i < 3; i += 1) if (x.nums[i] !== y.nums[i]) return x.nums[i] - y.nums[i];
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1; // 0.5.0 is newer than 0.5.0-beta
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/**
 * How this copy of the app was installed, which decides which file to fetch and what to do with it.
 * @param {{ platform: string, packaged: boolean, env: Record<string, string | undefined> }} p
 * @returns {'win-setup' | 'win-portable' | 'appimage' | 'deb' | 'dev'}
 */
function installKind({ platform, packaged, env }) {
  if (!packaged) return 'dev';
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE ? 'win-portable' : 'win-setup';
  if (platform === 'linux') return env.APPIMAGE ? 'appimage' : 'deb';
  return 'dev';
}

const ASSET_PATTERNS = {
  'win-setup': /-Setup-[^/]*\.exe$/i,
  'win-portable': /-Portable-[^/]*\.exe$/i,
  appimage: /\.AppImage$/i,
  deb: /_amd64\.deb$/i,
  android: /-Android-[^/]*\.apk$/i,
};

/**
 * @param {{ name: string }[]} assets GitHub release assets
 * @param {string} kind from installKind
 */
function pickAsset(assets, kind) {
  const re = ASSET_PATTERNS[/** @type {keyof typeof ASSET_PATTERNS} */ (kind)];
  return (re && (assets || []).find((a) => re.test(a.name))) || null;
}

/**
 * The part of the release body written for this version, without the download table every release
 * repeats. Notes come first; "## 내려받기" starts the shared part.
 * @param {string} body
 */
function releaseNotes(body, max = 1500) {
  let text = String(body || '').replace(/\r\n/g, '\n');
  const cut = text.search(/^##\s*내려받기/m);
  if (cut >= 0) text = text.slice(0, cut);
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/^\*\*Full Changelog\*\*.*$/gm, '').trim();
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

/** "sha256:abcd…" from the GitHub API, or null. @param {string | undefined} digest */
function sha256Of(digest) {
  const m = /^sha256:([0-9a-f]{64})$/i.exec(String(digest || ''));
  return m ? m[1].toLowerCase() : null;
}

const api = { parseVersion, compareVersions, installKind, pickAsset, releaseNotes, sha256Of };
if (typeof module !== 'undefined') module.exports = api;
