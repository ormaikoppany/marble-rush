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

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/health')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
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
  console.log(`[@${room.user}] ${state}: ${message}`);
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

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const user = clean(new URL(req.url, 'http://x').searchParams.get('user'));
  if (!user) { ws.send(JSON.stringify({ event: 'status', data: { state: 'error', message: 'Add ?user=YOUR_TIKTOK_NAME to the link' } })); return ws.close(); }
  let room = rooms.get(user);
  if (!room) { room = { user, clients: new Set(), retry: 0, state: 'new', message: '' }; rooms.set(user, room); }
  clearTimeout(room.closeTimer);
  room.clients.add(ws);
  if (room.state === 'new' || (!room.tiktok && !room.retryTimer)) connectRoom(room);
  else ws.send(JSON.stringify({ event: 'status', data: { state: room.state, message: room.message } }));
  ws.on('message', () => {}); // keep-alive pings
  ws.on('close', () => {
    room.clients.delete(ws);
    if (!room.clients.size) room.closeTimer = setTimeout(() => {
      if (room.clients.size) return;
      clearTimeout(room.retryTimer);
      try { room.tiktok?.disconnect(); } catch (e) {}
      rooms.delete(user);
      console.log(`[@${user}] no game pages open, stopped.`);
    }, 120000);
  });
});

server.listen(PORT, () => console.log(`Marble Rush is running on port ${PORT}. Open /?user=YOUR_TIKTOK_NAME`));
