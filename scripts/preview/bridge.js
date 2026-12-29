// @ts-check
'use strict';
/**
 * Stands in for Electron in the browser preview: gives src/main/preload.js the two things it asks
 * Electron for, contextBridge and ipcRenderer, on top of fetch and one event stream. The server
 * sends wire.js, this file and preload.js together, so the bridges on window have one definition.
 *
 * It also tells the user, on the page, when the preview server is gone, restarted or full.
 */

/**
 * @param {{ encode: (value: any) => string, decode: (text: string) => any }} wire
 * @returns {{ contextBridge: any, ipcRenderer: any }}
 */
function createPreviewElectron(wire) {
  const RETRY_MS = 1500;
  /** The first missed try may just be the network blinking, or this page being reloaded. */
  const GRACE_MS = 1200;
  const START_LIMIT_MS = 8000;
  /** The server says something every 10 s; much longer silence means the line is dead without saying so. */
  const SILENCE_MS = 35000;
  const EVENT_LIMIT_MS = 2000;
  /** A browser lets a closing page send at most 64 KB. */
  const LAST_WORDS = 60000;
  /** Where the server starts, as this page sees it: "/", or a folder of a program that passes the port on. */
  const script = /** @type {HTMLScriptElement | null} */ (document.currentScript);
  const BASE = script?.src ? new URL('../', script.src).pathname : '/';

  const TEXT = {
    ko: {
      gone: '미리보기 서버와 연결이 끊겼어요. VS Code 터미널에서 npm run preview 를 다시 켜 주세요. 켜지면 저절로 이어져요.',
      restarted: '미리보기 서버가 새로 켜졌어요. 새로고침하면 처음부터 다시 이어져요.',
      gap: '연결이 잠깐 끊겼다가 이어졌어요. 화면이 멈춰 보이면 새로고침해 주세요.',
      full: '이 브라우저에 미리보기 탭이 너무 많이 열려 있어요. 다른 탭을 닫으면 저절로 이어져요.',
      reload: '새로고침', close: '닫기',
    },
    en: {
      gone: 'The preview server is gone. Please run npm run preview again in the VS Code terminal. This page then reconnects by itself.',
      restarted: 'The preview server was started again. Reload the page to begin again.',
      gap: 'The connection was lost for a moment. If the page looks stuck, please reload it.',
      full: 'Too many preview tabs are open in this browser. Close another one and this page connects by itself.',
      reload: 'Reload', close: 'Close',
    },
  };
  /** @param {keyof typeof TEXT.ko} key */
  const say = (key) => TEXT[document.documentElement.lang === 'en' ? 'en' : 'ko'][key];

  /* ---------- the notice at the top of the page ---------- */

  /** @type {HTMLElement | null} */
  let notice = null;
  function hideNotice() { notice?.remove(); notice = null; }

  /** @param {'gone' | 'restarted' | 'gap' | 'full'} key */
  function showNotice(key) {
    hideNotice();
    const box = document.createElement('div');
    box.id = 'preview-notice';
    box.dataset.kind = key;
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;z-index:2147483647;top:10px;left:50%;transform:translateX(-50%);max-width:min(680px,92vw);'
      + 'display:flex;gap:12px;align-items:center;padding:12px 16px;border-radius:14px;background:#fff7d6;color:#4a3a00;'
      + 'border:2px solid #f2c94c;box-shadow:0 6px 24px rgba(0,0,0,.25);font:600 15px/1.5 system-ui,sans-serif;word-break:keep-all';
    const text = document.createElement('span');
    text.textContent = `🔌 ${say(key)}`;
    box.append(text);
    /** @param {string} label @param {() => void} act */
    const button = (label, act) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = 'flex:none;padding:8px 14px;border:0;border-radius:10px;background:#f2c94c;color:#3a2d00;font:inherit;cursor:pointer';
      b.addEventListener('click', act);
      box.append(b);
    };
    if (key === 'restarted' || key === 'gap') button(say('reload'), () => window.location.reload());
    if (key === 'gap') button(say('close'), hideNotice);
    document.documentElement.append(box); // body is not there yet when the very first try fails
    notice = box;
  }

  /* ---------- events ---------- */

  /** @type {Map<string, Set<(event: any, payload: any) => void>>} */
  const listeners = new Map();
  /** @type {EventSource | null} */
  let source = null;
  /** @type {'starting' | 'live' | 'gone' | 'full'} */
  let state = 'starting';
  let server = '';    // which run of the server this page belongs to
  let seen = 0;       // number of the last event this page got
  let heard = 0;
  let restarted = false;
  let startedWithout = false; // the page asked for things before there was any server to answer
  /** @type {any} */
  let retryTimer = null;
  /** @type {any} */
  let graceTimer = null;
  /** Calls waiting for the event stream or for an event. @type {Set<() => void>} */
  const waiting = new Set();
  const wake = () => { for (const check of [...waiting]) check(); };

  /** @param {() => boolean} ready @param {number} ms @returns {Promise<void>} resolves when ready, or after ms */
  function until(ready, ms) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); waiting.delete(check); resolve(); };
      const check = () => { if (ready()) done(); };
      const timer = setTimeout(done, ms);
      waiting.add(check);
    });
  }

  /** Same for every tab of this browser, so the server can count its tabs. */
  function browserId() {
    const fresh = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try {
      const id = localStorage.getItem('previewBrowser') || fresh;
      localStorage.setItem('previewBrowser', id);
      return id;
    } catch { return fresh; } // storage can be blocked inside a frame
  }

  function connect() {
    clearTimeout(retryTimer);
    retryTimer = null;
    source?.close();
    heard = Date.now();
    const stream = new EventSource(`${BASE}events?browser=${browserId()}`);
    source = stream;
    /** @param {string} type @param {(data: any) => void} act */
    const on = (type, act) => stream.addEventListener(type, (e) => {
      if (source !== stream || !(/** @type {MessageEvent} */ (e).data)) return;
      heard = Date.now();
      act(wire.decode(/** @type {MessageEvent} */ (e).data));
    });
    on('hello', hello);
    on('ping', () => undefined);
    on('app', ({ n, event, payload }) => {
      try { emit(event, payload); } finally { seen = n; wake(); }
    });
    on('full', () => lost('full'));
    on('bye', () => lost('gone'));
    stream.onerror = () => { if (source === stream) lost(); };
  }

  /** @param {{ server: string, n: number }} now */
  function hello(now) {
    // It started half empty and nothing in it is worth keeping: start again, now with a server.
    if (!server && startedWithout) return window.location.reload();
    const missed = server === now.server && now.n > seen;
    if (server && server !== now.server) restarted = true;
    server = now.server;
    seen = now.n;
    state = 'live';
    clearTimeout(graceTimer);
    graceTimer = null;
    if (restarted) showNotice('restarted');
    else if (missed) showNotice('gap');
    else if (notice?.dataset.kind !== 'gap') hideNotice();
    wake();
  }

  /** @param {'gone' | 'full'} [why] known at once when the server said it, otherwise after a moment */
  function lost(why) {
    source?.close();
    source = null;
    if (why) become(why);
    else {
      if (state === 'live') state = 'starting';
      if (state !== 'gone') graceTimer ??= setTimeout(() => become('gone'), GRACE_MS);
    }
    retryTimer ??= setTimeout(connect, RETRY_MS);
  }

  /** @param {'gone' | 'full'} next */
  function become(next) {
    clearTimeout(graceTimer);
    graceTimer = null;
    state = next;
    showNotice(next);
    wake();
  }

  /** @param {string} event @param {any} payload */
  function emit(event, payload) {
    for (const cb of [...(listeners.get(event) ?? [])]) {
      // One listener's mistake must not keep the event from the others.
      try { cb({}, payload); } catch (e) { console.error(e); }
    }
  }

  /* ---------- calls ---------- */

  let leaving = false;
  // Capturing and first on the page: set before anybody saves something while the page closes.
  window.addEventListener('pagehide', () => { leaving = true; }, true);
  window.addEventListener('pageshow', (e) => {
    leaving = false;
    if (e.persisted) connect(); // back from the browser's memory: the stream was cut meanwhile
  }, true);

  /** @param {'gone' | 'full'} [why] */
  const noServer = (why = 'gone') => ({ ok: false, code: why === 'full' ? 'preview_full' : 'preview_gone', detail: say(why) });

  /** Like ipcRenderer.invoke: resolves to the reply object, also when there is no server any more. @returns {Promise<any>} */
  function invoke(/** @type {string} */ channel, /** @type {string} */ method, /** @type {any[]} */ args = []) {
    const body = wire.encode({ method, args });
    // A closing page has no time to wait for anything.
    if (leaving) return post(channel, body, true);
    // Listen first, then ask: the events a call causes must not be missed.
    if (state === 'live') return post(channel, body, false);
    return until(() => state !== 'starting', START_LIMIT_MS).then(() => {
      if (state === 'live') return post(channel, body, false);
      if (!server) startedWithout = true;
      return noServer(state === 'full' ? 'full' : 'gone');
    });
  }

  /** @param {string} channel @param {string} body @param {boolean} last */
  async function post(channel, body, last) {
    try {
      const r = await fetch(`${BASE}api/${encodeURIComponent(channel)}`, {
        method: 'POST', body, headers: { 'content-type': 'application/json', 'x-hovis-preview': '1' },
        keepalive: last && body.length < LAST_WORDS / 3, // up to 3 bytes for a Korean letter
      });
      const reply = wire.decode(await r.text());
      // Electron delivers in order. Here events and replies come on two lines, so wait for the
      // events that were sent before this reply.
      const n = Number(r.headers.get('x-hovis-events')) || 0;
      const from = server;
      await until(() => seen >= n || state !== 'live' || server !== from, EVENT_LIMIT_MS);
      return reply;
    } catch {
      if (!last) lost();
      return noServer();
    }
  }

  setInterval(() => {
    if (state === 'live' && Date.now() - heard > SILENCE_MS) lost();
  }, 5000);
  connect();

  return {
    contextBridge: {
      /** @param {{ func: (...args: any[]) => any, args?: any[] }} script the page and the bridge share one world here */
      executeInMainWorld: ({ func, args = [] }) => func(...args),
      /** @param {string} name @param {any} api */
      exposeInMainWorld: (name, api) => { /** @type {any} */ (window)[name] = api; },
    },
    ipcRenderer: {
      /** @param {string} channel @param {string} method @param {any[]} args */
      invoke: async (channel, method, args) => invoke(channel, method, args),
      /** @param {string} event @param {(event: any, payload: any) => void} cb */
      on(event, cb) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)?.add(cb);
      },
      /** @param {string} event @param {(event: any, payload: any) => void} cb */
      removeListener(event, cb) { listeners.get(event)?.delete(cb); },
      /** @param {string} event @param {(event: any, payload: any) => void} cb */
      off(event, cb) { listeners.get(event)?.delete(cb); },
    },
  };
}
