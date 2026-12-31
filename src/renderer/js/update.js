// New versions from GitHub Releases: a small version button in the top bar, and a dialog with
// what changed and one button to fetch and install it.
import { toast } from './app.js';
import { onLanguage } from './common/i18n.js';
import { tr, trReply } from './tr.js';

const api = window.studio;
const $ = (id) => document.getElementById(id);
const dialog = /** @type {HTMLDialogElement} */ ($('update-dialog'));
let info = null;
let version = '';

function installText(kind) {
  if (kind === 'win-setup') return tr('⬇️ 내려받고 설치');
  if (kind === 'win-portable' || kind === 'appimage') return tr('⬇️ 내려받고 새 버전 켜기');
  if (kind === 'android') return tr('⬇️ 업데이트 창 열기');
  if (kind === 'deb') return tr('⬇️ 내려받고 설치 창 열기');
  return tr('🌐 릴리즈 페이지 열기');
}

function updateText(err) {
  const code = err?.code;
  if (code === 'update_none') return tr('아직 올라온 릴리즈가 없어요.');
  if (code === 'update_check') return tr('새 버전을 확인하지 못했어요. 인터넷 연결을 확인해 주세요.');
  if (code === 'update_download') return tr('내려받다가 끊겼어요. 다시 눌러 주세요.');
  if (code === 'update_broken') return tr('내려받은 파일이 깨졌어요. 다시 눌러 주세요.');
  if (code === 'update_no_file') return tr('이 컴퓨터에 맞는 파일이 릴리즈에 없어요. 릴리즈 페이지에서 받아 주세요.');
  if (code === 'busy') return tr('로봇에 넣는 중이에요. 끝나면 다시 해 주세요.');
  return tr('업데이트하지 못했어요: {why}', { why: err?.message || err });
}

function showButton() {
  const b = $('update-btn');
  const newer = Boolean(info?.newer);
  b.textContent = newer ? `⬆️ v${info.latest}` : `v${version}`;
  b.classList.toggle('new', newer);
  b.title = newer ? tr('새 버전 v{version} 이 나왔어요. 눌러서 업데이트해요.', { version: info.latest }) : tr('눌러서 새 버전이 있는지 확인해요');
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
  $('update-title').textContent = tr('⬆️ 새 버전 v{version} 이 나왔어요', { version: info.latest });
  $('update-versions').textContent = tr('지금 쓰는 버전: v{version}', { version: info.current })
    + (info.asset ? ` · ${tr('받을 파일: {name} ({size}MB)', { name: info.asset.name, size: (info.asset.size / 1048576).toFixed(0) })}` : '');
  renderNotes($('update-notes'), info.notes || '');
  $('update-install').textContent = installText(info.kind);
  $('update-install').disabled = false;
  $('update-progress').classList.add('hidden');
  $('update-state').textContent = info.kind === 'win-setup' ? tr('앱이 저절로 닫히고 설치 프로그램이 켜져요. 만들던 모션은 먼저 저장해 주세요.') : '';
  $('update-auto').checked = info.auto !== false;
  if (!dialog.open) dialog.showModal();
}

async function check(auto) {
  try {
    const r = await api.call('updateCheck', auto);
    if (r.off) {
      if (!auto) toast(tr('미리보기에서는 새 버전을 확인하지 않아요.'));
      return;
    }
    info = r;
    showButton();
    if (r.newer && !(auto && r.skipped)) openDialog();
    else if (!auto) toast(tr('지금이 최신 버전이에요 (v{version}) 👍', { version: r.current }));
  } catch (e) {
    if (!auto) toast(updateText(e), true);
  }
}

api.on('update', (p) => {
  if (p.state === 'stayed') {
    $('update-install').disabled = false;
    $('update-state').textContent = tr('앱을 닫지 않았어요. 준비되면 다시 눌러 주세요.');
  }
  if (p.state !== 'downloading' && p.state !== 'downloaded') return;
  $('update-progress').classList.remove('hidden');
  const pct = p.total ? Math.round((p.received / p.total) * 100) : 0;
  $('update-progress').firstElementChild.style.width = `${pct}%`;
  $('update-state').textContent = p.state === 'downloaded' ? tr('다 받았어요!')
    : tr('내려받는 중… {percent}% ({size}MB)', { percent: pct, size: (p.received / 1048576).toFixed(1) });
});

$('update-btn').addEventListener('click', () => (info?.newer ? openDialog() : check(false)));
$('update-later').addEventListener('click', () => dialog.close());
$('update-skip').addEventListener('click', async () => {
  await api.call('updateSkip', info.latest).catch(() => undefined);
  dialog.close();
  toast(tr('v{version} 은 건너뛸게요. 위쪽 버전 단추로 언제든 다시 업데이트할 수 있어요.', { version: info.latest }));
});
$('update-auto').addEventListener('change', (e) => api.call('updateSetAuto', e.target.checked).catch(() => undefined));
$('update-install').addEventListener('click', async () => {
  $('update-install').disabled = true;
  $('update-state').textContent = tr('준비하는 중…');
  try {
    const r = await api.call('updateInstall');
    $('update-state').textContent = trReply(r.message);
    if (!r.quitting) {
      $('update-install').disabled = false;
      toast(trReply(r.message));
    }
  } catch (e) {
    $('update-state').textContent = updateText(e);
    $('update-install').disabled = false;
  }
});

onLanguage(() => {
  showButton();
  if (dialog.open) openDialog();
});
api.call('appVersion').then((v) => {
  version = v;
  showButton();
  setTimeout(() => check(true), 4000);
});
