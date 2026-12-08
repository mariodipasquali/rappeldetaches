'use strict';

const state = {
  lists: [],
  currentListId: null,
  tasks: [],
  editingTaskId: null,
  creating: false,
};

const $ = (sel) => document.querySelector(sel);

const el = {
  loginView: $('#login-view'),
  appView: $('#app-view'),
  loginForm: $('#login-form'),
  loginPassword: $('#login-password'),
  loginError: $('#login-error'),
  btnMenu: $('#btn-menu'),
  sidebar: $('#sidebar'),
  btnNewList: $('#btn-new-list'),
  listsUl: $('#lists'),
  currentListName: $('#current-list-name'),
  btnRenameList: $('#btn-rename-list'),
  btnDeleteList: $('#btn-delete-list'),
  taskForm: $('#task-form'),
  taskTitle: $('#task-title'),
  taskDetails: $('#task-details'),
  taskDue: $('#task-due'),
  taskRemind: $('#task-remind'),
  taskNotes: $('#task-notes'),
  btnNotify: $('#btn-notify'),
  btnTheme: $('#btn-theme'),
  taskRepeat: $('#task-repeat'),
  btnAddDetails: $('#btn-add-details'),
  detailsSave: $('#details-save'),
  detailsCancel: $('#details-cancel'),
  tasksUl: $('#tasks'),
  emptyState: $('#empty-state'),
  toast: $('#toast'),
  promptDialog: $('#prompt-dialog'),
  promptForm: $('#prompt-form'),
  promptLabel: $('#prompt-label'),
  promptInput: $('#prompt-input'),
  promptCancel: $('#prompt-cancel'),
};

function showToast(message) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add('hidden'), 2500);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...options,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/login') {
      state.authed = false;
      renderAuth();
      throw new Error('Session expirée');
    }
    throw new Error(data.error || `Erreur ${res.status}`);
  }
  return data;
}

function ask(label, initial = '') {
  return new Promise((resolve) => {
    el.promptLabel.textContent = label;
    el.promptInput.value = initial;
    el.promptDialog.showModal();
    el.promptInput.focus();
    el.promptInput.select();
    el.promptForm.onsubmit = (e) => {
      e.preventDefault();
      const value = el.promptInput.value.trim();
      el.promptDialog.close();
      resolve(value || null);
    };
    el.promptCancel.onclick = () => {
      el.promptDialog.close();
      resolve(null);
    };
  });
}

function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value + 'Z');
  return d.toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function isOverdueDateTime(value) {
  if (!value) return false;
  return new Date(value + 'Z') < new Date();
}

// Le champ datetime-local est en heure locale ; les rappels sont stockes
// en UTC cote serveur (comparaison avec l'horloge du serveur).
function remindToUtc(localValue) {
  const d = new Date(localValue);
  return isNaN(d) ? null : d.toISOString().slice(0, 16);
}

