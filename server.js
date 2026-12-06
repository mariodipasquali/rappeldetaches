'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const webpush = require('web-push');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD || '';

app.use(express.json());
app.use(cookieParser());

const sessions = new Set();

function isValidPassword(p) {
  if (!APP_PASSWORD) return false;
  const a = Buffer.from(String(p || ''));
  const b = Buffer.from(APP_PASSWORD);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

app.post('/api/login', (req, res) => {
  if (!isValidPassword(req.body && req.body.password)) {
    return res.status(401).json({ error: 'Mot de passe incorrect' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.add(token);
  res.cookie('session', token, { httpOnly: true, sameSite: 'lax', maxAge: 30 * 24 * 3600 * 1000 });
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const token = req.cookies && req.cookies.session;
  if (token) sessions.delete(token);
  res.clearCookie('session');
  res.json({ ok: true });
});

app.get('/api/auth', (req, res) => {
  const token = req.cookies && req.cookies.session;
  if (!APP_PASSWORD) return res.json({ required: false, authed: true });
  res.json({ required: true, authed: !!(token && sessions.has(token)) });
});

app.use((req, res, next) => {
  if (!APP_PASSWORD) return next();
  if (req.path.startsWith('/api/') && req.path !== '/api/login' && req.path !== '/api/auth') {
    const token = req.cookies && req.cookies.session;
    if (!token || !sessions.has(token)) {
      return res.status(401).json({ error: 'Non autorisé' });
    }
  }
  next();
});

const listSelect = db.prepare(`
  SELECT l.id, l.name, l.created_at AS createdAt,
         (SELECT COUNT(*) FROM tasks t WHERE t.list_id = l.id AND t.completed = 0) AS openTasks
  FROM lists l ORDER BY l.id
`);
const getList = db.prepare('SELECT id FROM lists WHERE id = ?');
const insertList = db.prepare('INSERT INTO lists (name) VALUES (?)');
const renameList = db.prepare('UPDATE lists SET name = ? WHERE id = ?');
const deleteList = db.prepare('DELETE FROM lists WHERE id = ?');

const taskSelect = `
  SELECT id, list_id AS listId, parent_id AS parentId, title, notes,
         due_date AS dueDate, remind_at AS remindAt, reminded_at AS remindedAt,
         recurrence, completed, created_at AS createdAt
  FROM tasks`;
const tasksOfList = db.prepare(`${taskSelect} WHERE list_id = ? ORDER BY completed, COALESCE(due_date, '9999-12-31'), id`);
const getTask = db.prepare('SELECT id FROM tasks WHERE id = ?');
const insertTask = db.prepare('INSERT INTO tasks (list_id, parent_id, title, notes, due_date, remind_at, recurrence) VALUES (?, ?, ?, ?, ?, ?, ?)');
const updateTask = db.prepare(`UPDATE tasks SET title = ?, notes = ?, due_date = ?, remind_at = ?, recurrence = ?,
  reminded_at = CASE WHEN remind_at = ? THEN reminded_at ELSE NULL END WHERE id = ?`);
const toggleTask = db.prepare('UPDATE tasks SET completed = ?, completed_at = ? WHERE id = ?');
const deleteTask = db.prepare('DELETE FROM tasks WHERE id = ?');

function requireInt(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n)) {
    const err = new Error(`${name} invalide`);
    err.status = 400;
    throw err;
  }
  return n;
}

function cleanDueDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    const err = new Error('Date invalide (format attendu : AAAA-MM-JJ)');
    err.status = 400;
    throw err;
  }
  return String(value);
}

function cleanRemindAt(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value))) {
    const err = new Error('Rappel invalide (format attendu : AAAA-MM-JJTHH:MM)');
    err.status = 400;
    throw err;
  }
  return String(value);
}

function cleanRecurrence(value) {
  if (value === undefined || value === null || value === '' || value === 'none') return 'none';
  if (!['yearly', 'monthly', 'weekly'].includes(value)) {
    const err = new Error('Récurrence invalide (none, yearly, monthly ou weekly)');
    err.status = 400;
    throw err;
  }
  return value;
}

function nextRecurrence(remindAt, recurrence) {
  const src = new Date(remindAt + ':00Z');
  if (isNaN(src)) return null;
  if (recurrence === 'weekly') {
    return new Date(src.getTime() + 7 * 86400000).toISOString().slice(0, 16);
  }
  let year = src.getUTCFullYear();
  let month = src.getUTCMonth();
  if (recurrence === 'yearly') year += 1;
  if (recurrence === 'monthly') {
    month += 1;
    if (month > 11) { month = 0; year += 1; }
  }
  // Conserve le jour du mois en le bornant (29 février -> 28, 31 -> 30/28)
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(src.getUTCDate(), daysInMonth);
  return new Date(Date.UTC(year, month, day, src.getUTCHours(), src.getUTCMinutes())).toISOString().slice(0, 16);
}

