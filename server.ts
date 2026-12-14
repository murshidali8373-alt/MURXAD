import 'dotenv/config';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';

export type RealPlatformId = 'bluesky' | 'mastodon' | 'telegram';

export interface DnsAddressRecord {
  address: string;
  family: number;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true; verbatim: true }
) => Promise<DnsAddressRecord[]>;

export interface CreateAppOptions {
  dbPath?: string;
  jwtSecret?: string;
  encKeyHex?: string;
  nodeEnv?: string;
  publicUrl?: string;
  geminiApiKey?: string;
  corsOrigins?: string;
  startBackgroundSync?: boolean;
  dnsLookup?: DnsLookupAllFn;
  fetchImpl?: typeof fetch;
}

interface HttpError extends Error {
  status?: number;
  body?: unknown;
}

interface AccountRow {
  id: number;
  user_id: number;
  platform: RealPlatformId;
  handle: string;
  secret_enc: string;
  meta: string;
  status: string;
  dm_status: string;
  last_sync: number | null;
  created_at: number;
}

interface TelegramMessagePayload {
  message_id?: number;
  date?: number;
  edit_date?: number;
  text?: string;
  caption?: string;
  photo?: unknown[];
  document?: unknown;
  voice?: unknown;
  video?: unknown;
  sticker?: unknown;
  audio?: unknown;
  animation?: unknown;
  video_note?: unknown;
  chat?: {
    id?: number | string;
    title?: string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  from?: {
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  sender_chat?: {
    title?: string;
    username?: string;
  };
}

export interface MediaAttachment {
  type: 'image' | 'video' | 'gif' | 'link';
  url: string;
  thumb_url?: string | null;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  title?: string | null;
  description?: string | null;
  domain?: string | null;
}

const HL_START = '[[mark]]';
const HL_END = '[[/mark]]';

function sanitizeErrorMessage(msg: string): string {
  return String(msg || 'Server error').replace(/\/bot[^/\s?]+/gi, '/bot[REDACTED]');
}

function extractTelegramText(m: TelegramMessagePayload): string | null {
  if (typeof m.text === 'string' && m.text.length > 0) {
    return m.text;
  }
  let placeholder = '';
  if (Array.isArray(m.photo) ? m.photo.length > 0 : Boolean(m.photo)) {
    placeholder = '[Photo]';
  } else if (m.document) {
    placeholder = '[Document]';
  } else if (m.voice) {
    placeholder = '[Voice]';
  } else if (m.video) {
    placeholder = '[Video]';
  } else if (m.sticker) {
    placeholder = '[Sticker]';
  } else if (m.audio) {
    placeholder = '[Audio]';
  } else if (m.animation) {
    placeholder = '[Animation]';
  } else if (m.video_note) {
    placeholder = '[Video note]';
  }
  const caption = typeof m.caption === 'string' ? m.caption.trim() : '';
  if (placeholder) {
    return caption ? `${placeholder} ${caption}` : placeholder;
  }
  return caption || null;
}

interface UserRow {
  id: number;
  email: string;
  pass_hash: string;
  created_at: number;
}

interface AuthedRequest extends Request {
  uid?: number;
  authVia?: 'bearer' | 'cookie' | 'ticket';
}

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const BSKY_XRPC = 'https://bsky.social/xrpc/';
const BSKY_CHAT_HEADER = { 'atproto-proxy': 'did:web:api.bsky.chat#bsky_chat' };
const GEMINI_MODEL = 'gemini-4-hydrogen';
const SESSION_COOKIE_NAME = 'inboxy_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readOrCreateDevKeyFile(filename: string, isProd: boolean): string | null {
  if (isProd) return null;
  const dataDir = path.resolve(process.cwd(), '.data');
  const keyFile = path.join(dataDir, filename);
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-fA-F]{64}$/.test(existing)) {
        return existing;
      }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

function resolveJwtSecret(provided: string | undefined, isProd: boolean): string {
  const candidate = (provided !== undefined ? provided : process.env.JWT_SECRET || '').trim();
  if (candidate) {
    return candidate;
  }
  if (isProd) {
    throw new Error('FATAL: JWT_SECRET environment variable must be set in production.');
  }
  return readOrCreateDevKeyFile('inboxy-jwt.key', false) || crypto.randomBytes(32).toString('hex');
}

function resolveEncKey(providedHex: string | undefined, isProd: boolean): Buffer {
  const candidate = (providedHex !== undefined ? providedHex : process.env.ENC_KEY || '').trim();
  if (candidate) {
    if (!/^[0-9a-fA-F]{64}$/.test(candidate)) {
      throw new Error('FATAL: ENC_KEY must be a 64-character hex string (32 bytes).');
    }
    return Buffer.from(candidate, 'hex');
  }
  if (isProd) {
    throw new Error('FATAL: ENC_KEY environment variable must be set in production.');
  }
  const devHex = readOrCreateDevKeyFile('inboxy-enc.key', false) || crypto.randomBytes(32).toString('hex');
  return Buffer.from(devHex, 'hex');
}

function stripHtml(html = ''): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function isDisallowedIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function parseIpv6ToWords(raw: string): number[] | null {
  let ip = raw.toLowerCase().trim().split('%')[0];
  const lastColon = ip.lastIndexOf(':');
  if (lastColon !== -1 && ip.slice(lastColon + 1).includes('.')) {
    const v4Part = ip.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octs = v4Part.split('.').map(Number);
    const w1 = ((octs[0] << 8) | octs[1]).toString(16);
    const w2 = ((octs[2] << 8) | octs[3]).toString(16);
    ip = `${ip.slice(0, lastColon)}:${w1}:${w2}`;
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;
  const parts =
    halves.length === 2 ? [...left, ...Array<string>(missing).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  const words: number[] = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    words.push(parseInt(p, 16));
  }
  return words;
}

export function isDisallowedIp(rawIp: string): boolean {
  const ip = rawIp.trim().split('%')[0].toLowerCase();
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const [a, b, c, d] = ip.split('.').map(Number);
    return isDisallowedIpv4Octets(a, b, c, d);
  }
  if (net.isIPv6(ip)) {
    const w = parseIpv6ToWords(ip);
    if (!w) return true;
    if (w.every((x) => x === 0)) return true; // ::
    if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1 loopback
    // IPv4-mapped ::ffff:a.b.c.d
    if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) {
      return isDisallowedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8, w[7] & 0xff);
    }
    // IPv4-compatible ::a.b.c.d
    if (w.slice(0, 6).every((x) => x === 0)) {
      return isDisallowedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8, w[7] & 0xff);
    }
    // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
    if (
      (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) ||
      (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0x0001)
    ) {
      return isDisallowedIpv4Octets(w[6] >> 8, w[6] & 0xff, w[7] >> 8, w[7] & 0xff);
    }
    // 6to4 2002::/16
    if (w[0] === 0x2002) {
      return isDisallowedIpv4Octets(w[1] >> 8, w[1] & 0xff, w[2] >> 8, w[2] & 0xff);
    }
    if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA (incl. fd00:ec2::254 metadata)
    if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
    if ((w[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // 2001:db8::/32 docs
    return false;
  }
  return true;
}

function isPrivateOrBlockedHost(host: string): boolean {
  const h = host.toLowerCase().trim();
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal'
  ) {
    return true;
  }
  if (net.isIP(h)) {
    return true;
  }
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) {
    return true;
  }
  return false;
}

export async function assertSafePublicHost(
  host: string,
  dnsLookup: DnsLookupAllFn = (h, opts) => dns.promises.lookup(h, opts)
): Promise<void> {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || isPrivateOrBlockedHost(host)) {
    throw Object.assign(new Error('invalid or disallowed Mastodon instance host'), {
      status: 400,
    });
  }
  let records: DnsAddressRecord[];
  try {
    records = await dnsLookup(host, { all: true, verbatim: true });
  } catch {
    throw Object.assign(new Error('could not resolve Mastodon instance host'), {
      status: 400,
    });
  }
  if (!records || records.length === 0) {
    throw Object.assign(new Error('could not resolve Mastodon instance host'), {
      status: 400,
    });
  }
  for (const rec of records) {
    if (isDisallowedIp(rec.address)) {
      throw Object.assign(new Error('disallowed or private Mastodon instance IP'), {
        status: 400,
      });
    }
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function safePublicUrl(rawUrl?: string | null, httpsOnly = false): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol === 'https:') return u.toString();
    if (!httpsOnly && u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function safeHttpsUrl(rawUrl?: string | null): string | null {
  return safePublicUrl(rawUrl, true);
}

function cleanOptionalText(val: unknown, maxLen = 400): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function positiveInt(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return null;
  return Math.round(val);
}

function extractDomain(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, '') || null;
  } catch {
    return null;
  }
}

