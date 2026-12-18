// Labels over the scene, shared by the WebGL globe (scene.js) and the flat map
// (map2d.js). Satellite and station labels are buttons: when a mode makes them
// pickable (host classes pick-sats, pick-stations) a click, a tap or Enter on them
// reaches the mode. Extra tags (view.tags) float at a satellite, a station or a
// point on the ground.

export function createLabels(host, scenario, onPick) {
  host.replaceChildren();
  const button = (kind, i, text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tag3d ${kind}`;
    b.dataset.kind = kind; b.dataset.i = i;
    b.tabIndex = -1;
    b.innerHTML = '<i></i><span></span>';
    b.lastChild.textContent = text;
    b.addEventListener('click', (e) => { e.stopPropagation(); onPick(kind, i, b); });
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    host.appendChild(b);
    return b;
  };
  const sats = scenario.sats.map((s, i) => button('sat', i, s.name));
  const stations = scenario.stations.map((s, i) => button('station', i, s.name));
  const aoi = document.createElement('div');
  aoi.className = 'tag3d aoi';
  aoi.textContent = 'Fishing area';
  host.appendChild(aoi);

  const extra = new Map();
  const place = (node, x, y, show) => {
    if (!show) { if (node.style.display !== 'none') node.style.display = 'none'; return; }
    if (node.style.display === 'none') node.style.display = '';
    node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  };
  return {
    sats, stations, aoi, place,
    setPickable(kind, on) {
      host.classList.toggle(`pick-${kind}s`, on);
      for (const b of kind === 'sat' ? sats : stations) b.tabIndex = on ? 0 : -1;
    },
    // view.tags: [{ key, text, cls, at: { sat } | { station } | { ll: [lat, lon] }, dx, dy }]
    tags(list, locate) {
      const seen = new Set();
      for (const t of list || []) {
        seen.add(t.key);
        let el = extra.get(t.key);
        if (!el) { el = document.createElement('div'); extra.set(t.key, el); host.appendChild(el); }
        el.className = `tag3d float ${t.cls || ''}`;
        if (el.textContent !== t.text) el.textContent = t.text;
        const p = locate(t.at);
        place(el, p ? p[0] + (t.dx || 0) : 0, p ? p[1] + (t.dy || 0) : 0, Boolean(p));
      }
      for (const [k, el] of extra) if (!seen.has(k)) { el.remove(); extra.delete(k); }
    },
  };
}