app.get('/api/lists', (req, res) => {
  res.json(listSelect.all());
});

app.post('/api/lists', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: 'Nom de liste requis' });
  const info = insertList.run(name.slice(0, 100));
  res.status(201).json({ id: info.lastInsertRowid, name: name.slice(0, 100) });
});

app.patch('/api/lists/:id', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  if (!getList.get(id)) return res.status(404).json({ error: 'Liste introuvable' });
  const name = String((req.body && req.body.name) || '').trim();
  if (!name) return res.status(400).json({ error: 'Nom de liste requis' });
  renameList.run(name.slice(0, 100), id);
  res.json({ ok: true });
});

app.delete('/api/lists/:id', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  if (!getList.get(id)) return res.status(404).json({ error: 'Liste introuvable' });
  deleteList.run(id);
  res.json({ ok: true });
});

app.get('/api/lists/:id/tasks', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  if (!getList.get(id)) return res.status(404).json({ error: 'Liste introuvable' });
  res.json(tasksOfList.all(id));
});

app.post('/api/tasks', (req, res) => {
  const body = req.body || {};
  const listId = requireInt(body.listId, 'listId');
  if (!getList.get(listId)) return res.status(404).json({ error: 'Liste introuvable' });
  const title = String(body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'Titre requis' });
  let parentId = null;
  if (body.parentId !== undefined && body.parentId !== null && body.parentId !== '') {
    parentId = requireInt(body.parentId, 'parentId');
    const parent = db.prepare('SELECT id, list_id FROM tasks WHERE id = ?').get(parentId);
    if (!parent || parent.list_id !== listId) {
      return res.status(400).json({ error: 'Tâche parente invalide' });
    }
  }
  const notes = String(body.notes || '').slice(0, 5000);
  const dueDate = cleanDueDate(body.dueDate);
  const remindAt = cleanRemindAt(body.remindAt);
  const recurrence = cleanRecurrence(body.recurrence);
  const info = insertTask.run(listId, parentId, title.slice(0, 500), notes, dueDate, remindAt, recurrence);
  const task = db.prepare(`${taskSelect} WHERE id = ?`).get(info.lastInsertRowid);
  res.status(201).json(task);
});

app.patch('/api/tasks/:id', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  const existing = db.prepare('SELECT id FROM tasks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Tâche introuvable' });
  const current = db.prepare(`${taskSelect} WHERE id = ?`).get(id);
  const body = req.body || {};
  const title = body.title !== undefined ? String(body.title).trim() : current.title;
  if (!title) return res.status(400).json({ error: 'Titre requis' });
  const notes = body.notes !== undefined ? String(body.notes || '').slice(0, 5000) : current.notes;
  const dueDate = body.dueDate !== undefined ? cleanDueDate(body.dueDate) : current.dueDate;
  const remindAt = body.remindAt !== undefined ? cleanRemindAt(body.remindAt) : current.remindAt;
  const recurrence = body.recurrence !== undefined ? cleanRecurrence(body.recurrence) : current.recurrence;
  updateTask.run(title.slice(0, 500), notes, dueDate, remindAt, recurrence, remindAt, id);
  if (body.completed !== undefined) {
    toggleTask.run(body.completed ? 1 : 0, body.completed ? new Date().toISOString() : null, id);
  }
  res.json(db.prepare(`${taskSelect} WHERE id = ?`).get(id));
});

app.post('/api/tasks/:id/toggle', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  if (!getTask.get(id)) return res.status(404).json({ error: 'Tâche introuvable' });
  const current = db.prepare('SELECT completed FROM tasks WHERE id = ?').get(id);
  const next = current.completed ? 0 : 1;
  toggleTask.run(next, next ? new Date().toISOString() : null, id);
  if (next === 1) {
    db.prepare('UPDATE tasks SET completed = 1, completed_at = ? WHERE parent_id = ? AND completed = 0')
      .run(new Date().toISOString(), id);
  } else {
    db.prepare('UPDATE tasks SET completed = 0, completed_at = NULL WHERE parent_id = ?').run(id);
  }
  res.json(db.prepare(`${taskSelect} WHERE id = ?`).get(id));
});

app.delete('/api/tasks/:id', (req, res) => {
  const id = requireInt(req.params.id, 'id');
  if (!getTask.get(id)) return res.status(404).json({ error: 'Tâche introuvable' });
  deleteTask.run(id);
  res.json({ ok: true });
});

