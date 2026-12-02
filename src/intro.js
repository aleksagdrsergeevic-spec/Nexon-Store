(() => {
  const splash = document.getElementById('introSplash');
  if (window.location.pathname.replace(/\/+$/, '') === '/adminsupport') {
    if (splash) splash.remove();
    return;
  }
  const canvas = document.getElementById('introCode');
  if (!splash || !canvas) return;

  const startedAt = Date.now();
  const glyphs = '01アイウエオカキクケコサシスセソ{}[]<>/\\=+-';
  const fontSize = 15;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let columns = [];
  let frame = 0;
  let active = true;
  let finishScheduled = false;

  const context = canvas.getContext('2d');
  const stopIntroCode = context ? startIntroCode() : () => {};
  splash.classList.add('intro-ready');

  window.finishNoxenIntro = () => {
    if (finishScheduled) return;
    finishScheduled = true;
    const remaining = Math.max(0, 1320 - (Date.now() - startedAt));
    window.setTimeout(() => {
      splash.classList.add('is-closing');
      window.setTimeout(() => {
        splash.remove();
        stopIntroCode();
      }, 180);
    }, remaining);
  };

  function prepareContext() {
    context.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'top';
  }

  function paintGlyph(column, y, strength = 1) {
    const glyph = glyphs[Math.floor(Math.random() * glyphs.length)];
    const centerDistance = Math.abs(column.x - width / 2) / Math.max(width / 2, 1);
    const alpha = (0.12 + Math.random() * 0.2) * (0.42 + centerDistance * 0.58) * strength;
    context.fillStyle = Math.random() > 0.93
      ? 'rgba(215, 204, 255, ' + alpha.toFixed(2) + ')'
      : 'rgba(153, 220, 190, ' + alpha.toFixed(2) + ')';
    context.fillText(glyph, column.x, y);
  }

  function seedBackground() {
    prepareContext();
    for (const column of columns) {
      const step = fontSize * 2.2;
      for (let y = Math.random() * step; y < height; y += step) {
        paintGlyph(column, y, 0.72);
      }
    }
  }

  function startIntroCode() {
    const resize = () => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * pixelRatio);
      canvas.height = Math.round(height * pixelRatio);
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      columns = Array.from({ length: Math.ceil(width / 21) }, (_, index) => ({
        x: index * 21 + 3,
        y: Math.random() * height,
        speed: 5 + Math.random() * 6,
      }));
      seedBackground();
    };

    const draw = () => {
      if (!active) return;
      context.fillStyle = 'rgba(8, 7, 11, 0.16)';
      context.fillRect(0, 0, width, height);
      prepareContext();

      for (const column of columns) {
        paintGlyph(column, column.y);
        column.y += column.speed;
        if (column.y > height + fontSize) {
          column.y = -fontSize - Math.random() * height * 0.2;
          column.speed = 5 + Math.random() * 6;
        }
      }

      if (!reducedMotion) frame = window.requestAnimationFrame(draw);
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    draw();

    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
    };
  }
})();
