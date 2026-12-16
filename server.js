// Marble Rush – TikTok LIVE bridge + game server
// Runs locally (node server.js) or in the cloud (e.g. Render). Open:
//   https://YOUR-SERVER/?user=YOUR_TIKTOK_NAME
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { WebcastPushConnection } from 'tiktok-live-connector/legacy';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const PAGE = fs.readFileSync(path.join(DIR, 'index.html'));

const LOG = [];
const log = m => { const line = new Date().toISOString().slice(11, 19) + ' ' + m; console.log(line); LOG.push(line); if (LOG.length > 60) LOG.shift(); };
process.on('uncaughtException', e => log('uncaught: ' + (e?.stack || e)));
process.on('unhandledRejection', e => log('unhandled: ' + (e?.stack || e)));

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (u.pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    const r = [...rooms.values()].map(x => `@${x.user}: ${x.state} – ${x.message} (pages: ${x.clients.size})`);
    return res.end(['Marble Rush server OK', '', 'Rooms:', ...(r.length ? r : ['(none)']), '', 'Log:', ...LOG].join('\n'));
  }
  if (u.pathname === '/events') { // Server-Sent Events fallback (when WebSocket is blocked)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const client = { readyState: 1, send: m => res.write('data: ' + m + '\n\n') };
    const ka = setInterval(() => res.write(': ka\n\n'), 20000);
    const done = join(client, u.searchParams.get('user'));
    req.on('close', () => { clearInterval(ka); client.readyState = 3; done && done(); });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(PAGE);
});

// One TikTok connection per streamer, shared by every open game page of that streamer.
const rooms = new Map(); // username -> { clients:Set, tiktok, state, message, retryTimer, closeTimer, retry }
const clean = u => String(u || '').replace(/^@/, '').trim().toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 40);

function broadcast(room, event, data) {
  const msg = JSON.stringify({ event, data });
  for (const c of room.clients) if (c.readyState === 1) c.send(msg);
}
function setStatus(room, state, message) {
  room.state = state; room.message = message;
  log(`[@${room.user}] ${state}: ${message}`);
  broadcast(room, 'status', { state, message });
}
const who = d => ({ uniqueId: d.uniqueId, nickname: d.nickname || d.uniqueId, profilePictureUrl: d.profilePictureUrl });

function connectRoom(room) {
  clearTimeout(room.retryTimer);
  if (!room.clients.size) return;
  const tiktok = new WebcastPushConnection(room.user, { enableExtendedGiftInfo: true });
  room.tiktok = tiktok;
  setStatus(room, 'connecting', `Connecting to @${room.user}…`);
  tiktok.connect().then(state => {
    room.retry = 0;
    setStatus(room, 'connected', `Connected to @${room.user} LIVE`);
  }).catch(err => {
    room.retry++;
    const wait = Math.min(60, 10 * room.retry);
    const why = /offline|not live|UserOffline/i.test(String(err?.message || err)) ? 'not live yet' : String(err?.message || err).slice(0, 120);
    setStatus(room, 'waiting', `Waiting for @${room.user} to go LIVE (${why}). Retrying in ${wait}s`);
    room.retryTimer = setTimeout(() => connectRoom(room), wait * 1000);
  });
  tiktok.on('gift', d => {
    if (d.giftType === 1 && !d.repeatEnd) return; // combo still running – count when it ends
    const per = Number(d.diamondCount ?? d.extendedGiftInfo?.diamond_count ?? 1) || 1;
    const coins = per * (Number(d.repeatCount) || 1);
    broadcast(room, 'gift', { ...who(d), coins, giftName: d.giftName });
  });
  tiktok.on('like', d => broadcast(room, 'like', { ...who(d), likeCount: d.likeCount || 1 }));
  tiktok.on('chat', d => broadcast(room, 'chat', { ...who(d), comment: d.comment }));
  tiktok.on('follow', d => broadcast(room, 'follow', who(d)));
  tiktok.on('streamEnd', () => setStatus(room, 'waiting', 'The LIVE ended.'));
  tiktok.on('disconnected', () => {
    if (room.tiktok !== tiktok || !room.clients.size || room.state !== 'connected') return;
    setStatus(room, 'waiting', 'Disconnected, reconnecting in 10s…');
    room.retryTimer = setTimeout(() => connectRoom(room), 10000);
  });
}

function join(ws, rawUser) {
  const user = clean(rawUser);
  if (!user) { ws.send(JSON.stringify({ event: 'status', data: { state: 'error', message: 'Add ?user=YOUR_TIKTOK_NAME to the link' } })); return null; }
  let room = rooms.get(user);
  if (!room) { room = { user, clients: new Set(), retry: 0, state: 'new', message: '' }; rooms.set(user, room); }
  clearTimeout(room.closeTimer);
  room.clients.add(ws);
  if (room.state === 'new' || (!room.tiktok && !room.retryTimer)) connectRoom(room);
  else ws.send(JSON.stringify({ event: 'status', data: { state: room.state, message: room.message } }));
  return () => {
    room.clients.delete(ws);
    if (!room.clients.size) room.closeTimer = setTimeout(() => {
      if (room.clients.size) return;
      clearTimeout(room.retryTimer);
      try { room.tiktok?.disconnect(); } catch (e) {}
      rooms.delete(user);
      log(`[@${user}] no game pages open, stopped.`);
    }, 120000);
  };
}
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const done = join(ws, new URL(req.url, 'http://x').searchParams.get('user'));
  if (!done) return ws.close();
  ws.on('message', () => {}); // keep-alive pings
  ws.on('close', done);
  ws.on('error', e => log('ws error: ' + e.message));
});

server.listen(PORT, () => log(`Marble Rush is running on port ${PORT}. Open /?user=YOUR_TIKTOK_NAME`));