function remindToLocal(utcValue) {
  if (!utcValue) return '';
  const d = new Date(utcValue + 'Z');
  if (isNaN(d)) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isOverdue(iso) {
  if (!iso) return false;
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return date < today;
}

function renderAuth() {
  const authed = state.authed !== false;
  el.loginView.classList.toggle('hidden', authed);
  el.appView.classList.toggle('hidden', !authed);
}

/* ---------- Lists ---------- */

async function loadLists() {
  state.lists = await api('/api/lists');
  renderLists();
}

const RECURRENCE_LABELS = {
  yearly: 'chaque année',
  monthly: 'chaque mois',
  weekly: 'chaque semaine',
};

function renderLists() {
  el.listsUl.innerHTML = '';
  for (const list of state.lists) {
    const li = document.createElement('li');
    li.className = list.id === state.currentListId ? 'active' : '';
    const name = document.createElement('span');
    name.textContent = list.name;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = String(list.openTasks || 0);
    count.title = 'Tâches actives dans cette liste';
    li.append(name, count);
    li.onclick = async () => {
      state.currentListId = list.id;
      el.sidebar.classList.remove('open');
      await loadTasks();
      renderLists();
    };
    el.listsUl.appendChild(li);
  }
  const current = state.lists.find((l) => l.id === state.currentListId);
  el.currentListName.textContent = current ? current.name : 'Aucune liste';
  const hasLists = state.lists.length > 0;
  el.btnRenameList.classList.toggle('hidden', !hasLists);
  el.btnDeleteList.classList.toggle('hidden', !hasLists);
}

/* ---------- Tasks ---------- */

async function loadTasks() {
  if (state.currentListId === null && state.lists.length > 0) {
    state.currentListId = state.lists[0].id;
  }
  if (state.currentListId === null) {
    state.tasks = [];
    renderTasks();
    renderLists();
    return;
  }
  state.tasks = await api(`/api/lists/${state.currentListId}/tasks`);
  await loadLists();
  renderTasks();
  renderLists();
}

function taskElement(task, depth) {
  const li = document.createElement('li');
  li.className = 'task' + (task.completed ? ' completed' : '');
  li.dataset.id = task.id;

  const check = document.createElement('button');
  check.className = 'check';
  check.textContent = '✓';
  check.title = task.completed ? 'Marquer comme à faire' : 'Marquer comme terminée';
  check.onclick = async (e) => {
    e.stopPropagation();
    try {
      await api(`/api/tasks/${task.id}/toggle`, { method: 'POST' });
      await loadTasks();
    } catch (err) {
      showToast(err.message);
    }
  };

  const body = document.createElement('div');
  body.className = 'body';

  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = task.title;

  body.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'task-meta';
  let hasMeta = false;
  if (task.dueDate) {
    const due = document.createElement('span');
    due.textContent = '📅 ' + formatDate(task.dueDate);
    if (!task.completed && isOverdue(task.dueDate)) due.classList.add('overdue');
    meta.appendChild(due);
    hasMeta = true;
  }
  if (task.remindAt) {
    const remind = document.createElement('span');
    remind.textContent = '⏰ ' + formatDateTime(task.remindAt);
    if (!task.completed && !task.remindedAt && isOverdueDateTime(task.remindAt)) remind.classList.add('overdue');
    meta.appendChild(remind);
    hasMeta = true;
  }
  if (task.recurrence && task.recurrence !== 'none') {
    const rec = document.createElement('span');
    rec.textContent = '🔁 ' + (RECURRENCE_LABELS[task.recurrence] || task.recurrence);
    meta.appendChild(rec);
    hasMeta = true;
  }
  if (hasMeta) body.appendChild(meta);

  if (task.notes) {
    const notes = document.createElement('div');
    notes.className = 'task-notes-preview';
    notes.textContent = task.notes.split('\n')[0];
    body.appendChild(notes);
  }

  const del = document.createElement('button');
  del.className = 'icon-btn delete-btn';
  del.textContent = '🗑️';
  del.title = 'Supprimer';
  del.onclick = async (e) => {
    e.stopPropagation();
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' });
      await loadTasks();
      showToast('Tâche supprimée');
    } catch (err) {
      showToast(err.message);
    }
  };

  li.append(check, body, del);

  if (depth === 0) {
    const children = state.tasks.filter((t) => t.parentId === task.id);
    if (children.length > 0 || !task.completed) {
      const subUl = document.createElement('ul');
      subUl.className = 'subtasks';
      for (const child of children) {
        subUl.appendChild(taskElement(child, 1));
      }
      const addSub = document.createElement('button');
      addSub.className = 'add-subtask-btn';
      addSub.textContent = '＋ Ajouter une sous-tâche';
      addSub.onclick = async () => {
        const title = await ask('Titre de la sous-tâche');
        if (!title) return;
        try {
          await api('/api/tasks', { method: 'POST', body: { listId: state.currentListId, title, parentId: task.id } });
          await loadTasks();
        } catch (err) {
          showToast(err.message);
        }
      };
      subUl.appendChild(addSub);
      body.appendChild(subUl);
    }
  }

  body.onclick = () => openDetails(task);
  return li;
}

function renderTasks() {
  el.tasksUl.innerHTML = '';
  const roots = state.tasks.filter((t) => t.parentId === null);
  for (const task of roots) {
    el.tasksUl.appendChild(taskElement(task, 0));
  }
  el.emptyState.classList.toggle('hidden', roots.length > 0);
}

function openDetails(task) {
  state.editingTaskId = task.id;
  state.creating = false;
  el.taskDue.value = task.dueDate || '';
  el.taskRemind.value = remindToLocal(task.remindAt);
  el.taskRepeat.value = task.recurrence || 'none';
  el.taskNotes.value = task.notes || '';
  el.taskDetails.classList.remove('hidden');
  el.taskDue.focus();
}

function openCreateDetails() {
  state.editingTaskId = null;
  state.creating = true;
  el.taskDue.value = '';
  el.taskRemind.value = '';
  el.taskRepeat.value = 'none';
  el.taskNotes.value = '';
  el.taskDetails.classList.remove('hidden');
  if (el.taskTitle.value.trim()) {
    el.taskNotes.focus();
  } else {
    el.taskTitle.focus();
  }
}

function closeDetails() {
  state.editingTaskId = null;
  state.creating = false;
  el.taskDetails.classList.add('hidden');
}

/* ---------- Events ---------- */

el.loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.loginError.classList.add('hidden');
  try {
    await api('/api/login', { method: 'POST', body: { password: el.loginPassword.value } });
    state.authed = true;
    renderAuth();
    await boot();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.classList.remove('hidden');
  }
});

el.btnMenu.addEventListener('click', () => el.sidebar.classList.toggle('open'));

el.btnNewList.addEventListener('click', async () => {
  const name = await ask('Nom de la nouvelle liste');
  if (!name) return;
  try {
    const list = await api('/api/lists', { method: 'POST', body: { name } });
    await loadLists();
    state.currentListId = list.id;
    await loadTasks();
  } catch (err) {
    showToast(err.message);
  }
});

