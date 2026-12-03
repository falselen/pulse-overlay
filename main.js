'use strict';

/**
 * Pulse — оверлей с показателями системы.
 * Главный процесс: создаёт прозрачное окно поверх всех окон, окно настроек,
 * значок в трее, собирает метрики через systeminformation.
 */

const {
  app, BrowserWindow, ipcMain, screen, globalShortcut, Tray, Menu,
  nativeImage, shell,
} = require('electron');
const path = require('path');
const fs = require('fs');

let si = null;
try {
  si = require('systeminformation');
} catch (err) {
  console.warn('[pulse] systeminformation не установлен:', err.message);
}

const SMOKE = process.argv.includes('--smoke') || process.env.PULSE_SMOKE === '1';
const APP_ICON = path.join(__dirname, 'assets', 'icon.ico');

/* ------------------------------------------------------------------ */
/* Настройки                                                           */
/* ------------------------------------------------------------------ */

const DEFAULTS = {
  version: 1,
  theme: 'graphite',
  customThemes: {},
  view: 'rings', // rings | percent | bars | compact
  metrics: {
    cpu: true,
    memory: true,
    gpu: false,
    disk: false,
    network: false,
    top: false,
  },
  opacity: 0.92,     // прозрачность подложки виджета (0.3–1)
  scale: 1,          // масштаб виджета (0.7–1.6)
  refreshMs: 1000,   // период обновления
  showHeader: true,
  headerText: 'PULSE',
  shadow: true,       // тень под виджетом
  border: true,       // тонкая рамка
  glow: true,         // свечение акцента (кольца, индикатор)
  radius: 20,         // скругление углов, px
  accentOverride: null, // свой цвет акцента, например '#7aa2f7'
  clickThrough: true, // пропускать клики сквозь оверлей
  alwaysOnTop: true,
  contentProtection: false, // прятать из скриншотов/записи
  autostart: false,
  position: null,     // { x, y }
  size: null,         // { width, height }
};

let settings = structuredClone(DEFAULTS);
let saveTimer = null;

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === 'customThemes') {
      // Темы заменяются целиком, чтобы удаление темы действительно удаляло её.
      out[key] = { ...(value || {}) };
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(typeof base?.[key] === 'object' && base[key] !== null ? base[key] : {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitize(input) {
  const s = deepMerge(DEFAULTS, input || {});
  s.opacity = clamp(s.opacity, 0.3, 1, DEFAULTS.opacity);
  s.scale = clamp(s.scale, 0.7, 1.6, DEFAULTS.scale);
  s.refreshMs = clamp(s.refreshMs, 500, 10000, DEFAULTS.refreshMs);
  s.radius = clamp(s.radius, 0, 28, DEFAULTS.radius);
  s.shadow = Boolean(s.shadow);
  s.border = Boolean(s.border);
  s.glow = Boolean(s.glow);
  s.showHeader = Boolean(s.showHeader);
  s.headerText = String(s.headerText ?? DEFAULTS.headerText).slice(0, 24);
  s.accentOverride = /^#[0-9a-f]{6}$/i.test(String(s.accentOverride || '')) ? s.accentOverride : null;
  if (!['rings', 'percent', 'bars', 'compact'].includes(s.view)) s.view = 'rings';
  for (const key of Object.keys(DEFAULTS.metrics)) {
    s.metrics[key] = Boolean(s.metrics[key]);
  }
  if (typeof s.customThemes !== 'object' || s.customThemes === null) s.customThemes = {};
  return s;
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsFile(), 'utf8');
    return sanitize(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULTS);
  }
}

function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
      fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), 'utf8');
    } catch (err) {
      console.warn('[pulse] не удалось сохранить настройки:', err.message);
    }
  }, 180);
}

/* ------------------------------------------------------------------ */
/* Окна                                                                */
/* ------------------------------------------------------------------ */

