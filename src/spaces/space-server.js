// ============================================================
// YANTA Shared Spaces — shares on another YANTA server
//
// A share lives on the server of whoever started it. Somebody who hosts
// YANTA themselves (or somebody on yanta.page, the other way round) joins
// it with the link: the record then carries `server`, the base URL of that
// server's API, and everything about this one share talks to it. A record
// without `server` is on our own server.
//
// Another server is a stranger. It gets the tokens from the link and never
// our cookies, it can grant no more than the link does, and nobody is
// connected to it without being asked (joinable() in space-session.js).
// ============================================================

import { YANTA_CLOUD_BASE_URL } from '../cloud/cloud-api.js';
import { parseSpaceFragment } from './space-link.js';

const API_PATH = '/cloud-api';
const OWN = String(YANTA_CLOUD_BASE_URL).replace(/\/+$/, '');

/** An API address as it is stored: '' for our own, null when unusable. */
export function normalizeServer(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  // A page on https may not talk to http; one on http (a home network) may.
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && location.protocol === 'http:')) return null;
  if (url.username || url.password) return null;

  const base = (url.origin + url.pathname).replace(/\/+$/, '');
  return base === OWN ? '' : base;
}

/** What people call a server. */
export const serverName = server => new URL(server).host;

export const serverBase = record => record?.server || OWN;

/** Cookies are for our own server only. */
export const serverCredentials = record => record?.server ? 'omit' : 'include';

/** The relay another server names, or '' when it has none we could use. */
export function relayOf(value) {
  try {
    const { protocol, href } = new URL(String(value || ''));
    return protocol === 'wss:' || (protocol === 'ws:' && location.protocol === 'http:') ? href : '';
  } catch {
    return '';
  }
}

/** Needed in links when the API is not where the other side would look. */
export const ownLinkServer = () => OWN === location.origin + API_PATH ? '' : OWN;

/**
 * Where the share behind a link lives: named in the link, or else at the
 * usual place on the site the link leads to.
 */
export function serverOfLink(url, parsed) {
  if (parsed.server) return normalizeServer(parsed.server);
  const { origin } = new URL(url, location.href);
  return origin === location.origin ? '' : normalizeServer(origin + API_PATH);
}

export function isForeignSpaceLink(url) {
  const parsed = parseSpaceFragment(new URL(url).hash);
  return !!parsed && serverOfLink(url, parsed) !== '';
}

/** The share link somewhere in a text, or ''. */
export function findSpaceLink(text) {
  const link = /https?:\/\/[^\s<>"']+#space=[\w-]+/.exec(String(text || ''))?.[0] || '';
  return link && parseSpaceFragment(new URL(link).hash) ? link : '';
}

/** Opens a share link from a text, whatever site it leads to. False when there is none. */
export function openSpaceLink(text) {
  const link = findSpaceLink(text);
  // main.js knows how to show what was joined.
  if (link) window.dispatchEvent(new CustomEvent('yanta-open-space-link', { detail: link }));
  return !!link;
}

/** The address of somebody's own YANTA as they typed it, or ''. */
export function normalizeApp(value) {
  const text = String(value || '').trim();
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
    return url.hostname.includes('.') || url.hostname === 'localhost' ? url.origin + url.pathname : '';
  } catch {
    return '';
  }
}
