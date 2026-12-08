// Small DOM helpers: element builder, toasts, in-page dialogs, formatting.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'value' && 'value' in el) el.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'multiple' || k === 'hidden') el[k] = !!v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clearNode(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

let toastHost = null;
// A short message at the bottom of the screen. With an action ({ label, run }), it gets a
// button for the obvious next step and stays up longer.
const MAX_TOASTS = 3;

// A short message at the bottom. The same message twice (or one that repeats another, like
// "Render failed: <reason>" and "<reason>") refreshes the first instead of stacking.
// Errors stay longer and can be closed.
export function toast(message, kind = 'ok', ms = 3200, action = null) {
  if (!toastHost) {
    toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const text = String(message);
  const live = [...toastHost.querySelectorAll('.toast:not(.out)')];
  const same = live.find((t) => t._kind === kind && (t._text.includes(text) || text.includes(t._text)));
  if (same) {
    // Keep the longer, more specific wording.
    if (text.length > same._text.length) {
      same._text = text;
      same.querySelector('.toast-text').textContent = text;
    }
    same._restart();
    same.classList.remove('bump');
    void same.offsetWidth;
    same.classList.add('bump');
    return same;
  }
  if (kind === 'error') ms = Math.max(ms, 9000);
  const t = h('div', { class: `toast toast-${kind}${action || kind === 'error' ? ' has-action' : ''}`, role: kind === 'error' ? 'alert' : null }, h('span', { class: 'toast-text' }, text));
  t._text = text;
  t._kind = kind;
  const close = () => {
    clearTimeout(timer);
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  };
  if (action) {
    t.append(h('button', { class: 'toast-action', type: 'button', onclick: () => {
      close();
      action.run();
    } }, action.label));
    ms = Math.max(ms, 8000);
  }
  if (kind === 'error') t.append(h('button', { class: 'toast-close', type: 'button', 'aria-label': 'Dismiss', title: 'Dismiss', onclick: close }, '×'));
  toastHost.append(t);
  // Never more than a few at once: the oldest goes first.
  const shown = [...toastHost.querySelectorAll('.toast:not(.out)')];
  shown.slice(0, Math.max(0, shown.length - MAX_TOASTS)).forEach((old) => old._close());
  let timer = 0;
  t._restart = () => {
    clearTimeout(timer);
    timer = setTimeout(close, ms);
  };
  t._close = close;
  t._restart();
  // Keep it up while the pointer is on it, so there's time to read it or press its button.
  t.addEventListener('pointerenter', () => clearTimeout(timer));
  t.addEventListener('pointerleave', () => (timer = setTimeout(close, 2500)));
  return t;
}

// In-page dialog. Returns a promise of the clicked button's value (or null on cancel).
export function dialog({ title, body, buttons = [{ label: 'OK', value: true, kind: 'primary' }], wide = false }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: `dlg${wide ? ' dlg-wide' : ''}` });
    const close = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      h('div', { class: 'dlg-head' },
        h('h2', null, title),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close(null) }, '×')),
      h('div', { class: 'dlg-body' }, body),
      buttons.length ? h('div', { class: 'dlg-foot' }, buttons.map((b) =>
        h('button', { class: `btn ${b.kind ? `btn-${b.kind}` : ''}`, onclick: () => close(typeof b.value === 'function' ? b.value() : b.value) }, b.label))) : null,
    );
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}

export function confirmDialog(message, { confirm = 'Delete', kind = 'danger', title = 'Are you sure?' } = {}) {
  return dialog({
    title,
    body: h('p', null, message),
    buttons: [{ label: 'Cancel', value: false }, { label: confirm, value: true, kind }],
  }).then((v) => v === true);
}

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1000 && i < u.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function fmtDate(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function fmtAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: 'display:none' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function field(label, control, hint) {
  // A group of controls (e.g. a select with a text box): the label points at its first one.
  const target = control.classList?.contains('control-group') ? control.querySelector('select, input, textarea') || control : control;
  const id = target.id || `f_${Math.random().toString(36).slice(2, 9)}`;
  target.id = id;
  return h('div', { class: 'field' },
    h('label', { for: id }, label),
    control,
    hint ? h('small', { class: 'hint' }, hint) : null);
}

export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map((o) => {
    const [v, l] = Array.isArray(o) ? o : [o.value, o.label];
    return h('option', { value: v, selected: String(v) === String(value) }, l);
  }));
}

export function chip(text, kind = '') {
  const t = String(text);
  return h('span', { class: `chip ${kind ? `chip-${kind}` : ''}` }, t.charAt(0).toUpperCase() + t.slice(1));
}

export function emptyState(title, text, action) {
  return h('div', { class: 'empty' }, h('h3', null, title), h('p', null, text), action || null);
}

export function progressBar(pct) {
  const bar = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 });
  const fill = h('div', { class: 'progress-fill' });
  bar.append(fill);
  bar.set = (p) => {
    fill.style.width = `${Math.max(0, Math.min(100, p))}%`;
    bar.setAttribute('aria-valuenow', Math.round(p));
  };
  bar.set(pct || 0);
  return bar;
}

export function slugify(s) {
  return String(s || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';
}
