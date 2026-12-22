/* Portrox live posts window. Shipped as a file, never inline: the content gate
 * forbids inline event handlers, and a remote script would break zero-CDN.
 * Reads its interval from data-seconds on the container. No dependencies. */
(function () {
  var win = document.getElementById('postwin');
  if (!win) return;
  var slides = [].slice.call(win.querySelectorAll('.postslide'));
  if (slides.length === 0) return;
  var secs = parseInt(win.getAttribute('data-seconds'), 10);
  if (!isFinite(secs) || secs < 3) secs = 10;
  if (secs > 120) secs = 120;
  var i = 0, timer = null, paused = false;
  var dots = [].slice.call(win.querySelectorAll('.postdot'));
  var live = win.querySelector('[data-postlive]');

  function show(n) {
    i = (n + slides.length) % slides.length;
    slides.forEach(function (s, k) {
      var on = k === i;
      s.classList.toggle('is-on', on);
      s.setAttribute('aria-hidden', on ? 'false' : 'true');
    });
    dots.forEach(function (d, k) {
      d.classList.toggle('is-on', k === i);
      d.setAttribute('aria-current', k === i ? 'true' : 'false');
    });
    if (live) live.textContent = (i + 1) + ' / ' + slides.length;
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  function start() {
    stop();
    if (paused || slides.length < 2) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    timer = setInterval(function () { show(i + 1); }, secs * 1000);
  }
  dots.forEach(function (d, k) { d.addEventListener('click', function () { show(k); start(); }); });
  var prev = win.querySelector('[data-postprev]'), next = win.querySelector('[data-postnext]');
  if (prev) prev.addEventListener('click', function () { show(i - 1); start(); });
  if (next) next.addEventListener('click', function () { show(i + 1); start(); });
  win.addEventListener('mouseenter', function () { paused = true; stop(); });
  win.addEventListener('mouseleave', function () { paused = false; start(); });
  win.addEventListener('focusin', function () { paused = true; stop(); });
  win.addEventListener('focusout', function () { paused = false; start(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });
  show(0); start();
})();