el.btnRenameList.addEventListener('click', async () => {
  const current = state.lists.find((l) => l.id === state.currentListId);
  if (!current) return;
  const name = await ask('Nouveau nom de la liste', current.name);
  if (!name) return;
  try {
    await api(`/api/lists/${current.id}`, { method: 'PATCH', body: { name } });
    await loadLists();
    renderLists();
  } catch (err) {
    showToast(err.message);
  }
});

el.btnDeleteList.addEventListener('click', async () => {
  const current = state.lists.find((l) => l.id === state.currentListId);
  if (!current) return;
  if (!confirm(`Supprimer la liste « ${current.name} » et toutes ses tâches ?`)) return;
  try {
    await api(`/api/lists/${current.id}`, { method: 'DELETE' });
    state.currentListId = null;
    await loadLists();
    await loadTasks();
    showToast('Liste supprimée');
  } catch (err) {
    showToast(err.message);
  }
});

el.btnAddDetails.addEventListener('click', openCreateDetails);

el.taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.creating) {
    el.detailsSave.click();
    return;
  }
  const title = el.taskTitle.value.trim();
  if (!title) return;
  if (state.currentListId === null) {
    showToast('Créez d\'abord une liste');
    return;
  }
  try {
    await api('/api/tasks', { method: 'POST', body: { listId: state.currentListId, title } });
    el.taskTitle.value = '';
    await loadTasks();
  } catch (err) {
    showToast(err.message);
  }
});

el.detailsSave.addEventListener('click', async () => {
  if (state.creating) {
    const title = el.taskTitle.value.trim();
    if (!title) {
      showToast('Donnez d\'abord un titre à la tâche');
      el.taskTitle.focus();
      return;
    }
    if (state.currentListId === null) {
      showToast('Créez d\'abord une liste');
      return;
    }
    try {
      await api('/api/tasks', {
        method: 'POST',
        body: {
          listId: state.currentListId,
          title,
          dueDate: el.taskDue.value || null,
          remindAt: el.taskRemind.value ? remindToUtc(el.taskRemind.value) : null,
          recurrence: el.taskRepeat.value,
          notes: el.taskNotes.value,
        },
      });
      el.taskTitle.value = '';
      closeDetails();
      await loadTasks();
      showToast('Tâche créée');
    } catch (err) {
      showToast(err.message);
    }
    return;
  }
  if (state.editingTaskId === null) return;
  try {
    await api(`/api/tasks/${state.editingTaskId}`, {
      method: 'PATCH',
      body: {
        dueDate: el.taskDue.value || null,
        remindAt: el.taskRemind.value ? remindToUtc(el.taskRemind.value) : null,
        recurrence: el.taskRepeat.value,
        notes: el.taskNotes.value,
      },
    });
    closeDetails();
    await loadTasks();
    showToast('Modifications enregistrées');
  } catch (err) {
    showToast(err.message);
  }
});

el.detailsCancel.addEventListener('click', closeDetails);

/* ---------- Notifications push ---------- */

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    showToast('Notifications non prises en charge par ce navigateur');
    return;
  }
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (isIOS && !isStandalone) {
    showToast('Sur iPhone, ajoutez d\u2019abord l\u2019app à l\u2019écran d\u2019accueil (Safari → Partager)');
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    showToast('Permission de notification refusée');
    return;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const { publicKey } = await api('/api/push/vapid-public');
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    const json = subscription.toJSON();
    await api('/api/push/subscribe', {
      method: 'POST',
      body: { endpoint: json.endpoint, keys: json.keys },
    });
    // Envoi immédiat d'une notification de test pour valider l'abonnement
    try {
      await api('/api/push/test', { method: 'POST' });
      showToast('Notifications activées : une notification de test vient d\u2019être envoyée 🔔');
    } catch {
      showToast('Notifications activées sur cet appareil 🔔');
    }
  } catch (err) {
    showToast('Échec de l\u2019activation : ' + err.message);
  }
}

el.btnNotify.addEventListener('click', enablePush);

/* ---------- Mode clair / sombre ---------- */

function applyTheme(theme) {
  document.body.classList.toggle('dark', theme === 'dark');
  el.btnTheme.textContent = theme === 'dark' ? '☀️' : '🌙';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#202124' : '#1a73e8');
}

function currentTheme() {
  let saved = null;
  try { saved = localStorage.getItem('theme'); } catch (err) {}
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

el.btnTheme.addEventListener('click', () => {
  const next = document.body.classList.contains('dark') ? 'light' : 'dark';
  try { localStorage.setItem('theme', next); } catch (err) {}
  applyTheme(next);
});

applyTheme(currentTheme());

/* ---------- Service Worker ---------- */

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

/* ---------- Boot ---------- */

async function boot() {
  await loadLists();
  await loadTasks();
}

(async function init() {
  try {
    const auth = await fetch('/api/auth', { credentials: 'same-origin' }).then((r) => r.json());
    state.authed = !auth.required || auth.authed;
    renderAuth();
    if (state.authed) await boot();
  } catch (err) {
    state.authed = false;
    renderAuth();
  }
})();
