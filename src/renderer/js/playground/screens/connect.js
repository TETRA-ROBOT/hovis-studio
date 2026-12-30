// Start screen: choose real or virtual servos, pick a cable, then a radar "finds friends".
import { attempt, clear, confirmBox, h, toast } from '../../common/ui.js';
import { errorText, t } from '../../common/i18n.js';
import { sound } from '../../common/sound.js';
import { api, emit, metaOf, on, saveSettings, state } from '../state.js';
import { clashSteps, idList } from '../widgets/clash.js';
import { createMascot } from '../widgets/mascot.js';

/**
 * A search for friends belongs to the playground, not to this screen: it goes on while the user looks at
 * another area, and coming back finds it (or what it found) again.
 * @param {() => Promise<any[]>} run @param {string} [allBaudsPath] the port, when looking at every baud rate on it
 */
function startSearch(run, allBaudsPath = '') {
  // job.result becomes null when the connection was dropped meanwhile
  const job = { path: allBaudsPath, progress: null, failed: false, result: null };
  state.search = job;
  state.clashes = [];
  const off = window.playground.on('scan-progress', (progress) => { job.progress = progress; emit('search', progress); });
  job.result = run().catch((error) => {
    if (state.search === job) toast(errorText(error), 'error');
    job.failed = true;
    return [];
  }).then(async (found) => {
    off();
    if (state.search !== job) return null;
    if (job.path) return found; // servos at different speeds: the screen asks what to do with them
    const clashes = await api('scanClashes').catch(() => []);
    if (state.search !== job) return null;
    state.clashes = clashes;
    if (clashes.length) toast(t('scan.clash', { ids: idList(clashes) }), 'warn', '👯'); // also for who looks at another screen
    state.search = null;
    state.ids = found.map((f) => f.id);
    emit('ids', state.ids);
    return found;
  });
  emit('searching', job); // whichever connect screen is open now shows it
}

