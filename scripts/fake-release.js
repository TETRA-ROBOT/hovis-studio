// @ts-check
'use strict';
/**
 * Dev only: a stand-in for GitHub's "latest release" API, to try the update button without
 * publishing anything. The files are random bytes (not real installers) and arrive slowly.
 *
 *   node scripts/fake-release.js [port=9400] [version=9.9.9]
 *   STUDIO_UPDATE_URL=http://localhost:9400/latest npm start
 */
const http = require('node:http');
const crypto = require('node:crypto');

function startFakeRelease({ port = 9400, version = '9.9.9', size = 3 * 1048576, bytesPerSecond = 2 * 1048576 } = {}) {
  const names = [`HOVIS.Studio-Setup-${version}.exe`, `HOVIS.Studio-Portable-${version}.exe`, `HOVIS.Studio-${version}-x86_64.AppImage`, `hovis-studio_${version}_amd64.deb`];
  const files = new Map(names.map((n) => [n, crypto.randomBytes(size)]));
  const server = http.createServer((req, res) => {
    const base = `http://localhost:${/** @type {any} */ (server.address()).port}`;
    if (req.url === '/latest') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        tag_name: `v${version}`, html_url: `${base}/page`, draft: false, prerelease: false,
        body: '## 바뀐 점\n- ⬆️ 앱 안에서 새 버전을 확인하고 바로 설치해요.\n- 🧭 관제: 지도에서 목표점을 찍으면 nav2 로 걸어가요.\n- 🎯 서보 영점 보정 탭이 생겼어요.\n\n## 내려받기 / Downloads\n| 컴퓨터 | 파일 |\n',
        assets: names.map((name) => ({
          name, size, browser_download_url: `${base}/download/${encodeURIComponent(name)}`,
          digest: `sha256:${crypto.createHash('sha256').update(/** @type {Buffer} */ (files.get(name))).digest('hex')}`,
        })),
      }));
      return;
    }
    const m = /^\/download\/(.+)$/.exec(req.url || '');
    const data = m && files.get(decodeURIComponent(m[1]));
    if (!data) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.setHeader('Content-Length', data.length);
    let at = 0;
    const chunk = Math.max(1024, Math.round(bytesPerSecond / 20));
    const timer = setInterval(() => {
      res.write(data.subarray(at, at + chunk));
      at += chunk;
      if (at >= data.length) {
        clearInterval(timer);
        res.end();
      }
    }, 50);
    res.on('close', () => clearInterval(timer));
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, files, port: /** @type {any} */ (server.address()).port })));
}

if (require.main === module) {
  startFakeRelease({ port: Number(process.argv[2] || 9400), version: process.argv[3] || '9.9.9' })
    .then(({ port }) => console.log(`가짜 릴리즈: http://localhost:${port}/latest (Ctrl+C 로 끝)`));
}
module.exports = { startFakeRelease };
