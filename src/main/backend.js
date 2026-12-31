// @ts-check
'use strict';
/**
 * Builds every service once and answers the page's calls. The Electron window (main.js) and the browser
 * preview (scripts/preview.js) both use it, so they cannot drift apart. No Electron in here: what needs
 * it comes in as `host`.
 *
 * @typedef {{ ok: true, value: any } | { ok: false, code: string, detail?: string, info?: any }} Reply
 */
const path = require('node:path');
const { SettingsStore } = require('./settings');
const { PortOwner, portError } = require('./port-owner');
const { StudioService, METHODS: STUDIO } = require('./studio-service');
const { ServoService, METHODS: SERVO } = require('./servo-service');
const { PlaygroundFiles, METHODS: FILES } = require('./playground-files');

const CHANNELS = Object.freeze(['studio', 'servo', 'files', 'robots', 'ports']);

/**
 * @param {{ host: import('./host').Host, send: (event: string, payload: any) => void, virtualOnly?: boolean,
 *   pretendRobots?: string[], SerialPort?: any }} options virtualOnly: no real serial port is ever listed or opened, and
 *   no robot on the network is reached; pretendRobots: addresses of pretend robots (scripts/fake-hovis.js) that
 *   may be reached all the same; SerialPort: a pretend class, for tests
 */
function createBackend({ host, send, virtualOnly = false, pretendRobots = [], SerialPort }) {
  let closed = false; // set before anything is closed: closing makes services say things, too
  /** @type {Promise<void> | null} */
  let closing = null;
  /** @param {string} event @param {any} payload */
  const emit = (event, payload) => { if (!closed) send(event, payload); };

  const settings = new SettingsStore(path.join(host.paths.userData, 'settings.json'));
  settings.importPlayground(path.join(host.paths.appData, 'HerkuleX Playground', 'settings.json'));
  const ports = new PortOwner({ virtualOnly, SerialPort });
  ports.on('change', () => emit('ports', ports.list()));

  const studio = new StudioService({ send: emit, host, settings, ports, updater: loadUpdater(host, emit) });
  const servo = new ServoService(emit, { ports });
  const files = new PlaygroundFiles({ host, settings });
  const robots = loadRobots({ send: emit, host, settings });
  const cables = {
    list: () => ports.list(),
    free: (/** @type {any} */ port) => ports.free(String(port)),
    info: () => ({ virtualOnly, kind: host.kind, version: host.version }),
  };

  /** @type {Record<string, { service: any, methods: readonly string[], error?: any }>} */
  const channels = {
    studio: { service: studio, methods: STUDIO },
    servo: { service: servo, methods: SERVO },
    files: { service: files, methods: FILES },
    robots,
    ports: { service: cables, methods: Object.keys(cables) },
  };

  /**
   * PortOwner keeps real ports closed in virtual-only mode, but a robot on the network has no port: its
   * address is enough. Every way to one goes through here. @param {string} channel @param {string} method @param {any[]} args
   */
  function requireVirtual(channel, method, args) {
    const refuse = () => { throw portError('virtual_only', '지금은 가상 로봇만 움직이는 모드예요.'); };
    const pretend = (/** @type {any} */ address) => pretendRobots.includes(String(address ?? '').replace(/^wss?:\/\//, ''));
    if (channel === 'robots' && method === 'connect' && args[0]?.kind !== 'virtual' && !pretend(args[0]?.address)) refuse();
    if (channel === 'studio' && method === 'fleetAdd' && !pretend(args[0]?.address)) refuse();
    if (channel === 'studio' && method === 'fleetConnect') {
      const robot = studio.fleetList().find((/** @type {any} */ r) => r.id === args[0]);
      if (robot && !robot.practice && !pretend(robot.address)) refuse(); // saved when the app ran for real
    }
  }

  /** Never rejects. @param {string} channel @param {string} method @param {any} [given] @returns {Promise<Reply>} */
  async function handle(channel, method, given) {
    const args = Array.isArray(given) ? given : [];
    try {
      if (!CHANNELS.includes(channel)) throw portError('unknown_channel', `unknown channel ${channel}`);
      const target = channels[channel];
      if (closed) throw portError('closed', '앱을 끄는 중이에요.');
      if (target.error) throw target.error;
      if (!target.methods.includes(method)) throw portError('unknown_method', `unknown method ${channel}.${method}`);
      if (virtualOnly) requireVirtual(channel, method, args);
      return { ok: true, value: await target.service[method](...args) };
    } catch (err) {
      return errorReply(err);
    }
  }

  /** Lets go of ports, robots and servers; the page hears nothing more. Asking twice waits for the same end. */
  function close() {
    closed = true;
    closing ??= Promise.allSettled([
      servo.close(), studio.close(), (async () => robots.service?.disconnect())(),
    ]).then(() => undefined);
    return closing;
  }

  return { handle, close, services: { settings, ports, studio, servo, files, robots: robots.service } };
}

/**
 * @param {any} err what a service threw: `code` when it has one; the servo code throws the bare code as
 *   its message ('id_taken'). Anything else gets 'error', and the page shows the message.
 * @returns {Reply}
 */
function errorReply(err) {
  const detail = String(err?.message ?? err);
  const code = typeof err?.code === 'string' && err.code ? err.code : /^[a-z][a-z0-9_]*$/.test(detail) ? detail : 'error';
  return { ok: false, code, detail, info: err?.info };
}

/** Only the app can replace itself, and updater.js needs Electron; a phone brings a way of its own. @param {import('./host').Host} host @param {(event: string, payload: any) => void} send */
function loadUpdater(host, send) {
  if (host.updater) return host.updater();
  if (host.kind !== 'electron') return null;
  const { Updater } = require('./updater');
  return new Updater(send);
}

/** The robot area may be broken without taking the playground and the Studio with it: then its channel says why. @param {any} parts */
function loadRobots(parts) {
  try {
    const { RobotService, METHODS } = require('./robots');
    return { service: new RobotService(parts), methods: METHODS };
  } catch (/** @type {any} */ err) {
    console.error('robots:', err);
    return { service: null, methods: [], error: portError('robots_unavailable', `로봇 기능을 켜지 못했어요. (${String(err?.message ?? err).split('\n')[0]})`) };
  }
}

module.exports = { createBackend, CHANNELS };
