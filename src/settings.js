import { createWidget } from './widget.js';
import {
  applyTheme, resolveTheme, allThemes, COLOR_KEYS, COLOR_LABELS, BUILTIN_THEMES,
} from './themes.js';

const METRIC_DEFS = [
  { id: 'cpu', glyph: 'ЦП', title: 'Процессор', desc: 'Загрузка и частота' },
  { id: 'memory', glyph: 'ОЗУ', title: 'Память', desc: 'Использование ОЗУ' },
  { id: 'gpu', glyph: 'ГП', title: 'Видеокарта', desc: 'Загрузка и температура' },
  { id: 'disk', glyph: 'ДСК', title: 'Диск', desc: 'Чтение и запись' },
  { id: 'network', glyph: 'СЕТ', title: 'Сеть', desc: 'Входящий и исходящий трафик' },
  { id: 'top', glyph: 'ТОП', title: 'Активный процесс', desc: 'Наибольшая нагрузка ЦП' },
];

let S = null;
let draftColors = null;
let editMode = false;
let themeSignature = '';

const preview = createWidget(document.getElementById('preview-card'), { preview: true });

/* ------------------------------------------------------------ утилиты */

function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const [key, value] of Object.entries(patch || {})) {
    if (key === 'customThemes') {
      out[key] = { ...(value || {}) };
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = deepMerge(typeof base?.[key] === 'object' && base[key] !== null ? base[key] : {}, value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

let pendingPatch = {};
let flushQueued = false;

function send(patch) {
  pendingPatch = deepMerge(pendingPatch, patch);
  if (flushQueued) return;
  flushQueued = true;
  // setTimeout, а не requestAnimationFrame: в фоновом окне rAF может тормозить.
  setTimeout(async () => {
    const payload = pendingPatch;
    pendingPatch = {};
    flushQueued = false;
    try {
      S = await window.pulse.updateSettings(payload);
      render();
    } catch (err) {
      console.error('[pulse settings]', err);
    }
  }, 0);
}

function mergeLocal(patch) {
  S = deepMerge(S, patch);
  render();
  send(patch);
}

/** Каскадное появление кнопок и карточек при открытии окна настроек. */
function playIntro() {
  const nodes = document.querySelectorAll([
    '.nav-item', '.metric-card', '.btn', '.switch-row', '.segmented',
    '.place-grid', '.section-head', '.note', '.theme-card',
  ].join(','));
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.body.classList.remove('booting');
    return;
  }
  // Перезапускаем анимацию в момент, когда настройки уже загружены.
  document.body.classList.remove('booting');
  void document.body.offsetWidth;
  document.body.classList.add('booting');
  const counters = new Map();
  for (const node of nodes) {
    const parent = node.parentElement;
    const index = counters.get(parent) || 0;
    node.style.setProperty('--i', String(Math.min(index, 12)));
    counters.set(parent, index + 1);
  }
  setTimeout(() => {
    document.body.classList.remove('booting');
    for (const node of nodes) node.style.removeProperty('--i');
  }, 1500);
}

function toast(message) {
  const node = document.getElementById('toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(node._t);
  node._t = setTimeout(() => node.classList.remove('show'), 1800);
}

const isColor = (value) => /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i.test(String(value || '').trim());

/* ------------------------------------------------------------ разметка */

function buildMetricCards() {
  const grid = document.getElementById('metric-grid');
  grid.textContent = '';
  for (const def of METRIC_DEFS) {
    const card = document.createElement('div');
    card.className = 'metric-card';
    card.dataset.metric = def.id;
    card.setAttribute('role', 'checkbox');
    card.tabIndex = 0;

    const ico = document.createElement('span');
    ico.className = 'metric-ico';
    ico.textContent = def.glyph;

    const text = document.createElement('span');
    text.className = 'metric-text';
    const title = document.createElement('span');
    title.className = 'metric-title';
    title.textContent = def.title;
    const desc = document.createElement('span');
    desc.className = 'metric-desc';
    desc.textContent = def.desc;
    text.append(title, desc);

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'switch';
    toggle.tabIndex = -1;

    card.append(ico, text, toggle);

    const flip = () => mergeLocal({ metrics: { [def.id]: !S.metrics[def.id] } });
    card.addEventListener('click', flip);
    card.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); flip(); }
    });

    grid.append(card);
  }
}