function mapBlueskyEmbed(embed?: Record<string, unknown> | null): MediaAttachment[] {
  if (!embed || typeof embed !== 'object') return [];
  const out: MediaAttachment[] = [];

  // Handle recordWithMedia by unwrapping embed.media
  if (embed.media && typeof embed.media === 'object') {
    out.push(...mapBlueskyEmbed(embed.media as Record<string, unknown>));
  }

  // Image embed: { images: [{ thumb, fullsize, alt, aspectRatio: { width, height } }] }
  if (Array.isArray(embed.images)) {
    for (const rawImg of embed.images) {
      if (!rawImg || typeof rawImg !== 'object') continue;
      const img = rawImg as {
        fullsize?: string;
        thumb?: string;
        alt?: string;
        aspectRatio?: { width?: number; height?: number };
      };
      const url = safeHttpsUrl(img.fullsize) || safeHttpsUrl(img.thumb);
      if (!url) continue;
      out.push({
        type: 'image',
        url,
        thumb_url: safeHttpsUrl(img.thumb),
        width: positiveInt(img.aspectRatio?.width),
        height: positiveInt(img.aspectRatio?.height),
        alt: cleanOptionalText(img.alt, 500),
      });
    }
  }

  // External link preview: { external: { uri, title, description, thumb } }
  if (embed.external && typeof embed.external === 'object') {
    const ext = embed.external as {
      uri?: string;
      title?: string;
      description?: string;
      thumb?: string;
    };
    const url = safeHttpsUrl(ext.uri);
    if (url) {
      out.push({
        type: 'link',
        url,
        thumb_url: safeHttpsUrl(ext.thumb),
        title: cleanOptionalText(ext.title, 240),
        description: cleanOptionalText(ext.description, 400),
        domain: extractDomain(url),
      });
    }
  }

  // Video embed: { playlist, thumbnail, alt, aspectRatio: { width, height } }
  if (typeof embed.playlist === 'string' || typeof embed.thumbnail === 'string') {
    const url = safeHttpsUrl(typeof embed.playlist === 'string' ? embed.playlist : null);
    if (url) {
      const ar =
        embed.aspectRatio && typeof embed.aspectRatio === 'object'
          ? (embed.aspectRatio as { width?: number; height?: number })
          : undefined;
      out.push({
        type: 'video',
        url,
        thumb_url: safeHttpsUrl(typeof embed.thumbnail === 'string' ? embed.thumbnail : null),
        width: positiveInt(ar?.width),
        height: positiveInt(ar?.height),
        alt: cleanOptionalText(embed.alt, 500),
      });
    }
  }

  return out;
}

function mapMastodonMedia(status: {
  media_attachments?: Array<{
    type?: string;
    url?: string;
    preview_url?: string;
    description?: string;
    meta?: {
      original?: { width?: number; height?: number };
      small?: { width?: number; height?: number };
    };
  }>;
  card?: {
    url?: string;
    title?: string;
    description?: string;
    image?: string;
  } | null;
}): MediaAttachment[] {
  const out: MediaAttachment[] = [];

  if (Array.isArray(status.media_attachments)) {
    for (const att of status.media_attachments) {
      if (!att || typeof att !== 'object') continue;
      const url = safeHttpsUrl(att.url);
      if (!url) continue;
      let kind: MediaAttachment['type'] | null = null;
      if (att.type === 'image') kind = 'image';
      else if (att.type === 'video') kind = 'video';
      else if (att.type === 'gifv') kind = 'gif';
      if (!kind) continue;

      const dims = att.meta?.original || att.meta?.small;
      out.push({
        type: kind,
        url,
        thumb_url: safeHttpsUrl(att.preview_url),
        width: positiveInt(dims?.width),
        height: positiveInt(dims?.height),
        alt: cleanOptionalText(att.description, 500),
      });
    }
  }

  if (status.card && typeof status.card === 'object') {
    const url = safeHttpsUrl(status.card.url);
    if (url) {
      out.push({
        type: 'link',
        url,
        thumb_url: safeHttpsUrl(status.card.image),
        title: cleanOptionalText(status.card.title, 240),
        description: cleanOptionalText(status.card.description, 400),
        domain: extractDomain(url),
      });
    }
  }

  return out;
}

function parseMediaJson(raw?: string | null): MediaAttachment[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    const safe: MediaAttachment[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Partial<MediaAttachment>;
      if (m.type !== 'image' && m.type !== 'video' && m.type !== 'gif' && m.type !== 'link') {
        continue;
      }
      const url = safeHttpsUrl(m.url);
      if (!url) continue;
      safe.push({
        type: m.type,
        url,
        thumb_url: safeHttpsUrl(m.thumb_url),
        width: positiveInt(m.width),
        height: positiveInt(m.height),
        alt: cleanOptionalText(m.alt, 500),
        title: cleanOptionalText(m.title, 240),
        description: cleanOptionalText(m.description, 400),
        domain: cleanOptionalText(m.domain, 120) || (m.type === 'link' ? extractDomain(url) : null),
      });
    }
    return safe;
  } catch {
    return [];
  }
}

function escapeLikePattern(q: string): string {
  return q.replace(/[\\%_]/g, '\\$&');
}

function buildFtsMatchQuery(q: string): string | null {
  const tokens = q.match(/[\p{L}\p{N}]+/gu);
  if (!tokens || tokens.length === 0) return null;
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(' ');
}

function buildHighlightedSnippet(rawText: string | null | undefined, query: string, maxLen = 180): string {
  const cleaned = String(rawText || '').replace(/\[\[(\/?)mark\]\]/g, '[$1mark]');
  if (!cleaned) return '';

  const lower = cleaned.toLowerCase();
  const qLower = query.trim().toLowerCase();
  const terms = qLower
    ? [qLower, ...qLower.split(/\s+/).filter((t) => t.length >= 2 && t !== qLower)]
    : [];

  const rawRanges: Array<[number, number]> = [];
  if (qLower && lower.includes(qLower)) {
    let idx = 0;
    while ((idx = lower.indexOf(qLower, idx)) !== -1) {
      rawRanges.push([idx, idx + qLower.length]);
      idx += qLower.length;
    }
  } else {
    for (const term of terms) {
      let idx = 0;
      while ((idx = lower.indexOf(term, idx)) !== -1) {
        rawRanges.push([idx, idx + term.length]);
        idx += term.length;
      }
    }
  }

  rawRanges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of rawRanges) {
    const prev = merged[merged.length - 1];
    if (prev && s <= prev[1]) {
      prev[1] = Math.max(prev[1], e);
    } else {
      merged.push([s, e]);
    }
  }

  let winStart = 0;
  let winEnd = Math.min(cleaned.length, maxLen);
  if (merged.length > 0 && cleaned.length > maxLen) {
    const first = merged[0];
    winStart = Math.max(0, first[0] - Math.floor(maxLen / 3));
    winEnd = Math.min(cleaned.length, winStart + maxLen);
    if (winEnd - winStart < maxLen) {
      winStart = Math.max(0, winEnd - maxLen);
    }
  }

  let out = winStart > 0 ? '…' : '';
  let cursor = winStart;
  for (const [s, e] of merged) {
    if (e <= winStart) continue;
    if (s >= winEnd) break;
    const cs = Math.max(s, winStart);
    const ce = Math.min(e, winEnd);
    if (cs > cursor) out += cleaned.slice(cursor, cs);
    out += `${HL_START}${cleaned.slice(cs, ce)}${HL_END}`;
    cursor = ce;
  }
  if (cursor < winEnd) out += cleaned.slice(cursor, winEnd);
  if (winEnd < cleaned.length) out += '…';
  return out;
}

function getTzParts(epochMs: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour,
    minute: map.minute,
    second: map.second,
  };
}

function ianaLocalMidnightMs(year: number, month: number, day: number, timeZone: string): number {
  const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const p1 = getTzParts(utcGuess, timeZone);
  const localAsUtc1 = Date.UTC(p1.year, p1.month - 1, p1.day, p1.hour, p1.minute, p1.second, 0);
  const offset1 = localAsUtc1 - utcGuess;
  let candidate = utcGuess - offset1;
  const p2 = getTzParts(candidate, timeZone);
  const localAsUtc2 = Date.UTC(p2.year, p2.month - 1, p2.day, p2.hour, p2.minute, p2.second, 0);
  const offset2 = localAsUtc2 - candidate;
  if (offset2 !== offset1) {
    candidate = utcGuess - offset2;
  }
  return candidate;
}

function getLocalDayBoundsMs(
  tzParam?: string,
  tzOffsetParam?: string,
  nowMs = Date.now()
): { startMs: number; endMs: number } {
  const tz = typeof tzParam === 'string' ? tzParam.trim() : '';
  if (tz) {
    try {
      const today = getTzParts(nowMs, tz);
      const startMs = ianaLocalMidnightMs(today.year, today.month, today.day, tz);
      const tomorrowUtc = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
      const endMs = ianaLocalMidnightMs(
        tomorrowUtc.getUTCFullYear(),
        tomorrowUtc.getUTCMonth() + 1,
        tomorrowUtc.getUTCDate(),
        tz
      );
      return { startMs, endMs };
    } catch {
      throw Object.assign(new Error('invalid timezone'), { status: 400 });
    }
  }

  let offsetMin = 0;
  if (typeof tzOffsetParam === 'string' && tzOffsetParam.trim() !== '') {
    const parsed = Number(tzOffsetParam);
    if (!Number.isFinite(parsed) || parsed < -840 || parsed > 840) {
      throw Object.assign(new Error('invalid tzOffset'), { status: 400 });
    }
    offsetMin = Math.round(parsed);
  }
  // getTimezoneOffset() convention: UTC - local (e.g. IST +05:30 => -330)
  const localNow = nowMs - offsetMin * 60_000;
  const localMidnightUtc = Math.floor(localNow / 86_400_000) * 86_400_000;
  const startMs = localMidnightUtc + offsetMin * 60_000;
  return { startMs, endMs: startMs + 86_400_000 };
}

