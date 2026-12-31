// @ts-check
'use strict';
/**
 * What a rosbridge v2 server does with the messages, whatever they travel on: rosbridge-server.js puts it
 * behind a WebSocket on localhost, the Android version (src/android/rosbridge-local.js) hands the texts
 * over directly. Nothing a client sends may throw out of here.
 */
const LOG_MAX = 1000; // entries kept in `published` and `received`: plenty for a test, and practice may run for hours
const LOG_ENTRY_MAX = 4096; // letters; a longer message is handled but not kept

/** @typedef {{ subs: Map<string, string>, write: (text: string) => void }} HubClient */

/** @param {any[]} log @param {any} entry @param {number} length of its text */
function remember(log, entry, length) {
  if (length > LOG_ENTRY_MAX) return;
  log.push(entry);
  if (log.length > LOG_MAX) log.shift();
}

function createHub() {
  /** @type {Set<HubClient>} */
  const clients = new Set();
  /** @type {Map<string, (args: any) => any>} */
  const services = new Map();
  /** @type {{ topic: string, msg: any }[]} the newest messages clients published */
  const published = [];
  /** @type {any[]} the newest ops clients sent */
  const received = [];
  /** @type {Map<string, (msg: any) => void>} */
  const topicHandlers = new Map();

  /** @param {HubClient} client @param {any} msg */
  const send = (client, msg) => client.write(JSON.stringify(msg));

  /** @param {HubClient} client @param {string} text */
  function handle(client, text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    remember(received, msg, text.length);
    const sub = msg.id ?? `topic ${msg.topic}`; // the id is optional; without one every topic counts by itself
    if (msg.op === 'subscribe') client.subs.set(sub, msg.topic);
    else if (msg.op === 'unsubscribe') client.subs.delete(sub);
    else if (msg.op === 'publish') {
      remember(published, { topic: msg.topic, msg: msg.msg }, text.length);
      try {
        topicHandlers.get(msg.topic)?.(msg.msg);
      } catch {
        // a message that does not fit its type: real rosbridge drops it too
      }
    } else if (msg.op === 'call_service') {
      const fn = services.get(msg.service);
      Promise.resolve()
        .then(() => {
          if (!fn) throw new Error(`Service ${msg.service} does not exist`);
          return fn(msg.args || {});
        })
        .then((values) => send(client, { op: 'service_response', id: msg.id, service: msg.service, values, result: true }),
          (err) => send(client, { op: 'service_response', id: msg.id, service: msg.service, values: String(err.message), result: false }));
    }
  }

  return {
    clients, services, published, received, topicHandlers, handle,
    /** @param {(text: string) => void} write @returns {HubClient} */
    join(write) {
      const client = { subs: new Map(), write };
      clients.add(client);
      return client;
    },
    /** @param {HubClient} client */
    leave(client) { clients.delete(client); },
    /** @param {string} topic */
    subscribed: (topic) => [...clients].some((c) => [...c.subs.values()].includes(topic)),
    /** @param {string} topic @param {any} msg */
    publish(topic, msg) {
      for (const c of clients) if ([...c.subs.values()].includes(topic)) send(c, { op: 'publish', topic, msg });
    },
  };
}

module.exports = { createHub };
