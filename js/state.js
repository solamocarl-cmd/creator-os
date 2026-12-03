// Per-browser UI state (current project and tab). Losing it is harmless.

function read(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}

export const state = {
  get projectId() {
    return read('cos.projectId', null);
  },
  set projectId(v) {
    write('cos.projectId', v);
  },
  get projectTab() {
    return read('cos.projectTab', 'overview');
  },
  set projectTab(v) {
    write('cos.projectTab', v);
  },
  // set by app.js
  go: (name) => {
    location.hash = name;
  },
  openProject(id, tab) {
    this.projectId = id;
    if (tab) this.projectTab = tab;
    this.go('project');
  },
  // clip to focus when the timeline tab opens
  focusClipId: null,
};