async function jfetch<T = Record<string, unknown>>(
  url: string,
  opts: RequestInit & { fetchImpl?: typeof fetch; noRedirect?: boolean } = {}
): Promise<T> {
  const { fetchImpl = globalThis.fetch, noRedirect = false, ...rest } = opts;
  const res = await fetchImpl(url, {
    ...rest,
    ...(noRedirect ? { redirect: 'manual' as const } : {}),
    signal: AbortSignal.timeout(15_000),
  });
  if (noRedirect && res.status >= 300 && res.status < 400) {
    throw Object.assign(new Error('redirects are not allowed for Mastodon requests'), {
      status: 400,
    });
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err: HttpError = new Error(
      String(body.message || body.error || `HTTP ${res.status}`)
    );
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body as T;
}

export function createApp(options: CreateAppOptions = {}) {
  const isProd = (options.nodeEnv ?? process.env.NODE_ENV) === 'production';
  const jwtSecret = resolveJwtSecret(options.jwtSecret, isProd);
  const encKey = resolveEncKey(options.encKeyHex, isProd);
  const dnsLookup: DnsLookupAllFn =
    options.dnsLookup ?? ((h, opts) => dns.promises.lookup(h, opts));
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const rawPublicUrl =
    options.publicUrl ??
    process.env.PUBLIC_URL ??
    (process.env.APP_URL?.startsWith('https://') ? process.env.APP_URL : '');
  const publicUrl = String(rawPublicUrl || '').replace(/\/+$/, '');
  const geminiApiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '';
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? './inboxy.db';
  const corsOriginsRaw = options.corsOrigins ?? process.env.CORS_ORIGINS ?? '';

  const enc = (plain: string): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64');
  };

  const dec = (cipherB64: string): string => {
    const buf = Buffer.from(cipherB64, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
  };

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      pass_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS accounts(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      handle TEXT NOT NULL,
      secret_enc TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'ok',
      dm_status TEXT NOT NULL DEFAULT 'ok',
      last_sync INTEGER,
      created_at INTEGER NOT NULL,
      UNIQUE(user_id, platform, handle)
    );
    CREATE TABLE IF NOT EXISTS items(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('post','message','notification')),
      ext_id TEXT NOT NULL,
      conv_id TEXT,
      author TEXT,
      author_avatar TEXT,
      text TEXT,
      url TEXT,
      media_json TEXT,
      ts INTEGER NOT NULL,
      edited_at INTEGER,
      outgoing INTEGER NOT NULL DEFAULT 0,
      read INTEGER NOT NULL DEFAULT 0,
      UNIQUE(account_id, kind, ext_id)
    );
    CREATE INDEX IF NOT EXISTS idx_items_feed ON items(user_id, kind, ts DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_items_conv ON items(account_id, conv_id, ts);
  `);

  const acctCols = db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>;
  if (!acctCols.some((c) => c.name === 'dm_status')) {
    db.exec("ALTER TABLE accounts ADD COLUMN dm_status TEXT NOT NULL DEFAULT 'ok';");
  }
  const itemCols = db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>;
  if (!itemCols.some((c) => c.name === 'edited_at')) {
    db.exec('ALTER TABLE items ADD COLUMN edited_at INTEGER;');
  }
  if (!itemCols.some((c) => c.name === 'media_json')) {
    db.exec('ALTER TABLE items ADD COLUMN media_json TEXT;');
  }

  let ftsAvailable = false;
  try {
    const hadFts = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='items_fts'").get()
    );
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
        text,
        author,
        content='items',
        content_rowid='id'
      );
      CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
        INSERT INTO items_fts(rowid, text, author)
        VALUES (new.id, COALESCE(new.text, ''), COALESCE(new.author, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
        INSERT INTO items_fts(items_fts, rowid, text, author)
        VALUES ('delete', old.id, COALESCE(old.text, ''), COALESCE(old.author, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE ON items BEGIN
        INSERT INTO items_fts(items_fts, rowid, text, author)
        VALUES ('delete', old.id, COALESCE(old.text, ''), COALESCE(old.author, ''));
        INSERT INTO items_fts(rowid, text, author)
        VALUES (new.id, COALESCE(new.text, ''), COALESCE(new.author, ''));
      END;
    `);
    if (!hadFts) {
      db.exec("INSERT INTO items_fts(items_fts) VALUES('rebuild');");
    }
    ftsAvailable = true;
  } catch {
    ftsAvailable = false;
  }

  // ---------- Realtime SSE ----------
  const clients = new Map<number, Set<Response>>();
  const emit = (uid: number, ev: string, data: unknown) => {
    const set = clients.get(uid);
    if (!set) return;
    const payload = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of set) {
      res.write(payload);
    }
  };

  const insStmt = db.prepare(`
    INSERT OR IGNORE INTO items(user_id, account_id, platform, kind, ext_id, conv_id, author, author_avatar, text, url, media_json, ts, edited_at, outgoing, read)
    VALUES(@user_id, @account_id, @platform, @kind, @ext_id, @conv_id, @author, @author_avatar, @text, @url, @media_json, @ts, @edited_at, @outgoing, @read)
  `);

  function addItem(
    a: Pick<AccountRow, 'id' | 'user_id' | 'platform'>,
    it: {
      kind: 'post' | 'message' | 'notification';
      ext_id: string;
      conv_id?: string | null;
      author?: string | null;
      author_avatar?: string | null;
      text?: string | null;
      url?: string | null;
      media?: MediaAttachment[];
      ts: number;
      edited_at?: number | null;
      outgoing?: number;
      read?: number;
    },
    opts?: { silent?: boolean }
  ): number {
    const safeMedia = Array.isArray(it.media)
      ? it.media.filter((m) => Boolean(safeHttpsUrl(m.url)))
      : [];
    const row = {
      conv_id: it.conv_id ?? null,
      author: it.author ?? null,
      author_avatar: safePublicUrl(it.author_avatar),
      text: it.text ?? '',
      url: safePublicUrl(it.url),
      media_json: safeMedia.length > 0 ? JSON.stringify(safeMedia) : null,
      outgoing: it.outgoing ?? 0,
      read: it.read ?? 0,
      ts: it.ts,
      edited_at: it.edited_at ?? null,
      ext_id: it.ext_id,
      kind: it.kind,
      user_id: a.user_id,
      account_id: a.id,
      platform: a.platform,
    };
    const result = insStmt.run(row);
    const changes = Number(result.changes);
    if (changes > 0 && !opts?.silent) {
      emit(a.user_id, 'item', {
        platform: a.platform,
        kind: row.kind,
        conv_id: row.conv_id,
      });
    }
    return changes;
  }

  // ---------- Real Connectors ----------
  interface ConnectorDef {
    capabilities: string[];
    connect: (body: Record<string, unknown>) => Promise<{
      handle: string;
      secret: Record<string, unknown>;
      meta?: Record<string, unknown>;
    }>;
    register?: (a: AccountRow) => Promise<void>;
    unregister?: (a: AccountRow) => Promise<void>;
    sync: (a: AccountRow) => Promise<void>;
    send?: (a: AccountRow, convId: string, text: string) => Promise<{ ext_id: string; ts: number }>;
  }

  async function bskyCall(
    a: AccountRow,
    nsid: string,
    opts: {
      params?: Record<string, string>;
      method?: string;
      body?: Record<string, unknown>;
      headers?: Record<string, string>;
    } = {}
  ): Promise<Record<string, unknown>> {
    const sec = JSON.parse(dec(a.secret_enc)) as {
      did: string;
      accessJwt: string;
      refreshJwt: string;
    };
    const { params, method = 'GET', body, headers = {} } = opts;
    const go = (jwtTok: string) =>
      jfetch(BSKY_XRPC + nsid + (params ? '?' + new URLSearchParams(params).toString() : ''), {
        method,
        headers: {
          authorization: 'Bearer ' + jwtTok,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        fetchImpl,
      });

    try {
      return await go(sec.accessJwt);
    } catch (err) {
      const e = err as HttpError;
      if (!(e.status === 400 || e.status === 401) || !/expired/i.test(JSON.stringify(e.body))) {
        throw err;
      }
      const n = await jfetch<{ accessJwt: string; refreshJwt: string }>(
        BSKY_XRPC + 'com.atproto.server.refreshSession',
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + sec.refreshJwt },
          fetchImpl,
        }
      );
      const ns = { ...sec, accessJwt: n.accessJwt, refreshJwt: n.refreshJwt };
      const encoded = enc(JSON.stringify(ns));
      db.prepare('UPDATE accounts SET secret_enc=? WHERE id=?').run(encoded, a.id);
      a.secret_enc = encoded;
      return go(ns.accessJwt);
    }
  }

  const connectors: Record<RealPlatformId, ConnectorDef> = {
    bluesky: {
      capabilities: ['posts.read', 'notifications.read', 'messages.read', 'messages.send'],
      async connect(body) {
        const identifier = String(body.identifier || '').trim();
        const appPassword = String(body.appPassword || '').trim();
        if (!identifier || !appPassword) {
          throw Object.assign(new Error('identifier and appPassword required'), { status: 400 });
        }
        const s = await jfetch<{
          handle: string;
          did: string;
          accessJwt: string;
          refreshJwt: string;
        }>(BSKY_XRPC + 'com.atproto.server.createSession', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ identifier, password: appPassword }),
          fetchImpl,
        });
        return {
          handle: s.handle,
          secret: { did: s.did, accessJwt: s.accessJwt, refreshJwt: s.refreshJwt },
        };
      },
      async sync(a) {
        const tl = (await bskyCall(a, 'app.bsky.feed.getTimeline', {
          params: { limit: '30' },
        })) as {
          feed?: Array<{
            post: {
              uri: string;
              author: { handle: string; displayName?: string; avatar?: string };
              record?: { text?: string; createdAt?: string };
              embed?: Record<string, unknown>;
              indexedAt?: string;
            };
          }>;
        };
        for (const f of tl.feed || []) {
          const p = f.post;
          const rkey = p.uri.split('/').pop() || '';
          addItem(a, {
            kind: 'post',
            ext_id: p.uri,
            author: p.author.displayName || p.author.handle,
            author_avatar: p.author.avatar || null,
            text: p.record?.text || '',
            url: `https://bsky.app/profile/${encodeURIComponent(p.author.handle)}/post/${encodeURIComponent(rkey)}`,
            media: mapBlueskyEmbed(p.embed),
            ts: Date.parse(p.record?.createdAt || p.indexedAt || '') || Date.now(),
            read: 1,
          });
        }

        const nt = (await bskyCall(a, 'app.bsky.notification.listNotifications', {
          params: { limit: '30' },
        })) as {
          notifications?: Array<{
            uri: string;
            reason: string;
            author: { handle: string; displayName?: string; avatar?: string };
            record?: { text?: string };
            indexedAt?: string;
            isRead?: boolean;
          }>;
        };
        for (const n of nt.notifications || []) {
          addItem(a, {
            kind: 'notification',
            ext_id: `${n.uri}:${n.reason}`,
            author: n.author.displayName || n.author.handle,
            author_avatar: n.author.avatar || null,
            text: `${n.reason}${n.record?.text ? ': ' + n.record.text : ''}`,
            url: `https://bsky.app/profile/${encodeURIComponent(n.author.handle)}`,
            ts: Date.parse(n.indexedAt || '') || Date.now(),
            read: n.isRead ? 1 : 0,
          });
        }

        try {
          const cv = (await bskyCall(a, 'chat.bsky.convo.listConvos', {
            params: { limit: '15' },
            headers: BSKY_CHAT_HEADER,
          })) as {
            convos?: Array<{
              id: string;
              members: Array<{ did: string; handle: string; displayName?: string; avatar?: string }>;
            }>;
          };
          const me = (JSON.parse(dec(a.secret_enc)) as { did: string }).did;
          for (const c of cv.convos || []) {
            const other = c.members.find((m) => m.did !== me) || c.members[0];
            if (!other) continue;
            const ms = (await bskyCall(a, 'chat.bsky.convo.getMessages', {
              params: { convoId: c.id, limit: '30' },
              headers: BSKY_CHAT_HEADER,
            })) as {
              messages?: Array<{
                id: string;
                text?: string;
                sentAt?: string;
                sender?: { did?: string };
              }>;
            };
            for (const m of ms.messages || []) {
              if (m.text !== undefined) {
                const outgoing = m.sender?.did === me ? 1 : 0;
                addItem(a, {
                  kind: 'message',
                  ext_id: m.id,
                  conv_id: c.id,
                  author: other.displayName || other.handle,
                  author_avatar: other.avatar || null,
                  text: m.text,
                  url: 'https://bsky.app/messages',
                  ts: Date.parse(m.sentAt || '') || Date.now(),
                  outgoing,
                  read: outgoing,
                });
              }
            }
          }
          if (a.dm_status !== 'ok') {
            db.prepare("UPDATE accounts SET dm_status='ok' WHERE id=?").run(a.id);
            a.dm_status = 'ok';
          }
        } catch (err) {
          const e = err as HttpError;
          const errText = `${e?.message || ''} ${e?.body ? JSON.stringify(e.body) : ''}`;
          const isPermissionErr =
            e?.status === 400 ||
            e?.status === 401 ||
            e?.status === 403 ||
            /permission/i.test(errText);
          if (isPermissionErr) {
            db.prepare("UPDATE accounts SET dm_status='no_permission' WHERE id=?").run(a.id);
            a.dm_status = 'no_permission';
          } else {
            throw err;
          }
        }
      },
      async send(a, convId, text) {
        const r = (await bskyCall(a, 'chat.bsky.convo.sendMessage', {
          method: 'POST',
          headers: BSKY_CHAT_HEADER,
          body: { convoId: convId, message: { text } },
        })) as { id: string; sentAt?: string };
        return { ext_id: r.id, ts: Date.parse(r.sentAt || '') || Date.now() };
      },
    },

    mastodon: {
      capabilities: ['posts.read', 'notifications.read'],
      async connect(body) {
        const instance = String(body.instance || '').trim();
        const token = String(body.token || '').trim();
        if (!instance || !token) {
          throw Object.assign(new Error('instance and token required'), { status: 400 });
        }
        const host = instance
          .replace(/^https?:\/\//i, '')
          .replace(/\/.*$/, '')
          .trim()
          .toLowerCase();
        await assertSafePublicHost(host, dnsLookup);
        const me = await jfetch<{ acct: string }>(
          `https://${host}/api/v1/accounts/verify_credentials`,
          {
            headers: { authorization: 'Bearer ' + token },
            fetchImpl,
            noRedirect: true,
          }
        );
        return { handle: `${me.acct}@${host}`, secret: { host, token } };
      },
      async sync(a) {
        const { host, token } = JSON.parse(dec(a.secret_enc)) as { host: string; token: string };
        await assertSafePublicHost(host, dnsLookup);
        const headers = { authorization: 'Bearer ' + token };
        const tl = await jfetch<
          Array<{
            id: string;
            created_at: string;
            content?: string;
            url?: string;
            account: { display_name?: string; acct: string; avatar?: string };
            media_attachments?: Array<{
              type?: string;
              url?: string;
              preview_url?: string;
              description?: string;
              meta?: {
                original?: { width?: number; height?: number };
                small?: { width?: number; height?: number };
              };
            }>;
            card?: {
              url?: string;
              title?: string;
              description?: string;
              image?: string;
            } | null;
            reblog?: {
              content?: string;
              url?: string;
              account: { display_name?: string; acct: string; avatar?: string };
              media_attachments?: Array<{
                type?: string;
                url?: string;
                preview_url?: string;
                description?: string;
                meta?: {
                  original?: { width?: number; height?: number };
                  small?: { width?: number; height?: number };
                };
              }>;
              card?: {
                url?: string;
                title?: string;
                description?: string;
                image?: string;
              } | null;
            };
          }>
        >(`https://${host}/api/v1/timelines/home?limit=30`, {
          headers,
          fetchImpl,
          noRedirect: true,
        });

        for (const s of tl || []) {
          const st = s.reblog || s;
          addItem(a, {
            kind: 'post',
            ext_id: s.id,
            author: st.account.display_name || st.account.acct,
            author_avatar: st.account.avatar || null,
            text: stripHtml(st.content || ''),
            url: st.url || null,
            media: mapMastodonMedia(st),
            ts: Date.parse(s.created_at) || Date.now(),
            read: 1,
          });
        }

        const nt = await jfetch<
          Array<{
            id: string;
            type: string;
            created_at: string;
            account: { display_name?: string; acct: string; avatar?: string };
            status?: { content?: string; url?: string };
          }>
        >(`https://${host}/api/v1/notifications?limit=30`, {
          headers,
          fetchImpl,
          noRedirect: true,
        });

        for (const n of nt || []) {
          addItem(a, {
            kind: 'notification',
            ext_id: n.id,
            author: n.account.display_name || n.account.acct,
            author_avatar: n.account.avatar || null,
            text: `${n.type}${n.status ? ': ' + stripHtml(n.status.content || '') : ''}`,
            url: n.status?.url || `https://${host}/notifications`,
            ts: Date.parse(n.created_at) || Date.now(),
            read: 0,
          });
        }
      },
    },

    telegram: {
      capabilities: ['messages.read', 'messages.send', 'webhooks'],
      async connect(body) {
        const botToken = String(body.botToken || '').trim();
        if (!botToken) {
          throw Object.assign(new Error('botToken required'), { status: 400 });
        }
        if (!publicUrl.startsWith('https://')) {
          throw Object.assign(new Error('PUBLIC_URL must be https for Telegram webhooks'), {
            status: 400,
          });
        }
        const resp = await jfetch<{ result: { username: string } }>(
          `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getMe`,
          { fetchImpl }
        );
        return {
          handle: '@' + resp.result.username,
          secret: { botToken },
          meta: { webhookSecret: crypto.randomBytes(24).toString('hex') },
        };
      },
      async register(a) {
        const { botToken } = JSON.parse(dec(a.secret_enc)) as { botToken: string };
        const m = JSON.parse(a.meta) as { webhookSecret: string };
        await jfetch(
          `https://api.telegram.org/bot${encodeURIComponent(botToken)}/setWebhook`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              url: `${publicUrl}/webhooks/telegram/${a.id}`,
              secret_token: m.webhookSecret,
              allowed_updates: ['message', 'edited_message', 'channel_post'],
            }),
            fetchImpl,
          }
        );
      },
      async unregister(a) {
        try {
          const { botToken } = JSON.parse(dec(a.secret_enc)) as { botToken: string };
          await jfetch(
            `https://api.telegram.org/bot${encodeURIComponent(botToken)}/deleteWebhook`,
            { fetchImpl }
          ).catch(() => {});
        } catch {
          // ignore if decryption fails during cleanup
        }
      },
      async sync() {
        // push-only via webhook
      },
      async send(a, chatId, text) {
        const { botToken } = JSON.parse(dec(a.secret_enc)) as { botToken: string };
        const r = await jfetch<{ result: { message_id: number; date: number } }>(
          `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text }),
            fetchImpl,
          }
        );
        return {
          ext_id: 'out-' + r.result.message_id,
          ts: r.result.date * 1000,
        };
      },
    },
  };

  async function syncAccount(a: AccountRow) {
    const c = connectors[a.platform];
    if (!c) return;
    try {
      await c.sync(a);
      db.prepare("UPDATE accounts SET last_sync=?, status='ok', meta=json_remove(meta,'$.last_error') WHERE id=?").run(
        Date.now(),
        a.id
      );
    } catch (err) {
      const e = err as HttpError;
      const st = e.status === 401 ? 'needs_reauth' : 'error';
      db.prepare("UPDATE accounts SET status=?, meta=json_set(meta,'$.last_error',?) WHERE id=?").run(
        st,
        sanitizeErrorMessage(String(e.message || 'Sync error')).slice(0, 200),
        a.id
      );
    }
  }

  let syncTimer: NodeJS.Timeout | null = null;
  if (options.startBackgroundSync !== false) {
    let syncing = false;
    syncTimer = setInterval(async () => {
      if (syncing) return;
      syncing = true;
      try {
        const list = db
          .prepare(
            "SELECT * FROM accounts WHERE status!='needs_reauth' AND platform IN ('bluesky','mastodon')"
          )
          .all() as unknown as AccountRow[];
        for (const a of list) {
          await syncAccount(a);
        }
      } finally {
        syncing = false;
      }
    }, 60_000);
    syncTimer.unref?.();
  }

  // ---------- Express App ----------
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
          'img-src': ["'self'", 'data:', 'https:'],
          'media-src': ["'self'", 'https:'],
          'connect-src': ["'self'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
        },
      },
      xFrameOptions: false,
    })
  );
  app.use(
    cors({
      origin: corsOriginsRaw ? corsOriginsRaw.split(',').map((s) => s.trim()) : false,
    })
  );
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', rateLimit({ windowMs: 15 * 60_000, limit: 600 }));
  const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 60 });

  const aiDraftLimit = rateLimit({
    windowMs: 60 * 60_000,
    limit: 20,
    keyGenerator: (req: AuthedRequest) => `uid:${req.uid ?? 'anon'}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI draft rate limit exceeded (max 20 per hour)' },
  });

  // Single-use 60-second SSE tickets for Bearer clients
  const sseTickets = new Map<string, { uid: number; expiresAt: number }>();
  const issueSseTicket = (uid: number): string => {
    const now = Date.now();
    if (sseTickets.size > 5000) {
      for (const [k, v] of sseTickets) {
        if (v.expiresAt <= now) sseTickets.delete(k);
      }
    }
    const ticket = crypto.randomBytes(24).toString('base64url');
    sseTickets.set(ticket, { uid, expiresAt: now + 60_000 });
    return ticket;
  };

  const wrap =
    (fn: (req: AuthedRequest, res: Response) => Promise<unknown> | unknown) =>
    (req: AuthedRequest, res: Response) =>
      Promise.resolve(fn(req, res)).catch((err: HttpError) => {
        const safeMsg = sanitizeErrorMessage(err.message || 'Server error');
        if (!err.status || err.status >= 500) {
          console.error(safeMsg);
        }
        res
          .status(err.status && err.status < 500 ? err.status : 502)
          .json({ error: safeMsg });
      });

  const signToken = (uid: number) => jwt.sign({ uid }, jwtSecret, { expiresIn: '30d' });

  const setSessionCookie = (res: Response, token: string) => {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_TTL_MS,
    });
  };

  const clearSessionCookie = (res: Response) => {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
    });
  };

  function getAllowedAppOrigins(req: Request): Set<string> {
    const allowed = new Set<string>();
    const host = req.get('host');
    if (host) {
      allowed.add(`${req.protocol}://${host}`);
    }
    if (publicUrl) {
      try {
        allowed.add(new URL(publicUrl).origin);
      } catch {
        // ignore invalid publicUrl
      }
    }
    if (process.env.APP_URL) {
      try {
        allowed.add(new URL(process.env.APP_URL).origin);
      } catch {
        // ignore invalid APP_URL
      }
    }
    return allowed;
  }

  function enforceCookieCsrf(req: Request, res: Response): boolean {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return true;
    }
    const originHeader = req.get('origin');
    if (originHeader) {
      try {
        const parsedOrigin = new URL(originHeader).origin;
        if (!getAllowedAppOrigins(req).has(parsedOrigin)) {
          res.status(403).json({ error: 'cross-origin request rejected' });
          return false;
        }
      } catch {
        res.status(403).json({ error: 'invalid origin header' });
        return false;
      }
    }
    const rawContentType = (req.get('content-type') || '').toLowerCase().split(';')[0].trim();
    const hasJsonContentType =
      rawContentType === 'application/json' || rawContentType.endsWith('+json');
    if (!req.is('application/json') && !hasJsonContentType) {
      res.status(415).json({ error: 'Content-Type application/json required' });
      return false;
    }
    return true;
  }

  function auth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookies(req.headers.cookie);
    const cookieTok = cookies[SESSION_COOKIE_NAME] || '';
    const token = bearer || cookieTok;
    const via: 'bearer' | 'cookie' | null = bearer ? 'bearer' : cookieTok ? 'cookie' : null;
    if (!token || !via) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    try {
      const decoded = jwt.verify(token, jwtSecret) as { uid: number };
      const exists = db.prepare('SELECT id FROM users WHERE id=?').get(decoded.uid) as
        | { id: number }
        | undefined;
      if (!exists) {
        return res.status(401).json({ error: 'unauthorized' });
      }
      if (via === 'cookie' && !enforceCookieCsrf(req, res)) {
        return;
      }
      req.uid = decoded.uid;
      req.authVia = via;
      next();
    } catch {
      return res.status(401).json({ error: 'unauthorized' });
    }
  }

  function mine(req: AuthedRequest): AccountRow {
    const rawId = req.params.id ?? req.body?.accountId;
    const acctId = Number(rawId);
    if (!Number.isInteger(acctId) || acctId <= 0) {
      throw Object.assign(new Error('account not found'), { status: 404 });
    }
    const acct = db
      .prepare('SELECT * FROM accounts WHERE id=? AND user_id=?')
      .get(acctId, req.uid!) as unknown as AccountRow | undefined;
    if (!acct) {
      throw Object.assign(new Error('account not found'), { status: 404 });
    }
    return acct;
  }

  function pubAccount(a: AccountRow) {
    let lastError: string | null = null;
    try {
      lastError = (JSON.parse(a.meta || '{}') as { last_error?: string }).last_error || null;
    } catch {
      lastError = null;
    }
    return {
      id: a.id,
      platform: a.platform,
      handle: a.handle,
      status: a.status,
      dm_status: a.dm_status === 'no_permission' ? 'no_permission' : 'ok',
      last_sync: a.last_sync,
      last_error: lastError,
      capabilities: connectors[a.platform]?.capabilities || [],
    };
  }

  // Health & Platforms (reports only whether GEMINI_API_KEY is set, not whether it works)
  app.get('/health', (_req, res) =>
    res.json({ ok: true, aiKeySet: Boolean(geminiApiKey) })
  );
  app.get('/api/health', (_req, res) =>
    res.json({ ok: true, aiKeySet: Boolean(geminiApiKey) })
  );
  app.get('/api/platforms', (_req, res) =>
    res.json(
      Object.entries(connectors).map(([id, c]) => ({
        id,
        capabilities: c.capabilities,
      }))
    )
  );

  // Digital Asset Links for Android TWA fullscreen verification
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    const envPackage = (process.env.ANDROID_PACKAGE_NAME || '').trim();
    const envFingerprints = (process.env.ANDROID_SHA256_FINGERPRINTS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (envPackage && envFingerprints.length > 0) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.json([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: envPackage,
            sha256_cert_fingerprints: envFingerprints,
          },
        },
      ]);
    }
    const candidates = [
      path.resolve(process.cwd(), 'public', '.well-known', 'assetlinks.json'),
      path.resolve(process.cwd(), 'dist', '.well-known', 'assetlinks.json'),
    ];
    for (const file of candidates) {
      if (fs.existsSync(file)) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.sendFile(file);
      }
    }
    return res.status(404).json({ error: 'assetlinks.json not found' });
  });

  // Public version manifest (no-store so update checks always see latest release)
  app.get('/version.json', (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'public', 'version.json'),
      path.resolve(process.cwd(), 'dist', 'version.json'),
    ];
    for (const file of candidates) {
      if (fs.existsSync(file)) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(file);
      }
    }
    return res.status(404).json({ error: 'version.json not found' });
  });

  // Android APK download (HTTPS enforced in production, strict APK MIME type)
  app.get(/^\/(?:downloads\/)?([^/]+\.apk)$/i, (req, res) => {
    const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
    if (isProd && !isHttps) {
      return res.status(403).json({ error: 'HTTPS required for APK download' });
    }
    const filename = path.basename(req.params[0] || 'inboxy.apk');
    const candidates = [
      path.resolve(process.cwd(), 'public', 'downloads', filename),
      path.resolve(process.cwd(), 'public', filename),
      path.resolve(process.cwd(), 'dist', 'downloads', filename),
      path.resolve(process.cwd(), 'dist', filename),
    ];
    for (const file of candidates) {
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.sendFile(file);
      }
    }
    return res.status(404).json({ error: 'APK file not found on server' });
  });

  // Auth
  app.post(
    '/api/auth/register',
    authLimit,
    wrap(async (req, res) => {
      if (!req.is('application/json')) {
        return res.status(415).json({ error: 'Content-Type application/json required' });
      }
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      if (!/^\S+@\S+\.\S+$/.test(email) || password.length < 8) {
        return res.status(400).json({ error: 'valid email and 8+ char password required' });
      }
      try {
        const passHash = await bcrypt.hash(password, 11);
        const r = db
          .prepare('INSERT INTO users(email, pass_hash, created_at) VALUES(?, ?, ?)')
          .run(email, passHash, Date.now());
        const uid = Number(r.lastInsertRowid);
        const token = signToken(uid);
        setSessionCookie(res, token);
        return res.json({ token, email });
      } catch {
        return res.status(409).json({ error: 'email already registered' });
      }
    })
  );

  app.post(
    '/api/auth/login',
    authLimit,
    wrap(async (req, res) => {
      if (!req.is('application/json')) {
        return res.status(415).json({ error: 'Content-Type application/json required' });
      }
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const u = db.prepare('SELECT * FROM users WHERE email=?').get(email) as
        | UserRow
        | undefined;
      if (!u || !(await bcrypt.compare(password, u.pass_hash))) {
        return res.status(401).json({ error: 'wrong email or password' });
      }
      const token = signToken(u.id);
      setSessionCookie(res, token);
      return res.json({ token, email: u.email });
    })
  );

  app.post('/api/auth/logout', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[SESSION_COOKIE_NAME] && !enforceCookieCsrf(req, res)) {
      return;
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  });

  const handleMe = (req: AuthedRequest, res: Response) => {
    const u = db
      .prepare('SELECT id, email, created_at FROM users WHERE id=?')
      .get(req.uid!) as { id: number; email: string; created_at: number } | undefined;
    if (!u) return res.status(404).json({ error: 'not found' });
    return res.json(u);
  };

  app.get('/api/auth/me', auth, handleMe);
  app.get('/api/me', auth, handleMe);

  // Accounts
  app.get('/api/accounts', auth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT * FROM accounts WHERE user_id=? ORDER BY created_at DESC')
      .all(req.uid!) as unknown as AccountRow[];
    res.json(rows.map(pubAccount));
  });

  app.post(
    '/api/accounts/:platform',
    auth,
    wrap(async (req, res) => {
      const platform = req.params.platform as RealPlatformId;
      const c = connectors[platform];
      if (!c) {
        return res.status(404).json({ error: 'unsupported platform' });
      }
      const r = await c.connect((req.body || {}) as Record<string, unknown>);
      const info = db
        .prepare(
          `INSERT INTO accounts(user_id, platform, handle, secret_enc, meta, created_at)
           VALUES(?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, platform, handle)
           DO UPDATE SET secret_enc=excluded.secret_enc, meta=excluded.meta, status='ok', dm_status='ok'
           RETURNING id`
        )
        .get(
          req.uid!,
          platform,
          r.handle,
          enc(JSON.stringify(r.secret)),
          JSON.stringify(r.meta || {}),
          Date.now()
        ) as { id: number };
      const acct = db
        .prepare('SELECT * FROM accounts WHERE id=?')
        .get(info.id) as unknown as AccountRow;
      if (c.register) {
        await c.register(acct);
      }
      // Initial sync
      await syncAccount(acct);
      const updated = db
        .prepare('SELECT * FROM accounts WHERE id=?')
        .get(info.id) as unknown as AccountRow;
      return res.status(201).json(pubAccount(updated));
    })
  );

  app.delete(
    '/api/accounts/:id',
    auth,
    wrap(async (req, res) => {
      const a = mine(req);
      await connectors[a.platform]?.unregister?.(a);
      db.prepare('DELETE FROM accounts WHERE id=?').run(a.id);
      return res.json({ ok: true });
    })
  );

  app.post(
    '/api/sync',
    auth,
    wrap(async (req, res) => {
      const rows = db
        .prepare('SELECT * FROM accounts WHERE user_id=?')
        .all(req.uid!) as unknown as AccountRow[];
      for (const a of rows) {
        await syncAccount(a);
      }
      const refreshed = db
        .prepare('SELECT * FROM accounts WHERE user_id=? ORDER BY created_at DESC')
        .all(req.uid!) as unknown as AccountRow[];
      return res.json({ ok: true, accounts: refreshed.map(pubAccount) });
    })
  );

  // Feed & Notifications
  app.get('/api/feed', auth, (req: AuthedRequest, res) => {
    const kind = String(req.query.kind || 'post');
    const platform = typeof req.query.platform === 'string' && req.query.platform ? req.query.platform : null;
    const beforeRaw = typeof req.query.before === 'string' && req.query.before ? Number(req.query.before) : null;
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);

    if (kind !== 'post' && kind !== 'notification') {
      return res.status(400).json({ error: 'kind must be post or notification' });
    }

    const rows = db
      .prepare(
        `SELECT items.id, items.platform, items.account_id, accounts.handle AS account_handle,
                items.kind, items.ext_id, items.conv_id, items.author, items.author_avatar,
                items.text, items.url, items.media_json, items.ts, items.read
         FROM items
         JOIN accounts ON accounts.id = items.account_id
         WHERE items.user_id=@u AND items.kind=@kind
           AND (@platform IS NULL OR items.platform=@platform)
           AND (@before IS NULL OR items.ts < @before)
         ORDER BY items.ts DESC, items.id DESC
         LIMIT @limit`
      )
      .all({
        u: req.uid!,
        kind,
        platform,
        before: beforeRaw && Number.isFinite(beforeRaw) ? beforeRaw : null,
        limit,
      }) as Array<{ ts: number; media_json?: string | null } & Record<string, unknown>>;

    const mapped = rows.map(({ media_json, ...rest }) => ({
      ...rest,
      media: parseMediaJson(media_json),
    }));
    const next = rows.length === limit ? rows[rows.length - 1].ts : null;
    return res.json({ items: mapped, next });
  });

  // Search (SQLite FTS5 when available, safe escaped LIKE fallback, strictly scoped to req.uid)
  app.get('/api/search', auth, (req: AuthedRequest, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQ.length < 2 || rawQ.length > 100) {
      return res.status(400).json({ error: 'Search query must be between 2 and 100 characters' });
    }
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind.trim() : '';
    if (kindRaw && kindRaw !== 'post' && kindRaw !== 'message' && kindRaw !== 'notification') {
      return res.status(400).json({ error: 'kind must be post, message, or notification' });
    }
    const kind = kindRaw || null;
    const platform =
      typeof req.query.platform === 'string' && req.query.platform.trim()
        ? req.query.platform.trim()
        : null;
    const beforeRaw =
      typeof req.query.before === 'string' && req.query.before ? Number(req.query.before) : null;
    const before = beforeRaw && Number.isFinite(beforeRaw) ? beforeRaw : null;
    const limit = Math.min(Math.max(Math.floor(Number(req.query.limit) || 30), 1), 50);

    const likePattern = `%${escapeLikePattern(rawQ)}%`;
    const ftsQuery = ftsAvailable ? buildFtsMatchQuery(rawQ) : null;
    const needsLikeForSpecialChars = /[%_]/.test(rawQ);

    let rows: Array<
      {
        id: number;
        platform: RealPlatformId;
        account_id: number;
        account_handle: string;
        kind: 'post' | 'message' | 'notification';
        ext_id: string;
        conv_id: string | null;
        author: string | null;
        author_avatar: string | null;
        text: string;
        url: string | null;
        media_json: string | null;
        ts: number;
        read: number;
      }
    > = [];

    const selectCols = `
      items.id, items.platform, items.account_id, accounts.handle AS account_handle,
      items.kind, items.ext_id, items.conv_id, items.author, items.author_avatar,
      items.text, items.url, items.media_json, items.ts, items.read
    `;
    const commonFilters = `
      items.user_id = @u
      AND (@kind IS NULL OR items.kind = @kind)
      AND (@platform IS NULL OR items.platform = @platform)
      AND (@before IS NULL OR items.ts < @before)
    `;

    if (ftsAvailable && ftsQuery) {
      const extraLike = needsLikeForSpecialChars
        ? "AND (items.text LIKE @like ESCAPE '\\' OR COALESCE(items.author, '') LIKE @like ESCAPE '\\')"
        : '';
      rows = db
        .prepare(
          `SELECT ${selectCols}
           FROM items_fts
           JOIN items ON items.id = items_fts.rowid
           JOIN accounts ON accounts.id = items.account_id
           WHERE items_fts MATCH @fts
             AND ${commonFilters}
             ${extraLike}
           ORDER BY items.ts DESC, items.id DESC
           LIMIT @limit`
        )
        .all({
          fts: ftsQuery,
          u: req.uid!,
          kind,
          platform,
          before,
          limit,
          ...(needsLikeForSpecialChars ? { like: likePattern } : {}),
        }) as unknown as typeof rows;
    } else {
      rows = db
        .prepare(
          `SELECT ${selectCols}
           FROM items
           JOIN accounts ON accounts.id = items.account_id
           WHERE ${commonFilters}
             AND (items.text LIKE @like ESCAPE '\\' OR COALESCE(items.author, '') LIKE @like ESCAPE '\\')
           ORDER BY items.ts DESC, items.id DESC
           LIMIT @limit`
        )
        .all({
          u: req.uid!,
          kind,
          platform,
          before,
          like: likePattern,
          limit,
        }) as unknown as typeof rows;
    }

    const mapped = rows.map(({ media_json, ...rest }) => ({
      ...rest,
      snippet: buildHighlightedSnippet(rest.text, rawQ),
      author_snippet: rest.author ? buildHighlightedSnippet(rest.author, rawQ, 80) : null,
      media: parseMediaJson(media_json),
    }));
    const next = rows.length === limit ? rows[rows.length - 1].ts : null;
    return res.json({ items: mapped, next });
  });

  // Real SQLite Summary Counts
  app.get('/api/summary', auth, (req: AuthedRequest, res) => {
    let bounds: { startMs: number; endMs: number };
    try {
      bounds = getLocalDayBoundsMs(
        typeof req.query.tz === 'string' ? req.query.tz : undefined,
        typeof req.query.tzOffset === 'string' ? req.query.tzOffset : undefined
      );
    } catch (err) {
      const e = err as HttpError;
      return res.status(e.status || 400).json({ error: e.message || 'invalid timezone' });
    }

    const uid = req.uid!;
    const accts = db
      .prepare('SELECT id, platform, handle, status, dm_status, last_sync FROM accounts WHERE user_id=? ORDER BY created_at DESC')
      .all(uid) as Array<{
      id: number;
      platform: RealPlatformId;
      handle: string;
      status: string;
      dm_status: string;
      last_sync: number | null;
    }>;

    const perAcctRows = db
      .prepare(
        'SELECT account_id, kind, COUNT(*) AS cnt FROM items WHERE user_id=? GROUP BY account_id, kind'
      )
      .all(uid) as Array<{ account_id: number; kind: 'post' | 'message' | 'notification'; cnt: number }>;

    const countsMap = new Map<
      number,
      { posts: number; messages: number; notifications: number }
    >();
    let totalPosts = 0;
    let totalMessages = 0;
    let totalNotifications = 0;
    for (const r of perAcctRows) {
      let c = countsMap.get(r.account_id);
      if (!c) {
        c = { posts: 0, messages: 0, notifications: 0 };
        countsMap.set(r.account_id, c);
      }
      const n = Number(r.cnt) || 0;
      if (r.kind === 'post') {
        c.posts += n;
        totalPosts += n;
      } else if (r.kind === 'message') {
        c.messages += n;
        totalMessages += n;
      } else if (r.kind === 'notification') {
        c.notifications += n;
        totalNotifications += n;
      }
    }

    const unreadMessagesRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM items WHERE user_id=? AND kind='message' AND outgoing=0 AND read=0"
      )
      .get(uid) as { cnt: number };
    const unreadNotifsRow = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM items WHERE user_id=? AND kind='notification' AND read=0"
      )
      .get(uid) as { cnt: number };
    const pendingRepliesRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM items i
         WHERE i.user_id=? AND i.kind='message' AND i.conv_id IS NOT NULL
           AND i.id = (
             SELECT y.id FROM items y
             WHERE y.account_id=i.account_id AND y.conv_id=i.conv_id AND y.kind='message'
             ORDER BY y.ts DESC, y.id DESC LIMIT 1
           )
           AND i.outgoing = 0`
      )
      .get(uid) as { cnt: number };
    const todayRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM items WHERE user_id=? AND ts >= ? AND ts < ?')
      .get(uid, bounds.startMs, bounds.endMs) as { cnt: number };

    return res.json({
      totalAccounts: accts.length,
      totalPosts,
      totalMessages,
      totalNotifications,
      unreadMessages: Number(unreadMessagesRow?.cnt || 0),
      unreadNotifications: Number(unreadNotifsRow?.cnt || 0),
      pendingReplies: Number(pendingRepliesRow?.cnt || 0),
      itemsSyncedToday: Number(todayRow?.cnt || 0),
      accounts: accts.map((a) => {
        const c = countsMap.get(a.id) || { posts: 0, messages: 0, notifications: 0 };
        return {
          id: a.id,
          platform: a.platform,
          handle: a.handle,
          status: a.status,
          dm_status: a.dm_status === 'no_permission' ? 'no_permission' : 'ok',
          last_sync: a.last_sync,
          posts: c.posts,
          messages: c.messages,
          notifications: c.notifications,
          total: c.posts + c.messages + c.notifications,
        };
      }),
    });
  });

  app.post('/api/notifications/read', auth, (req: AuthedRequest, res) => {
    const itemId = req.body?.id ? Number(req.body.id) : null;
    if (itemId && Number.isInteger(itemId)) {
      db.prepare("UPDATE items SET read=1 WHERE user_id=? AND id=? AND kind='notification'").run(
        req.uid!,
        itemId
      );
    } else {
      db.prepare("UPDATE items SET read=1 WHERE user_id=? AND kind='notification'").run(req.uid!);
    }
    res.json({ ok: true });
  });

  // Conversations & Messaging
  app.get('/api/conversations', auth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT i.account_id, i.platform, i.conv_id, i.author, i.author_avatar,
                i.text AS last_text, i.ts AS last_ts, a.handle AS account_handle,
                (SELECT COUNT(*) FROM items x
                 WHERE x.account_id=i.account_id AND x.conv_id=i.conv_id
                   AND x.kind='message' AND x.outgoing=0 AND x.read=0) AS unread
         FROM items i
         JOIN accounts a ON a.id = i.account_id
         WHERE i.user_id=? AND i.kind='message'
           AND i.id = (
             SELECT y.id FROM items y
             WHERE y.account_id=i.account_id AND y.conv_id=i.conv_id AND y.kind='message'
             ORDER BY y.ts DESC, y.id DESC LIMIT 1
           )
         ORDER BY i.ts DESC LIMIT 200`
      )
      .all(req.uid!) as Array<{ platform: RealPlatformId } & Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        ...r,
        can_reply: Boolean(connectors[r.platform]?.capabilities.includes('messages.send')),
      }))
    );
  });

  app.get('/api/conversations/:accountId/:convId', auth, (req: AuthedRequest, res) => {
    const accountId = Number(req.params.accountId);
    const convId = String(req.params.convId || '');
    const acct = db
      .prepare('SELECT id FROM accounts WHERE id=? AND user_id=?')
      .get(accountId, req.uid!) as { id: number } | undefined;
    if (!acct) return res.status(404).json({ error: 'not found' });
    db.prepare("UPDATE items SET read=1 WHERE account_id=? AND conv_id=? AND kind='message'").run(
      acct.id,
      convId
    );
    const msgs = db
      .prepare(
        "SELECT id, author, text, media_json, ts, edited_at, outgoing FROM items WHERE account_id=? AND conv_id=? AND kind='message' ORDER BY ts ASC, id ASC"
      )
      .all(acct.id, convId) as Array<{ media_json?: string | null } & Record<string, unknown>>;
    return res.json(
      msgs.map(({ media_json, ...rest }) => ({
        ...rest,
        media: parseMediaJson(media_json),
      }))
    );
  });

  app.post(
    '/api/messages/send',
    auth,
    wrap(async (req, res) => {
      const a = mine(req);
      const { convId, text, confirm } = (req.body || {}) as {
        convId?: string;
        text?: string;
        confirm?: boolean;
      };
      if (confirm !== true) {
        return res.status(400).json({ error: 'explicit user confirmation required' });
      }
      const sender = connectors[a.platform]?.send;
      if (!sender) {
        return res.status(422).json({
          error: `${a.platform} does not support replying from INBOXY`,
          open_original: true,
        });
      }
      const trimmed = typeof text === 'string' ? text.trim() : '';
      if (!convId || !trimmed || trimmed.length > 4000) {
        return res.status(400).json({ error: 'convId and text (max 4000) required' });
      }
      const r = await sender(a, convId, trimmed);
      addItem(a, {
        kind: 'message',
        ext_id: r.ext_id,
        conv_id: convId,
        author: 'You',
        text: trimmed,
        ts: r.ts,
        outgoing: 1,
        read: 1,
      });
      return res.json({ ok: true, ts: r.ts, ext_id: r.ext_id });
    })
  );

  // AI Draft (never sends; returns 501 when GEMINI_API_KEY is unset; capped at 20/hr per user)
  app.post(
    '/api/ai/draft',
    auth,
    aiDraftLimit,
    wrap(async (req, res) => {
      if (!geminiApiKey) {
        return res.status(501).json({ error: 'AI not configured (set GEMINI_API_KEY)' });
      }
      const a = mine(req);
      const convId = String(req.body?.convId || '');
      if (!convId) {
        return res.status(400).json({ error: 'convId required' });
      }
      const msgs = (
        db
          .prepare(
            "SELECT outgoing, text FROM items WHERE account_id=? AND conv_id=? AND kind='message' ORDER BY ts DESC, id DESC LIMIT 10"
          )
          .all(a.id, convId) as Array<{ outgoing: number; text: string }>
      ).reverse();
      const convo = msgs.map((m) => `${m.outgoing ? 'Me' : 'Them'}: ${m.text}`).join('\n');
      const prompt = convo
        ? `Write a short, polite reply to the last message. Same language as the customer. Reply text only.\n\n${convo}`
        : `Write a short, polite opening message to start a conversation on ${a.platform}. Reply text only.`;
      try {
        const ai = new GoogleGenAI({
          apiKey: geminiApiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: prompt,
        });
        return res.json({
          draft: (response.text || '').trim(),
          sent: false,
        });
      } catch (err) {
        const msg = sanitizeErrorMessage(err instanceof Error ? err.message : 'AI draft failed');
        const status =
          /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
            ? 429
            : /401|403|API_KEY|PERMISSION_DENIED/i.test(msg)
              ? 502
              : 502;
        return res.status(status).json({
          error:
            status === 429
              ? 'AI quota reached — please try again shortly'
              : 'AI draft unavailable right now',
        });
      }
    })
  );

  // Single-use 60s ticket for SSE clients authenticating via Bearer
  app.post('/api/events/ticket', auth, (req: AuthedRequest, res) => {
    const ticket = issueSseTicket(req.uid!);
    return res.json({ ticket, expiresIn: 60 });
  });

  // SSE stream (cookie or single-use ticket only; query-string JWT rejected)
  const sseAuth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (typeof req.query.token === 'string' && req.query.token.length > 0) {
      return res.status(401).json({ error: 'query token is not permitted' });
    }
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    if (ticket) {
      const entry = sseTickets.get(ticket);
      sseTickets.delete(ticket); // single-use: always consume immediately
      if (!entry || Date.now() > entry.expiresAt) {
        return res.status(401).json({ error: 'invalid or expired ticket' });
      }
      const exists = db.prepare('SELECT id FROM users WHERE id=?').get(entry.uid) as
        | { id: number }
        | undefined;
      if (!exists) {
        return res.status(401).json({ error: 'unauthorized' });
      }
      req.uid = entry.uid;
      req.authVia = 'ticket';
      return next();
    }
    return auth(req, res, next);
  };

  app.get('/api/events', sseAuth, (req: AuthedRequest, res) => {
    res.set({
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    res.flushHeaders?.();
    const uid = req.uid!;
    if (!clients.has(uid)) clients.set(uid, new Set());
    clients.get(uid)!.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    const ping = setInterval(() => {
      res.write(': ping\n\n');
    }, 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.get(uid)?.delete(res);
    });
  });

  // Export & Account deletion
  app.get('/api/export', auth, (req: AuthedRequest, res) => {
    const accts = (
      db.prepare('SELECT * FROM accounts WHERE user_id=?').all(req.uid!) as unknown as AccountRow[]
    ).map(pubAccount);
    const items = db.prepare('SELECT * FROM items WHERE user_id=?').all(req.uid!);
    res.json({ exportedAt: new Date().toISOString(), accounts: accts, items });
  });

  app.delete(
    '/api/me',
    auth,
    wrap(async (req, res) => {
      const uid = req.uid!;
      const accts = db
        .prepare('SELECT * FROM accounts WHERE user_id=?')
        .all(uid) as unknown as AccountRow[];
      for (const a of accts) {
        await connectors[a.platform]?.unregister?.(a);
      }
      db.prepare('DELETE FROM users WHERE id=?').run(uid);
      const userClients = clients.get(uid);
      if (userClients) {
        for (const r of userClients) {
          r.end();
        }
        clients.delete(uid);
      }
      return res.json({ ok: true });
    })
  );

  // Telegram Webhook (public, verified by timing-safe secret header)
  app.post('/webhooks/telegram/:id', (req, res) => {
    const acctId = Number(req.params.id);
    if (!Number.isInteger(acctId) || acctId <= 0) {
      return res.sendStatus(403);
    }
    const a = db
      .prepare("SELECT * FROM accounts WHERE id=? AND platform='telegram'")
      .get(acctId) as unknown as AccountRow | undefined;
    const given = Buffer.from(req.get('x-telegram-bot-api-secret-token') || '');
    let wantSecret = 'x';
    let hasBusinessConnection = false;
    if (a) {
      try {
        const parsedMeta = JSON.parse(a.meta || '{}') as {
          webhookSecret?: string;
          hasBusinessConnection?: boolean;
          businessConnectionId?: string;
        };
        wantSecret = parsedMeta.webhookSecret || 'x';
        hasBusinessConnection = Boolean(
          parsedMeta.hasBusinessConnection || parsedMeta.businessConnectionId
        );
      } catch {
        wantSecret = 'x';
      }
    }
    const want = Buffer.from(wantSecret);
    if (!a || given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
      return res.sendStatus(403);
    }

    // Acknowledge immediately before processing so bad updates never make Telegram retry forever
    res.sendStatus(200);

    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') return;

      let m: TelegramMessagePayload | undefined;
      let isEdit = false;

      if (body.edited_message && typeof body.edited_message === 'object') {
        m = body.edited_message as TelegramMessagePayload;
        isEdit = true;
      } else if (body.message && typeof body.message === 'object') {
        m = body.message as TelegramMessagePayload;
      } else if (body.channel_post && typeof body.channel_post === 'object') {
        m = body.channel_post as TelegramMessagePayload;
      } else if (body.business_message && typeof body.business_message === 'object') {
        if (!hasBusinessConnection) return;
        m = body.business_message as TelegramMessagePayload;
      } else {
        // Unknown or unhandled Telegram update type: ignore safely
        return;
      }

      if (!m || m.chat?.id === undefined || m.chat?.id === null || m.message_id === undefined || m.message_id === null) {
        return;
      }

      const text = extractTelegramText(m);
      if (!text) return;

      const extId = `${m.chat.id}:${m.message_id}`;
      const convId = String(m.chat.id);
      const msgTs =
        typeof m.date === 'number' && Number.isFinite(m.date) ? m.date * 1000 : Date.now();
      const isStale = Date.now() - msgTs > 10 * 60_000;
      const authorName =
        m.chat.title ||
        m.sender_chat?.title ||
        [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ') ||
        [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') ||
        m.from?.username ||
        m.chat.username ||
        'Telegram user';

      if (isEdit) {
        const editTs =
          typeof m.edit_date === 'number' && Number.isFinite(m.edit_date)
            ? m.edit_date * 1000
            : Date.now();
        const upd = db
          .prepare(
            "UPDATE items SET text=?, edited_at=? WHERE account_id=? AND kind='message' AND ext_id=?"
          )
          .run(text, editTs, a.id, extId);
        if (Number(upd.changes) > 0) {
          if (!isStale) {
            emit(a.user_id, 'item', {
              platform: a.platform,
              kind: 'message',
              conv_id: convId,
            });
          }
        } else {
          addItem(
            a,
            {
              kind: 'message',
              ext_id: extId,
              conv_id: convId,
              author: authorName,
              text,
              ts: msgTs,
              edited_at: editTs,
              outgoing: 0,
              read: isStale ? 1 : 0,
            },
            { silent: isStale }
          );
        }
        return;
      }

      addItem(
        a,
        {
          kind: 'message',
          ext_id: extId,
          conv_id: convId,
          author: authorName,
          text,
          ts: msgTs,
          outgoing: 0,
          read: isStale ? 1 : 0,
        },
        { silent: isStale }
      );
    } catch {
      // Never throw or log message payloads/tokens from webhook processing
    }
  });

  // Expose internal helpers strictly for unit tests (e.g., cleaning up DB on close)
  return Object.assign(app, {
    close: () => {
      if (syncTimer) clearInterval(syncTimer);
      db.close();
    },
  });
}

async function startServer() {
  const app = createApp();
  const server = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: hmrDisabled ? false : true,
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { dotfiles: 'allow' }));
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/webhooks/') ||
        req.path.startsWith('/.well-known/') ||
        req.path === '/version.json' ||
        /\.apk$/i.test(req.path)
      ) {
        return res.status(404).json({ error: 'not found' });
      }
      return res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(DEFAULT_PORT, '0.0.0.0', () => {
    console.log(`INBOXY server listening on http://localhost:${DEFAULT_PORT}`);
  });
}

if (process.argv[1] && process.argv[1].endsWith('server.ts')) {
  startServer();
}
