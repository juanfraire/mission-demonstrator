// Small DOM helpers for the HUD: elements, stat boxes, icons, the model chip and the
// "Learn more" box (from web/content/links.json).

const SVG_NS = 'http://www.w3.org/2000/svg';

function build(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.setAttribute('class', v);
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'disabled' || k === 'hidden') node[k] = Boolean(v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

export const h = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
export const s = (tag, attrs, ...kids) => build(document.createElementNS(SVG_NS, tag), attrs, kids);

export const pct = (x, d = 1) => `${(100 * x).toFixed(d)} %`;
export const wh = (mj) => (mj / 3.6e6).toFixed(1);
export const oneIn = (p) => `1 in ${Math.round(1 / p).toLocaleString('en-US')}`;

// A stat box: every one in a grid has the same size.
export const stat = (value, label, extra, cls = '') => h('div', { class: `stat ${cls}` }, h('b', {}, value), h('span', {}, label), extra ? h('em', {}, extra) : null);

export const segmented = (options, current, onPick) => {
  const el = h('div', { class: 'seg', role: 'group' });
  const draw = (cur) => {
    el.replaceChildren(...options.map(([key, label]) => h('button', { type: 'button', class: key === cur ? 'active' : '', 'aria-pressed': key === cur ? 'true' : 'false', onclick: () => { draw(key); onPick(key); } }, label)));
  };
  draw(current);
  return el;
};

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Line icons on a 24 px grid, stroked with currentColor.
const ICONS = {
  explore: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 2.6 14.6 0 17M12 3.5c-2.6 2.4-2.6 14.6 0 17"/>',
  contacts: '<path d="M5 19l4-9 4 9M6.6 15.5h4.8"/><path d="M13.5 8.5a4 4 0 0 1 5 0M12 6a7 7 0 0 1 8 0"/><circle cx="9" cy="8" r="1.4"/>',
  energy: '<rect x="4" y="7" width="14" height="10" rx="2"/><path d="M20 10.5v3M7.5 10v4M10.5 10v4"/>',
  routing: '<circle cx="5.5" cy="17.5" r="2"/><circle cx="12" cy="7" r="2"/><circle cx="18.5" cy="15" r="2"/><path d="M7 16l3.8-7.3M13.5 8.5l3.8 5"/>',
  reliability: '<path d="M12 3.5l7 3v5c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9v-5z"/><path d="M9 12l2 2 4-4.5"/>',
  security: '<rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2"/>',
  score: '<path d="M7 4.5h10v4a5 5 0 0 1-10 0z"/><path d="M12 13.5v3.5M8.5 20h7M7 6H4.5a2.5 2.5 0 0 0 2.5 3.5M17 6h2.5A2.5 2.5 0 0 1 17 9.5"/>',
  platform: '<rect x="8" y="8" width="8" height="8" rx="1"/><path d="M3 10h5M3 14h5M16 10h5M16 14h5"/>',
  radar: '<path d="M5 19a9 9 0 0 1 0-12.7M8 16a5 5 0 0 1 0-7M12 12l7-7"/><circle cx="12" cy="12" r="1.4"/>',
  ground: '<path d="M12 4v10M8 8l4-4 4 4M5 20h14"/>',
  link: '<circle cx="6" cy="12" r="2.2"/><circle cx="18" cy="12" r="2.2"/><path d="M8.5 12h7"/>',
  station: '<path d="M6 19l3-6 3 6M5 9a5 5 0 0 1 8-4"/><path d="M4 19h16"/>',
};
export const icon = (name) => {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('aria-hidden', 'true');
  el.innerHTML = ICONS[name] || '';
  return el;
};

// The model of a challenge in one line: icon, name, D4.5 entry.
export const modelChip = (key, entry, fallbackName) => {
  const name = entry && entry.model ? entry.model : fallbackName;
  const d45 = entry && entry.d45 ? `MISSION model library, D4.5 ${entry.d45}` : 'MISSION model library';
  return h('div', { class: 'model-chip' }, h('div', { class: 'ico' }, icon(key)),
    h('div', {}, h('b', {}, name), h('span', {}, d45)));
};

// "Learn more": the model's papers and deliverables, only as links.json lists them.
export const learnMore = (entry, open = false) => {
  if (!entry || !entry.links || !entry.links.length) return null;
  return h('details', { class: 'learn', open: open || null },
    h('summary', {}, 'Learn more: papers and code'),
    h('ul', {}, entry.links.map((l) => h('li', {},
      h('a', { href: l.url, target: '_blank', rel: 'noopener' }, h('b', {}, l.title), h('br'),
        h('span', {}, [l.venue, l.year].filter((x) => x != null && x !== '').join(', ')))))),
    entry.partners ? h('div', { class: 'who' }, `Partners: ${entry.partners}`) : null);
};

export const scoreHero = (points, note) => h('div', { class: 'score-hero' }, h('span', { class: 'score' }, points), h('small', {}, note || 'of 100'));
