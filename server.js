'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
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

const listSelect = db.prepare('SELECT id, name, created_at AS createdAt FROM lists ORDER BY id');
const getList = db.prepare('SELECT id FROM lists WHERE id = ?');
const insertList = db.prepare('INSERT INTO lists (name) VALUES (?)');
const renameList = db.prepare('UPDATE lists SET name = ? WHERE id = ?');
const deleteList = db.prepare('DELETE FROM lists WHERE id = ?');

const taskSelect = `
  SELECT id, list_id AS listId, parent_id AS parentId, title, notes,
         due_date AS dueDate, completed, created_at AS createdAt
  FROM tasks`;
const tasksOfList = db.prepare(`${taskSelect} WHERE list_id = ? ORDER BY completed, COALESCE(due_date, '9999-12-31'), id`);
const getTask = db.prepare('SELECT id FROM tasks WHERE id = ?');
const insertTask = db.prepare('INSERT INTO tasks (list_id, parent_id, title, notes, due_date) VALUES (?, ?, ?, ?, ?)');
const updateTask = db.prepare('UPDATE tasks SET title = ?, notes = ?, due_date = ? WHERE id = ?');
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
  const info = insertTask.run(listId, parentId, title.slice(0, 500), notes, dueDate);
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
  updateTask.run(title.slice(0, 500), notes, dueDate, id);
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

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: err.message || 'Erreur serveur' });
});

app.listen(PORT, () => {
  console.log(`Rappel de tâches démarré sur le port ${PORT}`);
});
