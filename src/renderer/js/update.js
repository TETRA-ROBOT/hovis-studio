// New versions from GitHub Releases: a small version button in the top bar, and a dialog with
// what changed and one button to fetch and install it.
import { toast } from './app.js';

const api = window.studio;
const $ = (id) => document.getElementById(id);
const dialog = /** @type {HTMLDialogElement} */ ($('update-dialog'));
let info = null;

const INSTALL_TEXT = {
  'win-setup': '⬇️ 내려받고 설치',
  'win-portable': '⬇️ 내려받고 새 버전 켜기',
  appimage: '⬇️ 내려받고 새 버전 켜기',
  deb: '⬇️ 내려받고 설치 창 열기',
  dev: '🌐 릴리즈 페이지 열기',
};

function updateText(err) {
  const code = err?.code;
  if (code === 'update_none') return '아직 올라온 릴리즈가 없어요.';
  if (code === 'update_check') return '새 버전을 확인하지 못했어요. 인터넷 연결을 확인해 주세요.';
  if (code === 'update_download') return '내려받다가 끊겼어요. 다시 눌러 주세요.';
  if (code === 'update_broken') return '내려받은 파일이 깨졌어요. 다시 눌러 주세요.';
  if (code === 'update_no_file') return '이 컴퓨터에 맞는 파일이 릴리즈에 없어요. 릴리즈 페이지에서 받아 주세요.';
  if (code === 'busy') return '로봇에 넣는 중이에요. 끝나면 다시 해 주세요.';
  return `업데이트하지 못했어요: ${err?.message || err}`;
}

function showButton(version, newer) {
  const b = $('update-btn');
  b.textContent = newer ? `⬆️ v${info.latest}` : `v${version}`;
  b.classList.toggle('new', !!newer);
  b.title = newer ? `새 버전 v${info.latest} 이 나왔어요. 눌러서 업데이트해요.` : '눌러서 새 버전이 있는지 확인해요';
}

/** Headings and bullets of the release notes, as text (no HTML from the release is used). */
function renderNotes(el, notes) {
  el.textContent = '';
  for (const line of notes.split('\n')) {
    const head = /^#{1,6}\s*(.*)$/.exec(line);
    const div = document.createElement('div');
    const plain = (head ? head[1] : line).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
    div.textContent = head ? plain : plain.replace(/^\s*[-*]\s+/, '• ');
    if (head) div.className = 'h';
    el.append(div);
  }
}

function openDialog() {
  $('update-title').textContent = `⬆️ 새 버전 v${info.latest} 이 나왔어요`;
  $('update-versions').textContent = `지금 쓰는 버전: v${info.current}`
    + (info.asset ? ` · 받을 파일: ${info.asset.name} (${(info.asset.size / 1048576).toFixed(0)}MB)` : '');
  renderNotes($('update-notes'), info.notes || '');
  $('update-install').textContent = INSTALL_TEXT[info.kind] || INSTALL_TEXT.dev;
  $('update-install').disabled = false;
  $('update-progress').classList.add('hidden');
  $('update-state').textContent = info.kind === 'win-setup' ? '설치 프로그램이 켜지면 앱은 저절로 닫혀요. 만들던 모션은 먼저 저장해 주세요.' : '';
  $('update-auto').checked = info.auto !== false;
  if (!dialog.open) dialog.showModal();
}

async function check(auto) {
  try {
    const r = await api.call('updateCheck', auto);
    if (r.off) return;
    info = r;
    showButton(r.current, r.newer);
    if (r.newer && !(auto && r.skipped)) openDialog();
    else if (!auto) toast(`지금이 최신 버전이에요 (v${r.current}) 👍`);
  } catch (e) {
    if (!auto) toast(updateText(e), true);
  }
}

api.on('update', (p) => {
  if (p.state !== 'downloading' && p.state !== 'downloaded') return;
  $('update-progress').classList.remove('hidden');
  const pct = p.total ? Math.round((p.received / p.total) * 100) : 0;
  $('update-progress').firstElementChild.style.width = `${pct}%`;
  $('update-state').textContent = p.state === 'downloaded' ? '다 받았어요!' : `내려받는 중… ${pct}% (${(p.received / 1048576).toFixed(1)}MB)`;
});

$('update-btn').addEventListener('click', () => (info?.newer ? openDialog() : check(false)));
$('update-later').addEventListener('click', () => dialog.close());
$('update-skip').addEventListener('click', async () => {
  await api.call('updateSkip', info.latest).catch(() => undefined);
  dialog.close();
  toast(`v${info.latest} 은 건너뛸게요. 위쪽 버전 단추로 언제든 다시 업데이트할 수 있어요.`);
});
$('update-auto').addEventListener('change', (e) => api.call('updateSetAuto', e.target.checked).catch(() => undefined));
$('update-install').addEventListener('click', async () => {
  $('update-install').disabled = true;
  $('update-state').textContent = '준비하는 중…';
  try {
    const r = await api.call('updateInstall');
    $('update-state').textContent = r.message;
    if (!r.quitting) {
      $('update-install').disabled = false;
      toast(r.message);
    }
  } catch (e) {
    $('update-state').textContent = updateText(e);
    $('update-install').disabled = false;
  }
});

api.call('appVersion').then((v) => {
  $('update-btn').textContent = `v${v}`;
  setTimeout(() => check(true), 4000);
});
