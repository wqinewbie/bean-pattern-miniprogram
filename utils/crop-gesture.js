// View touch client coordinates and boundingClientRect share viewport space.
// Keep the source point beneath the pinch centre fixed, including while panning.
function createCropGesture(page, { selector, read, apply, valid = () => true }) {
  let active = null;
  let timer = null;
  const cancel = () => { active = null; clearTimeout(timer); timer = null; };
  const points = event => {
    const touches = event && event.touches;
    if (!Array.isArray(touches) || touches.length < 1 || touches.length > 2) return [];
    if (!touches.every(t => Number.isFinite(t.clientX) && Number.isFinite(t.clientY))) return [];
    return touches.map(t => ({ x: t.clientX, y: t.clientY, id: t.identifier }));
  };
  const centre = pair => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
  const distance = pair => Math.hypot(pair[1].x - pair[0].x, pair[1].y - pair[0].y);
  function update(gesture) {
    if (active !== gesture || !valid()) { if (active === gesture) cancel(); return; }
    const initial = gesture.transform;
    if (gesture.start.length === 1) {
      apply(initial.x + gesture.latest[0].x - gesture.start[0].x,
        initial.y + gesture.latest[0].y - gesture.start[0].y, initial.scale);
      return;
    }
    if (!gesture.rect) return;
    const start = centre(gesture.start), current = centre(gesture.latest);
    const scale = Math.max(0.5, Math.min(5, initial.scale * distance(gesture.latest) / gesture.distance));
    const ratio = scale / initial.scale;
    const originX = gesture.rect.left + initial.originX;
    const originY = gesture.rect.top + initial.originY;
    apply(current.x - originX - (start.x - originX - initial.x) * ratio,
      current.y - originY - (start.y - originY - initial.y) * ratio, scale);
  }
  function start(event) {
    cancel();
    if (!valid()) return;
    const touches = points(event), transform = read();
    if (!touches.length || ![transform.x, transform.y, transform.scale, transform.originX, transform.originY].every(Number.isFinite)
        || transform.scale <= 0) return;
    const gesture = { start: touches, latest: touches, transform };
    active = gesture;
    if (touches.length === 1) return;
    gesture.distance = distance(touches);
    if (gesture.distance < 1) { cancel(); return; }
    // Measure once per pinch, because the crop view can move after scrolling.
    // Pending moves are coalesced; an ended/replaced gesture never replays later.
    timer = setTimeout(() => { if (active === gesture) cancel(); }, 1000);
    try {
      page.createSelectorQuery().select(selector).boundingClientRect(rect => {
        if (active !== gesture) return;
        clearTimeout(timer); timer = null;
        if (!valid() || !rect || ![rect.left, rect.top, rect.width, rect.height].every(Number.isFinite)
            || rect.width <= 0 || rect.height <= 0) { cancel(); return; }
        gesture.rect = rect;
        if (gesture.latest !== gesture.start) update(gesture);
      }).exec();
    } catch (_) { if (active === gesture) cancel(); }
  }
  function move(event) {
    if (!active) return;
    const touches = points(event);
    if (!touches.length || !valid()) { cancel(); return; }
    if (touches.length !== active.start.length) { start(event); return; }
    active.latest = touches;
    update(active);
  }
  function end(event) {
    if (event && event.type === 'touchcancel') { cancel(); return; }
    // A release can carry a newer position than the last touchmove. Finish
    // that gesture before rebasing a remaining finger as a one-finger drag.
    if (active && valid() && Array.isArray(event?.touches) && Array.isArray(event.changedTouches)
        && event.changedTouches.length
        // Some input bridges report all lifted fingers at the viewport origin.
        // That is outside this crop view. Keep the last move, including its zoom.
        && !event.changedTouches.every(t => t && t.clientX === 0 && t.clientY === 0)) {
      const final = points({ touches: [...event.touches, ...event.changedTouches] });
      const ids = new Set(final.map(p => p.id));
      const sameFingers = final.length === active.start.length && ids.size === final.length
        && (final.length === 1 || final.every(p => p.id != null)) && active.start.every(p => ids.has(p.id));
      if (sameFingers) {
        active.latest = final;
        update(active);
      }
    }
    start(event);
  }
  return { start, move, end, cancel };
}

module.exports = { createCropGesture };
