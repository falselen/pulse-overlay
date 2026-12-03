// Виджет показателей. Один и тот же код рисует оверлей и предпросмотр в настройках.

import { applyTheme, resolveTheme } from './themes.js';

const ORDER = ['cpu', 'memory', 'gpu', 'disk', 'network', 'top'];
const LABEL = {
  cpu: 'ЦП',
  memory: 'ОЗУ',
  gpu: 'ГП',
  disk: 'Диск',
  network: 'Сеть',
  top: 'Процесс',
};
const TITLE = {
  cpu: 'Процессор',
  memory: 'Память',
  gpu: 'Видеокарта',
  disk: 'Диск',
  network: 'Сеть',
  top: 'Процесс',
};

const RING_R = 28;
const RING_C = 2 * Math.PI * RING_R;

function approach(current, target, k) {
  const next = current + (target - current) * k;
  return Math.abs(next - target) < 0.02 ? target : next;
}

function formatSpeed(mbps) {
  const v = Math.max(0, mbps);
  if (v >= 1024) return `${(v / 1024).toFixed(2)} ГБ/с`;
  if (v >= 100) return `${v.toFixed(0)} МБ/с`;
  return `${v.toFixed(1)} МБ/с`;
}

function formatPercent(value) {
  return `${Math.round(Math.max(0, Math.min(100, value)))}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function createWidget(card, opts = {}) {
  const preview = Boolean(opts.preview);
  card.classList.add('pulse');

  const head = el('div', 'p-head');
  const dot = el('span', 'p-dot');
  const title = el('span', 'p-title', 'PULSE');
  const grip = el('span', 'p-grip', 'перетащите');
  head.append(dot, title, grip);

  const body = el('div', 'p-body');
  card.append(head, body);

  let settings = null;
  let theme = null;
  let structureKey = '';
  let refs = [];
  const targets = new Map();
  const displayed = new Map();
  const peaks = { disk: 1, network: 1 };
  let raf = 0;

  function enabledMetrics() {
    return ORDER.filter((id) => settings?.metrics?.[id]);
  }

  /* ------------------------------- разметка ------------------------------- */

  function buildRing(id) {
    const wrap = el('div', 'p-ring');
    const outer = el('div', 'p-ring-outer');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 80 80');
    const track = document.createElementNS(ns, 'circle');
    track.setAttribute('class', 'p-track');
    track.setAttribute('cx', '40');
    track.setAttribute('cy', '40');
    track.setAttribute('r', String(RING_R));
    const fill = document.createElementNS(ns, 'circle');
    fill.setAttribute('class', 'p-fill');
    fill.setAttribute('cx', '40');
    fill.setAttribute('cy', '40');
    fill.setAttribute('r', String(RING_R));
    fill.setAttribute('stroke-dasharray', String(RING_C));
    fill.setAttribute('stroke-dashoffset', String(RING_C));
    svg.append(track, fill);
    const center = el('div', 'p-ring-center');
    const num = el('span', 'p-ring-num');
    const value = el('span', 'p-ring-value', '—');
    const unit = el('span', 'p-ring-unit', '%');
    num.append(value, unit);
    center.append(num);
    outer.append(svg, center);
    const label = el('div', 'p-ring-label', LABEL[id]);
    wrap.append(outer, label);

    refs.push({
      id,
      kind: 'percent',
      paint(disp) {
        const v = Math.max(0, Math.min(100, disp.a));
        fill.setAttribute('stroke-dashoffset', String(RING_C * (1 - v / 100)));
        value.textContent = formatPercent(v);
        num.classList.toggle('compact', Math.round(v) >= 100);
        unit.style.opacity = '1';
      },
      dim() {
        value.textContent = '—';
        unit.style.opacity = '0';
        fill.setAttribute('stroke-dashoffset', String(RING_C));
      },
    });
    return wrap;
  }

  function buildLine(id) {
    const row = el('div', 'p-line');
    const label = el('span', 'p-line-label', LABEL[id]);
    const val = el('span', 'p-line-value', '—');
    row.append(label, val);

    if (id === 'top') {
      refs.push({
        id,
        kind: 'text',
        paint(disp) {
          val.textContent = disp.name ? `${disp.name} · ${Math.round(disp.cpu)}%` : '—';
        },
      });
    } else {
      refs.push({
        id,
        kind: 'speed',
        paint(disp) {
          const arrow = id === 'disk'
            ? { a: 'Чт', b: 'Зп' }
            : { a: '↓', b: '↑' };
          val.innerHTML = `<i>${arrow.a}</i>${formatSpeed(disp.a)} <i>${arrow.b}</i>${formatSpeed(disp.b)}`;
        },
      });
    }
    return row;
  }

  function buildBar(id) {
    const row = el('div', 'p-bar-row');
    const label = el('span', 'p-bar-label', LABEL[id]);
    const track = el('span', 'p-bar-track');
    const fill = el('em', 'p-bar-fill');
    track.append(fill);
    const value = el('span', 'p-bar-value', '—');
    row.append(label, track, value);

    if (id === 'top') {
      refs.push({
        id,
        kind: 'text',
        paint(disp) {
          value.textContent = disp.name ? `${disp.name} · ${Math.round(disp.cpu)}%` : '—';
          fill.style.width = '0%';
        },
      });
    } else {
      const isPercent = id === 'cpu' || id === 'memory' || id === 'gpu';
      refs.push({
        id,
        kind: isPercent ? 'percent' : 'speed',
        paint(disp) {
          if (isPercent) {
            const v = Math.max(0, Math.min(100, disp.a));
            fill.style.width = `${v}%`;
            value.textContent = `${formatPercent(v)}%`;
          } else {
            const total = disp.a + disp.b;
            fill.style.width = `${Math.min(100, (total / peaks[id]) * 100)}%`;
            value.innerHTML = `<i>↓</i>${formatSpeed(disp.a)} <i>↑</i>${formatSpeed(disp.b)}`;
          }
        },
      });
    }
    return row;
  }

  function buildChip(id) {
    const chip = el('span', 'p-chip');
    const fill = el('span', 'p-chip-fill');
    const value = el('b', 'p-chip-value', '—');
    const label = el('i', 'p-chip-label', LABEL[id]);
    chip.append(fill, value, label);

    if (id === 'top') {
      refs.push({
        id,
        kind: 'text',
        paint(disp) {
          value.textContent = disp.name ? disp.name : '—';
          chip.title = disp.name ? `${disp.name}: ${Math.round(disp.cpu)}% ЦП` : '';
        },
      });
    } else {
      const isPercent = id === 'cpu' || id === 'memory' || id === 'gpu';
      refs.push({
        id,
        kind: isPercent ? 'percent' : 'speed',
        paint(disp) {
          if (isPercent) {
            const v = Math.max(0, Math.min(100, disp.a));
            value.textContent = `${formatPercent(v)}%`;
            fill.style.width = `${v}%`;
          } else {
            value.textContent = `↓${formatSpeed(disp.a)} ↑${formatSpeed(disp.b)}`;
            const total = disp.a + disp.b;
            fill.style.width = `${Math.min(100, (total / peaks[id]) * 100)}%`;
          }
        },
      });
    }
    return chip;
  }

  function buildPercentCard(id) {
    const box = el('div', 'p-pct');
    const value = el('div', 'p-pct-value');
    const num = el('span', 'p-pct-num', '—');
    const unit = el('span', 'p-pct-unit', '%');
    value.append(num, unit);
    const label = el('div', 'p-pct-label', TITLE[id]);
    box.append(value, label);

    refs.push({
      id,
      kind: 'percent',
      paint(disp) {
        const v = Math.max(0, Math.min(100, disp.a));
        num.textContent = formatPercent(v);
        box.style.setProperty('--fill', `${v}%`);
      },
    });
    return box;
  }

  function rebuild() {
    const key = JSON.stringify({
      view: settings.view,
      metrics: enabledMetrics(),
      header: settings.showHeader,
    });
    if (key === structureKey) return;
    structureKey = key;

    head.style.display = settings.showHeader ? '' : 'none';
    body.textContent = '';
    refs = [];

    const ids = enabledMetrics();
    if (!ids.length) {
      body.append(el('div', 'p-empty', 'Выберите показатели в настройках'));
      return;
    }

    const rings = ids.filter((id) => id === 'cpu' || id === 'memory' || id === 'gpu');
    const lines = ids.filter((id) => id !== 'cpu' && id !== 'memory' && id !== 'gpu');
    const view = settings.view;

    if (view === 'rings') {
      if (rings.length) {
        const wrap = el('div', 'p-rings');
        rings.forEach((id) => wrap.append(buildRing(id)));
        body.append(wrap);
      }
      if (lines.length) {
        const wrap = el('div', 'p-lines');
        lines.forEach((id) => wrap.append(buildLine(id)));
        body.append(wrap);
      }
    } else if (view === 'percent') {
      if (rings.length) {
        const wrap = el('div', 'p-percents');
        rings.forEach((id) => wrap.append(buildPercentCard(id)));
        body.append(wrap);
      }
      if (lines.length) {
        const wrap = el('div', 'p-lines');
        lines.forEach((id) => wrap.append(buildLine(id)));
        body.append(wrap);
      }
    } else if (view === 'bars') {
      const wrap = el('div', 'p-bars');
      ids.forEach((id) => wrap.append(buildBar(id)));
      body.append(wrap);
    } else {
      const wrap = el('div', 'p-compact');
      ids.forEach((id) => wrap.append(buildChip(id)));
      body.append(wrap);
    }
  }

  /* -------------------------------- отрисовка ------------------------------ */

  function schedule() {
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function tick() {
    let busy = false;
    for (const ref of refs) {
      const tgt = targets.get(ref.id) || { a: 0, b: 0, name: '', cpu: 0 };
      const disp = displayed.get(ref.id) || { a: tgt.a, b: tgt.b, name: tgt.name, cpu: tgt.cpu };
      if (ref.kind === 'text') {
        disp.name = tgt.name;
        disp.cpu = tgt.cpu;
      } else {
        disp.a = approach(disp.a, tgt.a, 0.18);
        disp.b = approach(disp.b, tgt.b, 0.18);
        if (Math.abs(disp.a - tgt.a) > 0.02 || Math.abs(disp.b - tgt.b) > 0.02) busy = true;
      }
      displayed.set(ref.id, disp);
      ref.paint(disp);
    }
    raf = busy ? requestAnimationFrame(tick) : 0;
  }

  /* ------------------------------ публичный API ---------------------------- */

  const api = {
    setSettings(next) {
      const prev = settings;
      settings = next;
      theme = resolveTheme(settings);
      applyTheme(card, theme);
      if (settings.accentOverride) card.style.setProperty('--accent', settings.accentOverride);
      card.style.setProperty('--alpha', `${Math.round(settings.opacity * 100)}%`);
      card.style.setProperty('--radius', `${settings.radius}px`);
      card.classList.toggle('no-shadow', !settings.shadow);
      card.classList.toggle('no-border', !settings.border);
      card.classList.toggle('no-glow', !settings.glow);
      const scale = preview ? Math.min(settings.scale, 1.15) : settings.scale;
      card.style.zoom = String(scale);
      card.dataset.view = settings.view;
      title.textContent = settings.headerText || 'PULSE';
      rebuild();
      if (!prev || prev.view !== settings.view) {
        for (const [id, tgt] of targets) displayed.set(id, { ...tgt });
      }
      schedule();
      if (api.onLayout) api.onLayout();
    },

    setData(data) {
      if (!data) return;
      const ids = enabledMetrics();
      for (const id of ids) {
        if (id === 'cpu') targets.set(id, { a: data.cpu?.value || 0, b: 0 });
        else if (id === 'memory') targets.set(id, { a: data.memory?.value || 0, b: 0 });
        else if (id === 'gpu') targets.set(id, { a: data.gpu?.value ?? 0, b: 0 });
        else if (id === 'disk') {
          const read = (data.disk?.read || 0) / 1024 ** 2;
          const write = (data.disk?.write || 0) / 1024 ** 2;
          targets.set(id, { a: read, b: write });
          peaks.disk = Math.max(peaks.disk * 0.995, read + write, 1);
        } else if (id === 'network') {
          const down = (data.network?.down || 0) / 1024 ** 2;
          const up = (data.network?.up || 0) / 1024 ** 2;
          targets.set(id, { a: down, b: up });
          peaks.network = Math.max(peaks.network * 0.995, down + up, 1);
        } else if (id === 'top') {
          targets.set(id, { a: 0, b: 0, name: data.top?.name || '', cpu: data.top?.cpu || 0 });
        }
      }
      schedule();
    },

    setEditMode(on) {
      card.classList.toggle('editing', Boolean(on));
    },

    measure() {
      // offsetWidth/Height не учитывают CSS-трансформации (анимация запуска),
      // но учитывают zoom, поэтому окно не «сжимается» во время развёртывания.
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      if (w && h) return { w: Math.ceil(w), h: Math.ceil(h) };
      const rect = card.getBoundingClientRect();
      return { w: Math.ceil(rect.width), h: Math.ceil(rect.height) };
    },

    theme() { return theme; },
    onLayout: null,
  };

  return api;
}