/* ---------- Notifications push (Web Push) ---------- */

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const vapidPath = path.join(DATA_DIR, 'vapid.json');

function loadVapidKeys() {
  try {
    const keys = JSON.parse(fs.readFileSync(vapidPath, 'utf8'));
    if (keys.publicKey && keys.privateKey) return keys;
  } catch {}
  const keys = webpush.generateVAPIDKeys();
  fs.writeFileSync(vapidPath, JSON.stringify(keys, null, 2));
  return keys;
}

const vapidKeys = loadVapidKeys();
// Apple (web.push.apple.com) rejette avec 403 BadJwtToken tout sujet VAPID
// qui n'est pas une adresse de contact reelle : utilisez une adresse externe
// valide (personnalisable via la variable d'environnement VAPID_SUBJECT).
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:notifications@rappeldetaches.duckdns.org';
webpush.setVapidDetails(VAPID_SUBJECT, vapidKeys.publicKey, vapidKeys.privateKey);

const insertSubscription = db.prepare(
  'INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth'
);
const deleteSubscriptionByEndpoint = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
const allSubscriptions = db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions');
const deleteSubscriptionById = db.prepare('DELETE FROM push_subscriptions WHERE id = ?');

function validSubscription(body) {
  const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint : '';
  const keys = body && body.keys;
  if (!endpoint.startsWith('https://') || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return null;
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

app.get('/api/push/vapid-public', (req, res) => {
  res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/push/subscribe', (req, res) => {
  const sub = validSubscription(req.body);
  if (!sub) return res.status(400).json({ error: 'Abonnement invalide' });
  insertSubscription.run(sub.endpoint, sub.p256dh, sub.auth);
  res.json({ ok: true });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const endpoint = req.body && req.body.endpoint;
  if (typeof endpoint !== 'string') return res.status(400).json({ error: 'Endpoint requis' });
  deleteSubscriptionByEndpoint.run(endpoint);
  res.json({ ok: true });
});

app.post('/api/push/test', async (req, res) => {
  const payload = JSON.stringify({
    title: 'Test de notification',
    body: 'Si vous voyez ceci, les notifications fonctionnent sur cet appareil 🎉',
  });
  try {
    await sendToAll({ id: 'test' }, payload);
    res.json({ ok: true, devices: allSubscriptions.all().length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------- Planificateur des rappels ---------- */

const dueReminders = db.prepare(`
  SELECT id, title, list_id AS listId, remind_at, recurrence FROM tasks
  WHERE remind_at IS NOT NULL AND completed = 0 AND reminded_at IS NULL AND remind_at <= ?
`);
const markReminded = db.prepare('UPDATE tasks SET reminded_at = ? WHERE id = ?');
const advanceReminder = db.prepare('UPDATE tasks SET remind_at = ?, reminded_at = NULL WHERE id = ?');

function nowUtcMinutes() {
  // Les rappels sont stockes en UTC (le navigateur convertit l'heure locale
  // avant l'envoi) : la comparaison doit donc se faire en UTC aussi.
  return new Date().toISOString().slice(0, 16);
}

async function sendToAll(task, payload) {
  const subs = allSubscriptions.all();
  if (subs.length > 0) {
    console.log(`Rappel de la tâche ${task.id} : envoi à ${subs.length} appareil(s)`);
  }
  const results = await Promise.allSettled(
    subs.map((sub) =>
      webpush
        .sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload)
        .catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) {
            deleteSubscriptionById.run(sub.id);
          } else {
            const host = new URL(sub.endpoint).host;
            const detail = String(err.body || err.message || '').slice(0, 200);
            console.error(`Push error ${err.statusCode || ''} [${host}] ${detail} (tâche ${task.id})`);
          }
        })
    )
  );
  return results;
}

async function checkReminders() {
  const due = dueReminders.all(nowUtcMinutes());
  for (const task of due) {
    const payload = JSON.stringify({
      title: 'Rappel de tâche',
      body: task.title,
      taskId: task.id,
      listId: task.listId,
    });
    try {
      await sendToAll(task, payload);
    } finally {
      const next = task.recurrence && task.recurrence !== 'none' ? nextRecurrence(task.remind_at, task.recurrence) : null;
      if (next) {
        advanceReminder.run(next, task.id);
      } else {
        markReminded.run(new Date().toISOString(), task.id);
      }
    }
  }
}

function startScheduler() {
  const run = () => checkReminders().catch((err) => console.error('Planificateur :', err.message));
  run();
  setInterval(run, 30 * 1000);
}

startScheduler();

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: err.message || 'Erreur serveur' });
});

app.listen(PORT, () => {
  console.log(`Rappel de tâches démarré sur le port ${PORT}`);
});
