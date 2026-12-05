import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, 'data');
const dbFile = path.join(dataDir, 'giveaways.json');
const port = Number(process.env.PORT || 3000);
const token = process.env.BOT_TOKEN || '';
const adminId = process.env.ADMIN_TELEGRAM_ID || '';
const devMode = process.env.DEV_MODE === 'true';
const maxAgeSeconds = 60 * 60 * 24;
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

if (!devMode && (!token || !/^\d+$/.test(adminId))) {
  console.error('Set BOT_TOKEN and numeric ADMIN_TELEGRAM_ID in .env (see README.md).');
  process.exit(1);
}
if (devMode && !adminId) console.warn('DEV_MODE enabled; using local demo admin ID 100000001. Do not expose this server publicly.');

async function loadDb() {
  try { return JSON.parse(await fs.readFile(dbFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return { giveaways: [] }; }
}
let dbState = await loadDb();
let writeQueue = Promise.resolve();
function saveDb(db) {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = `${dbFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8');
    await fs.rename(tmp, dbFile);
  });
  return writeQueue;
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function verifyInitData(initData) {
  if (devMode && !initData) return { id: adminId || '100000001', first_name: 'Локальный админ', username: 'bor_admin' };
  if (!token || !initData || initData.length > 8192) throw Object.assign(new Error('Откройте приложение через Telegram'), { status: 401 });
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  const authDate = Number(params.get('auth_date'));
  if (!hash || !Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeSeconds || authDate > Date.now() / 1000 + 60) {
    throw Object.assign(new Error('Сессия Telegram устарела. Закройте приложение и откройте снова.'), { status: 401 });
  }
  const check = [...params.entries()].filter(([key]) => key !== 'hash').sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest();
  let actual;
  try { actual = Buffer.from(hash, 'hex'); } catch { actual = Buffer.alloc(0); }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw Object.assign(new Error('Не удалось проверить аккаунт Telegram'), { status: 401 });
  let user;
  try { user = JSON.parse(params.get('user') || 'null'); } catch { user = null; }
  if (!user || !/^\d+$/.test(String(user.id))) throw Object.assign(new Error('Telegram не передал данные пользователя'), { status: 401 });
  return user;
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw Object.assign(new Error('Слишком большой запрос'), { status: 413 });
  }
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error('Некорректный JSON'), { status: 400 }); }
}
function send(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(JSON.stringify(value));
}
function publicGiveaway(g, viewerId, isAdmin) {
  const joined = g.participants.some(p => p.id === String(viewerId));
  return { id: g.id, title: g.title, prize: g.prize, description: g.description, endsAt: g.endsAt, createdAt: g.createdAt, status: g.status,
    participantCount: g.participants.length, joined, isAdmin, winner: g.winner || null,
    participants: isAdmin ? g.participants.map(p => ({ id: p.id, name: p.name, username: p.username })) : undefined };
}
function isAdmin(user) { return String(user.id) === adminId || (devMode && !process.env.ADMIN_TELEGRAM_ID && String(user.id) === '100000001'); }

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, app: 'BOR' });
    if (url.pathname.startsWith('/api/')) {
      const initData = (req.headers.authorization || '').replace(/^tma\s+/i, '');
      const user = verifyInitData(initData);
      const admin = isAdmin(user);
      const db = dbState;
      if (req.method === 'GET' && url.pathname === '/api/me') return send(res, 200, { user: { id: String(user.id), name: [user.first_name, user.last_name].filter(Boolean).join(' '), username: user.username || '' }, isAdmin: admin });
      if (req.method === 'GET' && url.pathname === '/api/giveaways') {
        const items = db.giveaways.map(g => publicGiveaway(g, user.id, admin)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return send(res, 200, { giveaways: items });
      }
      if (req.method === 'POST' && url.pathname === '/api/giveaways') {
        if (!admin) return send(res, 403, { error: 'Создавать розыгрыши может только администратор.' });
        const body = await readJson(req);
        const title = String(body.title || '').trim().slice(0, 80);
        const prize = String(body.prize || '').trim().slice(0, 120);
        const description = String(body.description || '').trim().slice(0, 500);
        const endsAt = String(body.endsAt || '');
        const ends = Date.parse(endsAt);
        if (!title || !prize || !Number.isFinite(ends) || ends < Date.now() + 60_000 || ends > Date.now() + 366 * 86400_000) return send(res, 400, { error: 'Укажите название, приз и дату окончания (не раньше чем через минуту и не дальше года).' });
        const giveaway = { id: crypto.randomUUID(), title, prize, description, endsAt: new Date(ends).toISOString(), createdAt: new Date().toISOString(), status: 'open', participants: [], winner: null };
        db.giveaways.push(giveaway); await saveDb(db);
        return send(res, 201, { giveaway: publicGiveaway(giveaway, user.id, true) });
      }
      const match = url.pathname.match(/^\/api\/giveaways\/([\w-]+)\/(join|draw)$/);
      if (match) {
        const giveaway = db.giveaways.find(g => g.id === match[1]);
        if (!giveaway) return send(res, 404, { error: 'Розыгрыш не найден.' });
        if (match[2] === 'join' && req.method === 'POST') {
          if (giveaway.status !== 'open' || Date.parse(giveaway.endsAt) <= Date.now()) return send(res, 409, { error: 'Розыгрыш уже завершён.' });
          if (!giveaway.participants.some(p => p.id === String(user.id))) {
            const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Участник';
            giveaway.participants.push({ id: String(user.id), name: name.slice(0, 80), username: user.username || '' });
            await saveDb(db);
          }
          return send(res, 200, { giveaway: publicGiveaway(giveaway, user.id, admin) });
        }
        if (match[2] === 'draw' && req.method === 'POST') {
          if (!admin) return send(res, 403, { error: 'Только администратор может подвести итоги.' });
          if (giveaway.status !== 'open') return send(res, 409, { error: 'Итоги уже подведены.' });
          if (Date.parse(giveaway.endsAt) > Date.now()) return send(res, 409, { error: 'Сначала дождитесь даты окончания розыгрыша.' });
          if (!giveaway.participants.length) return send(res, 409, { error: 'Пока нет участников.' });
          giveaway.winner = giveaway.participants[crypto.randomInt(giveaway.participants.length)];
          giveaway.status = 'finished';
          giveaway.finishedAt = new Date().toISOString();
          await saveDb(db);
          return send(res, 200, { giveaway: publicGiveaway(giveaway, user.id, true) });
        }
      }
      return send(res, 404, { error: 'Маршрут не найден.' });
    }
    const requestPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.resolve(root, `.${requestPath}`);
    if (!file.startsWith(`${root}${path.sep}`)) return send(res, 403, { error: 'Forbidden' });
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch (error) {
    if (res.headersSent) return res.end();
    send(res, error.status || 500, { error: error.status ? error.message : 'Внутренняя ошибка сервера' });
    if (!error.status) console.error(error);
  }
});

server.listen(port, '0.0.0.0', () => console.log(`BOR listening on :${port}`));