export function mountConnect(root, { onConnected, autoSim = false }) {
  const view = h('div', { class: 'connect' });
  root.append(view);
  let quick = true;
  let allBauds = false;
  let disposed = false;
  let busy = false;
  let offSearch = () => {};

  /** A second click while a port is being opened must not open it twice. */
  const once = (job) => async (event) => {
    if (busy) return;
    const button = event.currentTarget;
    busy = true;
    button.classList.add('busy');
    try { await job(); } finally { busy = false; button.classList.remove('busy'); }
  };

  function hero(mood = 'happy', text = t('connect.hello')) {
    const mascot = createMascot();
    mascot.setMood(mood);
    return h('div', { class: 'hero' }, mascot.el,
      h('div', { class: 'speech' }, h('p', {}, text)));
  }

  function showChoice() {
    state.search = null;
    clear(view).append(
      hero(),
      h('h1', { class: 'connect-title' }, t('connect.question')),
      h('div', { class: 'choice-row' },
        h('button', { class: 'choice choice-real', onclick: () => { sound('click'); showSerial(); } },
          h('span', { class: 'choice-emoji' }, '🔌'), h('strong', {}, t('connect.real.title')), h('span', {}, t('connect.real.desc'))),
        h('button', { class: 'choice choice-sim', onclick: once(() => { sound('click'); return connect({ kind: 'sim' }); }) },
          h('span', { class: 'choice-emoji' }, '🎮'), h('strong', {}, t('connect.sim.title')), h('span', {}, t('connect.sim.desc')))),
      h('button', { class: 'btn learn-link', onclick: () => { sound('click'); emit('go', 'learn'); } }, `📚 ${t('connect.learn')}`));
  }

  const simButton = () => h('button', { class: 'btn btn-primary btn-big', onclick: once(() => connect({ kind: 'sim' })) }, `🎮 ${t('connect.sim.title')}`);

  /** Real ports stay closed in this mode, so asking for a cable would only send the user looking for one. */
  function showVirtualOnly() {
    clear(view).append(
      hero('think', t('connect.virtualOnly')),
      h('section', { class: 'panel' },
        h('p', {}, t('connect.virtualOnlyDesc')),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: () => { sound('click'); showChoice(); } }, `← ${t('connect.back')}`), simButton())));
  }

  async function showSerial(showAll = false) {
    state.search = null;
    const [mode, allPorts] = await Promise.all([window.ports.call('info').catch(() => null), attempt(() => api('listPorts')).then((list) => list ?? [])]);
    if (disposed) return;
    if (mode?.virtualOnly) { showVirtualOnly(); return; }
    // Built-in /dev/ttyS* (Linux) or COM1 (Windows) are never the servo cable; hide them unless asked.
    const usbPorts = allPorts.filter((p) => p.isUsb);
    const ports = showAll || !usbPorts.length ? allPorts : usbPorts;
    const hidden = allPorts.length - ports.length;
    let selected = (ports.find((p) => p.path === state.settings.lastPort) ?? ports.find((p) => !p.owner) ?? ports[0])?.path ?? '';
    const baud = h('select', { class: 'select', disabled: allBauds, onchange: (e) => { state.settings.lastBaud = Number(e.target.value); } },
      (state.info?.bauds ?? [115200]).map((b) => h('option', { value: b, selected: b === Number(state.settings.lastBaud) }, `${b} bps`)));
    const list = h('div', { class: 'port-list' }, ports.length ? ports.map((p) => h('button', {
      class: `port ${p.path === selected ? 'active' : ''}`,
      onclick: (e) => {
        selected = p.path;
        list.querySelectorAll('.port').forEach((b) => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        sound('click');
      },
    }, h('span', { class: 'port-emoji' }, p.isUsb ? '🔌' : '🧩'), h('strong', {}, p.path),
    h('span', { class: 'port-chip' }, [p.chip, p.serialNumber].filter(Boolean).join(' · ')),
    p.owner === 'studio' ? h('span', { class: 'port-owner' }, `🤖 ${t('connect.usedByStudio')}`) : null)) : h('p', { class: 'muted' }, t('connect.noPorts')));
    const range = h('div', { class: 'seg-row' }, [true, false].map((q) => h('button', {
      class: `seg ${q === quick ? 'active' : ''}`,
      onclick: (e) => { quick = q; range.querySelectorAll('.seg').forEach((b) => b.classList.remove('active')); e.currentTarget.classList.add('active'); },
    }, q ? `⚡ ${t('connect.quick')}` : `🔭 ${t('connect.full')}`)));

    clear(view).append(
      hero('think', t('connect.port')),
      h('section', { class: 'panel serial-panel' },
        h('div', { class: 'panel-head' }, h('h2', {}, `🔌 ${t('connect.port')}`),
          h('button', { class: 'btn btn-small', onclick: () => { sound('click'); showSerial(showAll); } }, `🔄 ${t('connect.refresh')}`)),
        list,
        hidden ? h('button', { class: 'link-btn', onclick: () => showSerial(true) }, t('connect.more', { n: hidden })) : null,
        h('label', { class: 'field' }, h('span', {}, `⚡ ${t('connect.baud')}`), baud, h('small', { class: 'muted' }, t('connect.baudHint'))),
        h('div', { class: 'field' }, h('span', {}, `🔎 ${t('connect.range')}`), range),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: allBauds, onchange: (e) => { allBauds = e.target.checked; baud.disabled = allBauds; } }),
          h('span', {}, `🌈 ${t('connect.allBauds')}`), h('small', { class: 'muted' }, ` · ${t('connect.allBaudsHint')}`)),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: () => { sound('click'); showChoice(); } }, `← ${t('connect.back')}`),
          h('button', { class: 'btn btn-primary btn-big', disabled: !ports.length, onclick: once(() => {
            state.settings.lastPort = selected;
            saveSettings();
            return allBauds ? searchAllBauds(selected) : connect({ kind: 'serial', path: selected, baud: Number(baud.value) });
          }) }, `🔎 ${t('connect.go')}`))));
  }

  // ─── one cable, one area ───────────────────────────────────
  /** @returns {Promise<boolean>} true when the Studio let go of the cable */
  async function takeFromStudio(path) {
    if (!(await confirmBox(t('connect.askStudio'), { emoji: '🔌' }))) return false;
    return Boolean(await attempt(() => window.ports.call('free', path).then(() => true)));
  }

  /** Asks before taking a cable the Studio uses. The list on screen may be old, so it looks again. */
  async function mayUse(path) {
    const ports = await api('listPorts').catch(() => []);
    return ports.find((p) => p.path === path)?.owner === 'studio' ? takeFromStudio(path) : true;
  }

  /** Opens the servos and starts looking for friends. @param {{ quick?: boolean, ids?: number[] }} [range] */
  async function connect(options, range = { quick }) {
    if (state.opening) return; // by an earlier visit to this screen
    state.opening = true;
    try { await open(options, range); } finally { state.opening = false; }
  }

  async function open(options, range) {
    if (options.path && !(await mayUse(options.path))) return;
    let info;
    try {
      info = await api('connect', options);
    } catch (error) {
      if (error?.code === 'port_in_use') {
        if (await takeFromStudio(options.path)) info = await attempt(() => api('connect', options));
      } else toast(errorText(error), 'error');
    }
    if (!info) return;
    emit('connection', { kind: info.kind, label: info.label });
    startSearch(() => api('scan', options.kind === 'sim' ? { quick: true } : range));
  }

  // ─── the radar ─────────────────────────────────────────────
  /** Shows a search until it ends: then on to playing, or tips when nobody answered. */
  async function follow(job) {
    if (disposed) return;
    const bar = h('div', { class: 'progress-fill' });
    const status = h('p', { class: 'scan-status' }, '...');
    const friends = h('div', { class: 'friends' });
    const stopBtn = h('button', { class: 'btn', onclick: () => api('stopScan') }, `✋ ${t('scan.stop')}`);
    clear(view).append(
      h('div', { class: 'radar-wrap' }, h('div', { class: 'radar' }, h('div', { class: 'radar-sweep' }), h('div', { class: 'radar-dot' }))),
      status, h('div', { class: 'progress' }, bar), friends, h('div', { class: 'actions center' }, stopBtn));

    const seen = new Set();
    const draw = ({ id, baud, done, total, found }) => {
      bar.style.width = `${(done / total) * 100}%`;
      status.textContent = baud ? t('scan.baudCalling', { id, baud }) : t('scan.calling', { id });
      for (const fid of found) {
        if (seen.has(fid)) continue;
        seen.add(fid);
        sound('pop');
        friends.append(h('div', { class: 'friend-bubble' }, h('span', { class: 'friend-emoji' }, metaOf(fid).emoji),
          h('span', {}, `${t('scan.hello', { id: fid })} ${metaOf(fid).name}`)));
      }
    };
    if (job.progress) draw(job.progress);
    offSearch = on('search', draw);
    const found = await job.result;
    offSearch();
    if (disposed || !found) return;
    bar.style.width = '100%';
    if (job.path) showSpeeds(job, found); // stays in state.search until the user decides
    else if (state.clashes.length) showClash(found);
    else if (found.length) {
      sound('success');
      status.textContent = t('scan.found', { n: found.length });
      stopBtn.replaceWith(h('button', { class: 'btn btn-primary btn-big', onclick: () => onConnected() }, `▶ ${t('scan.play')}`));
      setTimeout(() => { if (!disposed) onConnected(); }, 1400);
    } else showNone();
  }

  /** Closes the connection and goes back to choosing a cable. */
  async function goBack() {
    if (state.connection) {
      await api('disconnect').catch(() => undefined);
      emit('connection', null);
    }
    showSerial();
  }

  /** Several servos have the same ID, so nobody can talk to them. @param {{ id: number }[]} found the others */
  function showClash(found) {
    sound('error');
    const ids = idList(state.clashes);
    clear(view).append(
      hero('think', t('scan.clash', { ids })),
      h('section', { class: 'panel tips' }, h('h2', {}, `👯 ${t('scan.clash', { ids })}`),
        clashSteps(),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: once(goBack) }, `← ${t('connect.back')}`),
          found.length ? h('button', { class: 'btn', onclick: () => onConnected() }, `▶ ${t('scan.clashPlay', { ids: idList(found.map((f) => f.id)) })}`) : null,
          h('button', { class: 'btn btn-primary', onclick: once(() => startSearch(() => api('scan', { quick }))) }, `🔭 ${t('scan.retry')}`))));
  }

  /** @param {string} [path] set after looking at every baud rate: no port is open then */
  function showNone(path = '') {
    sound('error');
    const again = async () => {
      quick = false;
      if (path) await searchAllBauds(path);
      else startSearch(() => api('scan', { quick }));
    };
    clear(view).append(
      hero('sad', t('scan.none')),
      h('section', { class: 'panel tips' }, h('h2', {}, `🧰 ${t('scan.none')}`),
        h('ol', {}, ['scan.tip1', 'scan.tip2', 'scan.tip3', 'scan.tip4'].map((k) => h('li', {}, t(k)))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: once(goBack) }, `← ${t('connect.back')}`),
          h('button', { class: 'btn', onclick: once(again) }, `🔭 ${t('scan.retry')}`),
          simButton())));
  }

  // ─── every baud rate (servos on one chain set to different speeds) ───
  async function searchAllBauds(path) {
    if (await mayUse(path)) startSearch(() => api('scanBauds', { path, quick }), path);
  }

  function showSpeeds({ path, failed }, groups) {
    if (failed) showSerial();
    else if (!groups.length) showNone(path);
    else if (groups.length === 1) connectAt(path, groups[0].baud, everyId(groups[0]));
    else showMixed(path, groups);
  }

  /** Also the shared IDs: the search after connecting then tells about them. */
  const everyId = (g) => [...g.found.map((f) => f.id), ...g.clashes].sort((a, b) => a - b);

  function connectAt(path, baud, ids) {
    state.settings.lastBaud = baud;
    saveSettings();
    return connect({ kind: 'serial', path, baud }, { ids });
  }

  function showMixed(path, groups) {
    const most = [...groups].sort((a, b) => b.found.length - a.found.length || Number(b.baud === 115200) - Number(a.baud === 115200))[0];
    const target = h('select', { class: 'select', onchange: () => { matchBtn.textContent = matchLabel(); } },
      (state.info?.bauds ?? []).map((b) => h('option', { value: b, selected: b === most.baud }, `${b} bps`)));
    const matchLabel = () => `🧑‍🔧 ${t('scan.matchTo', { baud: Number(target.value) })}`;
    const match = async () => {
      const toBaud = Number(target.value);
      const moving = groups.filter((g) => g.baud !== toBaud).flatMap((g) => g.found.map((f) => ({ ...f, fromBaud: g.baud })));
      // 1 Mbps exists only on the 0x02 series (DRS-0102/0402/0602).
      if (toBaud === 1000000 && groups.some((g) => g.found.some((f) => !/2$/.test(f.model)))) {
        toast(t('err.baud_unsupported'), 'error');
        return;
      }
      const list = moving.map((f) => `#${f.id}`).join(', ');
      if (!(await confirmBox(t('scan.matchConfirm', { list, baud: toBaud }), { emoji: '⚡', danger: true }))) return;
      for (const f of moving) {
        const ok = await attempt(() => api('matchBaud', { path, id: f.id, fromBaud: f.fromBaud, toBaud }).then(() => true));
        if (!ok) return;
      }
      toast(t('scan.matched', { baud: toBaud }), 'ok', '⚡');
      await connectAt(path, toBaud, groups.flatMap(everyId));
    };
    const matchBtn = h('button', { class: 'btn btn-danger', onclick: once(match) }, matchLabel());
    sound('error');
    clear(view).append(
      hero('think', t('scan.mixed')),
      h('section', { class: 'panel serial-panel' },
        h('h2', {}, `🌈 ${t('scan.mixed')}`),
        h('p', { class: 'muted' }, t('scan.mixedDesc')),
        ...groups.map((g) => h('div', { class: 'baud-group' },
          h('strong', { class: 'baud-label' }, `⚡ ${t('scan.atBaud', { baud: g.baud })}`),
          h('div', { class: 'friends left' }, g.found.map((f) => h('div', { class: 'friend-bubble' },
            h('span', { class: 'friend-emoji' }, metaOf(f.id).emoji), h('span', {}, `#${f.id} ${f.model}`)))),
          g.clashes.length ? h('p', {}, `👯 ${t('scan.clash', { ids: idList(g.clashes) })}`) : null,
          h('button', { class: 'btn btn-small', onclick: once(() => connectAt(path, g.baud, everyId(g))) }, `▶ ${t('scan.playAt', { baud: g.baud })}`))),
        h('div', { class: 'inline' }, target, matchBtn),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => showSerial() }, `← ${t('connect.back')}`))));
  }

  if (state.search) follow(state.search);               // came back while it is still looking, or to what it found
  else if (state.connection && state.clashes.length) showClash([]);
  else if (state.connection) showNone();                // connected, but nobody answered
  else if (autoSim) connect({ kind: 'sim' }).then(() => { if (!disposed && !state.connection) showChoice(); });
  else showChoice();
  const offSearching = on('searching', follow);
  return { unmount() { disposed = true; offSearching(); offSearch(); view.remove(); } };
}