function buildColorFields() {
  const wrap = document.getElementById('theme-colors');
  const TEXT_ONLY = new Set(['track', 'border']); // полупрозрачные значения: только текст
  wrap.textContent = '';
  for (const key of COLOR_KEYS) {
    const field = document.createElement('div');
    field.className = 'color-field';

    const text = document.createElement('input');
    text.type = 'text';
    text.className = 'text-input color-text';
    text.dataset.key = key;
    text.spellcheck = false;

    const label = document.createElement('label');
    label.textContent = COLOR_LABELS[key];

    if (TEXT_ONLY.has(key)) {
      field.append(text, label);
    } else {
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.dataset.key = key;
      picker.addEventListener('input', () => {
        draftColors[key] = picker.value;
        text.value = picker.value;
        updateDraftPreview();
      });
      field.append(picker, text, label);
    }

    text.addEventListener('input', () => {
      if (isColor(text.value)) {
        draftColors[key] = text.value.trim();
        const picker = field.querySelector('input[type="color"]');
        if (picker && /^#/.test(text.value.trim())) picker.value = text.value.trim();
        updateDraftPreview();
      }
    });

    wrap.append(field);
  }
}

function updateDraftPreview() {
  applyTheme(document.getElementById('draft-preview'), { colors: draftColors });
  for (const node of document.querySelectorAll('#theme-colors input')) {
    const key = node.dataset.key;
    if (node.type === 'color') node.value = toHex(draftColors[key]) || '#000000';
    else if (document.activeElement !== node) node.value = draftColors[key];
  }
}

function toHex(value) {
  const str = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(str)) return str;
  if (/^#[0-9a-f]{3}$/i.test(str)) {
    return `#${str.slice(1).split('').map((c) => c + c).join('')}`;
  }
  const m = str.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (m) {
    const hex = (n) => Number(n).toString(16).padStart(2, '0');
    return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
  }
  return '#888888';
}

/* ------------------------------------------------------------- рендер */

function renderMetricCards() {
  for (const card of document.querySelectorAll('.metric-card')) {
    const on = Boolean(S.metrics[card.dataset.metric]);
    card.classList.toggle('on', on);
    card.setAttribute('aria-checked', String(on));
    const toggle = card.querySelector('input.switch');
    if (toggle.checked !== on) toggle.checked = on;
  }
}

function renderView() {
  for (const button of document.querySelectorAll('#view-seg button')) {
    button.classList.toggle('active', button.dataset.view === S.view);
    button.setAttribute('aria-selected', String(button.dataset.view === S.view));
  }
}

function renderRange(input, id, value, suffix = '%') {
  input.value = String(value);
  const pct = ((value - Number(input.min)) / (Number(input.max) - Number(input.min))) * 100;
  input.style.setProperty('--p', `${pct}%`);
  document.getElementById(id).textContent = `${Math.round(value)}${suffix}`;
}

function renderThemes() {
  const grid = document.getElementById('theme-grid');
  const signature = JSON.stringify({
    theme: S.theme,
    custom: Object.keys(S.customThemes).map((k) => [k, S.customThemes[k].name]),
  });
  if (signature !== themeSignature) {
    themeSignature = signature;
    grid.textContent = '';
    for (const theme of allThemes(S)) {
      const card = document.createElement('button');
      card.className = 'theme-card';
      card.dataset.theme = theme.id;
      card.type = 'button';

      const swatch = document.createElement('span');
      swatch.className = 'theme-swatch';
      swatch.style.background = `linear-gradient(150deg, ${theme.colors.bg}, ${theme.colors.bg2})`;
      swatch.style.setProperty('--sw-accent', theme.colors.accent);
      swatch.style.setProperty('--sw-accent2', theme.colors.accent2);
      swatch.style.setProperty('--sw-text', theme.colors.text);
      const ring = document.createElement('span');
      ring.className = 'theme-ring';
      swatch.append(ring);

      const meta = document.createElement('span');
      meta.className = 'theme-meta';
      const textWrap = document.createElement('span');
      const name = document.createElement('span');
      name.className = 'theme-name';
      name.textContent = theme.name;
      const desc = document.createElement('span');
      desc.className = 'theme-desc';
      desc.textContent = theme.desc || '';
      textWrap.append(name, desc);
      meta.append(textWrap);
      card.append(swatch, meta);

      if (theme.custom) {
        const del = document.createElement('span');
        del.className = 'theme-delete';
        del.textContent = '✕';
        del.title = 'Удалить тему';
        del.addEventListener('click', (event) => {
          event.stopPropagation();
          const customThemes = { ...S.customThemes };
          delete customThemes[theme.id];
          mergeLocal({ customThemes, theme: S.theme === theme.id ? 'graphite' : S.theme });
          toast('Тема удалена');
        });
        card.append(del);
      }

      card.addEventListener('click', () => mergeLocal({ theme: theme.id }));
      grid.append(card);
    }
  }

  for (const card of grid.querySelectorAll('.theme-card')) {
    card.classList.toggle('active', card.dataset.theme === S.theme);
  }
}

