'use strict';
// 화면(renderer)에 열어 주는 기능은 여기 적힌 것뿐이다.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch, ...args) => ipcRenderer.invoke(ch, ...args).then(r => { if (!r.ok) throw new Error(r.error); return r.value; });

contextBridge.exposeInMainWorld('api', {
  getSettings: () => call('settings:get'),
  setSettings: patch => call('settings:set', patch),
  setKey: (provider, key) => call('key:set', provider, key),
  listModels: provider => call('models:list', provider),
  testLlm: () => call('llm:test'),
  checkTools: () => call('tools:check'),
  pickVideo: () => call('pick:video'),
  pickSubtitle: () => call('pick:subtitle'),
  createProject: input => call('project:create', input),
  createYoutube: input => call('project:createYoutube', input),
  listProjects: () => call('project:list'),
  getProject: id => call('project:get', id),
  deleteProject: id => call('project:delete', id),
  markProject: (id, patch) => call('project:mark', id, patch),
  start: (id, opts) => call('run:start', id, opts),
  buildOverview: id => call('run:overview', id),
  cancel: id => call('run:cancel', id),
  reanalyze: (id, sid) => call('run:reanalyze', id, sid),
  exportStudy: (id, kind, onlyStars) => call('export', id, kind, onlyStars),
  openExternal: url => call('open:external', url),
  askTutor: input => call('tutor:ask', input),
  getDailyTutor: offset => call('tutor:daily', offset),
  listTutor: () => call('tutor:list'),
  starTutor: (id, on) => call('tutor:star', id, on),
  deleteTutor: id => call('tutor:delete', id),
  pathForFile: file => webUtils.getPathForFile(file),
  onEvent: fn => { const h = (_e, msg) => fn(msg); ipcRenderer.on('evt', h); return () => ipcRenderer.removeListener('evt', h); },
  getUpdateState: () => ipcRenderer.invoke('update:state'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateState: fn => { const h = (_e, state) => fn(state); ipcRenderer.on('update:state', h); return () => ipcRenderer.removeListener('update:state', h); },
});
