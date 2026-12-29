// Puts the areas together: home, playground, Studio (3D motions, blocks, DRC-005T) and robots (joint
// control, fleet). Each area only knows itself; everything between them goes through here.
import './words.js';
import { prefs, load as loadPrefs, save as savePrefs } from './common/prefs.js';
import { errorText, t } from './common/i18n.js';
import { toast } from './common/ui.js';
import { startShell, go, areaOf, place, placeName, refresh, renderConnections, toggleCenter } from './shell.js';
import { renderHome, finish } from './home.js';
import { createPlayground } from './playground/index.js';
import { state as studio, on as onStudio, showTab, refreshPorts, errorText as studioErrorText } from './app.js';
import { openInStudio } from './bridge.js';
import { setupJointsTab, showJoints, rejoin as rejoinJoints, connection as jointsLink } from './robots/joints-tab.js';
import './update.js';

const $ = (id) => document.getElementById(id);
/** Events of the playground that finish a step on the home screen. */
const PLAY_STEPS = { moved: 'play', 'motion-played': 'teach', 'motion-saved': 'teach', 'lesson-read': 'learn' };

let fleet = [];
let cables = [];

const playground = createPlayground($('area-play'), {
  onChange: refresh,
  openInStudio: (motion) => openInStudio(motion, () => go('studio', 'motion')).then((shown) => { if (shown) finish('teach'); }, (e) => toast(errorText(e), 'error')),
  goTo: go,
  onEvent: (name) => { if (PLAY_STEPS[name]) finish(PLAY_STEPS[name]); },
});

/** Every connection of the app, for the header. */
function connections() {
  const play = playground.connection();
  const drc = studio.connection;
  const joints = jointsLink();
  const on = fleet.filter((r) => r.state === 'on');
  const cut = (action) => () => Promise.resolve(action()).catch((e) => toast(errorText(e), 'error'));
  return [
    { key: 'play', icon: '🎮', title: t('shell.conn.play'), on: Boolean(play), text: play?.kind === 'sim' ? t('shell.conn.virtualServo') : play?.label ?? '',
      cut: cut(() => playground.disconnect()), go: () => go('play', play ? 'play' : 'connect') },
    { key: 'studio', icon: '🛠️', title: t('shell.conn.studio'), on: Boolean(drc), text: drc?.virtual ? t('shell.conn.virtualRobot') : drc?.path ?? '', go: () => go('studio', 'robot') },
    { key: 'joints', icon: '🎚️', title: t('shell.conn.joints'), on: Boolean(joints), text: joints?.kind === 'ros' ? joints.address : t('shell.conn.virtualRobot'),
      cut: cut(() => window.robots.call('disconnect')), go: () => go('robot', 'joints') },
    { key: 'fleet', icon: '🛰️', title: t('shell.conn.fleet'), on: on.length > 0, text: t('shell.conn.fleetOn', { n: on.length }),
      cut: cut(() => Promise.all(on.map((r) => window.studio.call('fleetDisconnect', r.id)))), go: () => go('robot', 'fleet') },
  ];
}

const homeOptions = {
  go, placeName,
  start: () => go('play', playground.connection() ? 'play' : 'connect', { autoSim: true }),
  real: () => go('play', 'connect'),
};

const joints = setupJointsTab({ onChange: renderConnections, onMoved: () => finish('joints') });
onStudio('tab', (name) => showJoints(name === 'joints'));
onStudio('connection', renderConnections);
onStudio('need-robot', () => toggleCenter(true));
onStudio('played', () => { if ($('area-studio').dataset.tab === 'motion') finish('motion'); });
onStudio('program-done', () => finish('blocks'));

async function readFleet() {
  fleet = await window.studio.call('fleetList').catch(() => []);
  renderConnections();
}
window.studio.on('fleet', (p) => { if (p.kind === 'conn' || p.kind === 'robots') readFleet(); });

async function readCables() {
  cables = (await window.ports.call('list').catch(() => [])).filter((c) => c.owner);
  renderConnections();
}
window.ports.on('ports', readCables);

async function start() {
  const [mode] = await Promise.all([window.ports.call('info').catch(() => null), loadPrefs()]);
  startShell({
    mode, playground, showTab, connections, cables: () => cables,
    renderHome: () => renderHome($('area-home'), homeOptions),
    onCenterOpen: () => { refreshPorts(); readCables(); },
  });
  await playground.start();
  await Promise.all([readFleet(), readCables(), rejoinJoints()]);
  const asked = /^#(\w+)(?:\/(\w+))?$/.exec(window.location.hash); // e.g. #robot/joints, for the preview and screenshots
  go(asked?.[1] ?? 'home', asked?.[2]);
}

window.__studio.setTab = (name) => go(areaOf(name), name);
/** Handles for the walk-through scripts. */
window.__app = { go, place, playground, joints, expert(on) { prefs.expert = on; savePrefs(); } };
start().catch((e) => {
  console.error(e);
  toast(studioErrorText(e), 'error');
});