/** @type {BrowserWindow|null} */ let overlayWin = null;
/** @type {BrowserWindow|null} */ let settingsWin = null;
/** @type {Tray|null} */ let tray = null;
let editMode = false;
let lastMetrics = null;

function workAreaFor(pos, size) {
  const displays = screen.getAllDisplays();
  const width = Math.max(size?.width || 400, 80);
  const height = Math.max(size?.height || 240, 60);
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
    const visible = displays.some((d) => {
      const a = d.bounds;
      return (
        pos.x + width > a.x + 40 &&
        pos.x < a.x + a.width - 40 &&
        pos.y + height > a.y + 20 &&
        pos.y < a.y + a.height - 20
      );
    });
    if (visible) return [pos, null];
  }
  const primary = screen.getPrimaryDisplay();
  const area = primary.workArea;
  const margin = 28;
  return [{ x: area.x + area.width - width - margin, y: area.y + margin }, primary.id];
}

function createOverlay() {
  const [pos] = workAreaFor(settings.position, settings.size);
  const size = settings.size || { width: 420, height: 240 };

  overlayWin = new BrowserWindow({
    width: Math.round(size.width),
    height: Math.round(size.height),
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: settings.alwaysOnTop,
    hasShadow: false,
    focusable: false,
    show: false,
    title: 'Pulse',
    icon: APP_ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  overlayWin.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setContentProtection(Boolean(settings.contentProtection));
  overlayWin.loadFile(path.join(__dirname, 'src', 'overlay.html'));

  overlayWin.once('ready-to-show', () => {
    if (!overlayWin) return;
    overlayWin.showInactive();
  });

  overlayWin.webContents.on('did-finish-load', () => {
    send(overlayWin, 'settings:changed', settings);
    send(overlayWin, 'overlay:edit-mode', editMode);
    if (lastMetrics) send(overlayWin, 'metrics', lastMetrics);
  });

  overlayWin.on('moved', () => {
    if (!overlayWin) return;
    const [x, y] = overlayWin.getPosition();
    settings.position = { x, y };
    saveSettings();
  });

  overlayWin.on('closed', () => { overlayWin = null; });

  applyMousePolicy();
  return overlayWin;
}

function createSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return settingsWin;
  }

  settingsWin = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Pulse — настройки',
    icon: APP_ICON,
    backgroundColor: '#131418',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#141519',
      symbolColor: '#c9cdd4',
      height: 44,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWin.loadFile(path.join(__dirname, 'src', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.webContents.on('did-finish-load', () => {
    send(settingsWin, 'settings:changed', settings);
    send(settingsWin, 'overlay:edit-mode', editMode);
    if (lastMetrics) send(settingsWin, 'metrics', lastMetrics);
  });
  settingsWin.on('closed', () => { settingsWin = null; });
  return settingsWin;
}

function send(win, channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function broadcast(channel, payload) {
  send(overlayWin, channel, payload);
  send(settingsWin, channel, payload);
}

function applyMousePolicy() {
  if (!overlayWin) return;
  const interactive = editMode || !settings.clickThrough;
  overlayWin.setIgnoreMouseEvents(!interactive, { forward: true });
  overlayWin.setFocusable(interactive);
}

function setEditMode(on) {
  editMode = Boolean(on);
  applyMousePolicy();
  broadcast('overlay:edit-mode', editMode);
  refreshTrayMenu();
}

/* ------------------------------------------------------------------ */
/* Размещение                                                          */
/* ------------------------------------------------------------------ */

function placeOverlay(where) {
  if (!overlayWin) return;
  const bounds = overlayWin.getBounds();
  const display = screen.getDisplayMatching(bounds) || screen.getPrimaryDisplay();
  const area = display.workArea;
  const margin = 28;
  let x = bounds.x;
  let y = bounds.y;

  switch (where) {
    case 'center':          x = area.x + (area.width - bounds.width) / 2; y = area.y + (area.height - bounds.height) / 2; break;
    case 'top-left':        x = area.x + margin; y = area.y + margin; break;
    case 'top-right':       x = area.x + area.width - bounds.width - margin; y = area.y + margin; break;
    case 'bottom-left':     x = area.x + margin; y = area.y + area.height - bounds.height - margin; break;
    case 'bottom-right':    x = area.x + area.width - bounds.width - margin; y = area.y + area.height - bounds.height - margin; break;
    case 'next-display': {
      const displays = screen.getAllDisplays();
      const idx = displays.findIndex((d) => d.id === display.id);
      const next = displays[(idx + 1) % displays.length];
      x = next.workArea.x + margin;
      y = next.workArea.y + margin;
      break;
    }
    default: break;
  }

  overlayWin.setPosition(Math.round(x), Math.round(y));
  settings.position = { x: Math.round(x), y: Math.round(y) };
  saveSettings();
}

function moveToDisplay(displayId) {
  if (!overlayWin) return;
  const display = screen.getAllDisplays().find((d) => String(d.id) === String(displayId));
  if (!display) return;
  const [w, h] = overlayWin.getSize();
  const x = display.workArea.x + Math.max(8, (display.workArea.width - w) / 2);
  const y = display.workArea.y + Math.max(8, (display.workArea.height - h) / 2);
  overlayWin.setPosition(Math.round(x), Math.round(y));
  settings.position = { x: Math.round(x), y: Math.round(y) };
  saveSettings();
}

/* ------------------------------------------------------------------ */
/* Трей                                                                */
/* ------------------------------------------------------------------ */

function trayImage() {
  const fromFile = nativeImage.createFromPath(APP_ICON);
  if (!fromFile.isEmpty()) return fromFile.resize({ width: 16, height: 16, quality: 'best' });
  return appIcon(16);
}

/** Рисует иконку приложения (скруглённый квадрат с кольцом). */
function appIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const radius = Math.max(2, size * 0.22);
  const cx = size / 2 - 0.5;
  const cy = size / 2 - 0.5;
  const outer = size * 0.33;
  const inner = size * 0.23;

  const insideRounded = (x, y) => {
    const m = Math.min(x, y, size - 1 - x, size - 1 - y);
    if (m >= radius) return true;
    const px = x < radius ? radius : size - 1 - radius;
    const py = y < radius ? radius : size - 1 - radius;
    return Math.hypot(x - px, y - py) <= radius;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      let r = 0; let g = 0; let b = 0; let a = 0;
      if (insideRounded(x, y)) { r = 0x24; g = 0x27; b = 0x2e; a = 255; }
      const d = Math.hypot(x - cx, y - cy);
      if ((d <= outer && d >= inner) || d <= inner * 0.4) { r = 0x7a; g = 0xa2; b = 0xf7; a = 255; }
      buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = a;
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function refreshTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: 'Настройки…', click: () => createSettingsWindow() },
    { type: 'separator' },
    {
      label: 'Оверлей виден',
      type: 'checkbox',
      checked: Boolean(overlayWin && overlayWin.isVisible()),
      click: (item) => {
        if (!overlayWin) createOverlay();
        else if (item.checked) overlayWin.showInactive();
        else overlayWin.hide();
        refreshTrayMenu();
      },
    },
    {
      label: 'Перемещение',
      type: 'checkbox',
      checked: editMode,
      click: (item) => setEditMode(item.checked),
    },
    {
      label: 'Клики сквозь оверлей',
      type: 'checkbox',
      checked: settings.clickThrough,
      click: (item) => updateSettings({ clickThrough: item.checked }),
    },
    {
      label: 'Поверх всех окон',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => updateSettings({ alwaysOnTop: item.checked }),
    },
    { type: 'separator' },
    {
      label: 'Запускать при входе',
      type: 'checkbox',
      checked: settings.autostart,
      click: (item) => updateSettings({ autostart: item.checked }),
    },
    { type: 'separator' },
    { label: 'Выход', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip('Pulse — показатели системы');
}

function createTray() {
  try {
    tray = new Tray(trayImage());
  } catch (err) {
    console.warn('[pulse] трей недоступен:', err.message);
    return;
  }
  tray.on('click', () => {
    if (settingsWin && !settingsWin.isDestroyed() && settingsWin.isVisible()) {
      settingsWin.hide();
    } else {
      createSettingsWindow();
    }
  });
  refreshTrayMenu();
}

/* ------------------------------------------------------------------ */
/* Сбор метрик                                                         */
/* ------------------------------------------------------------------ */

let metricsTimer = null;
let collecting = false;
let prevNet = null;
let prevFs = null;
let prevTime = 0;

const heavy = { gpu: null, gpuBusy: false, gpuAt: 0 };
const proc = { top: null, busy: false, topAt: 0 };
const cpuExtra = { speed: null, temp: null, busy: false, at: 0 };

const EXCLUDE_IFACE = /(loopback|teredo|isatap|bluetooth|vethernet \(hyper-v\))/i;

function rate(currentBytes, previousBytes, dtMs) {
  if (!Number.isFinite(currentBytes) || !Number.isFinite(previousBytes) || dtMs <= 0) return 0;
  return Math.max(0, (currentBytes - previousBytes) / (dtMs / 1000));
}

function refreshGpu() {
  if (!si || heavy.gpuBusy) return;
  heavy.gpuBusy = true;
  si.graphics().then((g) => {
    const controllers = Array.isArray(g.controllers) ? g.controllers : [];
    const withUtil = controllers.filter((c) => Number.isFinite(c.utilizationGpu));
    const chosen = withUtil[0] || controllers[0] || null;
    if (chosen) {
      heavy.gpu = {
        value: Number.isFinite(chosen.utilizationGpu) ? chosen.utilizationGpu : null,
        name: String(chosen.model || chosen.vendor || 'GPU').replace(/\s+/g, ' ').trim(),
        memoryUsed: Number.isFinite(chosen.memoryUsed) ? chosen.memoryUsed : null,
        memoryTotal: Number.isFinite(chosen.memoryTotal) ? chosen.memoryTotal : null,
        temp: Number.isFinite(chosen.temperatureGpu) ? chosen.temperatureGpu : null,
      };
    }
    heavy.gpuAt = Date.now();
  }).catch(() => {}).finally(() => { heavy.gpuBusy = false; });
}

function refreshTopProcess() {
  if (!si || proc.busy) return;
  proc.busy = true;
  si.processes().then((p) => {
    const list = Array.isArray(p.list) ? p.list : [];
    let best = null;
    for (const item of list) {
      const cpu = Number(item.cpu) || 0;
      if (!best || cpu > best.cpu) {
        best = { name: item.name || item.command || '—', cpu, mem: Number(item.mem) || 0 };
      }
    }
    if (best) proc.top = best;
    proc.topAt = Date.now();
  }).catch(() => {}).finally(() => { proc.busy = false; });
}

function refreshCpuExtra() {
  if (!si || cpuExtra.busy) return;
  cpuExtra.busy = true;
  const jobs = [
    si.cpuCurrentSpeed().catch(() => null),
    si.cpuTemperature().catch(() => null),
  ];
  Promise.all(jobs).then(([speed, temp]) => {
    if (speed) cpuExtra.speed = speed;
    if (temp) cpuExtra.temp = temp;
    cpuExtra.at = Date.now();
  }).finally(() => { cpuExtra.busy = false; });
}

async function collect() {
  if (!si) return;
  const m = settings.metrics;
  const now = Date.now();
  const dt = now - prevTime;

  let load = null; let mem = null; let fsStats = null; let net = null;
  await Promise.all([
    si.currentLoad().then((v) => { load = v; }).catch(() => {}),
    si.mem().then((v) => { mem = v; }).catch(() => {}),
    si.fsStats().then((v) => { fsStats = v; }).catch(() => {}),
    si.networkStats().then((v) => { net = v; }).catch(() => {}),
  ]);

  if (m.gpu && now - heavy.gpuAt > 2000) refreshGpu();
  if (m.top && now - proc.topAt > 3000) refreshTopProcess();
  if (now - cpuExtra.at > 5000) refreshCpuExtra();

  // Диск: считаем скорость по приросту счётчиков.
  let diskRead = 0; let diskWrite = 0;
  if (fsStats && Number.isFinite(fsStats.rx_bytes) && Number.isFinite(fsStats.wx_bytes)) {
    if (prevFs && dt > 0) {
      diskRead = rate(fsStats.rx_bytes, prevFs.rx, dt);
      diskWrite = rate(fsStats.wx_bytes, prevFs.wx, dt);
    }
    prevFs = { rx: fsStats.rx_bytes, wx: fsStats.wx_bytes };
  }

  // Сеть: суммируем прирост по всем активным интерфейсам.
  let netDown = 0; let netUp = 0;
  if (Array.isArray(net)) {
    let rx = 0; let tx = 0;
    for (const iface of net) {
      if (EXCLUDE_IFACE.test(iface.iface || '')) continue;
      if (Number.isFinite(iface.rx_bytes)) rx += iface.rx_bytes;
      if (Number.isFinite(iface.tx_bytes)) tx += iface.tx_bytes;
    }
    if (prevNet && dt > 0) {
      netDown = rate(rx, prevNet.rx, dt);
      netUp = rate(tx, prevNet.tx, dt);
    }
    prevNet = { rx, tx };
  }
  prevTime = now;

  const totalMem = mem && Number.isFinite(mem.total) ? mem.total : 0;
  const activeMem = mem ? (Number.isFinite(mem.active) ? mem.active : mem.used) : 0;
  const memPercent = totalMem > 0 ? (activeMem / totalMem) * 100 : 0;

  const cpuSpeed = cpuExtra.speed && Number.isFinite(cpuExtra.speed.avg) ? `${cpuExtra.speed.avg.toFixed(1)} ГГц` : '';
  const cpuTemp = cpuExtra.temp && Number.isFinite(cpuExtra.temp.main) && cpuExtra.temp.main > 0
    ? `${Math.round(cpuExtra.temp.main)}°`
    : '';

  const payload = {
    ts: now,
    cpu: {
      value: load && Number.isFinite(load.currentLoad) ? load.currentLoad : 0,
      detail: [cpuSpeed, cpuTemp].filter(Boolean).join(' · '),
    },
    memory: {
      value: memPercent,
      used: activeMem,
      total: totalMem,
      detail: `${(activeMem / 1024 ** 3).toFixed(1)} / ${(totalMem / 1024 ** 3).toFixed(1)} ГБ`,
    },
    gpu: heavy.gpu
      ? {
        value: heavy.gpu.value,
        detail: heavy.gpu.temp ? `${heavy.gpu.temp}°` : (heavy.gpu.name || '').slice(0, 26),
      }
      : null,
    disk: { read: diskRead, write: diskWrite },
    network: { down: netDown, up: netUp },
    top: proc.top ? { name: proc.top.name, cpu: proc.top.cpu } : null,
  };

  lastMetrics = payload;
  broadcast('metrics', payload);
}

function scheduleMetrics() {
  clearTimeout(metricsTimer);
  metricsTimer = setTimeout(async () => {
    if (!collecting) {
      collecting = true;
      try { await collect(); } catch (err) { console.warn('[pulse] метрики:', err.message); }
      collecting = false;
    }
    scheduleMetrics();
  }, Math.max(400, settings.refreshMs));
}

/* ------------------------------------------------------------------ */
/* Настройки: применение                                               */
/* ------------------------------------------------------------------ */

function updateSettings(patch) {
  const before = settings;
  settings = sanitize(deepMerge(settings, patch));
  saveSettings();

  if (before.alwaysOnTop !== settings.alwaysOnTop && overlayWin) {
    overlayWin.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
  }
  if (before.contentProtection !== settings.contentProtection && overlayWin) {
    overlayWin.setContentProtection(Boolean(settings.contentProtection));
  }
  if (before.clickThrough !== settings.clickThrough) applyMousePolicy();
  if (before.autostart !== settings.autostart) {
    try {
      app.setLoginItemSettings({ openAtLogin: settings.autostart, path: process.execPath, args: [] });
    } catch { /* ignore */ }
  }
  if (before.refreshMs !== settings.refreshMs) scheduleMetrics();

  broadcast('settings:changed', settings);
  refreshTrayMenu();
  return settings;
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:update', (_e, patch) => updateSettings(patch || {}));
  ipcMain.handle('settings:reset', () => {
    settings = structuredClone(DEFAULTS);
    saveSettings();
    if (overlayWin) overlayWin.setAlwaysOnTop(settings.alwaysOnTop, 'screen-saver');
    applyMousePolicy();
    broadcast('settings:changed', settings);
    refreshTrayMenu();
    placeOverlay('center');
    return settings;
  });

  ipcMain.handle('overlay:edit-state', () => editMode);
  ipcMain.on('overlay:set-edit', (_e, on) => setEditMode(on));

  ipcMain.on('overlay:size', (_e, size) => {
    if (!overlayWin || !size) return;
    const width = clamp(size.w, 80, 2000, 400);
    const height = clamp(size.h, 60, 1400, 240);
    const [cw, ch] = overlayWin.getContentSize();
    if (Math.abs(cw - width) <= 1 && Math.abs(ch - height) <= 1) return;
    overlayWin.setContentSize(Math.round(width), Math.round(height));
    settings.size = { width: Math.round(width), height: Math.round(height) };
    saveSettings();
  });

  ipcMain.handle('overlay:place', (_e, where) => { placeOverlay(String(where || 'center')); return true; });
  ipcMain.handle('overlay:display', (_e, id) => { moveToDisplay(id); return true; });
  ipcMain.handle('display:list', () => screen.getAllDisplays().map((d, i) => ({
    id: String(d.id),
    label: `Экран ${i + 1} — ${d.size.width}×${d.size.height}${d.internal ? ' (встроенный)' : ''}`,
    primary: d.id === screen.getPrimaryDisplay().id,
  })));

  ipcMain.on('app:open-settings', () => createSettingsWindow());
  ipcMain.on('app:quit', () => { app.isQuitting = true; app.quit(); });
  ipcMain.handle('app:autostart', (_e, on) => updateSettings({ autostart: Boolean(on) }));
  ipcMain.on('overlay:toggle-visible', () => {
    if (!overlayWin) return;
    if (overlayWin.isVisible()) overlayWin.hide();
    else overlayWin.showInactive();
    refreshTrayMenu();
  });
}

/* ------------------------------------------------------------------ */
/* Запуск                                                              */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => createSettingsWindow());

  app.whenReady().then(() => {
    settings = loadSettings();
    app.setAppUserModelId('com.pulse.overlay');

    registerIpc();
    createOverlay();
    createSettingsWindow();
    createTray();

    globalShortcut.register('Control+Alt+O', () => setEditMode(!editMode));
    globalShortcut.register('Control+Alt+H', () => {
      if (!overlayWin) return;
      if (overlayWin.isVisible()) overlayWin.hide();
      else overlayWin.showInactive();
      refreshTrayMenu();
    });
    globalShortcut.register('Control+Alt+S', () => createSettingsWindow());

    scheduleMetrics();

    if (SMOKE) {
      setTimeout(async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const run = (win, code) => win.webContents.executeJavaScript(code, true);
        try {
          if (!lastMetrics) await collect();
          console.log('SMOKE_METRICS ' + JSON.stringify(lastMetrics));
          console.log('SMOKE_SIZE ' + JSON.stringify(overlayWin ? overlayWin.getBounds() : null));
          console.log('SMOKE_CONTENT ' + JSON.stringify(overlayWin ? overlayWin.getContentSize() : null));

          const overlayInfo = await run(overlayWin, `(() => {
            const c = document.getElementById('card');
            const r = c.getBoundingClientRect();
            return {
              card: { w: Math.round(r.width), h: Math.round(r.height) },
              body: { w: document.body.scrollWidth, h: document.body.scrollHeight },
              view: c.dataset.view,
              rings: document.querySelectorAll('.p-ring').length,
              ringValues: [...document.querySelectorAll('.p-ring-value')].map((n) => n.textContent),
              labels: [...document.querySelectorAll('.p-ring-label')].map((n) => n.textContent),
              text: c.innerText,
            };
          })()`);

          const settingsInfo = await run(settingsWin, `(() => {
            const p = document.querySelector('#preview-card');
            const r = p.getBoundingClientRect();
            return {
              sections: document.querySelectorAll('.section').length,
              activeSection: document.querySelector('.section.active')?.id || null,
              metrics: document.querySelectorAll('.metric-card').length,
              metricsOn: document.querySelectorAll('.metric-card.on').length,
              themes: document.querySelectorAll('.theme-card').length,
              previewIsWidget: p.classList.contains('pulse'),
              preview: { w: Math.round(r.width), h: Math.round(r.height) },
            };
          })()`);

          // Переключаем вид на «полосы».
          await run(settingsWin, `document.querySelector('#view-seg button[data-view="bars"]').click()`);
          await wait(500);
          const bars = await run(overlayWin, `({
            bars: document.querySelectorAll('.p-bar-row').length,
            text: document.getElementById('card').innerText,
          })`);

          // Включаем диск и сеть.
          await run(settingsWin, `document.querySelector('.metric-card[data-metric="disk"]').click();
            document.querySelector('.metric-card[data-metric="network"]').click();`);
          await wait(700);
          const withIo = await run(overlayWin, `({
            bars: document.querySelectorAll('.p-bar-row').length,
            text: document.getElementById('card').innerText,
          })`);

          // Меняем тему.
          await run(settingsWin, `document.querySelector('.theme-card[data-theme="midnight"]').click()`);
          await wait(400);
          const theme = await run(overlayWin, `(() => {
            const cs = getComputedStyle(document.getElementById('card'));
            return { bg: cs.getPropertyValue('--bg').trim(), accent: cs.getPropertyValue('--accent').trim() };
          })()`);

          // Остальные виды.
          const viewCounts = {};
          for (const view of ['percent', 'compact', 'rings']) {
            await run(settingsWin, `document.querySelector('#view-seg button[data-view="${view}"]').click()`);
            await wait(420);
            viewCounts[view] = await run(overlayWin, `({
              pct: document.querySelectorAll('.p-pct').length,
              chip: document.querySelectorAll('.p-chip').length,
              ring: document.querySelectorAll('.p-ring').length,
              bar: document.querySelectorAll('.p-bar-row').length,
              ringFit: [...document.querySelectorAll('.p-ring-num')].map((n) => {
                const v = n.querySelector('.p-ring-value');
                if (v) v.textContent = '100';
                n.classList.add('compact');
                const outer = n.closest('.p-ring-outer').getBoundingClientRect();
                const box = n.getBoundingClientRect();
                return {
                  text: n.innerText,
                  w: Math.round(box.width * 10) / 10,
                  avail: Math.round((outer.width - 32) * 10) / 10,
                  fits: box.width <= outer.width - 32 + 0.5,
                };
              }),
            })`);
          }

          // Режим перемещения.
          setEditMode(true);
          await wait(250);
          const editOn = await run(overlayWin, `document.body.classList.contains('edit')`);
          setEditMode(false);
          await wait(250);
          const editOff = await run(overlayWin, `document.body.classList.contains('edit')`);

          // Своя тема через модальное окно.
          await run(settingsWin, `document.getElementById('btn-new-theme').click()`);
          await run(settingsWin, `(() => {
            const n = document.getElementById('theme-name');
            n.value = 'Проверка';
            n.dispatchEvent(new Event('input'));
            document.getElementById('theme-save').click();
            return true;
          })()`);
          await wait(500);
          const customTheme = { id: settings.theme, saved: Object.keys(settings.customThemes).length };
          await run(settingsWin, `(() => {
            const card = [...document.querySelectorAll('.theme-card')].find((c) => c.dataset.theme.startsWith('custom-'));
            card.querySelector('.theme-delete').click();
            return true;
          })()`);
          await wait(500);
          const afterDelete = { theme: settings.theme, saved: Object.keys(settings.customThemes).length };

          // Оформление: тень, рамка, свечение, скругление, акцент, заголовок.
          await run(settingsWin, `(() => {
            for (const [id, value] of [['shadow', false], ['border', false], ['glow', false]]) {
              const el = document.getElementById(id);
              if (el.checked !== value) { el.checked = value; el.dispatchEvent(new Event('change')); }
            }
            const r = document.getElementById('radius');
            r.value = '6'; r.dispatchEvent(new Event('input'));
            const a = document.getElementById('accent-override');
            a.value = '#ff6b6b'; a.dispatchEvent(new Event('input'));
            const t = document.getElementById('header-text');
            t.value = 'МОНИТОР'; t.dispatchEvent(new Event('input'));
            return true;
          })()`);
          await wait(700);
          const decor = await run(overlayWin, `(() => {
            const c = document.getElementById('card');
            const cs = getComputedStyle(c);
            return {
              classes: c.className,
              shadow: cs.boxShadow,
              borderColor: cs.borderTopColor,
              radius: cs.getPropertyValue('--radius').trim(),
              accent: cs.getPropertyValue('--accent').trim(),
              header: document.querySelector('.p-title').textContent,
            };
          })()`);

          await run(settingsWin, `document.getElementById('accent-clear').click()`);
          await wait(400);
          const accentReset = await run(overlayWin,
            `getComputedStyle(document.getElementById('card')).getPropertyValue('--accent').trim()`);

          // Размещение по углам экрана.
          placeOverlay('top-left');
          await wait(300);
          const placed = overlayWin.getBounds();

          console.log('SMOKE_DOM ' + JSON.stringify({
            overlayInfo, settingsInfo, bars, withIo, theme,
            viewCounts, editOn, editOff, customTheme, afterDelete, decor, accentReset, placed,
          }));

          if (overlayWin) {            const shot = await overlayWin.webContents.capturePage();
            fs.writeFileSync(path.join(process.env.TEMP || '.', 'pulse-overlay.png'), shot.toPNG());
          }
          if (settingsWin) {
            const shot = await settingsWin.webContents.capturePage();
            fs.writeFileSync(path.join(process.env.TEMP || '.', 'pulse-settings.png'), shot.toPNG());
          }

          // Возвращаем настройки по умолчанию, чтобы проверка не меняла рабочий конфиг.
          settings = structuredClone(DEFAULTS);
          saveSettings();
          await wait(300);

          console.log('SMOKE_OK');
        } catch (err) {
          console.error('SMOKE_FAIL', err);
        }
        app.isQuitting = true;
        app.quit();
      }, 6000);
    }
  });

  app.on('window-all-closed', () => {
    if (!app.isQuitting) return; // живём в трее
    app.quit();
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
}

process.on('uncaughtException', (err) => console.error('[pulse] uncaught:', err));
process.on('unhandledRejection', (err) => console.error('[pulse] rejection:', err));
