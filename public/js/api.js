// Server API + SSE wiring. UMD/global pattern — exposes window.Api.
(function () {
  'use strict';

  async function getState() {
    const res = await fetch('/api/state');
    return res.json();
  }

  async function uploadFiles(files) {
    const form = new FormData();
    for (const f of files) form.append('images', f);
    const res = await fetch('/api/upload', { method: 'POST', body: form });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error ?? 'Upload failed.');
    return result;
  }

  async function post(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    if (!res.ok) {
      // Error bodies are not guaranteed to be JSON (e.g. Express's HTML 404
      // when the server is running older code than the client).
      const text = await res.text();
      let message;
      try {
        message = JSON.parse(text).error;
      } catch {
        message = res.status === 404
          ? `${url} not found — the server is likely running old code; restart it.`
          : `${res.status} ${res.statusText}`;
      }
      throw new Error(message ?? `${res.status} ${res.statusText}`);
    }
    return res.json();
  }

  // Subscribes to server events; handlers is {eventName: fn}.
  function listen(handlers) {
    const source = new EventSource('/api/events');
    for (const [name, fn] of Object.entries(handlers)) {
      source.addEventListener(name, (e) => fn(JSON.parse(e.data)));
    }
    return source;
  }

  window.Api = {
    getState, post,
    get: async (url) => {
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
      return data;
    },
    getSettings: async () => {
      const res = await fetch('/api/settings');
      if (!res.ok) throw new Error('Could not load model settings.');
      return res.json();
    },
    saveSettings: (settings) => post('/api/settings', settings),
    uploadFiles,
    clearAll: () => post('/api/clear'),
    dedupe: () => post('/api/dedupe'),
    nearDuplicates: () => window.Api.get('/api/duplicates'),
    setMarked: (imageId, marked) => post(`/api/images/${imageId}/marked`, { marked }),
    setMarkedMany: (imageIds, marked) => post('/api/marked', { imageIds, marked }),
    addTag: (name, imageIds) => post('/api/tags/add', { name, imageIds }),
    removeTag: (name, imageIds) => post('/api/tags/remove', { name, imageIds }),
    ruleOut: (name, imageIds, out = true) => post('/api/searches/rule-out', { name, imageIds, out }),
    addNote: (imageId, note) => post(`/api/images/${imageId}/notes`, note),
    changeNote: (imageId, id, change) => post(`/api/images/${imageId}/notes/${id}`, change),
    deleteNote: (imageId, id) => post(`/api/images/${imageId}/notes/${id}/delete`),
    restoreNote: (imageId, note) => post(`/api/images/${imageId}/notes/${note.id}/restore`, { note }),
    createCollection: (name, imageIds) => post('/api/collections', { name, imageIds }),
    deleteCollection: (id) => post(`/api/collections/${id}/delete`),
    renameCollection: (id, name) => post(`/api/collections/${id}/rename`, { name }),
    setBrief: (id, brief) => post(`/api/collections/${id}/brief`, { brief }),
    addToCollection: (id, imageIds) => post(`/api/collections/${id}/add`, { imageIds }),
    removeFromCollection: (id, imageIds) => post(`/api/collections/${id}/remove`, { imageIds }),
    setCollectionMembership: (id, imageId, member) => post(`/api/collections/${id}/images`, { imageId, member }),
    removeImages: (imageIds) => post('/api/images/remove', { imageIds }),
    restoreImages: (undo) => post('/api/images/restore', { undo }),
    listen,
  };
})();
