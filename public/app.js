'use strict';

const state = {
  lists: [],
  currentListId: null,
  tasks: [],
  editingTaskId: null,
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
  taskNotes: $('#task-notes'),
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

function renderLists() {
  el.listsUl.innerHTML = '';
  for (const list of state.lists) {
    const li = document.createElement('li');
    li.className = list.id === state.currentListId ? 'active' : '';
    const name = document.createElement('span');
    name.textContent = list.name;
    const count = document.createElement('span');
    const openTasks = state.tasks.filter((t) => t.listId === list.id && !t.completed).length;
    count.className = 'count';
    count.textContent = list.id === state.currentListId ? String(openTasks) : '';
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
  el.taskDue.value = task.dueDate || '';
  el.taskNotes.value = task.notes || '';
  el.taskDetails.classList.remove('hidden');
  el.taskDue.focus();
}

function closeDetails() {
  state.editingTaskId = null;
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

el.taskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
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
  if (state.editingTaskId === null) return;
  try {
    await api(`/api/tasks/${state.editingTaskId}`, {
      method: 'PATCH',
      body: { dueDate: el.taskDue.value || null, notes: el.taskNotes.value },
    });
    closeDetails();
    await loadTasks();
    showToast('Modifications enregistrées');
  } catch (err) {
    showToast(err.message);
  }
});

el.detailsCancel.addEventListener('click', closeDetails);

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
