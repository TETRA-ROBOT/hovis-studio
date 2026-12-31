// @ts-check
'use strict';
/**
 * Takes the place of sim/rosbridge-server.js in the Android version: the practice robots run in the same page
 * as everything else, so nobody has to open a port. Same functions, same behaviour, messages handed over as texts.
 */
const { createHub } = require('../sim/rosbridge-hub');

/** @type {Map<string, (client: any) => any>} address → join */
const servers = new Map();
let nextPort = 1;

/** @param {{ port?: number, host?: string }} [_opts] */
async function startFakeRosbridge(_opts = {}) {
  const hub = createHub();
  const port = nextPort;
  nextPort += 1;
  const url = `ws://practice.invalid:${port}`;
  /** @type {Map<any, () => void>} client of the hub → what tells its end */
  const ends = new Map();

  servers.set(url, ({ message, gone }) => {
    // In a later turn, as over a wire: an answer must not arrive before the question has been sent.
    const client = hub.join((text) => { queueMicrotask(() => { if (hub.clients.has(client)) message(text); }); });
    ends.set(client, gone);
    return {
      send: (/** @type {string} */ text) => { queueMicrotask(() => hub.handle(client, text)); },
      close: () => { ends.delete(client); hub.leave(client); },
    };
  });
  const dropClients = () => {
    for (const [client, gone] of [...ends]) {
      ends.delete(client);
      hub.leave(client);
      gone();
    }
  };
  return {
    port, url,
    services: hub.services, published: hub.published, received: hub.received, topicHandlers: hub.topicHandlers,
    subscribed: hub.subscribed, publish: hub.publish, dropClients,
    async close() {
      servers.delete(url);
      dropClients();
    },
  };
}

/** @param {string} url @returns {((client: any) => any) | undefined} */
const localServer = (url) => servers.get(url.replace(/\/$/, ''));

module.exports = { startFakeRosbridge, localServer };
