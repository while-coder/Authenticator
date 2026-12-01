export function setupCardDrag(grid, canMove, moveCard, signal) {
  const threshold = 8;
  let drag;
  let target;
  let frame = 0;

  function reset() {
    if (!drag) return;
    clearTimeout(drag.hold);
    cancelAnimationFrame(frame);
    frame = 0;
    drag.card.classList.remove('is-dragging');
    drag.card.style.removeProperty('translate');
    target?.classList.remove('is-drop-target');
    drag = target = null;
  }

  function cardAt(x, y) {
    const card = document.elementFromPoint(x, y)?.closest('.card');
    return card?.parentElement === grid && card !== drag.card ? card : null;
  }

  function draw() {
    frame = 0;
    const { card, x, y, startX, startY, scrollY, left, right } = drag;
    const edge = 56;
    const speed = Math.min(1, Math.max(0, (y - innerHeight + edge) / edge)) -
      Math.min(1, Math.max(0, (edge - y) / edge));
    const before = window.scrollY;
    if (speed && (x !== startX || y !== startY)) window.scrollBy(0, Math.round(speed * 16));
    const dx = Math.max(-left, Math.min(document.documentElement.clientWidth - right, x - startX));
    card.style.translate = `${dx}px ${y - startY + window.scrollY - scrollY}px`;
    const nextTarget = cardAt(x, y);
    if (target !== nextTarget) {
      target?.classList.remove('is-drop-target');
      target = nextTarget;
      target?.classList.add('is-drop-target');
    }
    if (window.scrollY !== before) frame = requestAnimationFrame(draw);
  }

  function start(target, id, { clientX, clientY }, touch) {
    if (drag || !canMove() || grid.children.length < 2 || target.closest('button')) return;
    const card = target.closest('.card');
    if (!card) return;
    drag = {
      card, id, touch, startX: clientX, startY: clientY, x: clientX, y: clientY,
      scrollY: window.scrollY, viewportWidth: document.documentElement.clientWidth,
    };
    if (touch) drag.hold = setTimeout(activate, 280);
  }

  function activate() {
    const { left, right } = drag.card.getBoundingClientRect();
    drag.left = left;
    drag.right = right;
    drag.active = true;
    drag.card.classList.add('is-dragging');
    frame = requestAnimationFrame(draw);
  }

  function move({ clientX, clientY }, event) {
    drag.x = clientX;
    drag.y = clientY;
    if (!drag.active) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < threshold) return;
      if (drag.touch) { reset(); return; }
      activate();
    }
    if (drag.touch && !event.cancelable) { reset(); return; }
    event.preventDefault();
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function finish({ clientX, clientY }) {
    const from = drag.card;
    const to = drag.active ? cardAt(clientX, clientY) : null;
    reset();
    if (to) void moveCard(from, to);
  }

  grid.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch' && event.isPrimary && event.button === 0) {
      start(event.target, event.pointerId, event, false);
    }
  }, { signal });
  window.addEventListener('pointermove', event => {
    if (drag && !drag.touch && event.pointerId === drag.id) move(event, event);
  }, { signal });
  window.addEventListener('pointerup', event => {
    if (drag && !drag.touch && event.pointerId === drag.id) finish(event);
  }, { signal });
  window.addEventListener('pointercancel', event => {
    if (drag && !drag.touch && event.pointerId === drag.id) reset();
  }, { signal });

  grid.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) { reset(); return; }
    const touch = event.changedTouches[0];
    start(event.target, touch.identifier, touch, true);
  }, { passive: true, signal });
  grid.addEventListener('touchmove', event => {
    if (!drag?.touch) return;
    if (event.touches.length !== 1) { reset(); return; }
    const touch = Array.from(event.changedTouches).find(touch => touch.identifier === drag.id);
    if (touch) move(touch, event);
  }, { passive: false, signal });
  grid.addEventListener('touchend', event => {
    const touch = drag?.touch && Array.from(event.changedTouches).find(touch => touch.identifier === drag.id);
    if (!touch) return;
    if (drag.active && event.cancelable) event.preventDefault();
    finish(touch);
  }, { passive: false, signal });
  grid.addEventListener('touchcancel', reset, { signal });
  grid.addEventListener('selectstart', event => { if (drag) event.preventDefault(); }, { signal });
  grid.addEventListener('contextmenu', event => { if (drag?.touch) event.preventDefault(); }, { signal });
  window.addEventListener('blur', reset, { signal });
  window.addEventListener('resize', () => {
    if (drag && drag.viewportWidth !== document.documentElement.clientWidth) reset();
  }, { signal });
  window.addEventListener('keydown', event => { if (event.key === 'Escape') reset(); }, { signal });

  return { cancel: reset, isDragging: () => Boolean(drag?.active) };
}
