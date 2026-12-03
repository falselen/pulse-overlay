import { createWidget } from './widget.js';

const card = document.getElementById('card');
const widget = createWidget(card);

const PAD = 34; // совпадает с padding в overlay.css
let lastSize = { w: 0, h: 0 };
let sizePending = false;

function reportSize() {
  if (sizePending) return;
  sizePending = true;
  // setTimeout, а не rAF: окно может быть скрыто или перекрыто, rAF тогда замирает.
  setTimeout(() => {
    sizePending = false;
    const { w, h } = widget.measure();
    if (!w || !h) return;
    const total = { w: w + PAD * 2, h: h + PAD * 2 };
    if (Math.abs(total.w - lastSize.w) <= 1 && Math.abs(total.h - lastSize.h) <= 1) return;
    lastSize = total;
    window.pulse.reportSize(total.w, total.h);
  }, 0);
}

widget.onLayout = reportSize;

const observer = new ResizeObserver(reportSize);
observer.observe(card);

/** Анимация запуска: карточка разворачивается, строки появляются каскадом. */
function playLaunch() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.body.classList.add('launching');
  setTimeout(() => document.body.classList.remove('launching'), 1250);
}

function applyEdit(on) {
  document.body.classList.toggle('edit', on);
  widget.setEditMode(on);
  reportSize();
}

async function init() {
  const settings = await window.pulse.getSettings();
  widget.setSettings(settings);
  applyEdit(await window.pulse.getEditMode());
  reportSize();
  playLaunch();

  window.pulse.onMetrics((data) => widget.setData(data));
  window.pulse.onSettings((next) => {
    widget.setSettings(next);
    reportSize();
  });
  window.pulse.onEditMode(applyEdit);
}

init().catch((err) => console.error('[pulse overlay]', err));

window.addEventListener('resize', reportSize);
