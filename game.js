(() => {
  'use strict';

  // ---------- DOM ----------
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const sceneWrapper = document.getElementById('scene-wrapper');

  const speedSlider = document.getElementById('speed-slider');
  const speedDisplay = document.getElementById('speed-display');
  const hudStatus = document.getElementById('hud-status');
  const timeSelect = document.getElementById('time-select');
  const driftToggle = document.getElementById('drift-toggle');
  const togglePlayBtn = document.getElementById('toggle-play');
  const iconPause = document.getElementById('icon-pause');
  const iconPlay = document.getElementById('icon-play');

  // ---------- Константы ----------
  const EJECT_MIN_DROP = 28;
  const EJECT_MIN_SPEED = 45;
  const MAX_PARTICLES = 600;
  const MAX_SPLATTERS = 400;
  const MAX_WARP_LINES = 120;
  const SHAKE_THRESHOLD = 80;
  const GROUND_RATIO = 0.72;
  const DPR_CAP = 2;

  // ---------- Состояние ----------
  let width = 0, height = 0;
  let isPlaying = true;
  let speedVal = 15;
  let prevSpeedVal = 15;
  let timeOfDay = 'day';
  let isDrifting = false;
  let driftAngle = 0;
  let targetDriftAngle = 0;

  let buildingsFar = [];
  let buildingsNear = [];
  let sleepersOffset = 0;
  let particles = [];
  let warpLines = [];
  let purpleSplatters = [];
  let pug = null;
  let lastTime = performance.now();
  let timeAccum = 0;

  const themes = {
    day: {
      skyTop: '#38bdf8', skyBottom: '#e0f2fe',
      farBuilding: '#7dd3fc', nearBuilding: '#0284c7',
      windowLit: '#fef08a', windowLitChance: 0.1,
      ground: '#334155', groundLine: '#475569',
      headlight: false
    },
    evening: {
      skyTop: '#4c1d95', skyBottom: '#fb923c',
      farBuilding: '#6d28d9', nearBuilding: '#311042',
      windowLit: '#fde047', windowLitChance: 0.55,
      ground: '#1e1b4b', groundLine: '#312e81',
      headlight: true
    },
    night: {
      skyTop: '#020617', skyBottom: '#1e1b4b',
      farBuilding: '#0f172a', nearBuilding: '#090d16',
      windowLit: '#fef08a', windowLitChance: 0.85,
      ground: '#090d16', groundLine: '#1e293b',
      headlight: true
    }
  };

  // ---------- Ресайз ----------
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    width = sceneWrapper.clientWidth;
    height = sceneWrapper.clientHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    initCity();
  }

  function initCity() {
    buildingsFar = [];
    buildingsNear = [];
    for (let x = -100; x < width + 400; x += 90) {
      buildingsFar.push({
        x,
        w: 70 + Math.random() * 40,
        h: 120 + Math.random() * 140
      });
    }
    for (let x = -100; x < width + 400; x += 130) {
      const w = 90 + Math.random() * 50;
      const h = 150 + Math.random() * 190;
      const windows = [];
      for (let wy = 20; wy < h - 30; wy += 26) {
        for (let wx = 14; wx < w - 20; wx += 22) {
          windows.push({ wx, wy, seed: Math.random() });
        }
      }
      buildingsNear.push({ x, w, h, windows });
    }
  }

  window.addEventListener('resize', resize);
  resize();

  // ---------- Скорость ----------
  // Плавная монотонная функция: 0..40 -> 0..350 км/ч; 40..100 -> 10^x
  function formatSpeed(val) {
    if (val <= 0.5) return '0 км/ч';
    if (val < 40) {
      const kmh = Math.round((val / 40) * 350);
      return `${kmh} км/ч`;
    }
    if (val >= 100) return '8,28 × 10⁵⁸ км/ч (МАКС)';
    // непрерывная экспонента 0..58 при val 40..100
    const t = (val - 40) / 60;
    const exp = Math.floor(t * 58);
    // мантисса плавно растёт от 1 до 8.28
    const mantissa = (1 + t * 7.28).toFixed(2).replace('.', ',');
    return `${mantissa} × 10^${exp} км/ч`;
  }

  function updateHUD() {
    const speedText = formatSpeed(speedVal);
    speedDisplay.textContent = speedText;

    const modes = [];
    if (speedVal >= 75) modes.push('ГИПЕРВАРП');
    else if (speedVal >= 40) modes.push('СВЕРХЗВУК');
    else if (speedVal <= 0.5) modes.push('СТОП');
    else modes.push('КРУИЗ');

    if (isDrifting && speedVal > 5) modes.push('ДРИФТ');

    hudStatus.textContent = `${speedText.replace(' (МАКС)', '')} · ${modes.join(' · ')}`;

    if (speedVal >= SHAKE_THRESHOLD) sceneWrapper.classList.add('camera-shake');
    else sceneWrapper.classList.remove('camera-shake');

    targetDriftAngle = isDrifting && speedVal > 5
      ? Math.min(speedVal / 100, 0.28)
      : 0;
  }

  // ---------- UI ----------
  speedSlider.addEventListener('input', (e) => {
    const newVal = Number(e.target.value);
    const drop = prevSpeedVal - newVal;
    if (isDrifting && drop >= EJECT_MIN_DROP && prevSpeedVal >= EJECT_MIN_SPEED && !pug) {
      ejectPug();
    }
    prevSpeedVal = newVal;
    speedVal = newVal;
    updateHUD();
  });

  timeSelect.addEventListener('change', (e) => {
    timeOfDay = e.target.value;
    const t = themes[timeOfDay];
    sceneWrapper.style.background =
      `linear-gradient(180deg, ${t.skyTop} 0%, ${t.skyBottom} 100%)`;
  });

  driftToggle.addEventListener('change', (e) => {
    isDrifting = e.target.checked;
    updateHUD();
  });

  togglePlayBtn.addEventListener('click', () => {
    isPlaying = !isPlaying;
    iconPause.style.display = isPlaying ? 'block' : 'none';
    iconPlay.style.display = isPlaying ? 'none' : 'block';
  });

  // ---------- Эффекты ----------
  function ejectPug() {
    pug = {
      x: width * 0.5 + 120,
      y: height * GROUND_RATIO - 55,
      vx: 9 + Math.random() * 4,
      vy: -11,
      rotation: 0,
      vRot: 0.25,
      onGround: false,
      life: 1
    };
  }

  function spawnPurpleSplash(x, y) {
    for (let i = 0; i < 45; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 14;
      purpleSplatters.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        radius: 4 + Math.random() * 10,
        alpha: 1,
        isPuddle: false
      });
    }
    for (let i = 0; i < 12; i++) {
      purpleSplatters.push({
        x: x + (Math.random() - 0.5) * 90,
        y: y + 4,
        vx: 0, vy: 0,
        radius: 8 + Math.random() * 16,
        alpha: 0.95,
        isPuddle: true
      });
    }
    if (purpleSplatters.length > MAX_SPLATTERS) {
      purpleSplatters.splice(0, purpleSplatters.length - MAX_SPLATTERS);
    }
  }

  function spawnDriftParticles(trainX, trackY) {
    const wheels = [trainX - 130, trainX - 60, trainX + 60, trainX + 130];
    for (const wx of wheels) {
      if (Math.random() < 0.7) {
        particles.push({
          type: 'smoke',
          x: wx + (Math.random() - 0.5) * 20,
          y: trackY - 6,
          vx: -4 - Math.random() * 6,
          vy: -1 - Math.random() * 2.5,
          size: 10 + Math.random() * 14,
          alpha: 0.85,
          growth: 0.4
        });
      }
      if (Math.random() < 0.8) {
        particles.push({
          type: Math.random() < 0.4 ? 'fire' : 'spark',
          x: wx,
          y: trackY - 2,
          vx: -6 - Math.random() * 10,
          vy: -Math.random() * 5,
          size: 3 + Math.random() * 5,
          alpha: 1,
          growth: 0
        });
      }
    }
    if (particles.length > MAX_PARTICLES) {
      particles.splice(0, particles.length - MAX_PARTICLES);
    }
  }

  function spawnWarpLine() {
    const y = Math.random() * height * 0.85;
    const len = 40 + Math.random() * 160;
    warpLines.push({
      x: width + len,
      y,
      len,
      speed: 800 + Math.random() * 1400,
      alpha: 0.3 + Math.random() * 0.6,
      color: Math.random() < 0.5 ? '#e0f2fe' : '#bae6fd'
    });
    if (warpLines.length > MAX_WARP_LINES) warpLines.shift();
  }

  // ---------- Отрисовка ----------
  function drawSky(t) {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, t.skyTop);
    grad.addColorStop(1, t.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    if (timeOfDay === 'night') {
      for (let i = 0; i < 90; i++) {
        const sx = (i * 137.5) % width;
        const sy = (i * 71.3) % (height * 0.6);
        const r = (i % 3) * 0.5 + 0.4;
        ctx.globalAlpha = 0.3 + ((i * 13) % 70) / 100;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawCity(t) {
    const groundY = height * GROUND_RATIO;

    ctx.fillStyle = t.farBuilding;
    for (const b of buildingsFar) {
      ctx.fillRect(b.x, groundY - b.h, b.w, b.h);
    }

    for (const b of buildingsNear) {
      ctx.fillStyle = t.nearBuilding;
      ctx.fillRect(b.x, groundY - b.h, b.w, b.h);

      for (const win of b.windows) {
        const lit = win.seed < t.windowLitChance;
        if (!lit) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        } else {
          const flicker = 0.75 + Math.sin(timeAccum * 2 + win.seed * 40) * 0.15;
          ctx.globalAlpha = flicker;
          ctx.fillStyle = t.windowLit;
        }
        ctx.fillRect(b.x + win.wx, groundY - b.h + win.wy, 12, 16);
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawGround(t) {
    const groundY = height * GROUND_RATIO;

    ctx.fillStyle = t.ground;
    ctx.fillRect(0, groundY, width, height - groundY);

    ctx.fillStyle = t.groundLine;
    ctx.fillRect(0, groundY, width, 3);

    const railTop = groundY + 22;
    const railBottom = groundY + 42;

    const sleeperGap = 46;
    const startX = -((sleepersOffset % sleeperGap) + sleeperGap);
    ctx.fillStyle = '#3f3f46';
    for (let x = startX; x < width + sleeperGap; x += sleeperGap) {
      ctx.fillRect(x, railTop + 4, 26, railBottom - railTop - 8);
    }

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, railTop);
    ctx.lineTo(width, railTop);
    ctx.moveTo(0, railBottom);
    ctx.lineTo(width, railBottom);
    ctx.stroke();
  }

  function drawSapsan(x, y, angle) {
    const t = themes[timeOfDay];
    const w = 340;
    const h = 68;

    // Фары (рисуются до корпуса, чтобы свет был позади)
    if (t.headlight) {
      const grad = ctx.createRadialGradient(x + w / 2 + 20, y - h / 2, 10, x + w / 2 + 20, y - h / 2, 260);
      grad.addColorStop(0, timeOfDay === 'night' ? 'rgba(254, 240, 138, 0.55)' : 'rgba(253, 224, 71, 0.35)');
      grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(x + w / 2 - 40, y - h + 10);
      ctx.lineTo(x + w / 2 + 280, y - h - 40);
      ctx.lineTo(x + w / 2 + 280, y + 20);
      ctx.lineTo(x + w / 2 - 40, y - 10);
      ctx.closePath();
      ctx.fill();
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.transform(1, 0, Math.sin(angle) * 0.18, 1, 0, 0);

    // Тень
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 4, w * 0.52, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Колёсные тележки
    ctx.fillStyle = '#1e293b';
    for (const wx of [-125, -75, 75, 125]) {
      ctx.beginPath();
      ctx.arc(wx, -6, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Корпус
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-w / 2, -10);
    ctx.lineTo(-w / 2 + 12, -h + 15);
    ctx.quadraticCurveTo(-w / 2 + 25, -h, -w / 2 + 55, -h);
    ctx.lineTo(w / 2 - 75, -h);
    // Обтекаемый нос
    ctx.quadraticCurveTo(w / 2 - 20, -h + 4, w / 2 - 10, -h / 2);
    ctx.quadraticCurveTo(w / 2 + 4, -12, w / 2 - 20, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Синяя полоса по борту
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(-w / 2 + 30, -h + 38, w - 110, 8);

    // Окна
    ctx.fillStyle = timeOfDay === 'night' ? '#fde047' : '#0f172a';
    for (let i = 0; i < 6; i++) {
      const wx = -w / 2 + 55 + i * 34;
      ctx.fillRect(wx, -h + 18, 20, 12);
    }
    // Лобовое стекло
    ctx.beginPath();
    ctx.moveTo(w / 2 - 90, -h + 12);
    ctx.quadraticCurveTo(w / 2 - 60, -h + 20, w / 2 - 55, -h + 34);
    ctx.lineTo(w / 2 - 88, -h + 34);
    ctx.closePath();
    ctx.fillStyle = timeOfDay === 'night' ? '#fde047' : '#0f172a';
    ctx.fill();

    // Фара
    if (t.headlight) {
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(w / 2 - 20, -h / 2 + 4, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Красная полоса (фирменная)
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(-w / 2 + 20, -h + 30, 12, 6);

    ctx.restore();
  }

  function drawParticles() {
    for (const p of particles) {
      if (p.type === 'smoke') {
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.type === 'fire') {
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = Math.random() < 0.5 ? '#fb923c' : '#f97316';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawWarpLines() {
    ctx.lineCap = 'round';
    for (const l of warpLines) {
      ctx.globalAlpha = l.alpha;
      ctx.strokeStyle = l.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(l.x + l.len, l.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  function drawSplatters() {
    for (const s of purpleSplatters) {
      ctx.globalAlpha = Math.max(0, s.alpha);
      ctx.fillStyle = '#a21caf';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawPug() {
    if (!pug) return;
    ctx.save();
    ctx.translate(pug.x, pug.y);
    ctx.rotate(pug.rotation);

    // Тело
    ctx.fillStyle = '#d4a373';
    ctx.beginPath();
    ctx.ellipse(0, 0, 22, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Голова
    ctx.fillStyle = '#e0b587';
    ctx.beginPath();
    ctx.arc(-18, -6, 10, 0, Math.PI * 2);
    ctx.fill();

    // Уши
    ctx.fillStyle = '#8b5a2b';
    ctx.beginPath();
    ctx.ellipse(-20, -14, 4, 6, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-12, -14, 4, 6, 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Глаз
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-22, -7, 1.6, 0, Math.PI * 2);
    ctx.fill();

    // Хвост-крючок
    ctx.strokeStyle = '#8b5a2b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(22, -4, 6, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();

    ctx.restore();
  }

  // ---------- Обновление мира ----------
  function update(dt) {
    timeAccum += dt;

    // Плавная интерполяция угла дрифта
    driftAngle += (targetDriftAngle - driftAngle) * Math.min(1, dt * 8);

    // Смещение мира зависит от скорости
    const speedFactor = speedVal / 100;
    const worldSpeed = 20 + speedFactor * 1600;

    sleepersOffset += worldSpeed * dt;

    // Параллакс зданий
    const farSpeed = worldSpeed * 0.15;
    const nearSpeed = worldSpeed * 0.4;

    for (const b of buildingsFar) {
      b.x -= farSpeed * dt;
      if (b.x + b.w < -100) {
        b.x = width + 50 + Math.random() * 80;
        b.w = 70 + Math.random() * 40;
        b.h = 120 + Math.random() * 140;
      }
    }
    for (const b of buildingsNear) {
      b.x -= nearSpeed * dt;
      if (b.x + b.w < -100) {
        const w = 90 + Math.random() * 50;
        const h = 150 + Math.random() * 190;
        const windows = [];
        for (let wy = 20; wy < h - 30; wy += 26) {
          for (let wx = 14; wx < w - 20; wx += 22) {
            windows.push({ wx, wy, seed: Math.random() });
          }
        }
        b.x = width + 100 + Math.random() * 100;
        b.w = w;
        b.h = h;
        b.windows = windows;
      }
    }

    // Дрифт: спавн частиц и клякс
    if (isDrifting && speedVal > 5) {
      spawnDriftParticles(width * 0.5, height * GROUND_RATIO + 22);
      if (Math.random() < 0.06) {
        spawnPurpleSplash(width * 0.5 + 60 + Math.random() * 80, height * GROUND_RATIO + 30);
      }
    }

    // Гиперварп: линии скорости
    if (speedVal >= 60) {
      const rate = (speedVal - 60) / 40;
      if (Math.random() < rate * 0.9) spawnWarpLine();
    }

    // Обновление частиц
    for (const p of particles) {
      p.x += p.vx * dt * 60;
      p.y += p.vy * dt * 60;
      if (p.type === 'smoke') {
        p.vy += 0.05;
        p.size += (p.growth || 0.2);
        p.alpha -= 0.012;
      } else if (p.type === 'fire') {
        p.vy += 0.08;
        p.alpha -= 0.03;
      } else {
        p.vy += 0.4;
        p.alpha -= 0.02;
      }
    }
    particles = particles.filter(p => p.alpha > 0);

    // Линии варпа
    for (const l of warpLines) {
      l.x -= l.speed * dt;
    }
    warpLines = warpLines.filter(l => l.x + l.len > 0);

    // Кляксы
    for (const s of purpleSplatters) {
      if (!s.isPuddle) {
        s.x += s.vx * dt * 60;
        s.y += s.vy * dt * 60;
        s.vy += 0.5;
        s.alpha -= 0.015;
      } else {
        s.alpha -= 0.004;
      }
    }
    purpleSplatters = purpleSplatters.filter(s => s.alpha > 0);

    // Мопс
    if (pug) {
      pug.x += pug.vx * dt * 60;
      pug.y += pug.vy * dt * 60;
      pug.vy += 0.5;
      pug.rotation += pug.vRot * dt * 60;

      const groundLine = height * GROUND_RATIO + 30;
      if (pug.y >= groundLine && !pug.onGround) {
        pug.y = groundLine;
        pug.vy *= -0.5;
        pug.vx *= 0.8;
        pug.vRot *= 0.7;
        if (Math.abs(pug.vy) < 1.5) pug.onGround = true;
      }
      if (pug.onGround) {
        pug.vx *= 0.98;
        pug.rotation *= 0.97;
      }
      if (pug.x > width + 80 || pug.x < -80) pug = null;
    }
  }

  // ---------- Главный цикл ----------
  function frame(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    const t = themes[timeOfDay];

    if (isPlaying) {
      update(dt);
    }

    drawSky(t);
    drawCity(t);
    drawGround(t);

    // Линии варпа — за поездом, но поверх сцены
    drawWarpLines();

    // Поезд
    const trainX = width * 0.5;
    const trainY = height * GROUND_RATIO + 8;
    drawSapsan(trainX, trainY, driftAngle);

    // Эффекты поверх
    drawParticles();
    drawSplatters();
    drawPug();

    requestAnimationFrame(frame);
  }

  // Стартовое состояние HUD и первый кадр
  updateHUD();
  requestAnimationFrame(frame);
})();
