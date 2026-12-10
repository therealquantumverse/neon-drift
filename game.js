/* ==========================================================
   NEON DRIFT — v2 "Overdrive"
   Modern arcade hover-racer with:
   - Procedural curved track with banking
   - Boost/drift economy (near-miss = boost charge)
   - Combo scoring system
   - Screen shake, hit flash, speed blur
   - Web Audio SFX (engine, boost, crash, pickup)
   - Progressive difficulty
   - Particle system with trails
   ========================================================== */
(() => {
  "use strict";

  // ---------- DOM refs ----------
  const $ = (s) => document.querySelector(s);
  const canvas = $("#game");
  const ctx = canvas.getContext("2d", { alpha: false });
  const overlayStart = $("#overlayStart");
  const overlayOver = $("#overlayOver");
  const overlayPause = $("#overlayPause");
  const finalScore = $("#finalScore");
  const newBest = $("#newBest");
  const statBest = $("#statBest");
  const statRuns = $("#statRuns");
  const boostFill = $("#boostFill");
  const hudScore = $("#hudScore");
  const hudBest = $("#hudBest");
  const hudShards = $("#hudShards");
  const comboDisplay = $("#comboDisplay");
  const speedDisplay = $("#speedDisplay");
  const startBtn = $("#startBtn");
  const againBtn = $("#againBtn");
  const resumeBtn = $("#resumeBtn");
  const playNowBtn = $("#playNowBtn");
  const boardList = $("#boardList");
  const clearBoard = $("#clearBoard");
  const signupForm = $("#signupForm");
  const signupMsg = $("#signupMsg");
  const emailInput = $("#email");
  const starsCanvas = $("#stars");
  const starsCtx = starsCanvas.getContext("2d");
  const yearEl = $("#year");

  // ---------- Audio engine ----------
  const Audio = {
    ctx: null,
    master: null,
    engineOsc: null,
    engineGain: null,
    enabled: true,

    init() {
      if (this.ctx) return;
      try {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.3;
        this.master.connect(this.ctx.destination);
      } catch (e) {
        this.enabled = false;
      }
    },

    resume() {
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    },

    playTone(freq, duration, type = "sine", volume = 0.2) {
      if (!this.enabled || !this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    },

    startEngine() {
      if (!this.enabled || !this.ctx || this.engineOsc) return;
      this.engineOsc = this.ctx.createOscillator();
      this.engineGain = this.ctx.createGain();
      this.engineOsc.type = "sawtooth";
      this.engineOsc.frequency.value = 60;
      this.engineGain.gain.value = 0.05;
      this.engineOsc.connect(this.engineGain);
      this.engineGain.connect(this.master);
      this.engineOsc.start();
    },

    updateEngine(speed) {
      if (!this.engineOsc) return;
      const freq = 60 + speed * 2;
      this.engineOsc.frequency.setTargetAtTime(freq, this.ctx.currentTime, 0.1);
    },

    stopEngine() {
      if (this.engineOsc) {
        this.engineOsc.stop();
        this.engineOsc = null;
      }
    },

    boost() {
      this.playTone(800, 0.15, "sine", 0.15);
      setTimeout(() => this.playTone(1200, 0.1, "sine", 0.1), 50);
    },

    pickup() {
      this.playTone(1400, 0.08, "sine", 0.12);
    },

    crash() {
      this.playTone(80, 0.3, "sawtooth", 0.25);
      setTimeout(() => this.playTone(60, 0.2, "square", 0.2), 50);
    },

    combo(n) {
      const freq = 600 + n * 80;
      this.playTone(freq, 0.06, "sine", 0.1);
    }
  };

  // ---------- Persistence ----------
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : JSON.parse(v);
      } catch (e) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch (e) {}
    }
  };

  // ---------- Starfield ----------
  const starfield = {
    stars: [],
    init() {
      this.resize();
      window.addEventListener("resize", () => this.resize());
      for (let i = 0; i < 120; i++) {
        this.stars.push({
          x: Math.random(),
          y: Math.random(),
          r: Math.random() * 1.5 + 0.5,
          a: Math.random() * 0.5 + 0.3,
          speed: Math.random() * 0.0002 + 0.0001
        });
      }
    },
    resize() {
      starsCanvas.width = window.innerWidth;
      starsCanvas.height = window.innerHeight;
    },
    draw() {
      starsCtx.clearRect(0, 0, starsCanvas.width, starsCanvas.height);
      for (const s of this.stars) {
        s.y += s.speed;
        if (s.y > 1) s.y = 0;
        starsCtx.fillStyle = `rgba(180, 200, 255, ${s.a})`;
        starsCtx.beginPath();
        starsCtx.arc(s.x * starsCanvas.width, s.y * starsCanvas.height, s.r, 0, Math.PI * 2);
        starsCtx.fill();
      }
    }
  };

  // ---------- Particle system ----------
  class Particle {
    constructor(x, y, vx, vy, life, color, size) {
      this.x = x;
      this.y = y;
      this.vx = vx;
      this.vy = vy;
      this.life = life;
      this.maxLife = life;
      this.color = color;
      this.size = size;
    }
    update() {
      this.x += this.vx;
      this.y += this.vy;
      this.vy += 0.15;
      this.life--;
    }
    draw(ctx) {
      const a = this.life / this.maxLife;
      ctx.globalAlpha = a;
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size * a, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  // ---------- Game state ----------
  const game = {
    running: false,
    paused: false,
    over: false,
    frame: 0,
    score: 0,
    shards: 0,
    combo: 0,
    comboTimer: 0,
    boost: 0,
    boosting: false,
    boostTimer: 0,
    speed: 0,
    maxSpeed: 18,
    targetSpeed: 8,
    playerX: 0,
    playerY: 0,
    playerLane: 2,
    playerTargetX: 0,
    tilt: 0,
    shakeX: 0,
    shakeY: 0,
    shakeIntensity: 0,
    hitFlash: 0,
    obstacles: [],
    pickups: [],
    particles: [],
    track: {
      curve: 0,
      targetCurve: 0,
      curveTimer: 0,
      segments: []
    },
    best: store.get("nd_best", 0),
    runs: store.get("nd_runs", 0),
    board: store.get("nd_board", [])
  };

  // ---------- Track generation ----------
  function generateTrack() {
    game.track.segments = [];
    for (let i = 0; i < 200; i++) {
      game.track.segments.push({
        curve: 0,
        hill: Math.sin(i * 0.05) * 0.3
      });
    }
  }

  function updateTrack() {
    game.track.curveTimer--;
    if (game.track.curveTimer <= 0) {
      game.track.targetCurve = (Math.random() - 0.5) * 0.015;
      game.track.curveTimer = 120 + Math.random() * 180;
    }
    game.track.curve += (game.track.targetCurve - game.track.curve) * 0.02;
  }

  // ---------- Obstacle spawning ----------
  function spawnObstacle() {
    const lane = Math.floor(Math.random() * 4);
    const type = Math.random() < 0.3 ? "wide" : "normal";
    const w = type === "wide" ? 80 : 50;
    game.obstacles.push({
      lane,
      y: -100,
      w,
      h: 40,
      type,
      speed: 3 + Math.random() * 2
    });
  }

  function spawnPickup() {
    const lane = Math.floor(Math.random() * 4);
    game.pickups.push({
      lane,
      y: -100,
      collected: false
    });
  }

  // ---------- Particle bursts ----------
  function burstParticles(x, y, count, color) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count;
      const speed = Math.random() * 4 + 2;
      game.particles.push(
        new Particle(
          x,
          y,
          Math.cos(angle) * speed,
          Math.sin(angle) * speed,
          30 + Math.random() * 20,
          color,
          Math.random() * 3 + 2
        )
      );
    }
  }

  // ---------- Input ----------
  const keys = {};
  let touchStartX = 0;
  let touchActive = false;

  window.addEventListener("keydown", (e) => {
    keys[e.key] = true;
    if (e.key === " " || e.key === "Spacebar") e.preventDefault();
    if (e.key === "p" || e.key === "P" || e.key === "Escape") {
      if (game.running && !game.over) togglePause();
    }
  });

  window.addEventListener("keyup", (e) => {
    keys[e.key] = false;
  });

  canvas.addEventListener("touchstart", (e) => {
    touchStartX = e.touches[0].clientX;
    touchActive = true;
    e.preventDefault();
  });

  canvas.addEventListener("touchmove", (e) => {
    if (!touchActive) return;
    const dx = e.touches[0].clientX - touchStartX;
    if (Math.abs(dx) > 30) {
      if (dx > 0) game.playerLane = Math.min(3, game.playerLane + 1);
      else game.playerLane = Math.max(0, game.playerLane - 1);
      touchStartX = e.touches[0].clientX;
    }
    e.preventDefault();
  });

  canvas.addEventListener("touchend", () => {
    touchActive = false;
  });

  // ---------- Game loop ----------
  let logicalWidth = 480;
  let logicalHeight = 720;

  function resize() {
    logicalWidth = canvas.offsetWidth;
    logicalHeight = canvas.offsetHeight;
    canvas.width = logicalWidth * window.devicePixelRatio;
    canvas.height = logicalHeight * window.devicePixelRatio;
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
  }

  function reset() {
    game.frame = 0;
    game.score = 0;
    game.shards = 0;
    game.combo = 0;
    game.comboTimer = 0;
    game.boost = 0;
    game.boosting = false;
    game.boostTimer = 0;
    game.speed = 0;
    game.playerLane = 2;
    game.playerTargetX = 0;
    game.tilt = 0;
    game.shakeX = 0;
    game.shakeY = 0;
    game.shakeIntensity = 0;
    game.hitFlash = 0;
    game.obstacles = [];
    game.pickups = [];
    game.particles = [];
    game.track.curve = 0;
    game.track.targetCurve = 0;
    game.track.curveTimer = 0;
    generateTrack();
  }

  function start() {
    Audio.init();
    Audio.resume();
    Audio.startEngine();
    game.running = true;
    game.paused = false;
    game.over = false;
    reset();
    overlayStart.classList.add("hidden");
    overlayOver.classList.add("hidden");
    overlayPause.classList.add("hidden");
    hudScore.textContent = "0";
    hudShards.textContent = "0";
    comboDisplay.classList.remove("show");
    updateHUD();
    loop();
  }

  function togglePause() {
    game.paused = !game.paused;
    if (game.paused) {
      overlayPause.classList.remove("hidden");
      Audio.stopEngine();
    } else {
      overlayPause.classList.add("hidden");
      Audio.startEngine();
      loop();
    }
  }

  function gameOver() {
    game.running = false;
    game.over = true;
    Audio.stopEngine();
    Audio.crash();

    const isBest = game.score > game.best;
    if (isBest) {
      game.best = game.score;
      store.set("nd_best", game.best);
    }
    game.runs++;
    store.set("nd_runs", game.runs);

    game.board.push({ score: game.score, shards: game.shards, date: Date.now() });
    game.board.sort((a, b) => b.score - a.score);
    game.board = game.board.slice(0, 8);
    store.set("nd_board", game.board);

    finalScore.textContent = game.score.toLocaleString();
    newBest.classList.toggle("hidden", !isBest);
    statBest.textContent = game.best.toLocaleString();
    statRuns.textContent = game.runs;
    overlayOver.classList.remove("hidden");
    renderBoard();
  }

  function updateHUD() {
    hudScore.textContent = Math.floor(game.score).toLocaleString();
    hudBest.textContent = game.best.toLocaleString();
    hudShards.textContent = game.shards;
    boostFill.style.width = `${Math.min(100, game.boost)}%`;
    speedDisplay.textContent = `${Math.floor(game.speed * 10)} km/h`;

    if (game.combo > 1) {
      comboDisplay.textContent = `${game.combo}x COMBO`;
      comboDisplay.classList.add("show");
    } else {
      comboDisplay.classList.remove("show");
    }
  }

  function renderBoard() {
    boardList.innerHTML = "";
    if (game.board.length === 0) {
      boardList.innerHTML = '<div class="board-empty">No runs yet — go set a record!</div>';
      return;
    }
    game.board.forEach((entry, i) => {
      const div = document.createElement("div");
      div.className = "board-entry";
      div.innerHTML = `
        <span class="board-rank">#${i + 1}</span>
        <span class="board-score">${entry.score.toLocaleString()}</span>
        <span class="board-shards">💎 ${entry.shards}</span>
      `;
      boardList.appendChild(div);
    });
  }

  function loop() {
    if (!game.running || game.paused) return;

    game.frame++;

    // Input
    if (keys["ArrowLeft"] || keys["a"] || keys["A"]) {
      game.playerLane = Math.max(0, game.playerLane - 0.15);
    }
    if (keys["ArrowRight"] || keys["d"] || keys["D"]) {
      game.playerLane = Math.min(3, game.playerLane + 0.15);
    }
    if ((keys[" "] || keys["Spacebar"]) && game.boost > 20 && !game.boosting) {
      game.boosting = true;
      game.boostTimer = 60;
      game.boost -= 20;
      Audio.boost();
      burstParticles(logicalWidth / 2, logicalHeight * 0.75, 20, "#00ffff");
    }

    // Speed
    game.targetSpeed = 8 + Math.min(10, game.frame / 600);
    if (game.boosting) {
      game.targetSpeed *= 1.8;
      game.boostTimer--;
      if (game.boostTimer <= 0) game.boosting = false;
    }
    game.speed += (game.targetSpeed - game.speed) * 0.05;
    Audio.updateEngine(game.speed);

    // Track
    updateTrack();

    // Score
    game.score += game.speed * 0.1;
    if (game.comboTimer > 0) {
      game.comboTimer--;
      if (game.comboTimer === 0) game.combo = 0;
    }

    // Boost recharge
    if (!game.boosting && game.boost < 100) {
      game.boost += 0.3;
    }

    // Spawn
    if (game.frame % 60 === 0) spawnObstacle();
    if (game.frame % 90 === 0) spawnPickup();

    // Player position
    const laneWidth = logicalWidth / 4;
    game.playerTargetX = game.playerLane * laneWidth + laneWidth / 2;
    game.playerX += (game.playerTargetX - game.playerX) * 0.2;
    game.playerY = logicalHeight * 0.75;
    game.tilt += ((game.playerTargetX - game.playerX) * 0.01 - game.tilt) * 0.15;

    // Obstacles
    for (let i = game.obstacles.length - 1; i >= 0; i--) {
      const obs = game.obstacles[i];
      obs.y += game.speed;

      // Collision
      const obsX = obs.lane * laneWidth + laneWidth / 2;
      const dx = Math.abs(game.playerX - obsX);
      const dy = Math.abs(game.playerY - obs.y);
      if (dx < 30 && dy < 30) {
        gameOver();
        burstParticles(game.playerX, game.playerY, 30, "#ff0055");
        game.shakeIntensity = 15;
        game.hitFlash = 10;
        return;
      }

      // Near-miss detection
      if (dy < 50 && dx < 60 && dx > 30 && !obs.nearMissed) {
        obs.nearMissed = true;
        game.combo++;
        game.comboTimer = 120;
        game.boost += 15;
        game.score += 50 * game.combo;
        Audio.combo(game.combo);
      }

      if (obs.y > logicalHeight + 100) {
        game.obstacles.splice(i, 1);
      }
    }

    // Pickups
    for (let i = game.pickups.length - 1; i >= 0; i--) {
      const pick = game.pickups[i];
      pick.y += game.speed;

      if (!pick.collected) {
        const pickX = pick.lane * laneWidth + laneWidth / 2;
        const dx = Math.abs(game.playerX - pickX);
        const dy = Math.abs(game.playerY - pick.y);
        if (dx < 30 && dy < 30) {
          pick.collected = true;
          game.shards++;
          game.score += 100;
          game.boost += 10;
          Audio.pickup();
          burstParticles(pickX, pick.y, 15, "#00ffff");
        }
      }

      if (pick.y > logicalHeight + 100 || pick.collected) {
        game.pickups.splice(i, 1);
      }
    }

    // Particles
    for (let i = game.particles.length - 1; i >= 0; i--) {
      const p = game.particles[i];
      p.update();
      if (p.life <= 0) game.particles.splice(i, 1);
    }

    // Screen shake
    if (game.shakeIntensity > 0) {
      game.shakeX = (Math.random() - 0.5) * game.shakeIntensity;
      game.shakeY = (Math.random() - 0.5) * game.shakeIntensity;
      game.shakeIntensity *= 0.9;
      if (game.shakeIntensity < 0.5) game.shakeIntensity = 0;
    } else {
      game.shakeX = 0;
      game.shakeY = 0;
    }

    // Hit flash
    if (game.hitFlash > 0) game.hitFlash--;

    // Draw
    draw();
    updateHUD();

    requestAnimationFrame(loop);
  }

  function draw() {
    ctx.save();
    ctx.translate(game.shakeX, game.shakeY);

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 0, logicalHeight);
    grad.addColorStop(0, "#0a0e27");
    grad.addColorStop(0.5, "#1a1f3a");
    grad.addColorStop(1, "#2d1b3d");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    // Horizon sun
    const sunY = logicalHeight * 0.35;
    const sunGrad = ctx.createRadialGradient(logicalWidth / 2, sunY, 0, logicalWidth / 2, sunY, 150);
    sunGrad.addColorStop(0, "rgba(255, 100, 200, 0.8)");
    sunGrad.addColorStop(0.5, "rgba(255, 50, 150, 0.4)");
    sunGrad.addColorStop(1, "rgba(255, 50, 150, 0)");
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);

    // Road
    const roadTop = logicalHeight * 0.4;
    const roadBottom = logicalHeight;
    const roadGrad = ctx.createLinearGradient(0, roadTop, 0, roadBottom);
    roadGrad.addColorStop(0, "#1a1a2e");
    roadGrad.addColorStop(1, "#0f0f1e");
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, roadTop, logicalWidth, roadBottom - roadTop);

    // Grid lines (perspective)
    ctx.strokeStyle = "rgba(0, 255, 255, 0.15)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 20; i++) {
      const y = roadTop + (i / 20) * (roadBottom - roadTop);
      const perspective = (y - roadTop) / (roadBottom - roadTop);
      const offset = game.track.curve * perspective * 500;
      ctx.beginPath();
      ctx.moveTo(offset, y);
      ctx.lineTo(logicalWidth + offset, y);
      ctx.stroke();
    }

    // Lane markers
    const laneWidth = logicalWidth / 4;
    ctx.strokeStyle = "rgba(0, 255, 255, 0.3)";
    ctx.lineWidth = 2;
    for (let i = 1; i < 4; i++) {
      const x = i * laneWidth;
      ctx.beginPath();
      ctx.moveTo(x, roadTop);
      ctx.lineTo(x, roadBottom);
      ctx.stroke();
    }

    // Obstacles
    for (const obs of game.obstacles) {
      const x = obs.lane * laneWidth + laneWidth / 2;
      ctx.fillStyle = obs.type === "wide" ? "#ff0055" : "#ff3366";
      ctx.shadowBlur = 15;
      ctx.shadowColor = ctx.fillStyle;
      ctx.fillRect(x - obs.w / 2, obs.y - obs.h / 2, obs.w, obs.h);
      ctx.shadowBlur = 0;
    }

    // Pickups
    for (const pick of game.pickups) {
      if (pick.collected) continue;
      const x = pick.lane * laneWidth + laneWidth / 2;
      ctx.fillStyle = "#00ffff";
      ctx.shadowBlur = 20;
      ctx.shadowColor = ctx.fillStyle;
      ctx.beginPath();
      ctx.arc(x, pick.y, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Particles
    for (const p of game.particles) {
      p.draw(ctx);
    }

    // Player ship
    ctx.save();
    ctx.translate(game.playerX, game.playerY);
    ctx.rotate(game.tilt);

    // Glow
    ctx.shadowBlur = 25;
    ctx.shadowColor = game.boosting ? "#00ffff" : "#ff00ff";

    // Body
    ctx.fillStyle = game.boosting ? "#00ffff" : "#ff00ff";
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.lineTo(-15, 15);
    ctx.lineTo(0, 10);
    ctx.lineTo(15, 15);
    ctx.closePath();
    ctx.fill();

    // Engine trail
    if (game.boosting) {
      ctx.fillStyle = "rgba(0, 255, 255, 0.6)";
      ctx.beginPath();
      ctx.moveTo(-8, 15);
      ctx.lineTo(0, 35);
      ctx.lineTo(8, 15);
      ctx.closePath();
      ctx.fill();
    }

    ctx.shadowBlur = 0;
    ctx.restore();

    // Hit flash
    if (game.hitFlash > 0) {
      ctx.fillStyle = `rgba(255, 0, 85, ${game.hitFlash / 20})`;
      ctx.fillRect(0, 0, logicalWidth, logicalHeight);
    }

    ctx.restore();
  }

  // ---------- Touch controls ----------
  document.querySelectorAll('[data-ctrl="left"]').forEach(btn => {
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      game.playerLane = Math.max(0, game.playerLane - 0.5);
    });
  });

  document.querySelectorAll('[data-ctrl="right"]').forEach(btn => {
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      game.playerLane = Math.min(3, game.playerLane + 0.5);
    });
  });

  document.querySelectorAll('[data-ctrl="boost"]').forEach(btn => {
    btn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (game.boost > 20 && !game.boosting) {
        game.boosting = true;
        game.boostTimer = 60;
        game.boost -= 20;
        Audio.boost();
        burstParticles(logicalWidth / 2, logicalHeight * 0.75, 20, "#00ffff");
      }
    });
  });

  // ---------- Event listeners ----------
  startBtn.addEventListener("click", start);
  againBtn.addEventListener("click", start);
  resumeBtn.addEventListener("click", togglePause);
  playNowBtn.addEventListener("click", () => {
    canvas.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(start, 500);
  });

  clearBoard.addEventListener("click", () => {
    game.board = [];
    store.set("nd_board", []);
    renderBoard();
  });

  signupForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const email = emailInput.value.trim();
    if (email) {
      signupMsg.textContent = "✓ You're on the list!";
      signupMsg.classList.add("success");
      emailInput.value = "";
      setTimeout(() => {
        signupMsg.textContent = "";
        signupMsg.classList.remove("success");
      }, 3000);
    }
  });

  // ---------- Init ----------
  yearEl.textContent = new Date().getFullYear();
  statBest.textContent = game.best.toLocaleString();
  statRuns.textContent = game.runs;
  renderBoard();
  starfield.init();

  function starLoop() {
    starfield.draw();
    requestAnimationFrame(starLoop);
  }
  starLoop();

  resize();
  window.addEventListener("resize", resize);
})();