function renderWindow() {
  for (const id of ['click-through', 'always-on-top', 'content-protection', 'autostart']) {
    const key = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const input = document.getElementById(id);
    if (input.checked !== Boolean(S[key])) input.checked = Boolean(S[key]);
  }
  const label = editMode ? 'Заблокировать перемещение' : 'Разблокировать перемещение';
  document.getElementById('btn-edit-mode').textContent = label;
  document.getElementById('btn-lock').textContent = label;
}

function render() {
  const theme = resolveTheme(S);
  const accent = S.accentOverride || theme.colors.accent;
  document.documentElement.style.setProperty('--accent', accent);
  document.documentElement.style.setProperty('--accent2', theme.colors.accent2);

  preview.setSettings(S);
  renderMetricCards();
  renderView();
  renderThemes();
  renderWindow();

  const opacity = document.getElementById('opacity');
  if (document.activeElement !== opacity) renderRange(opacity, 'opacity-val', Math.round(S.opacity * 100));
  const scale = document.getElementById('scale');
  if (document.activeElement !== scale) renderRange(scale, 'scale-val', Math.round(S.scale * 100));
  const radius = document.getElementById('radius');
  if (document.activeElement !== radius) renderRange(radius, 'radius-val', S.radius, 'px');

  const refresh = document.getElementById('refresh');
  if (document.activeElement !== refresh && refresh.value !== String(S.refreshMs)) refresh.value = String(S.refreshMs);

  const header = document.getElementById('show-header');
  if (header.checked !== Boolean(S.showHeader)) header.checked = Boolean(S.showHeader);

  for (const id of ['shadow', 'border', 'glow']) {
    const input = document.getElementById(id);
    if (input.checked !== Boolean(S[id])) input.checked = Boolean(S[id]);
  }

  const headerText = document.getElementById('header-text');
  if (document.activeElement !== headerText && headerText.value !== S.headerText) headerText.value = S.headerText;

  const accentInput = document.getElementById('accent-override');
  if (document.activeElement !== accentInput) accentInput.value = S.accentOverride || theme.colors.accent;
  document.getElementById('accent-value').textContent = S.accentOverride ? S.accentOverride : 'из темы';
}

/* --------------------------------------------------------------- события */

function bindNav() {
  for (const item of document.querySelectorAll('.nav-item')) {
    item.addEventListener('click', () => {
      for (const other of document.querySelectorAll('.nav-item')) other.classList.toggle('active', other === item);
      for (const section of document.querySelectorAll('.section')) {
        section.classList.toggle('active', section.id === `section-${item.dataset.section}`);
      }
    });
  }
}

