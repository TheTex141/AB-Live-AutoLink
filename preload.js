'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('al', {
  connect: invoke('vmix:connect'),
  disconnect: invoke('vmix:disconnect'),
  loadSource: invoke('source:load'),
  pickFile: invoke('source:openFile'),
  refreshSource: invoke('source:refresh'),
  setPoll: invoke('source:poll'),
  table: invoke('source:table'),
  openProject: invoke('project:open'),
  titles: invoke('titles:list'),
  title: invoke('title:get'),
  autoMatch: invoke('title:automatch'),
  setField: invoke('title:setField'),
  setCfg: invoke('title:setCfg'),
  push: invoke('title:push'),
  pushAll: invoke('title:pushAll'),
  exportMaps: invoke('maps:export'),
  importMaps: invoke('maps:import'),
  version: invoke('app:version'),
  getSettings: invoke('settings:get'),
  setSettings: invoke('settings:set'),
  openUrl: invoke('open:url'),
  checkUpdate: invoke('upd:check'),
  updateState: invoke('upd:state'),
  installUpdate: invoke('upd:install'),
  on: (ch, fn) => ipcRenderer.on(ch, (e, d) => fn(d))
});
