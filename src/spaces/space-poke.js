// ============================================================
// YANTA Shared Spaces — poke channel
//
// Near-live change notifications over the existing signaling server
// (same subscribe/publish pub/sub protocol y-webrtc uses). Writers
// publish a poke after uploading an encrypted batch; subscribers
// then pull from the worker. Pokes carry no secrets — only "this
// space changed" — so a public relay is fine.
//
// One shared WebSocket per relay serves all spaces there: ours, and that
// of every other server somebody's share lives on. Delivery is best-effort:
// engines keep a slow polling fallback regardless.
// ============================================================

import { DEFAULT_SIGNALING } from '../signaling.js';

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 60_000;
const PING_INTERVAL_MS = 25_000;

const channels = new Map(); // relay url -> RelayChannel

class RelayChannel {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.reconnectDelay = RECONNECT_MIN_MS;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.handlersByTopic = new Map(); // topic -> Set<handler(data)>
  }

  isOpen() {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  send(msg) {
    if (!this.isOpen()) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {}
  }

  ensureSocket() {
    if (this.isOpen() || this.socket?.readyState === WebSocket.CONNECTING) return;
    if (!this.handlersByTopic.size) return;

    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectDelay = RECONNECT_MIN_MS;

      const topics = [...this.handlersByTopic.keys()];
      if (topics.length) this.send({ type: 'subscribe', topics });

      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ type: 'ping' }), PING_INTERVAL_MS);
    };

    socket.onmessage = (event) => {
      let msg = null;

      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg?.type !== 'publish' || !msg.topic) return;

      for (const handler of this.handlersByTopic.get(msg.topic) || []) {
        try {
          handler(msg.data);
        } catch (err) {
          console.warn('[YANTA Spaces] poke handler failed', err);
        }
      }
    };

    socket.onclose = () => {
      // A socket that was let go must not take its successor down.
      if (this.socket !== socket) return;
      clearInterval(this.pingTimer);
      this.pingTimer = null;
      this.socket = null;
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch {}
    };
  }

  scheduleReconnect() {
    if (this.reconnectTimer || !this.handlersByTopic.size) return;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.ensureSocket();
    }, this.reconnectDelay);

    this.reconnectDelay = Math.min(this.reconnectDelay * 2, RECONNECT_MAX_MS);
  }

  subscribe(topic, handler) {
    let handlers = this.handlersByTopic.get(topic);

    if (!handlers) {
      handlers = new Set();
      this.handlersByTopic.set(topic, handlers);
      this.send({ type: 'subscribe', topics: [topic] });
    }

    handlers.add(handler);
    this.ensureSocket();

    return () => {
      if (!handlers.delete(handler) || handlers.size) return;

      this.handlersByTopic.delete(topic);
      this.send({ type: 'unsubscribe', topics: [topic] });

      if (!this.handlersByTopic.size) this.close();
    };
  }

  close() {
    const socket = this.socket;
    this.socket = null;
    clearInterval(this.pingTimer);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    channels.delete(this.url);
    try {
      socket?.close();
    } catch {}
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const channel of channels.values()) {
      channel.reconnectDelay = RECONNECT_MIN_MS;
      channel.ensureSocket();
    }
  });
}

/*
  `relay` is undefined for our own, and '' for a server that named none:
  then there is nothing to listen to and polling has to do.
*/
const OWN_RELAY = DEFAULT_SIGNALING[0];

/**
 * Subscribe to pokes for a topic. Returns an unsubscribe function.
 */
export function subscribeSpacePoke(topic, handler, relay = OWN_RELAY) {
  if (!topic || !relay || typeof handler !== 'function') return () => {};

  if (!channels.has(relay)) channels.set(relay, new RelayChannel(relay));
  return channels.get(relay).subscribe(topic, handler);
}

/**
 * Publish a poke (best-effort, silently dropped while offline).
 */
export function publishSpacePoke(topic, data = {}, relay = OWN_RELAY) {
  if (!topic) return;
  channels.get(relay)?.send({ type: 'publish', topic, data });
}

export function spacePokeConnected(relay = OWN_RELAY) {
  return !!channels.get(relay)?.isOpen();
}