function bindControls() {
  document.getElementById('view-seg').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-view]');
    if (button) mergeLocal({ view: button.dataset.view });
  });

  const opacity = document.getElementById('opacity');
  opacity.addEventListener('input', () => {
    renderRange(opacity, 'opacity-val', Number(opacity.value));
    S = deepMerge(S, { opacity: Number(opacity.value) / 100 });
    preview.setSettings(S);
    send({ opacity: Number(opacity.value) / 100 });
  });

  const scale = document.getElementById('scale');
  scale.addEventListener('input', () => {
    renderRange(scale, 'scale-val', Number(scale.value));
    S = deepMerge(S, { scale: Number(scale.value) / 100 });
    preview.setSettings(S);
    send({ scale: Number(scale.value) / 100 });
  });

  document.getElementById('refresh').addEventListener('change', (event) => {
    mergeLocal({ refreshMs: Number(event.target.value) });
  });

  document.getElementById('show-header').addEventListener('change', (event) => {
    mergeLocal({ showHeader: event.target.checked });
  });

  for (const id of ['shadow', 'border', 'glow']) {
    document.getElementById(id).addEventListener('change', (event) => {
      mergeLocal({ [id]: event.target.checked });
    });
  }

  const headerText = document.getElementById('header-text');
  headerText.addEventListener('input', () => {
    S = deepMerge(S, { headerText: headerText.value.slice(0, 24) });
    preview.setSettings(S);
    send({ headerText: headerText.value.slice(0, 24) });
  });

  const radius = document.getElementById('radius');
  radius.addEventListener('input', () => {
    renderRange(radius, 'radius-val', Number(radius.value), 'px');
    S = deepMerge(S, { radius: Number(radius.value) });
    preview.setSettings(S);
    send({ radius: Number(radius.value) });
  });

  const accentInput = document.getElementById('accent-override');
  accentInput.addEventListener('input', () => {
    mergeLocal({ accentOverride: accentInput.value });
  });

  document.getElementById('accent-clear').addEventListener('click', () => {
    mergeLocal({ accentOverride: null });
    toast('Акцент снова из темы');
  });

  for (const id of ['click-through', 'always-on-top', 'content-protection', 'autostart']) {
    const key = id.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    document.getElementById(id).addEventListener('change', (event) => {
      mergeLocal({ [key]: event.target.checked });
    });
  }

  document.getElementById('place-grid').addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-place]');
    if (!button) return;
    await window.pulse.place(button.dataset.place);
    toast('Виджет перемещён');
  });

  document.getElementById('display-select').addEventListener('change', (event) => {
    window.pulse.moveToDisplay(event.target.value);
  });

  const toggleEdit = () => window.pulse.setEditMode(!editMode);
  document.getElementById('btn-edit-mode').addEventListener('click', toggleEdit);
  document.getElementById('btn-lock').addEventListener('click', toggleEdit);

  document.getElementById('btn-hide').addEventListener('click', () => window.pulse.toggleOverlay());

  document.getElementById('btn-quit').addEventListener('click', () => window.pulse.quit());

  document.getElementById('btn-reset').addEventListener('click', async () => {
    if (!window.confirm('Сбросить все настройки к значениям по умолчанию?')) return;
    S = await window.pulse.resetSettings();
    themeSignature = '';
    render();
    toast('Настройки сброшены');
  });
}

function bindThemeModal() {
  const modal = document.getElementById('theme-modal');

  const open = () => {
    const current = resolveTheme(S);
    draftColors = { ...current.colors };
    document.getElementById('theme-name').value = 'Моя тема';
    updateDraftPreview();
    modal.hidden = false;
  };

  const close = () => { modal.hidden = true; };

  document.getElementById('btn-new-theme').addEventListener('click', open);
  document.getElementById('theme-cancel').addEventListener('click', close);
  document.getElementById('theme-cancel-2').addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target.dataset.close) close(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !modal.hidden) close(); });

  document.getElementById('theme-save').addEventListener('click', () => {
    const name = (document.getElementById('theme-name').value || 'Моя тема').trim().slice(0, 28);
    const id = `custom-${Date.now()}`;
    const customThemes = { ...S.customThemes, [id]: { name, colors: { ...draftColors } } };
    mergeLocal({ customThemes, theme: id });
    close();
    toast('Тема сохранена');
  });
}

async function loadDisplays() {
  const select = document.getElementById('display-select');
  try {
    const displays = await window.pulse.listDisplays();
    select.textContent = '';
    for (const display of displays) {
      const option = document.createElement('option');
      option.value = display.id;
      option.textContent = `${display.label}${display.primary ? ' · основной' : ''}`;
      select.append(option);
    }
  } catch (err) {
    console.error('[pulse settings] displays', err);
  }
}

async function init() {
  S = await window.pulse.getSettings();
  buildMetricCards();
  buildColorFields();
  bindNav();
  bindControls();
  bindThemeModal();
  render();
  await loadDisplays();

  editMode = await window.pulse.getEditMode();
  renderWindow();
  playIntro();

  window.pulse.onSettings((next) => {
    S = next;
    render();
  });
  window.pulse.onMetrics((data) => preview.setData(data));
  window.pulse.onEditMode((on) => {
    editMode = on;
    renderWindow();
  });
}

init().catch((err) => console.error('[pulse settings]', err));
