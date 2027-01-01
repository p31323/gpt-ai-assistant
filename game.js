// Gameplay and lobby. The Three.js runtime is local to this folder.
(()=>{
'use strict';
const { THREE } = ArenaEngine;
const HEADLESS = !!window.__TANK_HEADLESS__;

/* =========================================================
   工具
   ========================================================= */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[(Math.random() * arr.length) | 0];
const angNorm = a => { a = (a + Math.PI) % TAU; if (a < 0) a += TAU; return a - Math.PI; };
const angDiff = (target, cur) => angNorm(target - cur);
const hyp = Math.hypot;

/* =========================================================
   設定數值（第一版預設，之後再調手感）
   ========================================================= */
const TANKS = {
  light:  { name:'輕型',   hp:80,  maxSpeed:9.0, accel:22, turn:3.3, mass:1.0, radius:1.15, turretTurn:6.0,
            mg:{ rate:12, dmg:0.35, heat:7.0, cool:30 }, cannon:{ dmg:9,  cd:2.0, push:12 },  ram:{ dur:0.55, cd:2.5, dmg:8,  push:6,  boost:2.0 },
            size:{ w:1.6, l:2.4, h:0.55 } },
  medium: { name:'平衡型', hp:100, maxSpeed:7.5, accel:16, turn:2.6, mass:1.5, radius:1.35, turretTurn:4.5,
            mg:{ rate:9,  dmg:0.5, heat:9.0, cool:28 }, cannon:{ dmg:12, cd:2.5, push:16 }, ram:{ dur:0.42, cd:3.0, dmg:12, push:9,  boost:1.8 },
            size:{ w:1.9, l:2.8, h:0.65 } },
  heavy:  { name:'重型',   hp:140, maxSpeed:6.0, accel:12, turn:2.0, mass:2.3, radius:1.6, turretTurn:3.2,
            mg:{ rate:7,  dmg:0.65, heat:11.0, cool:26 }, cannon:{ dmg:16, cd:3.2, push:21 }, ram:{ dur:0.32, cd:3.5, dmg:16, push:13, boost:1.6 },
            size:{ w:2.3, l:3.2, h:0.8 } },
};
const MG_SPEED = 42, MG_RANGE = 24, SHELL_SPEED = 28, SHELL_RANGE = 30;
const ROUND_TIME = 90, SD_TIME = 15, WINS_NEEDED = 2, COUNTDOWN = 3;
// 選單值可能是字串。只接受現有選項，舊存檔或不符的值沿用原規則。
function roundSeconds(s) {
  const value = s?.roundSeconds;
  return value === 60 || value === '60' ? 60 : value === 120 || value === '120' ? 120 : ROUND_TIME;
}
function winsNeeded(s) {
  const value = s?.winsNeeded;
  return value === 1 || value === '1' ? 1 : value === 3 || value === '3' ? 3 : WINS_NEEDED;
}
function recordRound(score, winner, target) {
  if (winner == null) return null;
  const count = (score.get(winner) || 0) + 1;
  score.set(winner, count);
  return count >= target ? winner : null;
}
const ITEM_FREQ = { off:0, low:20, normal:10, high:5 };
const ITEMS = ['repair','shield','nitro','anchor','spread','concussion','mine'];
const ITEM_NAMES = { repair:'修理包', shield:'護盾', nitro:'氮氣', anchor:'重錨', spread:'散彈砲', concussion:'震盪彈', mine:'地雷' };
const SEAT_COLORS = ['#3b82f6','#ef4444','#22c55e','#eab308'];
const TEAM_COLORS = ['#3b82f6','#ef4444'];
const TEAM_NAMES = ['藍隊','紅隊'];
const ARENA_NAMES = { sky:'高空平台', cage:'八角籠', crack:'裂地擂台' };
const AI_LEVELS = {
  easy:   { react:0.42, aimErr:0.4, heatMax:60, cannonProb:0.3, ram:0.15, items:0,   edge:0.6, safety:0.45, lead:false },
  normal: { react:0.2,  aimErr:0.2, heatMax:85, cannonProb:0.7, ram:0.5,  items:0.6, edge:1.0, safety:1,    lead:false },
  hard:   { react:0.08, aimErr:0.08, heatMax:92, cannonProb:1,   ram:0.9,  items:1,   edge:1.3, safety:1,    lead:true },
};
const STEP = 1 / 60;

/* =========================================================
   本機存檔
   ========================================================= */
const store = {
  get(k, d) { try { const v = localStorage.getItem('tankArena.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('tankArena.' + k, JSON.stringify(v)); } catch (e) {} },
};

/* =========================================================
   擂台：高空平台
   ========================================================= */
class SkyArena {
  constructor() {
    this.type = 'sky'; this.R = 22; this.rings = 6; this.ringW = this.R / this.rings;
    this.tiles = []; this.ringTiles = [];
    for (let i = 0; i < this.rings; i++) {
      const rMid = (i + 0.5) * this.ringW;
      const n = i === 0 ? 6 : Math.max(6, Math.round(TAU * rMid / 3.6));
      const ring = [];
      for (let j = 0; j < n; j++) {
        const t = { ring:i, sector:j, n, a0:j / n * TAU, a1:(j + 1) / n * TAU, r0:i * this.ringW, r1:(i + 1) * this.ringW, state:'ok', t:0, y:0, vy:0 };
        ring.push(t); this.tiles.push(t);
      }
      this.ringTiles.push(ring);
    }
    this.minRing = 2; this.dropTimer = 0; this.shrinkStart = 30; this.dropEvery = 0.55;
  }
  tileAt(x, z) {
    const r = hyp(x, z); if (r >= this.R) return null;
    const i = Math.min(this.rings - 1, Math.floor(r / this.ringW));
    let a = Math.atan2(z, x); if (a < 0) a += TAU;
    const ring = this.ringTiles[i]; const j = Math.min(ring.length - 1, Math.floor(a / TAU * ring.length));
    return ring[j];
  }
  isGround(x, z) { const t = this.tileAt(x, z); return !!t && (t.state === 'ok' || t.state === 'warn'); }
  isSafe(x, z) { const t = this.tileAt(x, z); return !!t && t.state === 'ok'; }
  effRadius() {
    for (let i = this.rings - 1; i >= 0; i--) if (this.ringTiles[i].some(t => t.state === 'ok' || t.state === 'warn')) return (i + 1) * this.ringW;
    return this.ringW;
  }
  update(dt, w) {
    if (w.time > this.shrinkStart) {
      this.dropTimer -= dt;
      if (this.dropTimer <= 0) {
        this.dropTimer = this.dropEvery;
        for (let i = this.rings - 1; i >= this.minRing; i--) {
          const ok = this.ringTiles[i].filter(t => t.state === 'ok');
          if (ok.length) { const t = pick(ok); t.state = 'warn'; t.t = 1.5; break; }
        }
      }
    }
    for (const t of this.tiles) {
      if (t.state === 'warn') { t.t -= dt; if (t.t <= 0) { t.state = 'fall'; t.vy = 0; w.emit({ type:'tileFall', x:Math.cos((t.a0 + t.a1) / 2) * (t.r0 + t.r1) / 2, z:Math.sin((t.a0 + t.a1) / 2) * (t.r0 + t.r1) / 2 }); } }
      else if (t.state === 'fall') { t.vy -= 30 * dt; t.y += t.vy * dt; if (t.y < -40) t.state = 'gone'; }
    }
  }
  collideTank() {} projectileWall() { return false; } onImpact() {}
}

/* =========================================================
   擂台：八角籠
   ========================================================= */
class CageArena {
  constructor() {
    this.type = 'cage'; this.R = 22.5; this.apothem = this.R * Math.cos(Math.PI / 8); this.halfEdge = this.R * Math.sin(Math.PI / 8);
    this.walls = [];
    for (let i = 0; i < 8; i++) { const phi = i * Math.PI / 4; this.walls.push({ i, phi, nx:Math.cos(phi), nz:Math.sin(phi), hp:50, removed:false, y:0, vy:0, t:0, flash:0 }); }
    this.rusty = false;
  }
  inside(x, z) { for (const w of this.walls) if (x * w.nx + z * w.nz > this.apothem) return false; return true; }
  isGround(x, z) { return this.inside(x, z); }
  isSafe(x, z) {
    for (const w of this.walls) { const s = x * w.nx + z * w.nz; if (s > this.apothem - (w.removed ? 2.5 : 0)) return false; }
    return true;
  }
  effRadius() { return this.apothem; }
  wallFor(x, z) { let a = Math.atan2(z, x); if (a < 0) a += TAU; return this.walls[Math.round(a / (Math.PI / 4)) % 8]; }
  damageWall(wl, amt, w) {
    if (wl.removed) return;
    wl.hp -= amt * (this.rusty ? 2.5 : 1); wl.flash = 0.15;
    if (wl.hp <= 0) { wl.hp = 0; wl.removed = true; wl.vy = 0; w.emit({ type:'wallFall', x:wl.nx * this.apothem, z:wl.nz * this.apothem }); }
  }
  update(dt, w) {
    if (!this.rusty && w.time > 60 && this.walls.every(x => !x.removed)) { this.rusty = true; w.emit({ type:'banner', text:'鐵絲網生鏽變脆了！' }); }
    for (const wl of this.walls) {
      if (wl.flash > 0) wl.flash -= dt;
      if (wl.removed && wl.y > -40) { wl.vy -= 25 * dt; wl.y += wl.vy * dt; }
      if (!wl.removed && wl.hp < 17 && Math.random() < dt * 3) w.emit({ type:'spark', x:wl.nx * this.apothem + (-wl.nz) * rand(-this.halfEdge, this.halfEdge), z:wl.nz * this.apothem + wl.nx * rand(-this.halfEdge, this.halfEdge), y:rand(0.5, 2.5) });
    }
  }
  collideTank(t, w) {
    for (const wl of this.walls) {
      if (wl.removed) continue;
      const s = t.x * wl.nx + t.z * wl.nz; const tang = t.x * (-wl.nz) + t.z * wl.nx;
      if (Math.abs(tang) > this.halfEdge + t.r * 0.5) continue;
      const lim = this.apothem - t.r;
      if (s > lim) {
        const over = s - lim; t.x -= wl.nx * over; t.z -= wl.nz * over;
        const vn = t.vx * wl.nx + t.vz * wl.nz;
        if (vn > 0) {
          t.vx -= wl.nx * vn * 1.2; t.vz -= wl.nz * vn * 1.2;
          if (vn > 1.5) { this.damageWall(wl, vn * t.massEff() * (t.ramT > 0 ? 3.2 : 2.0), w); w.emit({ type:'wallHit', x:t.x + wl.nx * t.r, z:t.z + wl.nz * t.r, power:vn }); }
        }
      }
    }
  }
  projectileWall(p, w, dmg) {
    const wl = this.wallFor(p.x, p.z);
    const sd = p.x * wl.nx + p.z * wl.nz;
    if (sd > this.apothem && !wl.removed) { this.damageWall(wl, dmg, w); return true; }
    return false;
  }
  onImpact() {}
}

/* =========================================================
   擂台：裂地（六角地磚）
   ========================================================= */
// 每一段從零開始所需的秒數。車型決定地磚負荷，重錨只改變擊退抗性。
const TILE_SECONDS = {
  light:  [Infinity, Infinity, 2.4],
  medium: [Infinity, 2.4, 1.6],
  heavy:  [Infinity, 0.8, 0.5],
};
const TILE_WARNING = 1;
class CrackArena {
  constructor() {
    this.type = 'crack'; this.s = 2.5; this.N = 5; this.tiles = []; this.map = new Map();
    for (let q = -this.N; q <= this.N; q++) for (let r = -this.N; r <= this.N; r++) {
      if (Math.abs(q + r) > this.N) continue;
      const x = this.s * 1.5 * q, z = this.s * Math.sqrt(3) * (r + q / 2);
      const t = { q, r, x, z, crack:0, load:0, rate1:0, rate2:0, state:'ok', t:0, y:0, vy:0, protect:0 };
      this.tiles.push(t); this.map.set(q + ',' + r, t);
    }
    this.R = this.s * Math.sqrt(3) * this.N + this.s * 0.8;
  }
  tileAt(x, z) {
    const s = this.s; let q = (2 / 3 * x) / s, r = (-1 / 3 * x + Math.sqrt(3) / 3 * z) / s;
    let cx = q, cz = r, cy = -q - r; let rx = Math.round(cx), ry = Math.round(cy), rz = Math.round(cz);
    const dx = Math.abs(rx - cx), dy = Math.abs(ry - cy), dz = Math.abs(rz - cz);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
    return this.map.get(rx + ',' + rz) || null;
  }
  isGround(x, z) { const t = this.tileAt(x, z); return !!t && (t.state === 'ok' || t.state === 'shake'); }
  isSafe(x, z, lvl) { const t = this.tileAt(x, z); return !!t && t.state === 'ok' && (lvl !== 'hard' || t.crack < 2); }
  pathAlert(tank) {
    // 依實際車速檢查行進方向，倒車或被橫向推開也能示警。停車時另看車尾。
    const f = tank.fwd(), speed = hyp(tank.vx, tank.vz);
    const moving = speed > 0.3;
    const dx = moving ? tank.vx / speed : f.x, dz = moving ? tank.vz / speed : f.z;
    const forward = dx * f.x + dz * f.z;
    const side = Math.abs(forward) < 0.6 ? (dz * f.x - dx * f.z > 0 ? '→ 右方' : '← 左方') :
      forward < 0 ? '↓ 後方' : '↑ 前方';
    const under = this.tileAt(tank.x, tank.z);
    const look = clamp(tank.r + speed * 0.85, 2.75, 8);
    for (let d = 0.25; d <= look; d += 0.25) {
      for (let sign = 1; sign >= (moving ? 1 : -1); sign -= 2) {
        const t = this.tileAt(tank.x + dx * d * sign, tank.z + dz * d * sign);
        if (t !== under && t?.state !== 'ok') {
          const kind = !t ? '是邊界' : t.state === 'shake' ? '即將崩塌' : '有坑洞';
          return (sign === 1 ? side : '↓ 後方') + kind;
        }
      }
    }
    return '';
  }
  effRadius() { return this.R - 1; }
  protectSpawns(spawns, until) { for (const t of this.tiles) for (const sp of spawns) if (hyp(t.x - sp.x, t.z - sp.z) < 4.2) t.protect = until; }
  crackAt(x, z, n, w) {
    const t = this.tileAt(x, z); if (!t || t.state !== 'ok' || w.time < t.protect) return;
    this.advance(t, n, w);
  }
  advance(t, n, w) {
    t.crack = Math.min(3, t.crack + n);
    t.load = 0;
    w.emit({ type:'crack', x:t.x, z:t.z, level:t.crack });
    if (t.crack === 3) { t.state = 'shake'; t.t = TILE_WARNING; }
  }
  onImpact(x, z, n, w) { this.crackAt(x, z, n, w); }
  update(dt, w) {
    // 以車身中心所處的格子為準。先合計同格車輛，再扣一次時間，避免座位順序影響結果。
    if (w.phase === 'play') for (const tank of w.tanks) {
      if (!tank.alive || tank.falling) continue;
      const t = this.tileAt(tank.x, tank.z);
      if (!t || t.state !== 'ok' || !t.crack || w.time < t.protect) continue;
      const seconds = TILE_SECONDS[tank.type];
      t.rate1 += 1 / seconds[1];
      t.rate2 += 1 / seconds[2];
    }
    for (const t of this.tiles) {
      let remaining = dt;
      // 在這一幀跨過裂度門檻時，剩下的時間接著算到下一段。無車時保留進度。
      while (t.state === 'ok' && t.rate2 > 0 && remaining > 0) {
        const rate = t.crack === 1 ? t.rate1 : t.rate2;
        if (!rate) break;
        const needed = (1 - t.load) / rate;
        if (needed > remaining + 1e-9) { t.load += rate * remaining; break; }
        remaining = Math.max(0, remaining - needed);
        this.advance(t, 1, w);
      }
      t.rate1 = t.rate2 = 0;
      if (t.state === 'shake') { t.t -= remaining; if (t.t <= 1e-9) { t.t = 0; t.state = 'fall'; t.vy = 0; w.emit({ type:'tileFall', x:t.x, z:t.z }); } }
      else if (t.state === 'fall') { t.vy -= 30 * dt; t.y += t.vy * dt; if (t.y < -40) t.state = 'gone'; }
    }
  }
  collideTank() {} projectileWall() { return false; }
}

function makeArena(type) { return type === 'cage' ? new CageArena() : type === 'crack' ? new CrackArena() : new SkyArena(); }

/* =========================================================
   障礙物配置
   ========================================================= */
const FIXED_LAYOUTS = {
  sky:   [[7,0],[-7,0],[0,7],[0,-7]],
  cage:  [[15.5,0],[-15.5,0],[0,15.5],[0,-15.5]],
  crack: [[0,0],[9,0],[-9,0],[0,9],[0,-9]],
};
function spawnPoints(mode) {
  const r = 13, deg = Math.PI / 180;
  const angs = mode === '2v2' ? [135, 225, 45, 315] : [135, 45, 225, 315];
  return angs.map(a => ({ x:Math.cos(a * deg) * r, z:Math.sin(a * deg) * r }));
}
function makeObstacles(settings, arenaType, spawns) {
  let pts = [];
  if (settings.obstacles === 'fixed') pts = FIXED_LAYOUTS[arenaType].map(p => ({ x:p[0], z:p[1] }));
  else if (settings.obstacles === 'custom') {
    const lay = (store.get('layouts', [])).find(l => l.name === settings.layout);
    if (lay) pts = lay.blocks.map(b => ({ x:b.x, z:b.z }));
  } else if (settings.obstacles === 'random') {
    const n = 3 + ((Math.random() * 4) | 0); let tries = 0;
    while (pts.length < n && tries++ < 400) {
      const a = rand(0, TAU), r = Math.sqrt(Math.random()) * 15.5; const p = { x:Math.cos(a) * r, z:Math.sin(a) * r };
      if (spawns.some(s => hyp(s.x - p.x, s.z - p.z) < 5.5)) continue;
      if (pts.some(q => hyp(q.x - p.x, q.z - p.z) < 5.2)) continue;
      pts.push(p);
    }
  }
  const hp = settings.obsHp === undefined ? 3 : +settings.obsHp;
  return pts.map((p, i) => ({ id:i, x:p.x, z:p.z, hs:1.1, hp: hp > 0 ? hp : Infinity, maxHp: hp > 0 ? hp : Infinity, y:0, vy:0, falling:false, gone:false, hit:0 }));
}

/* =========================================================
   坦克
   ========================================================= */
let tankUid = 0;
class Tank {
  constructor(seat, type, x, z, angle, team, color) {
    this.id = tankUid++; this.seat = seat; this.type = type; this.spec = TANKS[type];
    this.x = x; this.z = z; this.y = 0; this.vx = 0; this.vz = 0; this.vy = 0;
    this.angle = angle; this.turret = angle; this.r = this.spec.radius;
    this.hp = this.spec.hp; this.maxHp = this.spec.hp; this.alive = true; this.falling = false; this.deadT = 0; this.cause = '';
    this.team = team; this.color = color;
    this.heat = 0; this.over = false; this.mgT = 0; this.cannonCd = 0; this.ramCd = 0; this.ramT = 0; this.ramHit = new Set();
    this.effect = null; this.effectT = 0; this.shots = 0; this.flash = 0;
    this.lastHitBy = null; this.lastHitT = -99; this.speed = 0; this.knockT = 0;
  }
  massEff() { return this.spec.mass * (this.effect === 'anchor' ? 2 : 1); }
  fwd() { return { x:Math.sin(this.angle), z:Math.cos(this.angle) }; }
}

/* =========================================================
   世界（模擬）
   ========================================================= */
class World {
  constructor(settings, arenaType) {
    this.settings = settings; this.mode = settings.mode; this.arena = makeArena(arenaType); this.arenaType = arenaType;
    this.time = 0; this.phase = 'countdown'; this.phaseT = COUNTDOWN; this.events = [];
    this.bullets = []; this.shells = []; this.mines = []; this.crates = [];
    this.roundTime = roundSeconds(settings); this.sd = false; this.sdT = 0; this.contenders = null; this.result = null; this.roundDone = false;
    const spawns = spawnPoints(this.mode);
    this.tanks = [];
    const seats = settings.seats.map((s, i) => ({ ...s, i })).filter(s => s.kind !== 'none');
    let teamSlots = [0, 0];
    const used = [];
    for (const s of seats) {
      let sp;
      if (this.mode === '2v2') { const tm = s.team; sp = spawns[tm * 2 + Math.min(1, teamSlots[tm]++)]; }
      else sp = spawns[used.length];
      used.push(sp);
      let type = s.tank; if (type === 'random') type = pick(['light', 'medium', 'heavy']);
      const color = this.mode === '2v2' ? TEAM_COLORS[s.team] : SEAT_COLORS[s.i];
      const t = new Tank(s.i, type, sp.x, sp.z, Math.atan2(-sp.x, -sp.z), this.mode === '2v2' ? s.team : s.i, color);
      t.kind = s.kind; t.label = s.kind === 'human' ? 'P' + (s.i + 1) : 'AI' + (s.i + 1);
      this.tanks.push(t);
    }
    this.obstacles = makeObstacles(settings, arenaType, used);
    if (this.arena.protectSpawns) this.arena.protectSpawns(used, COUNTDOWN + 10);
    this.itemEvery = ITEM_FREQ[settings.items] || 0; this.itemT = this.itemEvery ? Math.min(6, this.itemEvery) + COUNTDOWN : 0;
  }
  emit(e) { this.events.push(e); }
  sameTeam(a, b) { return this.mode === '2v2' && a.team === b.team; }
  sideOf(t) { return t.team; }
  sides() { const s = new Map(); for (const t of this.tanks) { if (!s.has(t.team)) s.set(t.team, []); s.get(t.team).push(t); } return s; }

  step(dt, cmds) {
    this.events.length && this.events.length > 400 && (this.events.length = 0);
    if (this.phase === 'countdown') {
      const before = Math.ceil(this.phaseT); this.phaseT -= dt; const after = Math.ceil(this.phaseT);
      if (after !== before && after > 0) this.emit({ type:'count', n:after });
      if (this.phaseT <= 0) { this.phase = 'play'; this.emit({ type:'go' }); }
      for (const t of this.tanks) this.updateTank(t, null, dt);
      return;
    }
    this.time += dt;
    this.arena.update(dt, this);
    for (const t of this.tanks) this.updateTank(t, this.phase === 'play' ? cmds[t.id] : null, dt);
    this.collideTanks();
    for (const t of this.tanks) if (t.alive && !t.falling) { this.collideObstacles(t); this.arena.collideTank(t, this); this.checkGround(t); }
    this.updateProjectiles(dt);
    this.updateObstacles(dt);
    this.updateItems(dt);
    this.updateMines(dt);
    if (this.phase === 'play') this.checkRound(dt);
    else if (this.phase === 'over') { this.phaseT -= dt; if (this.phaseT <= 0) this.roundDone = true; }
  }

  updateTank(t, cmd, dt) {
    if (!t.alive) { t.deadT += dt; if (t.falling) { t.vy -= 35 * dt; t.y += t.vy * dt; t.x += t.vx * dt; t.z += t.vz * dt; } return; }
    if (t.falling) {
      t.vy -= 35 * dt; t.y += t.vy * dt; t.x += t.vx * dt; t.z += t.vz * dt; t.vx *= 1 - 0.5 * dt; t.vz *= 1 - 0.5 * dt;
      if (t.y < -6) this.eliminate(t, 'fall');
      return;
    }
    const sp = t.spec;
    // 效果計時
    if (t.effectT > 0) { t.effectT -= dt; if (t.effectT <= 0 && (t.effect === 'shield' || t.effect === 'nitro' || t.effect === 'anchor')) t.effect = null; }
    if (t.flash > 0) t.flash -= dt;
    t.cannonCd = Math.max(0, t.cannonCd - dt); t.ramCd = Math.max(0, t.ramCd - dt); t.mgT = Math.max(0, t.mgT - dt);
    t.heat = Math.max(0, t.heat - sp.mg.cool * dt); if (t.over && t.heat < 30) t.over = false;
    const prevAngle = t.angle;
    let throttle = 0, turn = 0;
    if (cmd) {
      if (cmd.mode === 'tank') { throttle = cmd.throttle || 0; turn = cmd.turn || 0; }
      else if (cmd.mag > 0.15) {
        const des = Math.atan2(cmd.dx, cmd.dz); const d = angDiff(des, t.angle);
        if (cmd.reverse && Math.cos(d) < -0.35) { const d2 = angDiff(des + Math.PI, t.angle); turn = clamp(d2 * 3, -1, 1); throttle = -cmd.mag * Math.max(0, Math.cos(d2)) ** 1.5; }
        else { turn = clamp(d * 3, -1, 1); throttle = cmd.mag * Math.max(0, Math.cos(d)) ** 1.5; }
      }
      if (cmd.ram && t.ramCd <= 0 && t.ramT <= 0) { t.ramT = sp.ram.dur; t.ramCd = sp.ram.cd; t.ramHit.clear(); this.emit({ type:'ram', x:t.x, z:t.z, tank:t }); }
    }
    const nitro = t.effect === 'nitro' ? 1.5 : 1;
    if (t.ramT > 0) { t.ramT -= dt; throttle = 1; }
    t.angle = angNorm(t.angle + turn * sp.turn * dt * (t.ramT > 0 ? 0.3 : 1));
    const f = t.fwd();
    let vL = t.vx * f.x + t.vz * f.z; let vS = t.vx * f.z - t.vz * f.x;
    const maxS = sp.maxSpeed * nitro * (t.ramT > 0 ? sp.ram.boost : 1);
    const acc = sp.accel * nitro * (t.ramT > 0 ? 3.2 : 1);
    if (throttle > 0 && vL < maxS) vL = Math.min(maxS, vL + throttle * acc * dt);
    else if (throttle < 0 && vL > -maxS * 0.6) vL = Math.max(-maxS * 0.6, vL + throttle * acc * dt);
    if (t.knockT > 0) t.knockT -= dt;
    const kn = t.knockT > 0;
    vL *= 1 - (kn ? 1.2 : throttle !== 0 ? 0.4 : 3.0) * dt; vS *= 1 - (kn ? 1.6 : 6) * dt;
    if (vL > maxS * 1.05 && t.ramT <= 0 && !kn) vL = lerp(vL, maxS, 4 * dt);
    t.vx = f.x * vL + f.z * vS; t.vz = f.z * vL - f.x * vS;
    t.x += t.vx * dt; t.z += t.vz * dt; t.speed = hyp(t.vx, t.vz);
    // 砲塔：隨車身轉，再朝瞄準方向轉
    t.turret = angNorm(t.turret + (t.angle - prevAngle));
    if (cmd) {
      if (cmd.aim != null) { const d = angDiff(cmd.aim, t.turret); const m = sp.turretTurn * dt; t.turret = angNorm(t.turret + clamp(d, -m, m)); }
      else if (cmd.turretTurn) t.turret = angNorm(t.turret + cmd.turretTurn * sp.turretTurn * 0.6 * dt);
      // 武器
      if (cmd.mg && !t.over && t.mgT <= 0) {
        t.mgT = 1 / sp.mg.rate; t.heat += sp.mg.heat; if (t.heat >= 100) { t.heat = 100; t.over = true; }
        const a = t.turret + rand(-0.035, 0.035); const ox = Math.sin(t.turret), oz = Math.cos(t.turret);
        this.bullets.push({ x:t.x + ox * (t.r + 0.5) + Math.cos(t.turret) * 0.35, z:t.z + oz * (t.r + 0.5) - Math.sin(t.turret) * 0.35, vx:Math.sin(a) * MG_SPEED, vz:Math.cos(a) * MG_SPEED, life:MG_RANGE / MG_SPEED, owner:t, dmg:sp.mg.dmg });
        this.emit({ type:'mg', x:t.x + ox * (t.r + 0.7), z:t.z + oz * (t.r + 0.7), tank:t });
      }
      if (cmd.cannon && t.cannonCd <= 0) { t.cannonCd = sp.cannon.cd; this.fireCannon(t); }
    }
  }

  fireCannon(t) {
    const sp = t.spec; const ox = Math.sin(t.turret), oz = Math.cos(t.turret);
    const mx = t.x + ox * (t.r + 1.0), mz = t.z + oz * (t.r + 1.0);
    const base = { owner:t, dmg:sp.cannon.dmg, push:sp.cannon.push, life:SHELL_RANGE / SHELL_SPEED, kind:'normal' };
    if (t.effect === 'spread' && t.shots > 0) {
      for (let k = -2; k <= 2; k++) { const a = t.turret + k * 0.14; this.shells.push({ ...base, x:mx, z:mz, vx:Math.sin(a) * SHELL_SPEED, vz:Math.cos(a) * SHELL_SPEED, dmg:base.dmg * 0.6, push:base.push * 0.6, kind:'spread' }); }
      if (--t.shots <= 0) t.effect = null;
    } else if (t.effect === 'concussion' && t.shots > 0) {
      this.shells.push({ ...base, x:mx, z:mz, vx:ox * SHELL_SPEED, vz:oz * SHELL_SPEED, kind:'concussion' });
      if (--t.shots <= 0) t.effect = null;
    } else this.shells.push({ ...base, x:mx, z:mz, vx:ox * SHELL_SPEED, vz:oz * SHELL_SPEED });
    t.vx -= ox * 2.2 / t.massEff(); t.vz -= oz * 2.2 / t.massEff();
    this.emit({ type:'cannon', x:mx, z:mz, angle:t.turret, tank:t });
  }

  hitMult(target, fromX, fromZ) {
    const dx = fromX - target.x, dz = fromZ - target.z; const d = hyp(dx, dz) || 1; const f = target.fwd();
    const c = (dx * f.x + dz * f.z) / d;
    return c > 0.707 ? 0.7 : c < -0.707 ? 1.4 : 1.0;
  }

  damage(t, amt, attacker, cause) {
    if (!t.alive || t.falling || amt <= 0) return;
    if (t.effect === 'shield') { this.emit({ type:'shieldHit', x:t.x, z:t.z }); return; }
    if (attacker && attacker !== t && this.sameTeam(attacker, t) && cause !== 'ram') return;
    t.hp -= amt; t.flash = 0.12;
    if (attacker && attacker !== t) { t.lastHitBy = attacker; t.lastHitT = this.time; }
    if (this.sd && this.contenders && this.contenders.has(t.team) && this.contenders.size > 1) {
      this.contenders.delete(t.team); this.emit({ type:'banner', text:'驟死：' + this.sideName(t.team) + ' 先中彈' });
    }
    if (t.hp <= 0) { t.hp = 0; this.eliminate(t, 'destroyed'); }
  }

  push(t, ix, iz) { if (!t.alive || t.falling) return; const m = t.massEff(); t.vx += ix / m; t.vz += iz / m; if (hyp(ix, iz) > 2) t.knockT = 0.6; }

  eliminate(t, cause) {
    if (!t.alive) return;
    t.alive = false; t.cause = cause; t.deadT = 0;
    if (cause === 'destroyed') { t.vx *= 0.2; t.vz *= 0.2; }
    const k = t.lastHitBy;
    if (k && k !== t && this.time - t.lastHitT < 6 && !this.sameTeam(k, t)) { k.kills = (k.kills || 0) + 1; this.emit({ type:'kill', killer:k, victim:t }); }
    this.emit({ type: cause === 'fall' ? 'fallOut' : 'destroyed', x:t.x, z:t.z, tank:t });
    if (this.sd && this.contenders && this.contenders.has(t.team) && this.contenders.size > 1) {
      const side = this.tanks.filter(o => o.team === t.team && o.alive);
      if (!side.length) this.contenders.delete(t.team);
    }
  }

  checkGround(t) {
    if (!this.arena.isGround(t.x, t.z)) { t.falling = true; t.vy = 0; t.ramT = 0; this.emit({ type:'falling', x:t.x, z:t.z, tank:t }); }
  }

  collideTanks() {
    const ts = this.tanks;
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i], b = ts[j];
      if (!a.alive || !b.alive || a.falling || b.falling) continue;
      let dx = b.x - a.x, dz = b.z - a.z; let d = hyp(dx, dz); const min = a.r + b.r;
      if (d >= min) continue;
      if (d < 1e-4) { dx = 1; dz = 0; d = 1e-4; }
      const nx = dx / d, nz = dz / d; const ma = a.massEff(), mb = b.massEff();
      const over = min - d;
      a.x -= nx * over * mb / (ma + mb); a.z -= nz * over * mb / (ma + mb);
      b.x += nx * over * ma / (ma + mb); b.z += nz * over * ma / (ma + mb);
      const vrel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (vrel < 0) {
        const jimp = -(1 + 0.1) * vrel / (1 / ma + 1 / mb);
        a.vx -= nx * jimp / ma; a.vz -= nz * jimp / ma; b.vx += nx * jimp / mb; b.vz += nz * jimp / mb;
        const impact = -vrel;
        this.ramContact(a, b, impact, nx, nz); this.ramContact(b, a, impact, -nx, -nz);
        if (impact > 3) this.emit({ type:'clash', x:(a.x + b.x) / 2, z:(a.z + b.z) / 2, power:impact });
      }
    }
  }
  ramContact(att, tgt, impact, nx, nz) {
    if (att.ramT <= 0 || att.ramHit.has(tgt.id)) return;
    att.ramHit.add(tgt.id);
    const sp = att.spec.ram; const nitro = att.effect === 'nitro' ? 1.5 : 1;
    const k = clamp(impact / (att.spec.maxSpeed * sp.boost), 0.35, 1.1);
    this.damage(tgt, sp.dmg * k * nitro * this.hitMult(tgt, att.x, att.z), att, 'ram');
    const f = att.fwd(); this.push(tgt, (f.x * 0.6 + nx * 0.4) * sp.push * nitro * k, (f.z * 0.6 + nz * 0.4) * sp.push * nitro * k);
    tgt.lastHitBy = att; tgt.lastHitT = this.time;
    this.arena.onImpact((att.x + tgt.x) / 2, (att.z + tgt.z) / 2, 1, this);
    this.emit({ type:'ramHit', x:(att.x + tgt.x) / 2, z:(att.z + tgt.z) / 2, power:k });
  }

  collideObstacles(t) {
    for (const o of this.obstacles) {
      if (o.gone || o.falling) continue;
      const cx = clamp(t.x, o.x - o.hs, o.x + o.hs), cz = clamp(t.z, o.z - o.hs, o.z + o.hs);
      let dx = t.x - cx, dz = t.z - cz; let d = hyp(dx, dz);
      if (d >= t.r) continue;
      if (d < 1e-4) { dx = t.x - o.x; dz = t.z - o.z; d = hyp(dx, dz) || 1; const nx = dx / d, nz = dz / d; t.x = o.x + nx * (o.hs + t.r); t.z = o.z + nz * (o.hs + t.r); continue; }
      const nx = dx / d, nz = dz / d; t.x += nx * (t.r - d); t.z += nz * (t.r - d);
      const vn = t.vx * nx + t.vz * nz;
      if (vn < 0) {
        t.vx -= nx * vn * 1.15; t.vz -= nz * vn * 1.15;
        if (-vn > 4 && t.ramT > 0 && !t.ramHit.has('o' + o.id)) { t.ramHit.add('o' + o.id); this.damageObstacle(o, 1); this.emit({ type:'clash', x:cx, z:cz, power:-vn }); }
      }
    }
  }

  updateProjectiles(dt) {
    const sub = 2, h = dt / sub;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i]; let dead = false;
      for (let s = 0; s < sub && !dead; s++) {
        b.x += b.vx * h; b.z += b.vz * h; b.life -= h;
        if (b.life <= 0) { dead = true; break; }
        for (const t of this.tanks) {
          if (t === b.owner || !t.alive || t.falling) continue;
          if (this.sameTeam(t, b.owner)) continue;
          if (hyp(t.x - b.x, t.z - b.z) < t.r) {
            this.damage(t, b.dmg * this.hitMult(t, b.x - b.vx, b.z - b.vz), b.owner, 'mg');
            this.push(t, b.vx / MG_SPEED * 0.25, b.vz / MG_SPEED * 0.25);
            this.emit({ type:'hit', x:b.x, z:b.z, small:true }); dead = true; break;
          }
        }
        if (dead) break;
        if (this.hitObstacle(b, 0)) { this.emit({ type:'hit', x:b.x, z:b.z, small:true }); dead = true; break; }
        if (this.arena.projectileWall(b, this, 0.25)) { this.emit({ type:'wallHit', x:b.x, z:b.z, power:0.5 }); dead = true; }
      }
      if (dead) this.bullets.splice(i, 1);
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i]; let dead = false;
      for (let s = 0; s < sub && !dead; s++) {
        sh.x += sh.vx * h; sh.z += sh.vz * h; sh.life -= h;
        if (sh.life <= 0) { this.explodeShell(sh, null); dead = true; break; }
        for (const t of this.tanks) {
          if (t === sh.owner || !t.alive || t.falling) continue;
          if (this.sameTeam(t, sh.owner)) continue;
          if (hyp(t.x - sh.x, t.z - sh.z) < t.r + 0.15) { this.explodeShell(sh, t); dead = true; break; }
        }
        if (dead) break;
        const o = this.hitObstacle(sh, sh.kind === 'spread' ? 0.5 : sh.kind === 'concussion' ? 2 : 1);
        if (o) {
          // 普通砲命中掩體時，掩體已對中心格施加一次衝擊。爆點落在別格才另計。
          const sameTile = sh.kind === 'normal' && this.arenaType === 'crack' &&
            this.arena.tileAt(o.x, o.z) === this.arena.tileAt(sh.x, sh.z);
          this.explodeShell(sh, null, sameTile); dead = true; break;
        }
        if (this.arena.projectileWall(sh, this, 10 + sh.dmg * 0.3)) { this.explodeShell(sh, null, true); dead = true; }
      }
      if (dead) this.shells.splice(i, 1);
    }
  }
  hitObstacle(p, dmg) {
    for (const o of this.obstacles) {
      if (o.gone || o.falling) continue;
      if (Math.abs(p.x - o.x) < o.hs + 0.1 && Math.abs(p.z - o.z) < o.hs + 0.1) {
        if (dmg) this.damageObstacle(o, dmg);
        return o;
      }
    }
    return null;
  }
  damageObstacle(o, n) {
    o.hit = 0.15; this.arena.onImpact(o.x, o.z, 1, this);
    if (!isFinite(o.hp)) { this.emit({ type:'hit', x:o.x, z:o.z }); return; }
    o.hp -= n; this.emit({ type:'obstacleHit', x:o.x, z:o.z });
    if (o.hp <= 0.001) { o.hp = 0; o.gone = true; this.emit({ type:'obstacleBreak', x:o.x, z:o.z }); }
  }
  explodeShell(sh, target, skipGroundImpact) {
    const dirx = sh.vx / SHELL_SPEED, dirz = sh.vz / SHELL_SPEED;
    if (sh.kind === 'concussion') {
      const R = 6;
      for (const t of this.tanks) {
        if (!t.alive || t.falling || t === sh.owner) continue;
        const dx = t.x - sh.x, dz = t.z - sh.z, d = hyp(dx, dz); if (d > R) continue;
        const k = 1 - d / R * 0.6; const nx = d > 0.01 ? dx / d : dirx, nz = d > 0.01 ? dz / d : dirz;
        this.push(t, nx * 16 * k, nz * 16 * k);
        if (!this.sameTeam(t, sh.owner)) { this.damage(t, 10 * k + (t === target ? sh.dmg : 0), sh.owner, 'cannon'); t.lastHitBy = sh.owner; t.lastHitT = this.time; }
      }
      this.arena.onImpact(sh.x, sh.z, 2, this);
      this.emit({ type:'explosion', x:sh.x, z:sh.z, size:2.4, concussion:true });
      return;
    }
    if (target) {
      this.damage(target, sh.dmg * this.hitMult(target, sh.x - dirx * 3, sh.z - dirz * 3), sh.owner, 'cannon');
      this.push(target, dirx * sh.push, dirz * sh.push);
      target.lastHitBy = sh.owner; target.lastHitT = this.time;
    }
    if (!skipGroundImpact) this.arena.onImpact(sh.x, sh.z, 1, this);
    this.emit({ type:'explosion', x:sh.x, z:sh.z, size: sh.kind === 'spread' ? 0.7 : 1.1 });
  }

  updateObstacles(dt) {
    for (const o of this.obstacles) {
      if (o.gone && !o.falling) continue;
      if (o.hit > 0) o.hit -= dt;
      if (!o.falling && !this.arena.isGround(o.x, o.z)) { o.falling = true; o.vy = 0; }
      if (o.falling) { o.vy -= 30 * dt; o.y += o.vy * dt; if (o.y < -40) { o.gone = true; o.falling = false; } }
    }
  }

  randomCrateSpot() {
    const R = this.arena.effRadius() * 0.8;
    for (let k = 0; k < 60; k++) {
      const a = rand(0, TAU), r = Math.sqrt(Math.random()) * R; const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (!this.arena.isSafe(x, z, 'hard')) continue;
      if (this.obstacles.some(o => !o.gone && Math.abs(o.x - x) < 2.2 && Math.abs(o.z - z) < 2.2)) continue;
      if (this.crates.some(c => hyp(c.x - x, c.z - z) < 4)) continue;
      return { x, z };
    }
    return null;
  }
  updateItems(dt) {
    if (this.itemEvery && this.phase === 'play') {
      this.itemT -= dt;
      if (this.itemT <= 0) {
        this.itemT = this.itemEvery;
        if (this.crates.length < 3) { const p = this.randomCrateSpot(); if (p) { this.crates.push({ x:p.x, z:p.z, kind:pick(ITEMS), state:'marker', t:1.5, y:16 }); this.emit({ type:'crateMarker', x:p.x, z:p.z }); } }
      }
    }
    for (let i = this.crates.length - 1; i >= 0; i--) {
      const c = this.crates[i];
      if (c.state === 'marker') { c.t -= dt; if (c.t <= 0) c.state = 'drop'; }
      else if (c.state === 'drop') { c.y -= 18 * dt; if (c.y <= 0) { c.y = 0; c.state = 'ground'; this.emit({ type:'crateLand', x:c.x, z:c.z }); } }
      else if (c.state === 'ground') {
        if (!this.arena.isGround(c.x, c.z)) { c.state = 'fall'; c.vy = 0; continue; }
        for (const t of this.tanks) {
          if (!t.alive || t.falling) continue;
          if (hyp(t.x - c.x, t.z - c.z) < t.r + 0.9) { this.applyItem(t, c.kind); this.crates.splice(i, 1); break; }
        }
      } else if (c.state === 'fall') { c.vy -= 30 * dt; c.y += c.vy * dt; if (c.y < -30) this.crates.splice(i, 1); }
    }
  }
  applyItem(t, kind) {
    t.effect = null; t.effectT = 0; t.shots = 0;
    if (kind === 'repair') t.hp = Math.min(t.maxHp, t.hp + 30);
    else if (kind === 'shield') { t.effect = 'shield'; t.effectT = 5; }
    else if (kind === 'nitro') { t.effect = 'nitro'; t.effectT = 8; }
    else if (kind === 'anchor') { t.effect = 'anchor'; t.effectT = 8; }
    else if (kind === 'spread') { t.effect = 'spread'; t.shots = 3; }
    else if (kind === 'concussion') { t.effect = 'concussion'; t.shots = 1; }
    else if (kind === 'mine') { const f = t.fwd(); this.mines.push({ x:t.x - f.x * (t.r + 1.0), z:t.z - f.z * (t.r + 1.0), owner:t, arm:1.5, t:0 }); }
    this.emit({ type:'pickup', x:t.x, z:t.z, kind, tank:t });
  }
  updateMines(dt) {
    for (let i = this.mines.length - 1; i >= 0; i--) {
      const m = this.mines[i]; m.t += dt; if (m.arm > 0) m.arm -= dt;
      if (!this.arena.isGround(m.x, m.z)) { this.mines.splice(i, 1); continue; }
      if (m.arm > 0) continue;
      let boom = false;
      for (const t of this.tanks) {
        if (!t.alive || t.falling || t === m.owner || this.sameTeam(t, m.owner)) continue;
        if (hyp(t.x - m.x, t.z - m.z) < t.r + 0.5) { boom = true; break; }
      }
      if (!boom) continue;
      for (const t of this.tanks) {
        if (!t.alive || t.falling) continue;
        const dx = t.x - m.x, dz = t.z - m.z, d = hyp(dx, dz); if (d > 3.5) continue;
        const k = 1 - d / 3.5 * 0.5; const nx = d > 0.01 ? dx / d : 1, nz = d > 0.01 ? dz / d : 0;
        this.push(t, nx * 11 * k, nz * 11 * k);
        if (t !== m.owner && !this.sameTeam(t, m.owner)) { this.damage(t, 18 * k, m.owner, 'mine'); t.lastHitBy = m.owner; t.lastHitT = this.time; }
      }
      this.arena.onImpact(m.x, m.z, 2, this);
      for (const o of this.obstacles) if (!o.gone && !o.falling && hyp(o.x - m.x, o.z - m.z) < 3.2) this.damageObstacle(o, 1);
      this.emit({ type:'explosion', x:m.x, z:m.z, size:1.4 });
      this.mines.splice(i, 1);
    }
  }

  sideName(side) { if (this.mode === '2v2') return TEAM_NAMES[side]; const t = this.tanks.find(x => x.team === side); return t ? t.label : '?'; }
  sideHp() { const m = new Map(); for (const t of this.tanks) { if (!m.has(t.team)) m.set(t.team, 0); if (t.alive && !t.falling) m.set(t.team, m.get(t.team) + t.hp); } return m; }
  aliveSides() { const s = new Set(); for (const t of this.tanks) if (t.alive) s.add(t.team); return s; }
  endRound(winner, reason) { this.phase = 'over'; this.phaseT = 2.6; this.result = { winner, reason }; this.emit({ type:'roundOver', winner, reason }); }
  checkRound(dt) {
    const alive = this.aliveSides();
    if (alive.size <= 1) { this.endRound(alive.size === 1 ? [...alive][0] : null, 'ko'); return; }
    if (!this.sd) {
      if (this.time >= this.roundTime) {
        const hp = this.sideHp(); let top = -1; for (const s of alive) top = Math.max(top, hp.get(s));
        const best = [...alive].filter(s => Math.abs(hp.get(s) - top) < 0.5);
        if (best.length === 1) this.endRound(best[0], 'time');
        else { this.sd = true; this.sdT = SD_TIME; this.contenders = new Set(best); this.emit({ type:'banner', text:'同分！加時驟死 15 秒' }); }
      }
    } else {
      this.sdT -= dt;
      for (const s of [...this.contenders]) if (!alive.has(s)) this.contenders.delete(s);
      if (this.contenders.size === 1) { this.endRound([...this.contenders][0], 'sd'); return; }
      if (this.contenders.size === 0) { this.endRound(null, 'draw'); return; }
      if (this.sdT <= 0) this.endRound(null, 'draw');
    }
  }
  timeLeft() { return this.sd ? Math.max(0, this.sdT) : Math.max(0, this.roundTime - this.time); }
}

/* =========================================================
   電腦 AI
   ========================================================= */
class AIController {
  constructor(level) { this.level = level; this.p = AI_LEVELS[level] || AI_LEVELS.normal; this.t = Math.random() * 0.2; this.dir = { x:0, z:0 }; this.mag = 0; this.aim = null; this.strafe = Math.random() < 0.5 ? 1 : -1; this.mg = false; this.cannon = false; this.ram = false; }
  getCommand(tank, w, dt) {
    this.t -= dt;
    if (this.t <= 0) { this.t = this.p.react * rand(0.7, 1.3); this.think(tank, w); }
    // 每一刻檢查前方是否安全
    if (this.mag > 0 && Math.random() < this.p.safety) {
      const look = 2.2 + tank.speed * 0.35;
      if (!w.arena.isSafe(tank.x + this.dir.x * look, tank.z + this.dir.z * look, this.level)) this.dir = this.safeDir(tank, w, this.dir, look);
    }
    const ram = this.ram; this.ram = false;
    return { mode:'dir', dx:this.dir.x, dz:this.dir.z, mag:this.mag, aim:this.aim, mg:this.mg, cannon:this.cannon, ram };
  }
  safeDir(t, w, want, look) {
    let best = null, bestScore = -1e9;
    for (let k = 0; k < 16; k++) {
      const a = k / 16 * TAU; const dx = Math.sin(a), dz = Math.cos(a);
      let ok = 0; for (const L of [look * 0.6, look, look * 1.5]) if (w.arena.isSafe(t.x + dx * L, t.z + dz * L, this.level)) ok++;
      const score = ok * 2 + (dx * want.x + dz * want.z) - hyp(t.x + dx * look, t.z + dz * look) * 0.04;
      if (score > bestScore) { bestScore = score; best = { x:dx, z:dz }; }
    }
    return best || { x:-t.x, z:-t.z };
  }
  think(t, w) {
    const foes = w.tanks.filter(o => o !== t && o.alive && !o.falling && !w.sameTeam(o, t));
    this.mg = false; this.cannon = false;
    const c = hyp(t.x, t.z) || 1; const R = w.arena.effRadius();
    if (!foes.length || w.phase !== 'play') { this.dir = { x:-t.x / c, z:-t.z / c }; this.mag = c > 4 ? 0.6 : 0; return; }
    let target = foes[0], bs = 1e9;
    for (const o of foes) {
      let s = hyp(o.x - t.x, o.z - t.z);
      if (this.level === 'hard') s -= (hyp(o.x, o.z) / R) * 6 + (1 - o.hp / o.maxHp) * 6;
      if (s < bs) { bs = s; target = o; }
    }
    const dx = target.x - t.x, dz = target.z - t.z, dist = hyp(dx, dz) || 1; const tx = dx / dist, tz = dz / dist;
    const range = { light:11, medium:8, heavy:3.5 }[t.type];
    let vx = 0, vz = 0;
    if (dist > range + 2) { vx += tx; vz += tz; } else if (dist < range - 2) { vx -= tx * 0.8; vz -= tz * 0.8; }
    if (this.level !== 'easy') { if (Math.random() < 0.06) this.strafe *= -1; vx += -tz * this.strafe * 0.55; vz += tx * this.strafe * 0.55; }
    if (this.p.items > 0 && Math.random() < this.p.items) {
      let cb = null, cd = 15;
      for (const cr of w.crates) if (cr.state === 'ground' || cr.state === 'drop') { const d = hyp(cr.x - t.x, cr.z - t.z); if (d < cd) { cd = d; cb = cr; } }
      if (cb) { vx += (cb.x - t.x) / cd * 1.6; vz += (cb.z - t.z) / cd * 1.6; }
    }
    if (c > R * 0.5) { const k = (c / R) * this.p.edge * 1.2; vx -= t.x / c * k; vz -= t.z / c * k; }
    if (this.level !== 'easy') for (const m of w.mines) if (m.owner !== t && hyp(m.x - t.x, m.z - t.z) < 4) { vx -= (m.x - t.x) * 0.4; vz -= (m.z - t.z) * 0.4; }
    const vl = hyp(vx, vz);
    if (vl > 0.05) { this.dir = { x:vx / vl, z:vz / vl }; this.mag = clamp(vl, 0.5, 1); } else { this.mag = 0; }
    // 瞄準
    let px = target.x, pz = target.z;
    if (this.p.lead) { const th = dist / SHELL_SPEED; px += target.vx * th; pz += target.vz * th; }
    this.aim = Math.atan2(px - t.x, pz - t.z) + rand(-1, 1) * this.p.aimErr;
    const aligned = Math.abs(angDiff(this.aim, t.turret)) < 0.22;
    this.mg = aligned && dist < 20 && t.heat < this.p.heatMax && !t.over;
    this.cannon = aligned && dist < 24 && Math.random() < this.p.cannonProb;
    // 撞擊
    const head = Math.abs(angDiff(Math.atan2(dx, dz), t.angle));
    if (t.ramCd <= 0 && dist < 7.5 && head < 0.3 && Math.random() < this.p.ram) {
      const f = t.fwd(); if (this.p.safety < 1 || w.arena.isSafe(t.x + f.x * 7, t.z + f.z * 7, this.level)) this.ram = true;
    }
  }
}

/* =========================================================
   headless 測試用出口
   ========================================================= */
if (HEADLESS) {
  window.__tank = { World, AIController, TANKS, makeArena, spawnPoints, roundSeconds, winsNeeded, recordRound };
} else {
  startApp();
}

/* =========================================================
   以下為瀏覽器端：輸入、畫面、音效、介面
   ========================================================= */
function startApp() {
const $ = id => document.getElementById(id);
const isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

/* ---------- 設定 ---------- */
function defaultSettings() {
  return {
    seats: [
      { kind:'human', control: matchMedia('(pointer:coarse)').matches ? 'touch' : 'kbm', tank:'medium', ai:'normal', team:0 },
      { kind:'ai', control:'kb2', tank:'random', ai:'normal', team:0 },
      { kind:'ai', control:'pad1', tank:'random', ai:'normal', team:1 },
      { kind:'none', control:'pad2', tank:'random', ai:'normal', team:1 },
    ],
    roundSeconds:ROUND_TIME, winsNeeded:WINS_NEEDED,
    mode:'ffa', arena:'sky', obstacles:'random', layout:'', items:'normal', quality:'auto', sound:'on', kbMove:'dir', obsHp:'3', fx:{}, touchAim:'on', view:'fp', model:'glb',
  };
}
let settings = Object.assign(defaultSettings(), store.get('settings', {}));
// Early practice presets forced the overhead camera. Recover the saved solo view once.
if (settings.beforePractice && 'view' in settings.beforePractice) {
  settings.view = settings.beforePractice.view;
  delete settings.beforePractice.view;
}
if (settings.view !== 'top') settings.view = 'fp';
if (!Array.isArray(settings.seats) || settings.seats.length !== 4) settings.seats = defaultSettings().seats;
let stats = Object.assign({ matches:0, wins:0, kills:0 }, store.get('stats', {}));

/* ---------- 輸入 ---------- */
const keys = new Set();
const mouse = { x:0, y:0, l:false, r:false, moved:false };
window.addEventListener('keydown', e => {
  if (state !== 'playing' && state !== 'paused') return;
  if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  if (state === 'playing') keys.add(e.code);
  if (state === 'playing' && ['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Slash'].includes(e.code)) e.preventDefault();
  if (e.repeat && (e.code === 'Escape' || e.code === 'KeyP' || e.code === 'KeyH')) return;
  if (e.code === 'KeyH' && state === 'playing') { pauseGame(); hide('pause'); guide.open('pause'); return; }
  if ((e.code === 'Escape' || e.code === 'KeyP') && (state === 'playing')) pauseGame();
  else if ((e.code === 'Escape' || e.code === 'KeyP') && state === 'paused') { if (!$('guide').classList.contains('hidden')) guide.close(); else if (!$('fxPanel').classList.contains('hidden')) fxPanel.close(); else resumeGame(); }
});
window.addEventListener('keyup', e => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); mouse.l = mouse.r = false; });
const gameEl = $('game');
gameEl.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true; });
gameEl.addEventListener('mousedown', e => { audio.unlock(); if (e.button === 0) mouse.l = true; if (e.button === 2) mouse.r = true; mouse.x = e.clientX; mouse.y = e.clientY; mouse.moved = true; });
window.addEventListener('mouseup', e => { if (e.button === 0) mouse.l = false; if (e.button === 2) mouse.r = false; });
gameEl.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('contextmenu', e => { if (state === 'playing') e.preventDefault(); });

let pads = [];
function pollPads() { pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; }
const dz = (v, d = 0.2) => Math.abs(v) < d ? 0 : v;

// 觸控
let touchTankId = null;
const touch = { lockId:null, aimBase:0, jx:0, jz:0, jid:null, jsx:0, jsy:0, aim:null, aimAt:-1e9, aid:null, asx:0, asy:0, mg:false, cannon:false, ram:false };
let aimTargetId = null;
function setupTouch() {
  const jz = $('joyZone'), az = $('aimZone'), base = $('joyBase'), knob = $('joyKnob');
  jz.addEventListener('pointerdown', e => { audio.unlock(); touch.jid = e.pointerId; touch.jsx = e.clientX; touch.jsy = e.clientY; base.style.left = e.clientX + 'px'; base.style.top = (e.clientY - jz.getBoundingClientRect().top) + 'px'; base.classList.remove('hidden'); knob.style.transform = ''; jz.setPointerCapture(e.pointerId); });
  jz.addEventListener('pointermove', e => {
    if (e.pointerId !== touch.jid) return;
    let dx = e.clientX - touch.jsx, dy = e.clientY - touch.jsy; const d = hyp(dx, dy), m = 50;
    if (d > m) { dx = dx / d * m; dy = dy / d * m; }
    touch.jx = dx / m; touch.jz = dy / m; knob.style.transform = `translate(${dx}px,${dy}px)`;
  });
  const jEnd = e => { if (e.pointerId !== touch.jid) return; touch.jid = null; touch.jx = touch.jz = 0; base.classList.add('hidden'); };
  jz.addEventListener('pointerup', jEnd); jz.addEventListener('pointercancel', jEnd);
  az.addEventListener('pointerdown', e => { audio.unlock(); touch.aid = e.pointerId; touch.asx = e.clientX; touch.asy = e.clientY; const me = world && world.tanks.find(x => x.id === touchTankId); touch.aimBase = me ? me.turret : 0; az.setPointerCapture(e.pointerId); });
  az.addEventListener('pointermove', e => {
    if (e.pointerId !== touch.aid) return;
    const dx = e.clientX - touch.asx, dy = e.clientY - touch.asy;
    if (hyp(dx, dy) > 12) { touch.aim = touchTankId === fpTankId && fpTankId != null ? touch.aimBase - dx * 0.008 : Math.atan2(dx, dy); touch.aimAt = performance.now(); touch.lockId = null; }
  });
  const aEnd = e => { if (e.pointerId === touch.aid) touch.aid = null; };
  az.addEventListener('pointerup', aEnd); az.addEventListener('pointercancel', aEnd);
  const btn = (id, key) => {
    const el = $(id);
    el.addEventListener('pointerdown', e => { audio.unlock(); touch[key] = true; el.classList.add('on'); el.setPointerCapture(e.pointerId); e.preventDefault(); });
    const up = () => { touch[key] = false; el.classList.remove('on'); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  btn('btnMG', 'mg'); btn('btnCannon', 'cannon'); btn('btnRam', 'ram');
  $('btnTarget').addEventListener('pointerdown', e => { e.preventDefault(); audio.unlock(); cycleTarget(); });
}
setupTouch();

let fpTankId = null;
function relDir(t, x, z) { return { x, z }; }
// 第一人稱：鏡頭跟著車身，滑鼠游標在畫面上的位置＝砲塔指向（不會和移動互相拉扯）
const FP_FOV = 60;
function fpAimFromScreen(t, sx) {
  const yaw = view && view.fpYaw != null ? view.fpYaw : t.angle;
  const tanH = Math.tan((view?.camera.fov || FP_FOV) * Math.PI / 360) * (window.innerWidth / Math.max(1, window.innerHeight));
  return yaw - Math.atan((sx * 2 - 1) * tanH);
}
function humanCommand(seat, t) {
  const c = { mode:'tank', throttle:0, turn:0, dx:0, dz:0, mag:0, aim:null, turretTurn:0, mg:false, cannon:false, ram:false };
  const k = code => keys.has(code);
  const fp = t.id === fpTankId;
  const dirMove = settings.kbMove !== 'tank' && !fp;   // 第一人稱一律坦克式：W/S 前後、A/D 轉向
  const setDir = (x, z) => { c.mode = 'dir'; c.reverse = true; ({ x, z } = relDir(t, x, z)); const l = hyp(x, z); c.dx = l ? x / l : 0; c.dz = l ? z / l : 0; c.mag = l ? 1 : 0; };
  if (seat.control === 'kbm') {
    if (dirMove) setDir((k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0), (k('KeyS') ? 1 : 0) - (k('KeyW') ? 1 : 0));
    else { c.throttle = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0); c.turn = (k('KeyA') ? 1 : 0) - (k('KeyD') ? 1 : 0); }
    if (view && mouse.moved) { if (fp) c.aim = fpAimFromScreen(t, mouse.x / window.innerWidth); else { const g = view.screenToGround(mouse.x, mouse.y); if (g) c.aim = Math.atan2(g.x - t.x, g.z - t.z); } }
    c.mg = mouse.l; c.cannon = mouse.r; c.ram = k('Space');
  } else if (seat.control === 'kb2') {
    if (dirMove) setDir((k('ArrowRight') ? 1 : 0) - (k('ArrowLeft') ? 1 : 0), (k('ArrowDown') ? 1 : 0) - (k('ArrowUp') ? 1 : 0));
    else { c.throttle = (k('ArrowUp') ? 1 : 0) - (k('ArrowDown') ? 1 : 0); c.turn = (k('ArrowLeft') ? 1 : 0) - (k('ArrowRight') ? 1 : 0); }
    c.turretTurn = ((k('Numpad4') || k('KeyK')) ? 1 : 0) - ((k('Numpad6') || k('KeyL')) ? 1 : 0);
    c.mg = k('Numpad1') || k('Comma'); c.cannon = k('Numpad2') || k('Period'); c.ram = k('Numpad3') || k('Slash');
  } else if (seat.control === 'pad1' || seat.control === 'pad2') {
    const p = pads[seat.control === 'pad1' ? 0 : 1];
    if (p) {
      const lx = dz(p.axes[0] || 0), ly = dz(p.axes[1] || 0), rx = dz(p.axes[2] || 0, 0.3), ry = dz(p.axes[3] || 0, 0.3);
      if (fp) { c.throttle = -ly; c.turn = -lx; c.aim = Math.abs(rx) > 0.3 ? fpAimFromScreen(t, 0.5 + rx * 0.45) : null; }
      else {
        c.mode = 'dir'; c.reverse = true; c.dx = lx; c.dz = ly; c.mag = Math.min(1, hyp(lx, ly));
        if (hyp(rx, ry) > 0.3) c.aim = Math.atan2(rx, ry); else c.aim = padAim[seat.control] ?? null;
        if (c.aim != null) padAim[seat.control] = c.aim;
      }
      const b = i => p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.4);
      c.mg = b(7); c.cannon = b(6); c.ram = b(0);
      if (b(9) && state === 'playing') pauseGame();
    }
  } else if (seat.control === 'touch') {
    if (fp) { c.throttle = clamp(-touch.jz * 1.3, -1, 1); c.turn = clamp(-touch.jx * 1.3, -1, 1); }
    else { c.mode = 'dir'; c.reverse = true; c.dx = touch.jx; c.dz = touch.jz; c.mag = Math.min(1, hyp(touch.jx, touch.jz)); }
    touchTankId = t.id;
    c.mg = touch.mg; c.cannon = touch.cannon; c.ram = touch.ram;
    const manual = touch.aid != null || performance.now() - touch.aimAt < 1500;
    const tg = settings.touchAim !== 'off' && !manual ? autoTarget(t) : null;
    if (tg) { const d = hyp(tg.x - t.x, tg.z - t.z), th = d / SHELL_SPEED * 0.7; c.aim = Math.atan2(tg.x + tg.vx * th - t.x, tg.z + tg.vz * th - t.z); aimTargetId = tg.id; }
    else { c.aim = touch.aim; aimTargetId = null; }
  }
  return c;
}
const padAim = {};
function validFoe(t, o) { return o && o !== t && o.alive && !o.falling && !world.sameTeam(o, t); }
function cycleTarget() {
  if (!world) return; const me = world.tanks.find(x => x.id === touchTankId); if (!me) return;
  const foes = world.tanks.filter(o => validFoe(me, o)); if (!foes.length) return;
  foes.sort((a, b) => angNorm(Math.atan2(a.x - me.x, a.z - me.z) - me.turret + 0.01) - angNorm(Math.atan2(b.x - me.x, b.z - me.z) - me.turret + 0.01));
  const cur = foes.findIndex(o => o.id === aimTargetId);
  const next = foes[(cur + 1) % foes.length]; touch.lockId = next.id; aimTargetId = next.id; touch.aimAt = -1e9;
}
function autoTarget(t) {
  if (!world) return null; let best = null, bs = 1e9;
  if (touch.lockId != null) { const L = world.tanks.find(o => o.id === touch.lockId); if (validFoe(t, L)) return L; touch.lockId = null; }
  for (const o of world.tanks) {
    if (o === t || !o.alive || o.falling || world.sameTeam(o, t)) continue;
    const d = hyp(o.x - t.x, o.z - t.z); if (d > 32) continue;
    let sc = d + Math.abs(angDiff(Math.atan2(o.x - t.x, o.z - t.z), t.turret)) * 6;
    if (o.id === aimTargetId) sc -= 4;
    if (sc < bs) { bs = sc; best = o; }
  }
  return best;
}

/* ---------- 音效（程式即時產生） ---------- */
const audio = {
  ctx:null, master:null, noise:null, engine:null, engGain:null, last:{},
  unlock() {
    if (settings.sound === 'off') return;
    if (!this.ctx) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC();
        this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate; const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate); const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; this.noise = buf;
        const o = this.ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 40;
        const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
        this.engGain = this.ctx.createGain(); this.engGain.gain.value = 0; o.connect(lp); lp.connect(this.engGain); this.engGain.connect(this.master); o.start(); this.engine = o;
      } catch (e) { this.ctx = null; }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  ok() { return this.ctx && settings.sound !== 'off'; },
  throttle(kind, gap) { const n = performance.now(); if (this.last[kind] && n - this.last[kind] < gap) return false; this.last[kind] = n; return true; },
  noiseHit(dur, freq, type, vol, q = 1) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); const t = c.currentTime; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  },
  tone(f0, f1, dur, type, vol) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); const t = c.currentTime;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  },
  play(e) {
    if (!this.ok()) return;
    switch (e.type) {
      case 'mg': if (this.throttle('mg', 45)) this.noiseHit(0.06, 2400, 'bandpass', 0.18, 0.8); break;
      case 'cannon': this.noiseHit(0.45, 500, 'lowpass', 0.6); this.tone(110, 40, 0.35, 'sine', 0.5); break;
      case 'explosion': if (this.throttle('ex', 40)) { this.noiseHit(0.7 * e.size, 320, 'lowpass', 0.55); this.tone(70, 30, 0.5, 'sine', 0.4); } break;
      case 'hit': if (this.throttle('hit', 60)) this.tone(900, 500, 0.05, 'square', 0.05); break;
      case 'ram': this.noiseHit(0.25, 300, 'lowpass', 0.25); this.tone(60, 120, 0.25, 'sawtooth', 0.12); break;
      case 'ramHit': case 'clash': if (this.throttle('clash', 90)) { this.noiseHit(0.3, 200, 'lowpass', 0.5); this.tone(180, 60, 0.2, 'square', 0.12); } break;
      case 'wallHit': if (this.throttle('wall', 80)) this.tone(420, 260, 0.15, 'square', 0.07 + 0.03 * Math.min(3, e.power || 1)); break;
      case 'wallFall': this.noiseHit(0.8, 900, 'bandpass', 0.4); this.tone(300, 80, 0.8, 'square', 0.1); break;
      case 'tileFall': if (this.throttle('tile', 150)) this.noiseHit(0.6, 150, 'lowpass', 0.3); break;
      case 'obstacleHit': this.noiseHit(0.3, 700, 'bandpass', 0.3); break;
      case 'obstacleBreak': this.noiseHit(0.9, 400, 'lowpass', 0.5); this.tone(120, 40, 0.5, 'square', 0.12); break;
      case 'crack': if (this.throttle('crack', 80)) this.noiseHit(0.15, 1800, 'highpass', 0.15); break;
      case 'pickup': this.tone(660, 990, 0.12, 'sine', 0.2); setTimeout(() => this.ok() && this.tone(990, 1320, 0.12, 'sine', 0.2), 90); break;
      case 'falling': this.tone(700, 120, 1.2, 'sine', 0.12); break;
      case 'destroyed': this.noiseHit(1.2, 260, 'lowpass', 0.7); this.tone(80, 25, 0.9, 'sine', 0.5); break;
      case 'count': this.tone(520, 520, 0.15, 'sine', 0.2); break;
      case 'go': this.tone(880, 880, 0.3, 'sine', 0.25); break;
      case 'shieldHit': if (this.throttle('sh', 80)) this.tone(1200, 1600, 0.08, 'sine', 0.06); break;
      case 'roundOver': this.tone(440, 660, 0.5, 'triangle', 0.2); break;
    }
  },
  engineLevel(v) { if (!this.ok() || !this.engine) return; const t = this.ctx.currentTime; this.engGain.gain.setTargetAtTime(v > 0.01 ? 0.05 + v * 0.06 : 0, t, 0.1); this.engine.frequency.setTargetAtTime(38 + v * 40, t, 0.1); },
};

/* ---------- 畫面升級：外掛模組與效果設定 ---------- */
const { ADDONS, GLTFLoader } = ArenaEngine;
/* ---------- Higgsfield 產生的 3D 模型（失敗時退回程式模型） ---------- */
let MODELS = null; let modelsDone = false;
const MODEL_FILES = { light:'models/tank_light.glb', medium:'models/tank_medium.glb', heavy:'models/tank_heavy.glb', block:'models/block.glb', crate:'models/crate.glb' };
const modelsReady = (async () => {
  try {
    const manager = new THREE.LoadingManager();
    if (window.arenaData) manager.setURLModifier(name => window.arenaData[name] || name);
    const loader = new GLTFLoader(manager); const out = {};
    await Promise.all(Object.entries(MODEL_FILES).map(async ([k, url]) => {
      try { const g = await loader.loadAsync(url); g.scene.updateMatrixWorld(true); out[k] = g.scene; } catch (e) { console.warn('model load failed', k, e); }
    }));
    MODELS = out;
  } catch (e) { MODELS = null; }
  modelsDone = true;
})();
function glbPart(scene, name) { let r = null; scene.traverse(o => { if (!r && o.isMesh && (name === '' || o.name === name)) r = o; }); return r; }
function glbMat(src) { const m = src.clone(); m.metalness = Math.min(m.metalness, 0.75); m.envMapIntensity = 0.85; return m; }
// 依畫質分級的預設（規格書第十二節）：低＝材質、色調映射、簡單陰影、霧、調色；中＝再加凹凸、粗糙度、環境光、溢光、抗鋸齒；高＝再加環境光遮蔽
const FX_DEFAULTS = {
  low:    { normal:true,  rough:true,  env:true,  ao:false, bloom:false, aa:false, grade:true, exposure:1.05, fps:false },
  medium: { normal:true,  rough:true,  env:true,  ao:false, bloom:true,  aa:true,  grade:true, exposure:1.05, fps:false },
  high:   { normal:true,  rough:true,  env:true,  ao:true,  bloom:true,  aa:true,  grade:true, exposure:1.05, fps:false },
};
const FX_ITEMS = [
  ['fog','距離霧','讓遠方的山壁和看台逐漸淡出'],
  ['beams','場館光束','八角籠上方的聚光燈照亮薄霧'],
  ['particles','環境微粒','雲海的雪粉、場館浮塵與火山餘燼'],
  ['fps', '顯示效能數字（F3）', '左下角顯示每秒畫面數（FPS）與繪製次數，比較效果時用'],
  ['normal', '凹凸細節', '車身焊縫、鉚釘、水泥坑洞的立體感（法線貼圖）'],
  ['rough', '粗糙度變化', '同一個表面有亮有霧：磨亮的金屬會反光、泥巴不反光'],
  ['env', '環境光反射', '金屬表面映出周圍環境，整體光線更一致'],
  ['ao', '接觸陰影', '坦克底部、障礙物邊角變暗，比較不會像浮在地上；最吃效能'],
  ['bloom', '亮處溢光', '砲口火光、爆炸、彈頭發出光暈'],
  ['aa', '抗鋸齒', '讓邊緣比較平滑'],
  ['grade', '調色與暗角', '統一每張擂台的色調，畫面四角稍暗'],
];
// 自動降畫質（畫質設「自動」時）：太卡就逐級關掉溢光、接觸陰影、抗鋸齒並降低解析度
let perfCut = 0; const PERF_DPR = [1, 0.8, 0.7, 0.6];
function effectiveFx() {
  const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fx = Object.assign({fog:true,beams:true,particles:true,speedFov:reduce?0:1,speedShake:reduce?0:.18,speedBlur:reduce?0:.25}, FX_DEFAULTS[detectQuality()], settings.fx || {});
  if (settings.quality === 'auto') { if (perfCut >= 1) { fx.bloom = false; fx.ao = false; } if (perfCut >= 2) {fx.particles=false;fx.beams=false;fx.speedBlur=0;} if (perfCut >= 3) {fx.aa=false;fx.grade=false;} }
  return fx;
}
const GradeShader = {
  uniforms: { motion:{value:0}, tDiffuse:{ value:null }, contrast:{ value:1.08 }, saturation:{ value:0.9 }, vignette:{ value:0.38 }, tint:{ value:new THREE.Vector3(1, 1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float motion, contrast, saturation, vignette; uniform vec3 tint; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 col=c.rgb;
      vec2 delta=vUv-.5;
      float blur=motion*smoothstep(.055,.40,dot(delta,delta));
      if(blur>.00001) {
        vec2 ds=delta*blur*.02;
        col=(col*2.+texture2D(tDiffuse,vUv-ds).rgb+texture2D(tDiffuse,vUv-2.*ds).rgb+texture2D(tDiffuse,vUv-3.*ds).rgb)*.2;
      }
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, saturation); col = (col - 0.5) * contrast + 0.5; col *= tint;
      vec2 d = vUv - 0.5; col *= 1.0 - vignette * dot(d, d) * 2.2; gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a); }`,
};
const GRADE_TINT = { sky:[0.99, 1.0, 1.012], cage:[1.0, 1.0, 1.0], crack:[1.025, 1.0, 0.965] };

/* ---------- 程序產生的凹凸與粗糙度貼圖 ---------- */
function valueNoise(S, cell) {
  const n = Math.ceil(S / cell) + 1, g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = Math.random();
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const fx = x / cell, fy = y / cell, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[y0 * n + x0], b = g[y0 * n + x0 + 1], c = g[(y0 + 1) * n + x0], d = g[(y0 + 1) * n + x0 + 1];
    out[y * S + x] = lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  }
  return out;
}
function fbm(S, cells, amps) { const h = new Float32Array(S * S); cells.forEach((c, k) => { const v = valueNoise(S, c); for (let i = 0; i < h.length; i++) h[i] += v[i] * amps[k]; }); return h; }
function disk(h, S, cx, cy, r, d) { for (let y = Math.max(0, (cy - r) | 0); y < Math.min(S, cy + r + 1); y++) for (let x = Math.max(0, (cx - r) | 0); x < Math.min(S, cx + r + 1); x++) { const q = hyp(x - cx, y - cy) / r; if (q < 1) h[y * S + x] += d * (1 - q * q); } }
function groove(h, S, horiz, pos, w, d) { for (let a = 0; a < S; a++) for (let b = -w; b <= w; b++) { const p = pos + b; if (p < 0 || p >= S) continue; const k = d * (1 - Math.abs(b) / (w + 1)); if (horiz) h[p * S + a] += k; else h[a * S + p] += k; } }
function mapsFor(kind) {
  const S = 256; let h, r;
  if (kind === 'hull') {
    h = fbm(S, [64, 16, 4], [0.25, 0.1, 0.04]); r = fbm(S, [48, 8], [0.3, 0.12]);
    for (const p of [64, 192]) { groove(h, S, true, p, 2, -0.6); groove(h, S, false, p, 2, -0.6); }
    for (let i = 0; i < 14; i++) disk(h, S, rand(0, S), rand(0, S), rand(6, 18), -rand(0.2, 0.5));
    for (const y of [8, 120, 136, 248]) for (let x = 12; x < S; x += 24) disk(h, S, x, y, 3.5, 0.7);
    for (let i = 0; i < S * S; i++) r[i] = 0.5 + r[i] * 0.5;
    for (let i = 0; i < 40; i++) { const x0 = rand(0, S), y0 = rand(0, S), a = rand(0, TAU); for (let k = 0; k < 30; k++) { const x = (x0 + Math.cos(a) * k) | 0, y = (y0 + Math.sin(a) * k) | 0; if (x >= 0 && x < S && y >= 0 && y < S) r[y * S + x] = 0.25; } }
  } else if (kind === 'concrete') {
    h = fbm(S, [32, 8, 3], [0.3, 0.15, 0.08]); r = fbm(S, [40, 10], [0.15, 0.08]);
    for (let i = 0; i < 60; i++) disk(h, S, rand(0, S), rand(0, S), rand(2, 6), -rand(0.3, 0.8));
    groove(h, S, true, 2, 2, -0.5); groove(h, S, false, 2, 2, -0.5);
    for (let i = 0; i < S * S; i++) r[i] = 0.78 + r[i];
  } else if (kind === 'steel') {
    h = fbm(S, [32, 6], [0.12, 0.04]); r = fbm(S, [32, 6], [0.25, 0.1]);
    for (const [x, y] of [[16, 16], [S - 16, 16], [16, S - 46], [S - 16, S - 46]]) disk(h, S, x, y, 7, 0.9);
    groove(h, S, true, S - 34, 2, -0.4);
    for (let i = 0; i < S * S; i++) r[i] = 0.3 + r[i];
  } else {
    h = fbm(S, [48, 16, 5, 2], [0.4, 0.25, 0.1, 0.05]); r = fbm(S, [64, 16], [0.2, 0.1]);
    for (let i = 0; i < 30; i++) disk(h, S, rand(0, S), rand(0, S), rand(3, 10), rand(0.2, 0.5));
    for (let i = 0; i < S * S; i++) r[i] = 0.82 + r[i];
  }
  const strength = kind === 'dirt' ? 3 : kind === 'concrete' ? 2.5 : 4;
  const mk = fill => { const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'); const img = g.createImageData ? g.createImageData(S, S) : null; if (!img || !img.data) return null; fill(img.data); g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
  const H = (x, y) => h[((y + S) % S) * S + ((x + S) % S)];
  const normal = mk(d => { for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let nx = (H(x - 1, y) - H(x + 1, y)) * strength, ny = (H(x, y + 1) - H(x, y - 1)) * strength, nz = 1; const l = hyp(nx, ny, nz); const i = (y * S + x) * 4; d[i] = (nx / l * 0.5 + 0.5) * 255; d[i + 1] = (ny / l * 0.5 + 0.5) * 255; d[i + 2] = (nz / l * 0.5 + 0.5) * 255; d[i + 3] = 255; } });
  const rough = mk(d => { for (let i = 0; i < S * S; i++) { const v = clamp(r[i], 0.05, 1) * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; } });
  return { normal, rough };
}

/* ---------- 畫面（Three.js） ---------- */
function detectQuality() {
  if (settings.quality !== 'auto') return settings.quality;
  const small = Math.min(screen.width, screen.height) < 820;
  return (isTouch && small) ? 'low' : 'medium';
}
const QUALITY = {
  low:    { dpr:1.25, shadows:true, shadowSize:1024, particles:110, debris:false },
  medium: { dpr:1.5, shadows:true,  shadowSize:1024, particles:220, debris:true },
  high:   { dpr:2.0, shadows:true,  shadowSize:2048, particles:420, debris:true },
};

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}
function speckle(g, w, h, n, colors, rmin, rmax) { for (let i = 0; i < n; i++) { g.fillStyle = pick(colors); g.globalAlpha = rand(0.15, 0.6); g.beginPath(); g.arc(Math.random() * w, Math.random() * h, rand(rmin, rmax), 0, TAU); g.fill(); } g.globalAlpha = 1; }
function camoTex(base) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base[0]; g.fillRect(0, 0, w, h);
    for (let k = 1; k < base.length; k++) for (let i = 0; i < 9; i++) {
      g.fillStyle = base[k]; g.beginPath(); const cx = Math.random() * w, cy = Math.random() * h;
      for (let a = 0; a < TAU; a += TAU / 9) { const r = rand(14, 38); g.lineTo(cx + Math.cos(a) * r * 1.4, cy + Math.sin(a) * r); } g.closePath(); g.fill();
    }
    speckle(g, w, h, 500, ['#3b3226', '#6b5a43', '#8a7a5e'], 0.5, 2);
    g.strokeStyle = 'rgba(30,22,14,.35)'; for (let i = 0; i < 30; i++) { g.lineWidth = rand(0.5, 2); g.beginPath(); const x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y); g.lineTo(x + rand(-8, 8), y + rand(4, 20)); g.stroke(); }
  });
}
const CAMO = { light:['#7b7a4e','#5d5f37','#9a8f5f','#3f4229'], medium:['#5f6a3d','#454f2c','#7a7a4c','#2e3420'], heavy:['#6d6656','#4e4a3e','#88806c','#35322a'] };
function concreteTex(tint = '#8b8b86', cracks = 0) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = tint; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1600, ['#6f6f6a', '#a3a39d', '#5a5a55', '#7c7466'], 0.5, 2.2);
    speckle(g, w, h, 40, ['#5b5447', '#6f6658'], 6, 22);
    g.strokeStyle = 'rgba(40,40,38,.5)'; g.lineWidth = 2; g.strokeRect(1, 1, w - 2, h - 2);
    if (cracks) {
      g.strokeStyle = 'rgba(25,22,18,.9)'; g.lineCap = 'round';
      for (let b = 0; b < cracks * 4; b++) { let x = rand(40, w - 40), y = rand(40, h - 40); g.lineWidth = rand(1.5, 3) * cracks; g.beginPath(); g.moveTo(x, y); const a0 = rand(0, TAU); for (let k = 0; k < 6; k++) { const a = a0 + rand(-0.7, 0.7); x += Math.cos(a) * rand(8, 20); y += Math.sin(a) * rand(8, 20); g.lineTo(x, y); } g.stroke(); }
      if (cracks > 1) speckle(g, w, h, 60, ['#3a352d', '#2a2620'], 2, 7);
    }
  });
}
function steelTex() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#7b828a'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 900, ['#6b7178', '#8d949b', '#5d636a'], 0.5, 2);
    for (let i = -h; i < w; i += 48) { g.fillStyle = '#e0b030'; g.beginPath(); g.moveTo(i, h - 30); g.lineTo(i + 24, h - 30); g.lineTo(i + 54, h); g.lineTo(i + 30, h); g.closePath(); g.fill(); }
    g.fillStyle = '#2a2d31'; for (const [x, y] of [[16, 16], [w - 16, 16], [16, h - 46], [w - 16, h - 46]]) { g.beginPath(); g.arc(x, y, 6, 0, TAU); g.fill(); }
    g.strokeStyle = 'rgba(30,30,30,.6)'; g.lineWidth = 3; g.strokeRect(2, 2, w - 4, h - 4);
  });
}
function dirtTex(level) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#6b5a45'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 1400, ['#4f412f', '#7d6a50', '#5d4c37', '#8a7a62'], 0.5, 2.5);
    speckle(g, w, h, 30, ['#4a3d2c', '#5e4f3c'], 8, 26);
    if (level > 0) {
      g.strokeStyle = level >= 2 ? 'rgba(20,12,6,.95)' : 'rgba(30,20,10,.8)'; g.lineCap = 'round';
      const branches = level >= 2 ? 9 : 4;
      for (let b = 0; b < branches; b++) {
        let x = w / 2 + rand(-20, 20), y = h / 2 + rand(-20, 20); const a0 = rand(0, TAU); g.lineWidth = level >= 2 ? rand(3, 6) : rand(2, 3.5);
        g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 7; s++) { const a = a0 + rand(-0.6, 0.6); x += Math.cos(a) * rand(10, 22); y += Math.sin(a) * rand(10, 22); g.lineTo(x, y); }
        g.stroke();
      }
      if (level >= 2) { g.fillStyle = 'rgba(255,120,40,.25)'; g.beginPath(); g.arc(w / 2, h / 2, 26, 0, TAU); g.fill(); }
    }
  });
}
function radialTex(inner, outer) {
  return canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, inner); gr.addColorStop(1, outer); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
}
function numberSprite(num, color) {
  const tex = canvasTex(128, 128, g => {
    g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.arc(64, 64, 58, 0, TAU); g.fill();
    g.fillStyle = color; g.beginPath(); g.arc(64, 64, 50, 0, TAU); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 72px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(num), 64, 68);
  });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map:tex, depthTest:false, transparent:true }));
  sp.scale.set(1.3, 1.3, 1); sp.renderOrder = 10; return sp;
}

// Each sector keeps its physics ID and its own range in one buffer.
// Colour/normal/roughness use the same continuous world-space UVs across seams.
function deckUV(geo, R, x = 0, z = 0) {
  const p = geo.attributes.position, uv = new THREE.Float32BufferAttribute(new Float32Array(p.count * 2), 2);
  for (let i=0; i<p.count; ++i) uv.setXY(i, .5+(x+p.getX(i))/(2*R), .5-(z+p.getZ(i))/(2*R));
  geo.setAttribute('uv',uv);
  return geo;
}
function buildSky(view,root,A,shadow) {
  const pos=[], colors=[], ids=[], faces=[], bands=[];
  for(const tile of A.tiles) {
    const start=pos.length/3;
    const count=Math.ceil((tile.a1-tile.a0)*18);
    const gap=.018/tile.r1;
    const pt=(r,a,y=0)=>[r*Math.cos(a),y,r*Math.sin(a)];
    function face(a,b,c,d,light) {
      const i=pos.length/3;
      pos.push(...a,...b,...c,...d);
      for(let j=0;j<4;j++) {colors.push(light,light,light);ids.push(0);}
      faces.push(i,i+1,i+2,i+2,i+3,i);
    }
    for(let i=0;i<count;i++) {
      const s=lerp(tile.a0+gap,tile.a1-gap,i/count),e=lerp(tile.a0+gap,tile.a1-gap,(i+1)/count);
      const a=pt(tile.r0+.013,s),b=pt(tile.r0+.013,e),c=pt(tile.r1-.013,e),d=pt(tile.r1-.013,s);
      face(a,b,c,d,1);
      function edge(p,q){
        const low=(v,t)=>[v[0],t,v[2]];
        face(q,p,low(p,-.2),low(q,-.2),.5);
        face(low(q,-.2),low(p,-.2),low(p,-1.24),low(q,-1.24),.16);
      }
      edge(c,d);edge(a,b);if(!i)edge(d,a);if(i===count-1)edge(b,c);
    }
    bands.push({tile,start,end:pos.length/3,y:0,warn:0});
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setAttribute('alarm',new THREE.Float32BufferAttribute(ids,1));
  geo.setIndex(faces);geo.computeVertexNormals();deckUV(geo,A.R);
  const paint=view.deckMaterial('sky');
  paint.vertexColors=true;
  paint.onBeforeCompile = s=>{
    s.vertexShader='attribute float alarm; varying float danger;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ndanger=alarm;');
    s.fragmentShader='varying float danger;\n'+s.fragmentShader.replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ndiffuseColor.rgb*=mix(vec3(1.),vec3(1.,.12,.035),step(.01,danger));totalEmissiveRadiance+=vec3(1.,.033,.003)*danger;');
  };
  const plate=new THREE.Mesh(geo,paint);plate.receiveShadow=shadow;root.add(plate);
  view.platform={bands,geo,base:pos};
  const steel=new THREE.MeshStandardMaterial({color:0x444954,metalness:.72,roughness:.49});
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(5.8,3.8,16,24),steel);
  hub.position.y=-9.24;root.add(hub);
  const supports=new THREE.InstancedMesh(new THREE.BoxGeometry(.62,8,.54),steel,12);
  const temp=new THREE.Object3D();
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6;
    temp.position.set(4.8*Math.sin(a),-5.5,4.8*Math.cos(a));
    temp.rotation.set(.47,a,0,'YXZ');temp.updateMatrix();supports.setMatrixAt(i,temp.matrix);
  }
  root.add(supports);
}
function syncSky(view,w){
  const {geo,base,bands}=view.platform;
  const {position,alarm}=geo.attributes;
  const blink=(w.time*4%1)<.5?1.4:.18;
  let moved=false, flashed=false;
  for (const b of bands) {
    const h=b.tile.state==='gone'?-450:b.tile.y;
    const signal=b.tile.state==='warn'?blink:0;
    if (b.y!==h) {
      for(let k=b.start;k<b.end;k++) position.setY(k,base[k*3+1]+h);
      b.y=h;moved=true;
    }
    if (b.warn!==signal) {
      alarm.array.fill(signal,b.start,b.end);
      b.warn=signal;flashed=true;
    }
  }
  if(moved)position.needsUpdate=true;
  if(flashed)alarm.needsUpdate=true;
}


// All stadium positions use the playable octagon as their origin. The lights,
// haze and specular lobes share the same twelve positions in world space.
function buildStadium(view, root, A, shadow, fx) {
  const banks = 12, towerRadius = 32.5, lampY = 11.5, edge = 2 * A.halfEdge;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
  const yaw = angle => new THREE.Quaternion().setFromAxisAngle(Y, angle);
  const polar = (a, r, y, dx = 0) => V(r * Math.sin(a) + dx * Math.cos(a), y, r * Math.cos(a) - dx * Math.sin(a));
  const pbr = (color, metalness, roughness, opts) => new THREE.MeshStandardMaterial({color, metalness, roughness, ...opts});
  const make = (geometry, material, parent = root) => {
    const m = new THREE.Mesh(geometry, material);
    parent.add(m);
    return m;
  };
  const cube = new THREE.BoxGeometry(1, 1, 1), plane = new THREE.PlaneGeometry(1, 1);
  // Keep opaque architecture, emitters and haze in separate GPU batches.
  function batch(geometry, material, parent = root, casts = false) {
    const matrices = [], colors = [];
    function put(position, rotation, w, h, d, color) {
      matrices.push(new THREE.Matrix4().compose(position, rotation, V(w,h,d)));
      if (color !== undefined) colors.push(new THREE.Color(color));
    }
    put.flush = () => {
      const m = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((matrix, i) => m.setMatrixAt(i, matrix));
      colors.forEach((color, i) => m.setColorAt(i, color));
      m.castShadow = !!(casts && shadow);
      parent.add(m);
      return m;
    };
    return put;
  }
  const steel = batch(cube, pbr(0xffffff, .68, .42));
  const girder = (a, b, width, color = 0x505765) => {
    const dir = b.clone().sub(a), len = dir.length();
    steel(a.clone().lerp(b, .5), new THREE.Quaternion().setFromUnitVectors(Y, dir.normalize()), width, len, width, color);
  };
  let seed = 497;
  const rnd = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);

  const deck = deckUV(new THREE.CylinderGeometry(A.R, A.R, 1.5, 8, 1, false, Math.PI/8), A.R);
  // Draw only the top cap. Separate fascia underneath carries the LEDs.
  deck.setDrawRange(deck.groups[1].start, deck.groups[1].count);
  const floor = make(deck, view.deckMaterial('cage'));
  floor.position.y = -.75;
  floor.receiveShadow = !!shadow;
  // Approximate local area-light reflections without a second scene render.
  // Intersect the reflected ray from the normal-mapped deck with the lights'
  // cylinder. Roughness spreads the highlights as the player moves.
  view.stadiumUniform = {value:fx.env ? 1 : 0};
  const previousCompile = floor.material.onBeforeCompile;
  const baseKey = floor.material.customProgramCacheKey();
  floor.material.customProgramCacheKey = () => baseKey + '-stadium';
  floor.material.onBeforeCompile = function(shader, renderer) {
    previousCompile.call(this, shader, renderer);
    shader.uniforms.stadiumLight = view.stadiumUniform;
    shader.fragmentShader = 'uniform float stadiumLight;\n' + shader.fragmentShader.replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      if (stadiumLight > 0.0) {
        vec3 arenaP = cameraPosition - vViewPosition * mat3(viewMatrix);
        vec3 arenaR = reflect(-normalize(vViewPosition), normal) * mat3(viewMatrix);
        vec2 arenaD = arenaR.xz / max(length(arenaR.xz),.001);
        float projP = dot(arenaP.xz,arenaD);
        float reach = sqrt(max(0.0, projP*projP + ${towerRadius*towerRadius} - dot(arenaP.xz,arenaP.xz))) - projP;
        vec2 wallP = arenaP.xz + arenaD*reach;
        float phi = atan(wallP.x,wallP.y);
        float lightH = arenaR.y * reach / max(length(arenaR.xz),.001);
        float softness = clamp(roughnessFactor,0.12,1.0);
        float across = 1.0 - cos(${banks}.0*phi);
        float yDist = (lightH - ${lampY}) / (2.1 + 7.5*softness);
        float lobe = exp(-yDist*yDist - across*(6.0 - 4.0*softness));
        float padReach = sqrt(max(0.0, projP*projP + ${(A.R*A.R).toFixed(4)} - dot(arenaP.xz,arenaP.xz))) - projP;
        vec2 padP = arenaP.xz + arenaD*padReach;
        float red = exp(-14.0*(1.0+cos(8.0*atan(padP.x,padP.y))) - 0.18*abs(lightH*padReach/max(reach,.01)-1.6));
        reflectedLight.indirectSpecular += (vec3(.26,.42,.69)*lobe + vec3(.39,.011,.023)*red) * pow(1.0-softness,2.0);
      }
    `);
  };

  // Repeating woven mesh. Use filtered alpha to keep the wire pattern visible
  // in first person while reducing distant aliasing in the overview.
  const links = canvasTex(512,512,(c,w,h) => {
    c.lineCap = 'round';
    for (const sign of [1,-1]) {
      for (let x=-w; x<=2*w; x+=64) {
        for (const [width, offset, color] of [[6,0,'#141820'],[3.5,0,'#707681'],[1.25,-1,'#e1e6ee']]) {
          c.lineWidth = width;
          c.strokeStyle = color;
          c.beginPath();
          c.moveTo(x+offset,0);
          c.lineTo(x+offset+sign*w,h);
          c.stroke();
        }
      }
    }
  },1);
  links.repeat.set(edge/3.2,1);
  const barrier = new THREE.PlaneGeometry(edge,3.2);
  const tubing = new THREE.CylinderGeometry(1,1,1,12);
  const tubeMat = pbr(0xffffff,.38,.31);
  const horizontal = new THREE.Quaternion().setFromAxisAngle(Z,Math.PI/2);
  view.wallMeshes = [];
  for (const wl of A.walls) {
    const g = new THREE.Group();
    const mat = pbr(0xffffff,.57,.39,{map:links,side:THREE.DoubleSide,transparent:true,depthWrite:false,alphaTest:.025});
    mat.forceSinglePass = true;
    const mesh = make(barrier,mat,g);
    mesh.position.y = 1.6;
    const rail = batch(tubing,tubeMat,g,true);
    rail(V(0,3.2,0),horizontal,.128,edge,.128,0xf51425);
    rail(V(0,.105,0),horizontal,.093,edge,.093,0x555561);
    for (const side of [-1,1]) {
      const x = side*(edge/2-.57);
      rail(V(x,1.61,0),yaw(0),.115,3.24,.115,0x47434c);
      for (const y of [.16,3.2]) rail(V(x,y,0),horizontal,.165,.32,.165,0x383b47);
    }
    for (let i=-2; i<=2; ++i) rail(V(i*edge/6,.105,0),horizontal,.14,.22,.14,0x676d78);
    rail.flush();
    g.position.set(wl.nx*A.apothem,0,wl.nz*A.apothem);
    g.rotation.y = Math.atan2(wl.nx,wl.nz);
    root.add(g);
    view.wallMeshes.push({wl,g,mesh});
  }
  const vinyl = canvasTex(256,256,(c,w,h) => {
    c.fillStyle = '#ed1627';
    c.fillRect(0,0,w,h);
    for (let i=0;i<6000;++i) {
      c.fillStyle = rnd()<.45?'rgba(255,189,166,.13)':'rgba(53,0,7,.15)';
      c.fillRect(rnd()*w,rnd()*h,1+rnd()*2,1+rnd());
    }
    for (let i=0;i<24;++i) {
      const x=rnd()*w,y=rnd()*h;
      c.strokeStyle = 'rgba(77,7,8,.29)';
      c.beginPath(); c.moveTo(x,y); c.lineTo(x+rnd()*32,y-rnd()*7); c.stroke();
    }
  },1);
  const padShape = new THREE.Shape();
  padShape.moveTo(-.38,-.24); padShape.lineTo(.38,-.24);
  padShape.lineTo(.38,.24); padShape.lineTo(-.38,.24); padShape.closePath();
  const padGeo = new THREE.ExtrudeGeometry(padShape,{depth:3.26,bevelSize:.115,bevelThickness:.10,bevelSegments:3});
  padGeo.rotateX(-Math.PI/2);
  const pads = batch(padGeo,pbr(0xffffff,.09,.36,{map:vinyl,emissive:0x370108}),root,true);
  const leds = batch(cube,pbr(0x700206,.28,.38,{emissive:0xff0710,emissiveIntensity:3.2}));
  const flareMap = canvasTex(256,128,(c,w,h) => {
    c.scale(w/2,h/2);
    const gradient = c.createRadialGradient(1,1,0,1,1,1);
    gradient.addColorStop(0,'#fff');
    gradient.addColorStop(.21,'rgba(255,255,255,.64)');
    gradient.addColorStop(.55,'rgba(255,255,255,.17)');
    gradient.addColorStop(1,'rgba(255,255,255,0)');
    c.fillStyle = gradient; c.fillRect(0,0,2,2);
  });
  const glow = (color, opacity) => new THREE.MeshBasicMaterial({
    map:flareMap,color,opacity,blending:THREE.AdditiveBlending,
    transparent:true,depthWrite:false,side:THREE.DoubleSide,fog:false
  });
  const redHalo = batch(plane,glow(0xff0612,.48));
  for (let i=0;i<8;++i) {
    const a=i*TAU/8, b=a+Math.PI/8, q=yaw(a);
    pads(polar(b,A.R,.05),yaw(b),1,1,1);
    steel(polar(b,A.R,-.28),yaw(b),1.3,.59,1.12,0x343541);
    steel(polar(b,A.R,-5),yaw(b),.72,9.6,.76,0x23252d);
    steel(polar(a,A.apothem,-.66),q,edge,1.3,.42,0x242730);
    for (const y of [-.09,-1.19,-6.9]) steel(polar(a,A.apothem+.19,y),q,edge,.13,.2,0x494b55);
    for (const side of [-1,1]) {
      const x = side*edge*.235;
      steel(polar(a,A.apothem+.265,-.51,x),q,edge*.426,.39,.14,0x080910);
      leds(polar(a,A.apothem+.345,-.51,x),q,edge*.405,.125,.044);
      redHalo(polar(a,A.apothem+.4,-.51,x),q,edge*.68,1.65,1);
      girder(polar(a,A.apothem,-1.26,side*edge*.45),polar(a,A.apothem,-7,-side*edge*.45),.29,0x383946);
      girder(polar(b,A.R,-.64),polar(b,A.R+2.4,-8,side*2.4),.46,0x363541);
    }
    leds(polar(b,A.R+.4,-3.5),yaw(b),.12,3.65,.05);
    redHalo(polar(b,A.R+.47,-3.5),yaw(b),2,7,1);
    for (let j=-5;j<=5;++j) {
      steel(polar(a,A.apothem+.23,-.63,j*edge/11),q,.039,1.24,.064,0x4a4e57);
    }
  }
  pads.flush();

  // The sloping bowl has a painted bank of seats and individually lit stair
  // treads. Use a single repeating material to avoid thousands of seat meshes.
  const bleachers = canvasTex(1024,1024,(c,w,h) => {
    c.fillStyle='#04050a'; c.fillRect(0,0,w,h);
    for (let row=0;row<32;++row) {
      const y=row*32;
      c.fillStyle = '#131923'; c.fillRect(0,y+24,w,6);
      for (let n=0;n<25;++n) {
        const x=63+n*36;
        const light=Math.floor(15+24*rnd());
        c.fillStyle='rgb('+light+','+(light+6)+','+(light+14)+')';
        c.fillRect(x,y+3,31,22);
        c.fillStyle='rgba(131,159,190,.46)'; c.fillRect(x+2,y+2,27,2);
        c.fillStyle='rgba(2,2,11,.46)'; c.fillRect(x+2,y+12,27,12);
        if (rnd()<.13) {
          c.fillStyle = rnd()>.91?'#60434a':'#232e3b';
          c.fillRect(x+5,y+2,21,19);
          c.fillStyle='#414048'; c.fillRect(x+10,y-7,11,11);
        }
      }
      for (const x of [0,w-50]) {
        c.fillStyle='#151a24'; c.fillRect(x,y,50,32);
        c.fillStyle='#494856'; c.fillRect(x,y,50,4);
        c.fillStyle='#cbc0bc'; c.fillRect(x===0?38:x+6,y,6,3);
      }
    }
    const shade=c.createLinearGradient(0,0,0,h);
    shade.addColorStop(0,'rgba(2,4,10,.99)'); shade.addColorStop(.33,'rgba(0,0,0,.08)');
    shade.addColorStop(.69,'rgba(0,0,0,.12)'); shade.addColorStop(1,'rgba(2,2,9,.94)');
    c.fillStyle=shade; c.fillRect(0,0,w,h);
  },1);
  bleachers.repeat.set(14,1);
  const seats=make(new THREE.CylinderGeometry(54,29,19,112,1,true),
    new THREE.MeshBasicMaterial({map:bleachers,side:THREE.BackSide}));
  seats.position.y=3.5;
  make(new THREE.SphereGeometry(110,32,16),new THREE.MeshBasicMaterial({color:0x060910,fog:false,side:THREE.BackSide}));
  for (const [radius,y,count] of [[31,-4.1,40],[45.5,6.7,56]]) {
    const width=2*radius*Math.tan(Math.PI/count);
    for (let i=0;i<count;++i) {
      const a=i*TAU/count,q=yaw(a);
      steel(polar(a,radius,y),q,width+.012,.61,.4,0x141722);
      leds(polar(a,radius-.22,y),q,width*.93,.096,.055);
      redHalo(polar(a,radius-.27,y),q,width*1.62,1.37,1);
    }
  }
  leds.flush(); redHalo.flush().renderOrder=1;

  // A fixed number of soft cones, faded on both the silhouette and the wide
  // end. No spot-light shadow maps or full-screen volumetric pass required.
  view.beams = new THREE.Group();
  view.beams.visible = !!fx.beams;
  root.add(view.beams);
  const shafts = batch(new THREE.CylinderGeometry(2.05,6.75,23,24,1,true),
    new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,side:THREE.BackSide,blending:THREE.AdditiveBlending,
      vertexShader:`
        varying vec3 eye, axisN;
        varying vec2 uvBeam;
        void main(){
          vec4 p = modelViewMatrix * instanceMatrix * vec4(position,1.);
          eye = -p.xyz;
          axisN = normalMatrix * mat3(instanceMatrix) * normal;
          uvBeam = uv;
          gl_Position = projectionMatrix * p;
        }`,
      fragmentShader:`
        varying vec3 eye, axisN;
        varying vec2 uvBeam;
        void main(){
          float edge = smoothstep(.0,.44,abs(dot(normalize(axisN),normalize(eye))));
          float rays = .82 + .12*sin(uvBeam.x*119.3805) + .06*cos(uvBeam.x*194.7787);
          float fade = smoothstep(.0,.99,uvBeam.y) * smoothstep(0.,.08,1.-uvBeam.y);
          gl_FragColor = vec4(.46,.69,1.,.15*edge*rays*fade);
        }`
    }),view.beams);
  const halo = batch(plane,glow(0x93caff,.74));
  const bulbGeo = new THREE.CylinderGeometry(1,1,1,12);
  bulbGeo.rotateX(Math.PI/2);
  const bulbs=batch(bulbGeo,pbr(0xe6f1ff,.02,.28,{emissive:0xcbe7ff,emissiveIntensity:7.5}));
  for (let i=0;i<banks;++i) {
    const a=i*TAU/banks, pivot=polar(a,towerRadius,lampY);
    const q=yaw(a+Math.PI).multiply(new THREE.Quaternion().setFromAxisAngle(X,.51));
    const local=(x,y,z)=>V(x,y,z).applyQuaternion(q).add(pivot);
    const tower=(x,y,r=0)=>polar(a,towerRadius+1.5+r,y,x);
    for (const side of [-1,1]) {
      const x=side*2.68;
      for (const dx of [-.36,.36]) girder(tower(x+dx,-6),tower(x+dx,12.65),.102);
      for (let h=-6;h<12;h+=1.5) {
        girder(tower(x-.36,h),tower(x+.36,h+1.5),.048);
        girder(tower(x+.36,h),tower(x-.36,h+1.5),.048);
        girder(tower(x-.36,h),tower(x+.36,h),.061);
      }
      girder(tower(x,9.7),local(side*2.32,-.76,0),.12);
      girder(tower(x,12.6),local(side*2.32,.76,0),.12);
    }
    for (const y of [10.65,12.51]) girder(tower(-3.03,y),tower(3.03,y),.125);
    steel(pivot,q,5.05,1.89,.43,0x262d39);
    for (let col=-3;col<=3;++col) {
      for (const row of [-1,1]) {
        steel(local(col*.67,row*.405,.265),q,.63,.69,.23,0x607084);
        bulbs(local(col*.67,row*.405,.407),q,.258,.258,.095);
      }
    }
    halo(local(0,0,.54),q,10.1,4.98,1);
    const dir=Z.clone().applyQuaternion(q);
    shafts(pivot.clone().addScaledVector(dir,11.56),new THREE.Quaternion().setFromUnitVectors(Y,dir.negate()),1,1,1);
  }
  steel.flush();
  bulbs.flush();
  halo.flush().renderOrder=3;
  shafts.flush().renderOrder=2;
}


// 裂地擂台：岩板、熔岩和警示都只讀取模擬狀態，不消耗對戰使用的亂數。
function buildVolcano(view, root, A, shadow, fx) {
  let seed = 0x69bcf302;
  const roll = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  const range = (lo, hi) => lo + (hi - lo) * roll();
  const tau = 2 * Math.PI, sea = -4.65;
  const time = { value: 0 };
  const { sin, cos } = Math;

  // R/G 是兩個平鋪的流場，B 是熔岩表面漂動的冷卻薄殼邊界。
  const veins = canvasTex(256, 256, (ctx, n) => {
    const image = ctx.createImageData(n, n), data = image.data;
    const noise = Float32Array.from({ length: 128 * 128 }, roll);
    const sample = (x, y, mask) => noise[((y & mask) << 7) + (x & mask)];
    function octaves(u, v) {
      let sum = 0, weight = 0.5;
      for (let s = 4; s <= 128; s *= 2, weight *= 0.5) {
        const x = u * s, y = v * s, i = Math.floor(x), j = Math.floor(y);
        let a = x - i, b = y - j;
        a *= a * (3 - 2 * a); b *= b * (3 - 2 * b);
        const k = s - 1;
        sum += weight * ((1 - b) * ((1 - a) * sample(i, j, k) + a * sample(i + 1, j, k))
          + b * ((1 - a) * sample(i, j + 1, k) + a * sample(i + 1, j + 1, k)));
      }
      return sum;
    }
    for (let i = 0; i < n * n; i++) {
      const u = (i % n) / n, v = (i >> 8) / n;
      const r = octaves(u, v), g = octaves(v + 0.313, u + 0.67);
      const x = u * 8 + r * 1.8, y = v * 8 + g * 1.8;
      let near = 10, next = 10;
      for (let a = Math.floor(x) - 1; a <= Math.floor(x) + 1; a++) {
        for (let b = Math.floor(y) - 1; b <= Math.floor(y) + 1; b++) {
          const dx = a - x + sample(a, b, 7), dy = b - y + sample(b + 4, a, 7);
          const d = dx * dx + dy * dy;
          if (d < near) { next = near; near = d; } else if (d < next) next = d;
        }
      }
      data[i * 4] = r * 255; data[i * 4 + 1] = g * 255;
      data[i * 4 + 2] = 255 * Math.max(0, 1 - 3 * (Math.sqrt(next) - Math.sqrt(near)));
      data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, 1);
  veins.colorSpace = THREE.NoColorSpace;
  veins.anisotropy = 1;

  // 將所有靜態岩層及每片可掉落的地磚分材質合批。
  function batch() {
    const pos = [], uv = [], color = [], heat = [], idx = [];
    return {
      pos, idx,
      add(x, y, z, u, v, value = 1, glow = 0) {
        pos.push(x, y, z); uv.push(u, v);
        color.push(value, value, value); heat.push(glow);
        return heat.length - 1;
      },
      quad(a, b, c, d) { idx.push(a, b, d, d, b, c); },
      geometry(stone = false) {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geom.setAttribute('heat', new THREE.Float32BufferAttribute(heat, 1));
        if (stone) geom.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
        geom.setIndex(idx);
        if (stone) geom.computeVertexNormals();
        return geom;
      }
    };
  }
  function mount(name, geom, mat, receive = false) {
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = name;
    mesh.receiveShadow = receive;
    root.add(mesh);
    return mesh;
  }
  const tops = batch(), sides = batch(), cliffs = batch(), pool = batch();
  const spans = [];
  for (const tile of A.tiles) {
    const span = { tile, x: 0, y: 0, start: [tops.pos.length, sides.pos.length] };
    const brightness = range(0.83, 1.17);
    const center = tops.add(tile.x, 0, tile.z, 0, 0, brightness);
    const ring = [], n = 24;
    const u0 = range(0.18, 0.45), v0 = range(0.44, 0.78);
    for (let j = 0; j < n; j++) {
      const a = Math.floor(j / 4) * tau / 6, b = a + tau / 6;
      const f = j % 4 ? (j % 4 + range(-0.25, 0.25)) / 4 : 0;
      const x = A.s * ((1 - f) * cos(a) + f * cos(b));
      const z = A.s * ((1 - f) * sin(a) + f * sin(b));
      const chip = Math.pow(roll(), 8), scale = 0.982 - 0.052 * chip;
      const y = range(-0.009, 0.002) - chip * 0.014;
      const tx = tile.x + x * scale, tz = tile.z + z * scale;
      const cap = tops.add(tx, y, tz, 0, 0, brightness * range(0.72, 1.08));
      const u = u0 + (j + f) * 0.013;
      const temp = range(0.63, 1.2);
      const wall = (s, h, val, heat) => sides.add(tile.x + s * x, h, tile.z + s * z, u, v0 + h * 0.026, val, heat);
      ring.push([
        cap,
        wall(scale, y, 0.6, 0.05),
        wall(0.997, y - 0.013, 0.63, temp * 3.2),
        wall(range(0.95, 0.995), range(-0.29, -0.11), 0.47, 0.038),
        wall(range(0.86, 0.99), range(-2.7, -1.1), range(0.32, 0.64), temp * 0.10),
        wall(range(0.82, 1), sea - 0.75, 0.28, temp * 2.3)
      ]);
    }
    for (let j = 0; j < n; j++) {
      const p = ring[j], q = ring[(j + 1) % n];
      tops.idx.push(center, q[0], p[0]);
      for (let k = 1; k < p.length - 1; k++) sides.quad(p[k], q[k], q[k + 1], p[k + 1]);
    }
    span.end = [tops.pos.length, sides.pos.length];
    spans.push(span);
  }
  const topMat = view.deckMaterial('crack');
  topMat.vertexColors = true;
  const topGeom = deckUV(tops.geometry(true), 24);
  mount('裂地 • 玄武岩台面', topGeom, topMat, shadow);
  const stone = view.deckMaterial('crack');
  stone.flatShading = true; stone.vertexColors = true;
  // 熔岩反光以接近熔岩面的高度與裂隙紋理調節，保留原有的 PBR 光照與陰影。
  stone.onBeforeCompile = shader => {
    shader.uniforms.magmaTime = time; shader.uniforms.magmaFlow = { value: veins };
    shader.vertexShader = 'attribute float heat; varying float vThermal; varying vec2 vRock;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvThermal=heat; vRock=uv;');
    shader.fragmentShader = 'uniform sampler2D magmaFlow; uniform float magmaTime; varying float vThermal; varying vec2 vRock;\n' +
      shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        vec3 flow = texture2D(magmaFlow, vRock * vec2(17.0, 4.2) - vec2(0., magmaTime * 0.025)).rgb;
        float h = vThermal * (0.29 + 1.14 * flow.g + 0.79 * pow(flow.b, 3.0));
        totalEmissiveRadiance += vec3(1., 0.085 + min(h*0.037,0.26), 0.003) * h;
      `);
  };
  const sideGeom = sides.geometry(true);
  mount('裂地 • 岩板斷面', sideGeom, stone, shadow);
  const moving = [topGeom, sideGeom].map(geom => ({
    attr: geom.getAttribute('position'), base: geom.getAttribute('position').array.slice()
  }));

  // 峽谷由高低兩排斷崖、外露的岩柱和近岸碎岩組成。保留山口看得到遠方天空。
  function basalt(a, r, w, d, summit, hot = 0) {
    const c = cos(a), s = sin(a), n = 5 + Math.floor(roll() * 3);
    const u = range(0.19, 0.48), v = range(0.29, 0.42);
    const h = summit - sea;
    const drift = range(-0.35, 0.35) * d, tilt = range(-0.42, 0.42) * w;
    const cap = cliffs.add(r * c, summit + 0.08 * w, r * s, u + 0.12, v + 0.2, range(0.34, 0.69));
    const ring = [], tint = range(0.19, 0.5);
    for (let j = 0; j < n; j++) {
      const t = (j + range(-0.19, 0.19)) * tau / n;
      const dx = cos(t) * d * range(0.8, 1.12), dz = sin(t) * w * range(0.82, 1.13);
      const peak = summit - range(0.09, 0.63) * Math.min(1.65*w, h);
      const scale = range(0.22, 0.78);
      const lit = Math.max(0, -cos(t)) * hot;
      function point(k, y, bend, shade, glow) {
        const x = r + dx * k + drift * bend, z = dz * k + tilt * bend;
        return cliffs.add(x * c - z * s, y, x * s + z * c, u + j * 0.043,
          v + (y - sea) * 0.013, shade, glow);
      }
      ring.push([
        point(scale, peak, 0, tint + 0.1, lit * 0.24),
        point(range(.72,1.04), peak - range(0.15, 0.43) * h, 0.33, tint, lit * 0.25),
        point(range(0.92, 1.25), sea + range(0.1, 0.36) * h, 0.83, tint, lit * 0.2 + range(0.02, 0.14)),
        point(range(1, 1.38), sea - 0.6, 1, tint * 0.6, range(0.23, 1.54))
      ]);
    }
    for (let j = 0; j < n; j++) {
      const p = ring[j], q = ring[(j + 1) % n];
      cliffs.idx.push(cap, q[0], p[0]);
      for (let k = 0; k < p.length - 1; k++) cliffs.quad(p[k], q[k], q[k + 1], p[k + 1]);
    }
  }
  function waterfall(a, r, d, h, width) {
    const c = cos(a), s = sin(a);
    const slope = [[0, h + 0.24], [0.97, h + 0.09], [1.22, h - 0.57],
      [1.5, h * 0.49], [1.9, h * 0.46 - 0.46], [2.05, h * 0.38 - 0.72],
      [2.28, sea + 0.65], [2.46, sea - 0.14]];
    let prev, travel = 0, offset = 0;
    for (let j = 0; j < slope.length; j++) {
      const [k, y] = slope[j];
      if (j) travel += Math.hypot((k - slope[j - 1][0]) * d, y - slope[j - 1][1]);
      offset += range(-0.15, 0.15) * width;
      const band = width * range(0.81, 1.23) * (j === 7 ? 1.8 : 1);
      const row = [];
      for (let i = 0; i <= 7; i++) {
        const x = r - k * d + range(-0.18, 0.18);
        const z = offset + band * (i / 7 - 0.5);
        row.push(pool.add(x * c - z * s, y + range(-0.074, 0.074), x * s + z * c, i / 7, travel, 1, 1));
        if (j && i) pool.quad(prev[i - 1], prev[i], row[i], row[i - 1]);
      }
      prev = row;
    }
  }
  for (let i = 0; i < 17; i++) {
    const a = (i + range(-0.3, 0.3)) * tau / 17;
    const r = range(56, 77), peak = range(4, 18);
    basalt(a, r, range(8, 15), range(7, 12), peak);
    for (let j = 0; j < 5; j++)
      basalt(a + range(-0.16, 0.16), r - range(2, 9), range(1.4, 4), range(2, 4), peak + range(-5, 5));
  }
  for (let i = 0; i < 11; i++) {
    const a = (i + range(-0.27, 0.27)) * tau / 11;
    const falls = i % 2 === 0, r = range(40, 50), d = range(3.4, 5.4);
    const peak = falls ? range(6, 13) : range(0.2, 8);
    basalt(a, r, range(5, 9), d, peak, falls ? 0.8 : 0);
    if (falls) {
      basalt(a, r - d, 3, d * 0.78, peak * 0.46, 0.95);
      waterfall(a, r, d, peak, range(1.4, 3.5));
    }
    for (let j = 0; j < 12; j++) {
      const side = j % 2 ? 1 : -1, t = range(0.072, 0.22);
      const width = range(0.85, 2.6);
      basalt(a + t * side, r - range(0, 7), width, width * 1.4, peak + range(-4.6, 4.9), falls && t < 0.11 ? 0.55 : 0);
    }
  }
  for (let i = 0; i < 68; i++) {
    const a = i * tau / 68, r = range(28.5, 36);
    const summit = sea + range(0.5, 5.6);
    basalt(a, r, range(0.65, 2.8), range(0.8, 2.4), summit);
    basalt(a + 0.03, r - 1, range(0.4, 1.4), range(0.6, 1.6), (summit + sea) / 2);
  }
  mount('裂地 • 峽谷岩柱', cliffs.geometry(true), stone);

  // 熔岩河與瀑布共用同一流場。谷底採雙尺度流動，瀑布沿各自的弧長下落。
  const lake = [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([x,z]) =>
    pool.add(x * 145, sea, z * 145, x * 8.5, z * 8.5));
  pool.quad(...lake);
  const lava = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: true,
    uniforms: {
      magmaTime: time, magmaFlow: { value: veins },
      fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 150 }, fogDensity: { value: 0.01 }
    },
    vertexShader: `
      #include <fog_pars_vertex>
      attribute float heat;
      varying float vFalls;
      varying vec2 vFlow;
      void main(){
        vFalls=heat; vFlow=uv;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform float magmaTime;
      uniform sampler2D magmaFlow;
      varying float vFalls;
      varying vec2 vFlow;
      void main(){
        float fire;
        if (vFalls > 0.5) {
          vec2 uv=vec2(vFlow.x*0.72,vFlow.y*0.047-magmaTime*0.31);
          vec3 rivulet=texture2D(magmaFlow,uv).rgb;
          vec3 foam=texture2D(magmaFlow,uv*vec2(2.1,1.7)-vec2(0.,0.13*magmaTime)).rgb;
          float edge=smoothstep(0.0,0.2,min(vFlow.x,1.-vFlow.x));
          fire=0.02+edge*0.37+rivulet.r*0.50+foam.g*0.24+foam.b*0.20;
        } else {
          vec2 p=vFlow+vec2(magmaTime*0.012,0.);
          vec2 warp=texture2D(magmaFlow,p*0.68-vec2(0.,0.008*magmaTime)).rg-0.5;
          vec3 flow=texture2D(magmaFlow,p+warp*0.26).rgb;
          vec3 swirls=texture2D(magmaFlow,vec2(p.x+p.y,p.x-p.y)*2.1+warp*0.41).rgb;
          fire=0.19+flow.r*0.56+pow(flow.b,2.0)*0.36+swirls.b*0.22+warp.y*0.72;
          fire-=0.34*smoothstep(0.55,0.73,swirls.g)*(1.0-flow.b);
        }
        vec3 col=mix(vec3(0.05,0.006,0.002),vec3(1.93,0.125,0.005),smoothstep(0.19,0.60,fire));
        col=mix(col,vec3(4.9,1.23,0.043),smoothstep(0.61,0.97,fire));
        col+=vec3(1.5,1.25,0.37)*smoothstep(0.95,1.23,fire);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`
  });
  mount('裂地 • 熔岩河與流瀑', pool.geometry(), lava);

  // 只有損壞的格子才繪製。每一個 instance 同時帶有外框、第二道警戒線、箭頭與裂紋。
  const marks = batch();
  const marker = (a, radius, kind) =>
    marks.add(cos(a) * radius * A.s, 0, sin(a) * radius * A.s, 0, 0, 1, kind);
  for (let i = 0; i < 6; i++) {
    const a = i * tau / 6, b = a + tau / 6;
    function stripe(r0, r1, kind) {
      marks.quad(marker(a, r0, kind), marker(a, r1, kind), marker(b, r1, kind), marker(b, r0, kind));
    }
    stripe(0.908, 0.958, 0);
    stripe(0.835, 0.864, 1);
    const mid = (a + b) / 2;
    marks.idx.push(marker(mid - 0.135, 0.67, 2), marker(mid + 0.135, 0.67, 2), marker(mid, 0.52, 2));
    const branch = (angle, len, offset, start, duration, width) => {
      let prev;
      for (let j = 0; j <= 9; j++) {
        const fraction = j / 9, t = fraction * len;
        const jitter = (j > 0 ? range(-0.1, 0.1) : 0) * len;
        const x = offset[0] + t * cos(angle) - jitter * sin(angle);
        const z = offset[1] + t * sin(angle) + jitter * cos(angle);
        const w = width * (1.1 - 0.74 * fraction) * range(0.68, 1.31);
        const edge = sign => marks.add(x + w * sin(angle) * sign, -0.008, z - w * cos(angle) * sign,
          start + duration * fraction, sign, 1, 3);
        const left = edge(-1), right = edge(1);
        if (prev) marks.quad(prev[0], prev[1], right, left);
        prev = [left, right];
      }
    };
    const start = (i % 3) * 0.81 + (i >= 3 ? 0.25 : 0);
    branch(a, A.s * 0.882, [0, 0], start, 1.1, 0.088);
    branch(a + 0.90, A.s * 0.52, [cos(a) * 0.85, sin(a) * 0.85], start + 0.56, 0.56, 0.05);
  }
  const warningMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, uniforms: { alarmTime: time },
    vertexShader: `
      attribute float heat;
      varying vec2 vCrack;
      varying vec3 vStatus;
      varying float vLayer;
      void main(){
        vLayer=heat;
        vStatus=instanceColor;
        vCrack=uv;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float alarmTime;
      varying vec2 vCrack;
      varying vec3 vStatus;
      varying float vLayer;
      void main(){
        float stage=vStatus.r, load=vStatus.g;
        float blink=0.5+0.5*sin(16.0*alarmTime);
        vec3 col;
        if(stage>3.5){
          if(vLayer>0.5) discard;
          col=vec3(1.23,0.016,0.006);
        } else {
          if(vLayer>0.5 && vLayer<1.5 && stage<1.5) discard;
          if(vLayer>1.5 && vLayer<2.5 && stage<2.5) discard;
          col=stage<1.5?vec3(1.65,1.11,0.086):vec3(2.21,0.26,0.015);
          col*=1.+load*0.35;
          if(stage>2.5) col=mix(vec3(2.6,0.004,0.001),vec3(3.0,1.35,0.61),blink*blink);
          if(vLayer>2.5){
            if(vCrack.x>stage+load) discard;
            float width=stage*0.15+load*0.1;
            float core=1.-smoothstep(width,width+0.14,abs(vCrack.y));
            col=mix(vec3(0.019,0.005,0.002),col*(0.56+0.27*sin(4.*alarmTime+vStatus.b+vCrack.x*7.)),core);
          }
        }
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const warnings = new THREE.InstancedMesh(marks.geometry(), warningMat, A.tiles.length);
  warnings.name = '裂地 • 地磚警示';
  warnings.frustumCulled = false;
  warnings.count = 0;
  warnings.visible = false;
  root.add(warnings);
  view.volcano = { time, veins, moving, spans, warnings, matrix: new THREE.Matrix4(), state: new THREE.Color() };
}

function syncVolcano(view, w, dt) {
  if (!view.volcano) return;
  const { time, moving, spans, warnings, matrix, state } = view.volcano;
  time.value = w.time;
  let count = 0, moved = false;
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i], t = span.tile;
    const danger = t.state === 'shake', hole = t.state === 'fall' || t.state === 'gone';
    const dx = danger ? Math.sin(w.time * 51 + i) * 0.053 : 0;
    // 落入不透明熔岩以下即可停止更新，不改變模擬端的下墜高度。
    const dy = danger ? Math.sin(w.time * 74 + i) * 0.066 : Math.max(t.y, -5.5);
    if (dx !== span.x || dy !== span.y) {
      span.x = dx; span.y = dy; moved = true;
      for (let g = 0; g < moving.length; g++) {
        const { attr, base } = moving[g], positions = attr.array;
        for (let j = span.start[g]; j < span.end[g]; j += 3) {
          positions[j] = base[j] + dx;
          positions[j + 1] = base[j + 1] + dy;
        }
      }
    }
    if (!t.crack && !hole) continue;
    matrix.makeRotationY((i % 6) * Math.PI / 3);
    if (hole) matrix.makeScale(1.092, 1, 1.092);
    matrix.setPosition(t.x + dx, hole ? 0.024 : dy + 0.028, t.z);
    warnings.setMatrixAt(count, matrix);
    warnings.setColorAt(count, state.setRGB(hole ? 4 : t.crack, t.load, i * 0.38));
    count++;
  }
  if (moved) for (const { attr } of moving) attr.needsUpdate = true;
  warnings.count = count;
  warnings.visible = count > 0;
  if (count) {
    warnings.instanceMatrix.needsUpdate = true;
    warnings.instanceColor.needsUpdate = true;
  }
}


const LIGHTING = {
  sky:   {sun:0xfff1d6, power:2.68, sky:0xd7eaff, ground:0xb4ad99, fill:.72, fog:[0xc2ddf4,31,122], axis:[-31,24,12]},
  cage:  {sun:0xeef6ff, power:1.46, sky:0xd3ddff, ground:0x515368, fill:.55, fog:[0x152134,22,102], axis:[-18,34,14]},
  crack: {sun:0xfff2e3, power:2.36, sky:0xe6ecff, ground:0xfe4f10, fill:.87, fog:[0xa44b2a,24,104], axis:[-25,28,19]},
};
const SURFACES = {sky:[.035,.74,.8,.38],cage:[.52,.33,.75,.37],crack:[.02,.84,1,.32]};
// Keep only one set of GPU maps resident. The standalone export resolves
// these same URLs to embedded data, without requiring a server or network.
function prepareLandscape(view,kind) {
  if(view.terrain?.kind===kind) return view.assetsReady;
  if(view.terrain) {
    for (const t of Object.values(view.terrain.maps)) t.dispose();
    view.envTarget?.dispose();view.envTarget=null;
  }
  const terrain=view.terrain={kind,maps:{},loaded:false};
  const loader=new THREE.TextureLoader(),jobs=[];
  const layers=['color','normal','rough'];
  if(kind!=='cage')layers.push('horizon');
  if(kind==='sky')layers.push('clouds');
  for(const key of layers){
    const name='ground/'+kind+'-'+key+'.webp';
    jobs.push(new Promise(done=>{
      const map=loader.load(window.arenaData?.[name]||name,()=>done(),undefined,()=>{
        delete terrain.maps[key];map.dispose();console.warn('場景貼圖無法載入',name);done();
      });
      map.colorSpace=key==='normal'||key==='rough'?THREE.NoColorSpace:THREE.SRGBColorSpace;
      map.anisotropy=Math.min(view.renderer.capabilities.getMaxAnisotropy(),view.q.debris?8:2);
      terrain.maps[key]=map;
    }));
  }
  return view.assetsReady=Promise.all(jobs).then(()=>{
    if(view.terrain!==terrain) return;
    terrain.loaded=true;
    if(view.root&&view.w?.arenaType===kind) {
      view.applyMats();
      updateRadiance(view,effectiveFx());
    }
  });
}
// Local linear-HDR sky. A narrow, bright sun or a ring of stadium panels
// supplies the radiance that is absent from the sRGB background painting.
function skyDome(view,kind) {
  const outdoor=kind!=='cage',alpine=kind==='sky';
  const shader=new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,
    uniforms:{pano:{value:view.terrain.maps.horizon||null},cloudDeck:{value:view.terrain.maps.clouds||null},sunDir:{value:view.sun.position.clone().normalize()}},
    vertexShader:`varying vec3 ray;
      void main(){ray=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray; uniform vec3 sunDir; uniform sampler2D pano, cloudDeck;
      void main(){
        vec3 d=normalize(ray);
        float az=atan(d.x,-d.z);
        ${outdoor?`
        // One continuous mirrored wrap, a zenith fade and a cloud floor.
        float u=1.-abs(mod(az/3.14159265+.62,2.)-1.);
        float h=asin(clamp(d.y,-1.,1.));
        float v=${alpine?'.435':'.39'}+h*.99;
        vec3 sky=texture2D(pano,vec2(u,clamp(v,.001,.999))).rgb;
        vec3 lo=${alpine?'vec3(.68,.795,.94)':'vec3(.88,.086,.009)'};
        vec3 hi=${alpine?'vec3(.032,.19,.52)':'vec3(.10,.022,.015)'};
        ${alpine?`
        if(v<.065){
          vec2 floorUV=vec2(.5)+vec2(.42,-.676)*d.xz/(1.-d.y);
          vec3 clouds=texture2D(cloudDeck,floorUV).rgb;
          sky=mix(mix(clouds,lo,.035),sky,smoothstep(-.24,.065,v));
        }`:'sky=mix(lo,sky,smoothstep(-.36,.04,v));'}
        sky=mix(sky,hi,smoothstep(.91,1.22,v));
        float ndl=max(0.,dot(d,sunDir));
        vec3 glow=vec3(1.,.86,.67)*(pow(ndl,55.)*.34+smoothstep(.9988,.9998,ndl)*23.);
        vec3 light=sky*${alpine?'1.10':'1.32'}+glow*${alpine?'1.0':'.35'};
        `:`
        float arc=abs(fract(az*1.9098593+.5)-.5);
        float lamps=(1.-smoothstep(.113,.152,arc))*(1.-smoothstep(.047,.062,abs(d.y-.334)));
        vec3 light=mix(vec3(.025,.029,.04),vec3(.06,.09,.15),max(d.y,0.));
        light+=vec3(.78,.88,1.)*lamps*12.;
        light+=vec3(.45,.008,.002)*(1.-smoothstep(.042,.08,abs(d.y-.13)));
        `}
        gl_FragColor=vec4(light,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(206,48,32),shader);
  mesh.frustumCulled=false;mesh.renderOrder=10;
  return mesh;
}
function updateRadiance(view,fx){
  const {terrain,dome}=view;
  if(!dome||!terrain||!view.root)return;
  const kind=terrain.kind,light=LIGHTING[kind];
  if(terrain.loaded && fx.env && !view.envTarget && !terrain.failed){
    const sky=new THREE.Scene(),pm=new THREE.PMREMGenerator(view.renderer);
    try {
      const copy=dome.clone();copy.position.set(0,0,0);sky.add(copy);
      view.envTarget=pm.fromScene(sky,.025,.1,350);
    }catch(e){terrain.failed=true;console.warn('環境光改用半球光',e);}
    finally{pm.dispose();}
  }
  view.scene.environment=fx.env && view.envTarget?view.envTarget.texture:null;
  view.hemi.intensity=light.fill+(view.scene.environment?0:.57);
  if(view.stadiumUniform)view.stadiumUniform.value=fx.env?1:0;
  if(view.beams)view.beams.visible=fx.beams;
  if(view.atmosphere)view.atmosphere.visible=fx.particles;
  view.scene.fog=fx.fog?new THREE.Fog(...light.fog):null;
}
function makeAtmosphere(view,root,kind){
  // A single draw call. Per-tank dust is emitted separately, by actual speed.
  const n=view.q.debris?(view.q.particles>300?480:260):130;
  const geom=new THREE.BufferGeometry(),p=new Float32Array(n*3);
  for(let i=0;i<n;i++){
    p[i*3]=(i*39.871)%50-25;p[i*3+1]=(i*3.271)%17;p[i*3+2]=(i*18.127)%50-25;
  }
  geom.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  const lava=kind==='crack',mat=new THREE.PointsMaterial({size:lava?.14:.095,map:view.tex.spark,transparent:true,
    opacity:lava?.88:.42,blending:THREE.AdditiveBlending,depthWrite:false,color:lava?0xff8431:0xeef6ff});
  const points=view.atmosphere=new THREE.Points(geom,mat);
  root.add(points);points.frustumCulled=false;
}
function drift(view,w,dt){
  if(!dt||!view.atmosphere?.visible)return;
  const p=view.atmosphere.geometry.attributes.position,dir=w.arenaType==='crack'?1.27:-.58;
  for(let i=0;i<p.count;i++){
    p.setY(i,(p.getY(i)+dir*dt*(.55+(i%11)*.12)+17)%17);
    p.setX(i,(p.getX(i)+25+dt*(.35+(i%7)*.19))%50-25);
  }
  p.needsUpdate=true;
}
function createLandscape(view,w,root,shadow){
  const A=w.arena,kind=w.arenaType,L=LIGHTING[kind],fx=effectiveFx();
  prepareLandscape(view,kind);
  view.scene.background=new THREE.Color(L.fog[0]);view.scene.fog=new THREE.Fog(...L.fog);
  view.sun.position.set(...L.axis);view.sun.target.position.set(0,0,0);
  view.sun.color.setHex(L.sun);view.sun.intensity=L.power;
  view.hemi.color.setHex(L.sky);view.hemi.groundColor.setHex(L.ground);
  view.dome=skyDome(view,kind);
  if(kind!=='cage')root.add(view.dome);
  if(kind==='sky')buildSky(view,root,A,shadow);
  else if(kind==='cage')buildStadium(view,root,A,shadow,fx);
  else buildVolcano(view,root,A,shadow,fx);
  makeAtmosphere(view,root,kind);
  updateRadiance(view,fx);
}


class View {
  constructor(container) {
    this.q = QUALITY[detectQuality()];
    this.renderer = new THREE.WebGLRenderer({ antialias: detectQuality() !== 'low', powerPreference:'high-performance' });
    this.applyDpr();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = this.q.shadows; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 400);
    this.camPos = new THREE.Vector3(0, 40, 30); this.camLook = new THREE.Vector3();
    this.raycaster = new THREE.Raycaster(); this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.6);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a4032, 0.9); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.2); this.sun.position.set(-18, 34, 14);
    this.sun.castShadow = this.q.shadows;
    if (this.q.shadows) { this.sun.shadow.mapSize.set(this.q.shadowSize, this.q.shadowSize); const s = this.sun.shadow.camera; s.left = -30; s.right = 30; s.top = 30; s.bottom = -30; s.near = 1; s.far = 90; this.sun.shadow.bias = -0.00032; this.sun.shadow.normalBias = 0.024; }
    this.scene.add(this.sun); this.scene.add(this.sun.target);
    this.tex = {
      concrete: concreteTex(), concreteCrack:[concreteTex('#8b8b86', 1), concreteTex('#7f7e78', 2)], steel: steelTex(), dirt:[dirtTex(0), dirtTex(1), dirtTex(2)], fire: radialTex('rgba(255,230,160,1)', 'rgba(255,90,0,0)'),
      smoke: radialTex('rgba(90,90,90,.9)', 'rgba(60,60,60,0)'), spark: radialTex('rgba(255,255,220,1)', 'rgba(255,180,60,0)'),
      dust: radialTex('rgba(150,130,100,.8)', 'rgba(150,130,100,0)'),
    };
    this.camoTex = { light:camoTex(CAMO.light), medium:camoTex(CAMO.medium), heavy:camoTex(CAMO.heavy) };
    for (const k in this.camoTex) { const c = this.camoTex[k]; c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(0.45, 0.45); }
    this.tex.tread = canvasTex(64, 64, (g, W, H) => { g.fillStyle = '#26262a'; g.fillRect(0, 0, W, H); g.fillStyle = '#3d3c3a'; for (let x = 0; x < W; x += 16) g.fillRect(x, 0, 9, H); g.fillStyle = '#1a1a1c'; for (let x = 7; x < W; x += 16) g.fillRect(x, 0, 2, H); speckle(g, W, H, 80, ['#5a4a35', '#4a3c2a'], 0.5, 2); });
    this.tex.tread.wrapS = this.tex.tread.wrapT = THREE.RepeatWrapping; this.tex.tread.repeat.set(2.2, 2.2);
    this.particles = []; this.pool = [];
    for (let i = 0; i < this.q.particles; i++) {
      const m = new THREE.SpriteMaterial({ map:this.tex.fire, transparent:true, depthWrite:false });
      const s = new THREE.Sprite(m); s.visible = false; this.scene.add(s); this.pool.push(s);
    }
    this.bulletGeo = new THREE.BoxGeometry(0.12, 0.12, 0.7); this.bulletMat = new THREE.MeshBasicMaterial({ color:0xffe08a });
    this.shellGeo = new THREE.SphereGeometry(0.22, 10, 8); this.shellMat = new THREE.MeshStandardMaterial({ color:0x2b2b2b, emissive:0xff7a20, emissiveIntensity:0.6, metalness:0.6, roughness:0.4 });
    this.bulletPool = []; this.shellPool = [];
    this.root = null; this.shake = 0; this.pbr = []; this.composer = null; this.tint = [1, 1, 1];
    this.renderer.info.autoReset = false;
    try { this.maps = { hull:mapsFor('hull'), concrete:mapsFor('concrete'), steel:mapsFor('steel'), dirt:mapsFor('dirt') }; for (const k of ['normal', 'rough']) if (this.maps.hull[k]) this.maps.hull[k].repeat.set(0.45, 0.45); } catch (e) { this.maps = {}; }
    this.resize(); this.onResize = () => this.resize(); window.addEventListener('resize', this.onResize);
    this.applyFx();
  }
  resize() { const w = window.innerWidth, h = window.innerHeight; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); if (this.composer) { try { this.composer.setSize(w, h); } catch (e) {} } }
  deckMaterial(kind) {
    const [metalness,roughness,normal,env]=SURFACES[kind];
    const mat=new THREE.MeshStandardMaterial({map:this.terrain.maps.color||this.tex.concrete,metalness,roughness});
    this.pbr.push({mat,kind:'deck',maps:this.terrain.maps,r0:roughness,normal,envI:env});
    return mat;
  }
  modelMaterial(source) {
    const m=glbMat(source);
    const normal=m.normalScale.clone();
    this.pbr.push({mat:m,kind:'glb',maps:{normal:m.normalMap,rough:m.roughnessMap},r0:.64,normal,envI:.85});
    return m;
  }
  reg(mat, kind, envI=.6) {
    this.pbr.push({mat,kind,r0:mat.roughness,normal:.7,envI});return mat;
  }
  applyMats() {
    const fx=effectiveFx();
    for(const p of this.pbr) {
      const m=p.maps||this.maps[p.kind]||{},mat=p.mat;
      const n=fx.normal&&m.normal||null,r=fx.rough&&m.rough||null;
      if(p.kind==='deck'&&!m.color)mat.map=this.tex.concrete;
      if(mat.normalMap!==n||mat.roughnessMap!==r){mat.normalMap=n;mat.roughnessMap=r;mat.needsUpdate=true;}
      if(n){
        if(p.kind==='glb')mat.normalScale.copy(p.normal);
        else mat.normalScale.setScalar(p.normal);
      }
      mat.roughness=r?1:p.r0;mat.envMapIntensity=p.envI;
    }
  }
  motionSettings(fx){
    this.motion=fx;
    if(this.gradePass){
      const u=this.gradePass.uniforms;
      u.contrast.value=fx.grade?1.06:1;u.saturation.value=fx.grade?.94:1;
      u.vignette.value=fx.grade?.26:0;
      u.tint.value.set(...(fx.grade?this.tint:[1,1,1]));
    }
  }
  releasePasses(){
    if(this.composer){
      for(const p of this.composer.passes)p.dispose?.();
      this.composer.dispose();
    }
    this.composer=this.gradePass=null;
  }
  destroy(){
    window.removeEventListener('resize',this.onResize);
    this.clear();this.releasePasses();
    this.envTarget?.dispose();this.envTarget=null;
    if(this.terrain)for(const tex of Object.values(this.terrain.maps))tex.dispose();
    this.terrain=null;
    this.renderer.dispose();this.renderer.domElement.remove();
  }

  applyDpr() { const cut = settings.quality === 'auto' ? PERF_DPR[perfCut] : 1; this.renderer.setPixelRatio(Math.max(0.6, Math.min(window.devicePixelRatio || 1, this.q.dpr) * cut)); }
  applyFx() {
    const fx = effectiveFx();
    this.renderer.toneMappingExposure = fx.exposure;
    this.applyMats();
    updateRadiance(this,fx);
    this.releasePasses();
    if (ADDONS && (fx.bloom || fx.aa || fx.grade || fx.ao || fx.speedBlur > 0)) {
      try {
        const w = window.innerWidth, h = window.innerHeight, c = new ADDONS.EffectComposer(this.renderer);
        c.addPass(new ADDONS.RenderPass(this.scene, this.camera));
        if (fx.ao) { const g = new ADDONS.GTAOPass(this.scene, this.camera, w, h); g.blendIntensity=.76;
          // The normal-only pass treats transparent icons as opaque quads.
          // Keep them out of the occlusion buffer and restore them for colour.
          const overrideVisibility=g.overrideVisibility.bind(g);
          g.overrideVisibility=()=>{
            overrideVisibility();
            this.scene.traverse(o=>{if(o.isSprite||o.material?.transparent||o===this.dome||o===this.volcano?.warnings)o.visible=false;});
          };
          c.addPass(g); }
        if (fx.bloom) c.addPass(new ADDONS.UnrealBloomPass(new THREE.Vector2(w, h), 0.35, 0.45, 1.05));
        c.addPass(new ADDONS.OutputPass());
        if (fx.grade || fx.speedBlur>0) { this.gradePass = new ADDONS.ShaderPass(GradeShader); this.gradePass.uniforms.tint.value.set(...this.tint); c.addPass(this.gradePass); }
        if (fx.aa) c.addPass(new ADDONS.SMAAPass(w * this.renderer.getPixelRatio(), h * this.renderer.getPixelRatio()));
        c.setSize(w, h); this.composer = c;
      } catch (e) { this.composer = null; }
    }
    this.motionSettings(fx);
    $('fps').classList.toggle('hidden', !fx.fps);
  }
  draw() {
    if(this.dome)this.dome.position.copy(this.camera.position);
    if(this.scene.fog && this.w){
      // Moving the overhead camera away must not obscure playable ground.
      const [,near,far]=LIGHTING[this.w.arenaType].fog;
      const offset=Math.max(0,this.camera.position.y-5)*1.10;
      this.scene.fog.near=near+offset;this.scene.fog.far=far+offset;
    }
    this.renderer.info.reset();
    if (this.composer) { try { this.composer.render(); return; } catch (e) { this.composer = null; } }
    this.renderer.render(this.scene, this.camera);
  }
  screenToGround(cx, cy) {
    const v = new THREE.Vector2(cx / window.innerWidth * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera); const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.plane, p) ? { x:p.x, z:p.z } : null;
  }
  clear() {
    const keep=new Set([...Object.values(this.tex).flat(),...Object.values(this.camoTex),...Object.values(this.terrain?.maps||{})]);
    for(const maps of Object.values(this.maps))for(const map of Object.values(maps))keep.add(map);
    for(const model of Object.values(MODELS||{}))model.traverse(o=>{
      if(o.geometry)keep.add(o.geometry);
      for(const v of Object.values(o.material||{}))if(v?.isTexture)keep.add(v);
    });
    const garbage=new Set();
    const discard=o=>{
      if(o.isInstancedMesh)garbage.add(o);
      if(o.geometry&&!o.isSprite)garbage.add(o.geometry);
      for(const m of [o.material].flat()){
        if(!m)continue;
        garbage.add(m);
        for(const v of Object.values(m))if(v?.isTexture)garbage.add(v);
      }
    };
    if(this.root){this.scene.remove(this.root);this.root.traverse(discard);}
    if(this.dome)discard(this.dome);
    for(const item of garbage)if(!keep.has(item))item.dispose?.();
    this.volcano?.veins.dispose();
    this.tankById?.clear();this.crateGlbMat=null;
    this.platform=this.volcano=this.dome=this.atmosphere=this.beams=this.stadiumUniform=null;
    this.scene.environment=null;
    this.wallMeshes=this.tankMeshes=this.crateMeshes=this.mineMeshes=this.w=null;
    this.motionSpeed=0;

    for (const s of this.pool) s.visible = false; this.particles = [];
    for (const m of this.bulletPool) m.visible = false; for (const m of this.shellPool) m.visible = false;
    this.root = null; this.pbr = [];
  }
  build(w) {
    this.clear(); this.w = w; const root = new THREE.Group(); this.root = root; this.scene.add(root);
    const shadow = this.q.shadows;
    createLandscape(this,w,root,shadow);
    // 障礙物
    const blockSrc = settings.model !== 'proc' && MODELS && MODELS.block && glbPart(MODELS.block, '') ;
    this.obsMeshes = w.obstacles.map(o => {
      const steel = !isFinite(o.maxHp);
      if (!steel && blockSrc) {
        const bb = blockSrc.geometry.boundingBox || (blockSrc.geometry.computeBoundingBox(), blockSrc.geometry.boundingBox);
        const m = new THREE.Mesh(blockSrc.geometry, this.modelMaterial(blockSrc.material)); const sz = bb.getSize(new THREE.Vector3());
        m.scale.set(o.hs * 2 / sz.x, 1.7 / sz.y, o.hs * 2 / sz.z); m.position.set(o.x, 0.85, o.z); m.rotation.y = (o.id % 4) * Math.PI / 2;
        m.castShadow = shadow; m.receiveShadow = shadow; root.add(m); return { o, m, glb:true };
      }
      const m = new THREE.Mesh(new THREE.BoxGeometry(o.hs * 2, 1.7, o.hs * 2), steel ? this.reg(new THREE.MeshStandardMaterial({ map:this.tex.steel, roughness:0.45, metalness:0.75 }), 'steel', 0.9) : this.reg(new THREE.MeshStandardMaterial({ map:this.tex.concrete, roughness:0.9, color:0xb5b2aa }), 'concrete', 0.3));
      m.position.set(o.x, 0.85, o.z); m.castShadow = shadow; m.receiveShadow = shadow; root.add(m); return { o, m };
    });
    // 坦克
    this.tankMeshes = w.tanks.map(t => this.makeTank(t));
    for (const tm of this.tankMeshes) root.add(tm.g);
    this.crateMeshes = new Map(); this.mineMeshes = new Map();
    this.aimMarker = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.2, 4), new THREE.MeshBasicMaterial({ color:0xff5040, transparent:true, opacity:0.85, side:THREE.DoubleSide, depthWrite:false }));
    this.aimMarker.rotation.x = -Math.PI / 2; this.aimMarker.visible = false; root.add(this.aimMarker);
    this.crateMat = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (g, W, H) => { g.fillStyle = '#5b6b3a'; g.fillRect(0, 0, W, H); speckle(g, W, H, 300, ['#4a5830', '#6b7b47'], 0.5, 2); g.strokeStyle = '#2e3620'; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8); g.fillStyle = '#e8e2c8'; g.fillRect(W / 2 - 22, H / 2 - 7, 44, 14); g.fillRect(W / 2 - 7, H / 2 - 22, 14, 44); }), roughness:0.8 });
    this.markerMat = new THREE.MeshBasicMaterial({ color:0xffd24a, transparent:true, opacity:0.7, side:THREE.DoubleSide });
    this.mineMat = new THREE.MeshStandardMaterial({ color:0x2b2b25, metalness:0.6, roughness:0.5 });
    this.mineLight = new THREE.MeshBasicMaterial({ color:0xff3030 });
    const cx = 0, cz = 0; this.camLook.set(cx, 0, cz); this.camPos.set(cx, 46, 36);
    this.tint = GRADE_TINT[w.arenaType] || [1,1,1]; this.motionSettings(effectiveFx());
    this.applyMats();
  }
  makeTank(t) {
    const g = new THREE.Group(); const L = t.spec.size.l;
    const src = settings.model !== 'proc' && MODELS && MODELS[t.type];
    const parts = (src && glbPart(src, 'hull') && glbPart(src, 'turret')) ? this.glbTankParts(t, g, src) : this.procTankParts(t, g);
    const { body, turret, gun, hullMat, rubber, treadTex, wheels, eyeY, glb } = parts;
    const num = numberSprite(t.seat + 1, t.color); num.position.y = glb ? Math.max(3.2, eyeY + 1.1) : 3.2; g.add(num);
    const ring = new THREE.Mesh(new THREE.RingGeometry(t.r + 0.25, t.r + 0.5, 36), new THREE.MeshBasicMaterial({ color:new THREE.Color(t.color), transparent:true, opacity:0.75 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; g.add(ring);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(t.r + 0.8, 20, 14), new THREE.MeshBasicMaterial({ color:0x6ee7ff, transparent:true, opacity:0.22, depthWrite:false }));
    shield.position.y = 1; shield.visible = false; g.add(shield);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.2, 8), new THREE.MeshBasicMaterial({ color:0x6ec8ff, transparent:true, opacity:0.8 }));
    flame.rotation.x = -Math.PI / 2; flame.position.set(0, 0.7, -L / 2 - 0.7); flame.visible = false; body.add(flame);
    const anchor = new THREE.Mesh(new THREE.TorusGeometry(t.r + 0.6, 0.08, 6, 30), new THREE.MeshBasicMaterial({ color:0xc0c0c0 }));
    anchor.rotation.x = Math.PI / 2; anchor.position.y = 0.15; anchor.visible = false; g.add(anchor);
    const tm = { eyeY, glb, t, g, body, turret, gun, hullMat, rubber, treadTex, wheels, shield, flame, anchor, ring, num, smokeT:0, dustT:0, recoil:0, pitch:0, lastVL:0 };
    this.tankById = this.tankById || new Map(); this.tankById.set(t.id, tm);
    return tm;
  }

  glbTankParts(t, g, src) {
    const S = t.spec.size, shadow = this.q.shadows;
    const hs = glbPart(src, 'hull'), ts = glbPart(src, 'turret');
    const ex = hs.userData || {}, mn = ex.min || [-0.25, -0.25, -0.5], mx = ex.max || [0.25, 0.1, 0.5], top = ex.turretTop ?? mx[1];
    const pv = (ts.userData && ts.userData.pivot) || [0, mx[1], 0];
    const sc = (S.l + 0.25) / (mx[2] - mn[2]) * 1.1;                       // 依車身長度等比縮放
    const sx = clamp((S.w + 0.84) / (mx[0] - mn[0]), sc, sc * 1.35);      // 寬度稍微加寬，貼近碰撞範圍
    const cz = (mn[2] + mx[2]) / 2;
    const hullMat = this.modelMaterial(hs.material);
    const body = new THREE.Group(); body.rotation.order = 'YXZ'; g.add(body);
    const inner = new THREE.Group(); inner.scale.set(sx, sc, sc); inner.position.set(0, -mn[1] * sc, -cz * sc); body.add(inner);
    const hull = new THREE.Mesh(hs.geometry, hullMat); hull.castShadow = shadow; hull.receiveShadow = shadow; inner.add(hull);
    const turret = new THREE.Group(); turret.position.set(pv[0] * sx, (pv[1] - mn[1]) * sc, (pv[2] - cz) * sc); body.add(turret);
    const gun = new THREE.Group(); gun.scale.set(sx, sc, sc); turret.add(gun);
    const tur = new THREE.Mesh(ts.geometry, hullMat); tur.position.set(-pv[0], -pv[1], -pv[2]); tur.castShadow = shadow; tur.receiveShadow = shadow; gun.add(tur);
    return { body, turret, gun, hullMat, rubber:null, treadTex:{ offset:new THREE.Vector2() }, wheels:[], eyeY:(top - mn[1]) * sc + 0.6, glb:true };
  }
  procTankParts(t, g) {
    const sp = t.spec, S = sp.size; const shadow = this.q.shadows;
    const W = S.w, L = S.l, H = S.h, y0 = 0.42, type = t.type;
    const hullMat = this.reg(new THREE.MeshStandardMaterial({ map:this.camoTex[type], roughness:0.62, metalness:0.4 }), 'hull', 0.7);
    const darkMat = this.reg(new THREE.MeshStandardMaterial({ color:0x2b2c2e, roughness:0.75, metalness:0.6 }), 'steel', 0.5);
    const metalMat = this.reg(new THREE.MeshStandardMaterial({ color:0x6d6a62, roughness:0.45, metalness:0.85 }), 'steel', 0.8);
    const treadTex = this.tex.tread.clone(); treadTex.needsUpdate = true;
    const rubber = new THREE.MeshStandardMaterial({ map:treadTex, roughness:0.92, metalness:0.04 });
    const add = (parent, geo, mat, x, y, z, cast = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow && cast; m.receiveShadow = shadow; parent.add(m); return m; };
    const body = new THREE.Group(); body.rotation.order = 'YXZ'; g.add(body);
    // 車身：側面輪廓擠出，前後斜面裝甲
    const prof = new THREE.Shape();
    prof.moveTo(-L / 2, y0 + H * 0.3); prof.lineTo(-L / 2 + 0.18, y0); prof.lineTo(L / 2 - 0.4, y0); prof.lineTo(L / 2, y0 + H * 0.42);
    prof.lineTo(L / 2 - 0.8, y0 + H); prof.lineTo(-L / 2 + 0.12, y0 + H); prof.lineTo(-L / 2, y0 + H * 0.82); prof.closePath();
    const hg = new THREE.ExtrudeGeometry(prof, { depth:W, bevelEnabled:true, bevelThickness:0.04, bevelSize:0.04, bevelSegments:2, curveSegments:1 });
    hg.rotateY(-Math.PI / 2); hg.translate(W / 2, 0, 0);
    add(body, hg, hullMat, 0, 0, 0);
    // 履帶：膠囊形帶子＋負重輪＋驅動輪＋擋泥板
    const tl = L + 0.25, tr = 0.31, tw = 0.44;
    const belt = new THREE.Shape(); belt.moveTo(-tl / 2 + tr, 0.02); belt.lineTo(tl / 2 - tr, 0.02); belt.absarc(tl / 2 - tr, 0.02 + tr, tr, -Math.PI / 2, Math.PI / 2, false); belt.lineTo(-tl / 2 + tr, 0.02 + tr * 2); belt.absarc(-tl / 2 + tr, 0.02 + tr, tr, Math.PI / 2, Math.PI * 1.5, false);
    const bg = new THREE.ExtrudeGeometry(belt, { depth:tw, bevelEnabled:false, curveSegments:8 }); bg.rotateY(-Math.PI / 2); bg.translate(tw / 2, 0, 0);
    const nW = type === 'light' ? 4 : type === 'medium' ? 5 : 6;
    const wheelGeo = new THREE.CylinderGeometry(0.22, 0.22, tw + 0.04, 14); wheelGeo.rotateZ(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.06, 10); hubGeo.rotateZ(Math.PI / 2);
    const sprGeo = new THREE.CylinderGeometry(0.27, 0.27, tw + 0.06, 10); sprGeo.rotateZ(Math.PI / 2);
    this.wheelsFor = this.wheelsFor || new Map(); const wheels = [];
    for (const sx of [-1, 1]) {
      const cx = sx * (W / 2 + tw / 2 - 0.02);
      add(body, bg, rubber, cx, 0, 0);
      for (let k = 0; k < nW; k++) { const z = -tl / 2 + 0.55 + k * (tl - 1.1) / (nW - 1); wheels.push(add(body, wheelGeo, darkMat, cx, 0.26, z, false)); add(body, hubGeo, metalMat, cx + sx * (tw / 2 + 0.03), 0.26, z, false); }
      wheels.push(add(body, sprGeo, metalMat, cx, 0.36, tl / 2 - tr, false)); wheels.push(add(body, sprGeo, darkMat, cx, 0.36, -tl / 2 + tr, false));
      add(body, new THREE.BoxGeometry(tw + 0.08, 0.05, tl - 0.1), hullMat, cx, 0.68, 0);
      if (type === 'heavy') add(body, new THREE.BoxGeometry(0.06, 0.32, tl - 0.5), hullMat, cx + sx * (tw / 2 + 0.05), 0.5, 0);
    }
    // 車尾排氣管、工具箱、車頭燈
    for (const sx of [-1, 1]) {
      add(body, new THREE.BoxGeometry(0.22, 0.14, 0.28), darkMat, sx * W * 0.28, y0 + H * 0.7, -L / 2 - 0.05);
      add(body, new THREE.CylinderGeometry(0.07, 0.07, 0.06, 10), new THREE.MeshStandardMaterial({ color:0xfff3c4, emissive:0x664d1a, roughness:0.3 }), sx * W * 0.38, y0 + H * 0.55, L / 2 - 0.12, false).rotation.x = Math.PI / 2;
    }
    add(body, new THREE.BoxGeometry(W * 0.5, 0.14, 0.35), darkMat, 0, y0 + H + 0.07, -L / 2 + 0.35);
    // 砲塔
    const turret = new THREE.Group(); turret.position.y = y0 + H; g.add(turret);
    const tW = W * (type === 'heavy' ? 0.8 : 0.72), tL = L * (type === 'heavy' ? 0.55 : 0.48), tH = type === 'light' ? 0.4 : type === 'medium' ? 0.48 : 0.58;
    const ts = new THREE.Shape();
    ts.moveTo(-tW / 2, tL * 0.5); ts.lineTo(tW / 2, tL * 0.5); ts.lineTo(tW / 2, -tL * 0.12); ts.lineTo(tW * 0.3, -tL * 0.5); ts.lineTo(-tW * 0.3, -tL * 0.5); ts.lineTo(-tW / 2, -tL * 0.12); ts.closePath();
    const tg = new THREE.ExtrudeGeometry(ts, { depth:tH, bevelEnabled:true, bevelThickness:0.05, bevelSize:0.05, bevelSegments:2 }); tg.rotateX(-Math.PI / 2);
    add(turret, tg, hullMat, 0, 0.02, 0);
    add(turret, new THREE.BoxGeometry(tW * 0.42, tH * 0.72, 0.3), hullMat, 0, tH * 0.48, tL * 0.5 + 0.1);
    const gun = new THREE.Group(); gun.position.set(0, tH * 0.48, tL * 0.5 + 0.2); turret.add(gun);
    const br = type === 'heavy' ? 0.14 : type === 'light' ? 0.08 : 0.11, bl = L * (type === 'heavy' ? 0.72 : 0.66);
    const bGeo = new THREE.CylinderGeometry(br, br * 1.15, bl, 12); bGeo.rotateX(Math.PI / 2);
    add(gun, bGeo, darkMat, 0, 0, bl / 2);
    const evGeo = new THREE.CylinderGeometry(br * 1.5, br * 1.5, 0.36, 12); evGeo.rotateX(Math.PI / 2); add(gun, evGeo, darkMat, 0, 0, bl * 0.55);
    const mbGeo = new THREE.BoxGeometry(br * 3.2, br * 2.2, 0.28); add(gun, mbGeo, darkMat, 0, 0, bl + 0.1);
    // 指揮塔、艙蓋、機槍、天線、煙霧彈發射器、置物箱
    const cup = add(turret, new THREE.CylinderGeometry(0.22, 0.25, 0.2, 14), hullMat, -tW * 0.18, tH + 0.12, -tL * 0.1);
    add(turret, new THREE.CylinderGeometry(0.2, 0.2, 0.04, 14), metalMat, -tW * 0.18, tH + 0.24, -tL * 0.1);
    const mgGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.75, 6); mgGeo.rotateX(Math.PI / 2); add(turret, mgGeo, darkMat, -tW * 0.18, tH + 0.3, -tL * 0.1 + 0.4, false);
    const ant = add(turret, new THREE.CylinderGeometry(0.012, 0.02, 1.6, 4), darkMat, tW * 0.38, tH + 0.8, -tL * 0.42, false); ant.rotation.x = -0.15;
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 3; k++) { const sg = new THREE.CylinderGeometry(0.045, 0.045, 0.18, 6); sg.rotateX(Math.PI / 2 - 0.4); add(turret, sg, darkMat, sx * (tW * 0.42 - k * 0.09), tH * 0.75, tL * 0.4, false); }
      add(turret, new THREE.BoxGeometry(0.16, tH * 0.55, tL * 0.38), hullMat, sx * (tW / 2 + 0.1), tH * 0.42, -tL * 0.15);
    }
    void cup;
    return { body, turret, gun, hullMat, rubber, treadTex, wheels, eyeY:y0 + H + tH + 0.75, glb:false };
  }
  spawn(tex, x, y, z, o) {
    const s = this.pool.find(p => !p.visible); if (!s) return;
    s.visible = true; s.material.map = tex; s.material.blending = o.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    s.material.color.set(o.color ?? 0xffffff); s.material.opacity = o.alpha ?? 1; s.material.needsUpdate = true;
    s.position.set(x, y, z); s.scale.setScalar(o.size ?? 1);
    this.particles.push({ s, vx:o.vx ?? 0, vy:o.vy ?? 0, vz:o.vz ?? 0, life:o.life ?? 0.5, max:o.life ?? 0.5, s0:o.size ?? 1, s1:o.size1 ?? (o.size ?? 1) * 2, a0:o.alpha ?? 1, g:o.g ?? 0, drag:o.drag ?? 1.5 });
  }
  boom(x, z, size, conc) {
    const n = Math.round((this.q.debris ? 22 : 9) * size);
    for (let i = 0; i < n; i++) { const a = rand(0, TAU), v = rand(1, 7) * size; this.spawn(this.tex.fire, x, 0.8, z, { add:true, vx:Math.cos(a) * v, vz:Math.sin(a) * v, vy:rand(1, 6), size:rand(0.8, 1.8) * size, size1:0.2, life:rand(0.25, 0.55), color: conc ? 0x9fd8ff : 0xffffff }); }
    for (let i = 0; i < n * 0.6; i++) { const a = rand(0, TAU), v = rand(0.5, 2.5); this.spawn(this.tex.smoke, x + rand(-0.5, 0.5), 1, z + rand(-0.5, 0.5), { vx:Math.cos(a) * v, vz:Math.sin(a) * v, vy:rand(1, 3), size:rand(1, 2) * size, size1:rand(3, 5) * size, life:rand(0.8, 1.6), alpha:0.7 }); }
    if (this.q.debris) for (let i = 0; i < 8 * size; i++) { const a = rand(0, TAU), v = rand(3, 9); this.spawn(this.tex.spark, x, 0.8, z, { add:true, vx:Math.cos(a) * v, vz:Math.sin(a) * v, vy:rand(3, 9), g:-20, size:0.25, size1:0.1, life:rand(0.4, 0.8), drag:0.3 }); }
    this.shake = Math.max(this.shake, 0.25 * size);
  }
  handle(e) {
    switch (e.type) {
      case 'mg': this.spawn(this.tex.fire, e.x, 1.4, e.z, { add:true, size:0.55, size1:0.2, life:0.06 }); break;
      case 'cannon': { const tmk = this.tankById && e.tank && this.tankById.get(e.tank.id); if (tmk) tmk.recoil = 1; }
        this.spawn(this.tex.fire, e.x, 1.4, e.z, { add:true, size:1.6, size1:0.4, life:0.12 }); for (let i = 0; i < 5; i++) this.spawn(this.tex.smoke, e.x, 1.4, e.z, { vx:Math.sin(e.angle) * rand(1, 4), vz:Math.cos(e.angle) * rand(1, 4), vy:rand(0.5, 1.5), size:0.8, size1:2.6, life:0.9, alpha:0.55 }); break;
      case 'hit': this.spawn(this.tex.spark, e.x, 1, e.z, { add:true, size:0.5, size1:0.1, life:0.12 }); break;
      case 'explosion': this.boom(e.x, e.z, e.size, e.concussion); break;
      case 'destroyed': this.boom(e.x, e.z, 2.2); break;
      case 'ramHit': case 'clash': for (let i = 0; i < 8; i++) { const a = rand(0, TAU); this.spawn(this.tex.spark, e.x, 1, e.z, { add:true, vx:Math.cos(a) * 6, vz:Math.sin(a) * 6, vy:rand(2, 5), g:-15, size:0.3, size1:0.1, life:0.35, drag:0.5 }); } this.shake = Math.max(this.shake, 0.2); break;
      case 'wallHit': case 'spark': for (let i = 0; i < (e.type === 'spark' ? 3 : 6); i++) this.spawn(this.tex.spark, e.x, e.y ?? 1.2, e.z, { add:true, vx:rand(-3, 3), vz:rand(-3, 3), vy:rand(1, 4), g:-15, size:0.25, size1:0.08, life:0.4, drag:0.4 }); break;
      case 'tileFall': case 'obstacleBreak': case 'wallFall': for (let i = 0; i < 10; i++) this.spawn(this.tex.dust, e.x + rand(-2, 2), 0.3, e.z + rand(-2, 2), { vy:rand(0.5, 2), size:1.5, size1:4, life:1.2, alpha:0.6 }); break;
      case 'obstacleHit': for (let i = 0; i < 6; i++) this.spawn(this.tex.dust, e.x + rand(-1, 1), 1, e.z + rand(-1, 1), { vx:rand(-2, 2), vz:rand(-2, 2), vy:rand(1, 3), size:0.7, size1:2, life:0.6, alpha:0.6 }); break;
      case 'crack': for (let i = 0; i < 4; i++) this.spawn(this.tex.dust, e.x + rand(-1, 1), 0.2, e.z + rand(-1, 1), { vy:rand(0.3, 1), size:1, size1:2.5, life:0.7, alpha:0.5 }); break;
      case 'pickup': for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; this.spawn(this.tex.spark, e.x, 1, e.z, { add:true, vx:Math.cos(a) * 4, vz:Math.sin(a) * 4, vy:2, size:0.35, size1:0.1, life:0.4, color:0xffe58a }); } break;
      case 'crateLand': for (let i = 0; i < 6; i++) this.spawn(this.tex.dust, e.x, 0.2, e.z, { vx:rand(-2, 2), vz:rand(-2, 2), size:1, size1:2.5, life:0.6, alpha:0.5 }); break;
    }
  }
  sync(w, dt) {
    if (!this.root) return;
    // 擂台
    drift(this,w,dt);
    if (w.arena.type === 'sky') {
      syncSky(this,w);
    } else if (w.arena.type === 'cage') {
      for (const { wl, g, mesh } of this.wallMeshes) {
        const hp = wl.hp / 50; const col = new THREE.Color().setRGB(lerp(1, 1, hp), lerp(0.25, 1, hp), lerp(0.15, 1, hp));
        if (w.arena.rusty && !wl.removed) col.lerp(new THREE.Color(0xb86a35), 0.6);
        mesh.material.color.copy(col); mesh.material.emissive = mesh.material.emissive || new THREE.Color(); mesh.material.emissive.setHex(wl.flash > 0 ? 0x553300 : 0);
        const dent = wl.hp < 34 ? (wl.hp < 17 ? 0.45 : 0.22) : 0; mesh.position.z = -dent; mesh.rotation.x = wl.hp < 17 ? 0.12 : 0;
        if (wl.removed) { g.position.y = wl.y; g.rotation.x = Math.min(1.4, -wl.y * 0.08); g.visible = wl.y > -38; }
      }
    } else {
      syncVolcano(this,w,dt);
    }
    // 障礙物
    for (const { o, m, glb } of this.obsMeshes) {
      m.visible = !(o.gone && !o.falling); m.position.y = 0.85 + o.y;
      if (glb) { const k = 0.55 + 0.45 * (o.hp / o.maxHp); m.material.color.setRGB(k * 1.04, k, k * 0.96); }
      else if (isFinite(o.maxHp)) { const fr = o.hp / o.maxHp; m.material.map = fr > 0.67 ? this.tex.concrete : fr > 0.34 ? this.tex.concreteCrack[0] : this.tex.concreteCrack[1]; const k = 0.62 + 0.38 * fr; m.material.color.setRGB(k * 1.05, k, k * 0.95); }
      else m.material.color.setHex(0xffffff);
      if (o.hit > 0) { m.material.color.setRGB(1, 0.8, 0.6); m.position.x = o.x + rand(-0.06, 0.06); } else m.position.x = o.x;
    }
    // 坦克
    for (const tm of this.tankMeshes) {
      const t = tm.t; const ra = t.ra ?? t.angle, rt = t.rt ?? t.turret;
      tm.g.position.set(t.rx ?? t.x, t.y, t.rz ?? t.z); tm.body.rotation.y = ra; tm.turret.rotation.y = tm.glb ? rt - ra : rt;
      if (dt > 0) {
        const f = t.fwd(), vL = t.vx * f.x + t.vz * f.z; const acc = (vL - tm.lastVL) / dt; tm.lastVL = vL;
        tm.pitch = lerp(tm.pitch, clamp(-acc * 0.006, -0.07, 0.07) + (t.alive ? 0 : 0), Math.min(1, dt * 6));
        tm.body.rotation.x = tm.pitch + (t.alive && t.speed > 0.5 ? Math.sin(w.time * 18 + t.id) * 0.004 * Math.min(1, t.speed / 4) : 0);
        if (t.alive) { tm.treadTex.offset.x -= vL * dt * 0.5; for (const wh of tm.wheels) wh.rotation.x -= vL * dt / 0.25; }
        tm.recoil = Math.max(0, tm.recoil - dt * 3.5); if (tm.glb) tm.gun.position.z = -tm.recoil * 0.22; else tm.gun.position.z = tm.turret.children[1] ? (tm.gunZ ??= tm.gun.position.z) - tm.recoil * 0.45 : tm.gun.position.z;
        tm.turret.rotation.x = 0;
      }
      tm.shield.visible = t.effect === 'shield' && t.alive; if (tm.shield.visible) tm.shield.material.opacity = 0.18 + Math.sin(w.time * 10) * 0.06;
      tm.flame.visible = t.effect === 'nitro' && t.alive && t.speed > 1; if (tm.flame.visible) tm.flame.scale.set(1, 0.8 + Math.random() * 0.5, 1);
      tm.anchor.visible = t.effect === 'anchor' && t.alive;
      if (t.ramT > 0 && t.alive) tm.flame.visible = true;
      tm.hullMat.emissive.setHex(t.flash > 0 ? 0x661100 : 0x000000);
      tm.ring.visible = t.alive && !t.falling; tm.num.visible = t.alive;
      if (!t.alive) {
        if (t.cause === 'destroyed') { tm.hullMat.color.setHex(0x2a2522); tm.turret.rotation.z = Math.min(0.5, t.deadT * 2); tm.smokeT -= dt; if (tm.smokeT <= 0 && t.deadT < 6) { tm.smokeT = 0.12; this.spawn(this.tex.smoke, t.x, 1.5, t.z, { vy:2, size:1, size1:4, life:1.6, alpha:0.6 }); } }
        tm.g.visible = t.y > -30 && t.deadT < 8;
      } else if (t.speed > 2.5 && !t.falling) {
        tm.dustT -= dt; if (tm.dustT <= 0) { tm.dustT = (this.q.debris?.042:.084)/clamp(t.speed/t.spec.maxSpeed,.2,1.2); const f = t.fwd(); this.spawn(this.tex.dust, t.x - f.x * t.r, 0.3, t.z - f.z * t.r, { vy:rand(0.3, 1), size:0.6, size1:2, life:0.6, alpha:0.4 }); }
      }
      if (t.falling) tm.g.rotation.x = Math.min(1, -t.y * 0.06);
    }
    // 自動瞄準目標標記（手機）
    const at = aimTargetId != null ? w.tanks.find(x => x.id === aimTargetId && x.alive && !x.falling) : null;
    this.aimMarker.visible = !!at; if (at) { this.aimMarker.position.set(at.x, 0.08, at.z); this.aimMarker.rotation.z += dt * 2; }
    // 子彈
    const ensure = (pool, n, geo, mat) => { while (pool.length < n) { const m = new THREE.Mesh(geo, mat); this.scene.add(m); pool.push(m); } };
    ensure(this.bulletPool, w.bullets.length, this.bulletGeo, this.bulletMat);
    this.bulletPool.forEach((m, i) => { const b = w.bullets[i]; m.visible = !!b; if (b) { m.position.set(b.x, 1.4, b.z); m.rotation.y = Math.atan2(b.vx, b.vz); } });
    ensure(this.shellPool, w.shells.length, this.shellGeo, this.shellMat);
    this.shellPool.forEach((m, i) => { const s = w.shells[i]; m.visible = !!s; if (s) { m.position.set(s.x, 1.4, s.z); if (Math.random() < (this.q.debris ? 0.6 : 0.25)) this.spawn(this.tex.smoke, s.x, 1.4, s.z, { size:0.4, size1:1.2, life:0.4, alpha:0.4 }); } });
    // 空投箱
    const seen = new Set();
    for (const c of w.crates) {
      seen.add(c); let cm = this.crateMeshes.get(c);
      if (!cm) {
        const cs = settings.model !== 'proc' && MODELS && MODELS.crate && glbPart(MODELS.crate, '');
        let box;
        if (cs) { const bb = cs.geometry.boundingBox || (cs.geometry.computeBoundingBox(), cs.geometry.boundingBox); const sz = bb.getSize(new THREE.Vector3()); box = new THREE.Mesh(cs.geometry, this.crateGlbMat ??= this.modelMaterial(cs.material)); box.scale.setScalar(1.35 / Math.max(sz.x, sz.z)); }
        else box = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.3, 1.3), this.crateMat);
        box.castShadow = this.q.shadows;
        const mk = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.3, 28), this.markerMat); mk.rotation.x = -Math.PI / 2; mk.position.y = 0.06;
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 14, 6), new THREE.MeshBasicMaterial({ color:0xffd24a, transparent:true, opacity:0.35 })); beam.position.y = 7;
        this.root.add(box); this.root.add(mk); this.root.add(beam); cm = { box, mk, beam }; this.crateMeshes.set(c, cm);
      }
      cm.box.visible = c.state !== 'marker'; cm.box.position.set(c.x, 0.65 + c.y, c.z); cm.box.rotation.y += dt * 0.8;
      cm.mk.visible = c.state === 'marker' || c.state === 'drop'; cm.mk.position.set(c.x, 0.06, c.z); cm.mk.scale.setScalar(1 + Math.sin(w.time * 10) * 0.12);
      cm.beam.visible = c.state === 'marker' || c.state === 'drop'; cm.beam.position.set(c.x, 7, c.z);
    }
    for (const [c, cm] of this.crateMeshes) if (!seen.has(c)) { this.root.remove(cm.box, cm.mk, cm.beam); this.crateMeshes.delete(c); }
    const seenM = new Set();
    for (const m of w.mines) {
      seenM.add(m); let mm = this.mineMeshes.get(m);
      if (!mm) { const g = new THREE.Group(); const d = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.18, 14), this.mineMat); d.position.y = 0.09; g.add(d); const l = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), this.mineLight); l.position.y = 0.22; g.add(l); this.root.add(g); mm = { g, l }; this.mineMeshes.set(m, mm); }
      mm.g.position.set(m.x, 0, m.z); mm.l.visible = m.arm > 0 ? true : (m.t * 3 % 1) < 0.5;
    }
    for (const [m, mm] of this.mineMeshes) if (!seenM.has(m)) { this.root.remove(mm.g); this.mineMeshes.delete(m); }
    // 粒子
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]; p.life -= dt;
      if (p.life <= 0) { p.s.visible = false; this.particles.splice(i, 1); continue; }
      const k = 1 - p.life / p.max; p.vy += p.g * dt; const dr = Math.max(0, 1 - p.drag * dt); p.vx *= dr; p.vz *= dr;
      p.s.position.x += p.vx * dt; p.s.position.y += p.vy * dt; p.s.position.z += p.vz * dt;
      p.s.scale.setScalar(lerp(p.s0, p.s1, k)); p.s.material.opacity = p.a0 * (1 - k);
    }
    // 鏡頭：第一人稱（單人時）
    const me = fpTankId != null ? w.tanks.find(t => t.id === fpTankId && t.alive && !t.falling) : null;
    if (me) {
      const hullA = me.ra ?? me.angle;
      if (this.fpYaw == null) this.fpYaw = hullA;
      this.fpYaw = angNorm(this.fpYaw + angDiff(hullA, this.fpYaw) * Math.min(1, dt * 12));
      const f = { x:Math.sin(this.fpYaw), z:Math.cos(this.fpYaw) }; const tm = this.tankById && this.tankById.get(me.id);
      const eye = (tm ? tm.eyeY : 2.2) + me.y;
      const speed=clamp(me.speed/me.spec.maxSpeed,0,1);
      this.motionSpeed=lerp(this.motionSpeed||0,speed,1-Math.exp(-dt*5.5));
      const fov=FP_FOV+15*this.motion.speedFov*this.motionSpeed;
      if(Math.abs(this.camera.fov-fov)>.005){this.camera.fov=fov;this.camera.updateProjectionMatrix();}
      if(this.gradePass)this.gradePass.uniforms.motion.value=this.motion.speedBlur*this.motionSpeed*this.motionSpeed;
      const mx = me.rx ?? me.x, mz = me.rz ?? me.z;
      const rumble=this.motion.speedShake*this.motionSpeed*this.motionSpeed;
      this.camera.position.set(mx-f.x*.9, eye+rumble*(.054*Math.sin(w.time*27)+.019*Math.sin(w.time*47)),mz-f.z*.9);
      if (this.shake > 0) { this.camera.position.x += rand(-1, 1) * this.shake * 0.4; this.camera.position.y += rand(-1, 1) * this.shake * 0.4; this.shake = Math.max(0, this.shake - dt * 1.5); }
      this.camLook.set(mx + f.x * 14, 0.5, mz + f.z * 14); this.camera.lookAt(this.camLook);
      if (tm) { tm.num.visible = false; }
      // Static light bounds cover the whole arena, even at the rim.
      this.camPos.copy(this.camera.position);
      this.draw(); drawMinimap(w, me, this.fpYaw);
      return;
    }
    if (this.camera.fov !== 45) { this.camera.fov = 45; this.camera.updateProjectionMatrix(); }
    // 鏡頭：自動拉遠拉近
    const act = w.tanks.filter(t => t.alive && t.y > -3);
    let cx = 0, cz = 0, spread = 10;
    if (act.length) {
      let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      for (const t of act) { minx = Math.min(minx, t.x); maxx = Math.max(maxx, t.x); minz = Math.min(minz, t.z); maxz = Math.max(maxz, t.z); }
      cx = (minx + maxx) / 2; cz = (minz + maxz) / 2; spread = Math.max(maxx - minx, (maxz - minz) * 1.3);
    }
    cx *= 0.6; cz *= 0.6;
    const aspect = this.camera.aspect; const fit = aspect < 1.2 ? 1.5 : 1.0;
    const dist = clamp((spread * 1.05 + 16) * fit, 26, 62);
    this.camLook.lerp(new THREE.Vector3(cx, 0, cz), Math.min(1, dt * 2.5));
    this.camPos.lerp(new THREE.Vector3(this.camLook.x, dist * 0.92, this.camLook.z + dist * 0.62), Math.min(1, dt * 2));
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) { this.camera.position.x += rand(-1, 1) * this.shake; this.camera.position.y += rand(-1, 1) * this.shake; this.shake = Math.max(0, this.shake - dt * 1.5); }
    this.camera.lookAt(this.camLook);
    if(this.gradePass)this.gradePass.uniforms.motion.value=0;
    this.draw();
    if (fpTankId != null) drawMinimap(w, null, 0);
  }
  idle(dt) { if (!this.root) { this.draw(); return; } this.camLook.lerp(new THREE.Vector3(0, 0, 0), dt); this.camPos.set(Math.sin(performance.now() / 9000) * 40, 30, Math.cos(performance.now() / 9000) * 40); this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook); this.draw(); }
}

/* ---------- 俯視小地圖 ---------- */
function drawMinimap(w, me, yaw) {
  const cv = $('minimap'); const g = cv.getContext('2d'); if (!g || !g.beginPath) return;
  const N = cv.width, sc = N / 52, X = x => N / 2 + x * sc, Z = z => N / 2 + z * sc;
  g.clearRect(0, 0, N, N);
  g.fillStyle = 'rgba(12,15,18,.78)'; g.beginPath(); g.arc(N / 2, N / 2, N / 2, 0, TAU); g.fill();
  const A = w.arena;
  if (A.type === 'sky') {
    for (const t of A.tiles) { if (t.state === 'fall' || t.state === 'gone') continue; g.fillStyle = t.state === 'warn' ? '#c8402a' : '#8d8a84'; g.beginPath(); g.arc(N / 2, N / 2, t.r1 * sc, t.a0, t.a1); g.arc(N / 2, N / 2, t.r0 * sc, t.a1, t.a0, true); g.closePath(); g.fill(); }
  } else if (A.type === 'cage') {
    g.fillStyle = '#4a4f55'; g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; i ? g.lineTo(X(Math.cos(a) * A.R), Z(Math.sin(a) * A.R)) : g.moveTo(X(Math.cos(a) * A.R), Z(Math.sin(a) * A.R)); } g.closePath(); g.fill();
    g.lineWidth = 3;
    for (const wl of A.walls) { if (wl.removed) continue; const k = wl.hp / 50; g.strokeStyle = k > 0.66 ? '#d8dde2' : k > 0.33 ? '#f0b040' : '#ef4444'; const a0 = wl.phi - Math.PI / 8, a1 = wl.phi + Math.PI / 8; g.beginPath(); g.moveTo(X(Math.cos(a0) * A.R), Z(Math.sin(a0) * A.R)); g.lineTo(X(Math.cos(a1) * A.R), Z(Math.sin(a1) * A.R)); g.stroke(); }
  } else {
    const pulse = Math.sin(w.time * 12) > 0;
    for (const t of A.tiles) {
      const hole = t.state === 'fall' || t.state === 'gone';
      g.fillStyle = hole ? '#130e10' : ['#74634c','#e9bc57','#ed792d',pulse ? '#fff2c9' : '#fb4630'][t.crack];
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3, px = X(t.x + Math.cos(a) * A.s * 0.92), pz = Z(t.z + Math.sin(a) * A.s * 0.92);
        k ? g.lineTo(px, pz) : g.moveTo(px, pz);
      }
      g.closePath(); g.fill();
      if (hole || t.state === 'shake') {
        g.strokeStyle = hole ? '#ff8066' : '#ff3826'; g.lineWidth = 1.6; g.stroke();
        const dx = X(t.x), dz = Z(t.z), r = sc * 0.72;
        g.beginPath();
        if (hole) {
          g.moveTo(dx - r, dz - r); g.lineTo(dx + r, dz + r);
          g.moveTo(dx - r, dz + r); g.lineTo(dx + r, dz - r);
        } else {
          g.strokeStyle = '#321911'; g.moveTo(dx, dz - r * 1.7); g.lineTo(dx, dz + r * 0.4);
          g.moveTo(dx, dz + r); g.lineTo(dx, dz + r * 1.6);
        }
        g.lineWidth = 2.3; g.stroke();
      }
    }
  }
  g.fillStyle = '#c9c6be'; for (const o of w.obstacles) if (!o.gone && !o.falling) g.fillRect(X(o.x - o.hs), Z(o.z - o.hs), o.hs * 2 * sc, o.hs * 2 * sc);
  g.fillStyle = '#ffd24a'; for (const c of w.crates) if (c.state !== 'fall') g.fillRect(X(c.x) - 3, Z(c.z) - 3, 6, 6);
  g.fillStyle = '#ff4030'; for (const m of w.mines) { g.beginPath(); g.arc(X(m.x), Z(m.z), 2.5, 0, TAU); g.fill(); }
  if (me) { g.fillStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.moveTo(X(me.x), Z(me.z)); const a = Math.atan2(Math.cos(yaw), Math.sin(yaw)); g.arc(X(me.x), Z(me.z), 16 * sc, a - 0.6, a + 0.6); g.closePath(); g.fill(); }
  for (const t of w.tanks) {
    if (!t.alive || t.falling) continue; const a = Math.atan2(Math.cos(t.angle), Math.sin(t.angle)), r = t === me ? 8 : 6.5;
    g.save(); g.translate(X(t.x), Z(t.z)); g.rotate(a); g.fillStyle = t.color; g.beginPath(); g.moveTo(r, 0); g.lineTo(-r * 0.7, r * 0.65); g.lineTo(-r * 0.7, -r * 0.65); g.closePath(); g.fill();
    if (t === me) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
    if (t.id === aimTargetId) { g.strokeStyle = '#ff5040'; g.lineWidth = 2; g.beginPath(); g.arc(0, 0, r + 4, 0, TAU); g.stroke(); }
    g.restore();
  }
}

/* ---------- 抬頭顯示 ---------- */
const floorNames = ['完整','輕裂','重裂','崩塌'];
const warningSeconds = t => (Math.ceil(t.t * 10 - 1e-8) / 10).toFixed(1);
function updateSurface(w) {
  const panel = $('surface');
  const me = w.arenaType === 'crack' && fpTankId != null && w.phase === 'play' &&
    w.tanks.find(t => t.id === fpTankId && t.alive && !t.falling);
  const t = me && w.arena.tileAt(me.x, me.z);
  panel.classList.toggle('hidden', !t);
  if (!t) return;
  const alert = w.arena.pathAlert(me);
  const danger = t.state === 'shake';
  const action = danger ? '快駛離 ' + warningSeconds(t) + ' 秒' :
    t.crack === 2 ? '立即駛離' : t.crack === 1 ? (me.type === 'light' ? '輕型不加壓' : '保持移動') :
    me.spec.name + '坦克';
  const set = (id, s) => { const el = $(id); if (el.textContent !== s) el.textContent = s; };
  set('pathAlert', alert); $('pathAlert').classList.toggle('hidden', !alert);
  set('tileState', '地磚' + floorNames[t.crack]);
  set('tileAction', action);
  if (panel.dataset.crack !== String(t.crack)) panel.dataset.crack = t.crack;
  $('tileFill').style.transform = 'scaleX(' + ((t.crack + t.load) / 3) + ')';
}
const hud = {
  build(w) {
    const bar = $('topbar'); bar.innerHTML = '';
    this.panels = new Map();
    const tanks = w.tanks; const half = Math.ceil(tanks.length / 2);
    const mkPanel = t => {
      const el = document.createElement('div'); el.className = 'pnl'; el.style.borderLeftColor = t.color;
      el.innerHTML = `<div class="nm"><span>${t.label} ${t.spec.name}</span><span class="k"></span></div><div class="bar"><i class="hp"></i></div><div class="bar heat"><i class="ht"></i></div><div class="cds"><span class="cd c1">大砲</span><span class="cd c2">撞擊</span></div><div class="item"></div>`;
      this.panels.set(t.id, { el, hp:el.querySelector('.hp'), ht:el.querySelector('.ht'), heat:el.querySelector('.heat'), c1:el.querySelector('.c1'), c2:el.querySelector('.c2'), item:el.querySelector('.item'), k:el.querySelector('.k') });
      return el;
    };
    tanks.slice(0, half).forEach(t => bar.appendChild(mkPanel(t)));
    const tb = document.createElement('div'); tb.id = 'timerBox'; tb.innerHTML = '<div id="timer">' + w.roundTime + '</div><div id="score"></div>'; bar.appendChild(tb);
    tanks.slice(half).forEach(t => bar.appendChild(mkPanel(t)));
    const fl = $('floaters'); fl.innerHTML = ''; this.floaters = new Map();
    for (const t of tanks) { const el = document.createElement('div'); el.className = 'flt'; el.innerHTML = '<div class="tag"></div><div class="bar"><i></i></div>'; fl.appendChild(el); this.floaters.set(t.id, { el, i:el.querySelector('i'), tag:el.querySelector('.tag') }); }
    this.obsFl = w.obstacles.map(o => { const el = document.createElement('div'); el.className = 'flt obs'; fl.appendChild(el); return { o, el }; });
    this.timer = $('timer'); this.score = $('score');
  },
  update(w) {
    updateSurface(w);
    for (const t of w.tanks) {
      const p = this.panels.get(t.id); if (!p) continue;
      p.el.classList.toggle('dead', !t.alive);
      p.hp.style.width = (t.hp / t.maxHp * 100) + '%'; p.hp.style.background = t.hp / t.maxHp > 0.5 ? '#4ade80' : t.hp / t.maxHp > 0.25 ? '#facc15' : '#ef4444';
      p.ht.style.width = t.heat + '%'; p.heat.classList.toggle('over', t.over);
      p.c1.classList.toggle('wait', t.cannonCd > 0); p.c2.classList.toggle('wait', t.ramCd > 0);
      let it = '';
      if (t.effect === 'shield' || t.effect === 'nitro' || t.effect === 'anchor') it = ITEM_NAMES[t.effect] + ' ' + Math.ceil(t.effectT) + ' 秒';
      else if (t.effect === 'spread' || t.effect === 'concussion') it = ITEM_NAMES[t.effect] + ' ×' + t.shots;
      p.item.textContent = !t.alive ? (t.cause === 'fall' ? '墜落出局' : '被擊毀') : it;
      p.k.textContent = t.kills ? '擊落 ' + t.kills : '';
      if (w.arenaType === 'crack' && fpTankId == null && t.alive && !t.falling) {
        const tile = w.arena.tileAt(t.x, t.z);
        if (tile?.crack) {
          p.k.className = 'k floorTag' + (tile.crack >= 2 ? ' hot' : '');
          p.k.textContent = tile.state === 'shake' ? '駛離 ' + warningSeconds(tile) + 's' : floorNames[tile.crack];
        } else p.k.className = 'k';
      }
      const f = this.floaters.get(t.id);
      const v = view ? new THREE.Vector3(t.x, t.y + 2.4, t.z).project(view.camera) : null;
      if (view && t.alive && !t.falling && v.z < 1 && t.id !== fpTankId) {
        f.el.style.display = 'block'; f.el.style.left = ((v.x + 1) / 2 * window.innerWidth) + 'px'; f.el.style.top = ((1 - v.y) / 2 * window.innerHeight) + 'px';
        f.i.style.width = (t.hp / t.maxHp * 100) + '%'; f.i.style.background = t.color; f.tag.textContent = t.effect ? ITEM_NAMES[t.effect] : '';
      } else f.el.style.display = 'none';
    }
    for (const { o, el } of this.obsFl) {
      if (view && isFinite(o.maxHp) && o.hp < o.maxHp && !o.gone && !o.falling) {
        const v = new THREE.Vector3(o.x, 2.3, o.z).project(view.camera);
        el.style.display = v.z < 1 ? 'block' : 'none'; el.style.left = ((v.x + 1) / 2 * window.innerWidth) + 'px'; el.style.top = ((1 - v.y) / 2 * window.innerHeight) + 'px';
        const left = Math.ceil(o.hp - 0.001); el.textContent = '■'.repeat(left) + '□'.repeat(Math.max(0, o.maxHp - left));
      } else el.style.display = 'none';
    }
    const tl = w.timeLeft();
    this.timer.textContent = Math.ceil(tl); this.timer.classList.toggle('sd', w.sd);
    this.score.textContent = scoreText();
  },
};
function scoreText() {
  if (!match) return '';
  const parts = [];
  for (const [side, n] of match.score) parts.push(sideLabel(side) + ' ' + n);
  return '第 ' + match.round + ' 局 · ' + parts.join('　');
}
function sideLabel(side) {
  if (match.mode === '2v2') return TEAM_NAMES[side];
  const s = settings.seats[side]; return (s.kind === 'human' ? 'P' : 'AI') + (side + 1);
}

/* ---------- 遊戲流程 ---------- */
let view = null, world = null, match = null, state = 'menu', controllers = new Map(), acc = 0;
let bannerT = 0, betweenT = 0;
function showBanner(text, sub, dur = 1.6) { const b = $('banner'); b.innerHTML = text + (sub ? '<small>' + sub + '</small>' : ''); bannerT = dur; }

function ensureView() {
  if (view) return true;
  try { view = new View($('game')); return true; }
  catch (e) { $('menuErr').textContent = '這個瀏覽器無法開啟 3D 畫面（WebGL）。'; return false; }
}
function startMatch() {
  const err = validateSettings(); if (err) { $('menuErr').textContent = err; return; }
  $('menuErr').textContent = '';
  store.set('settings', settings);
  if (!ensureView()) { show('menu'); return; }
  audio.unlock();
  const loading=[];
  if(settings.model!=='proc'&&!modelsDone)loading.push(modelsReady);
  if(settings.arena!=='random')loading.push(prepareLandscape(view,settings.arena));
  if(loading.length){
    hide('menu');$('loadMsg').textContent='載入坦克與擂台…';show('loading');
    Promise.race([Promise.all(loading),new Promise(r=>setTimeout(r,8000))]).then(()=>{hide('loading');startMatchNow();});
    return;
  }
  startMatchNow();
}
function startMatchNow() {
  const sides = new Set(); settings.seats.forEach((s, i) => { if (s.kind !== 'none') sides.add(settings.mode === '2v2' ? s.team : i); });
  match = { mode:settings.mode, round:0, winsNeeded:winsNeeded(settings), score:new Map([...sides].map(s => [s, 0])), humanSides:new Set(settings.seats.map((s, i) => s.kind === 'human' ? (settings.mode === '2v2' ? s.team : i) : null).filter(x => x !== null)), kills:0 };
  nextRound();
}
function nextRound() {
  match.round++;
  const arenaType = settings.arena === 'random' ? pick(['sky', 'cage', 'crack']) : settings.arena;
  world = new World(settings, arenaType);
  controllers = new Map();
  for (const t of world.tanks) { const s = settings.seats[t.seat]; controllers.set(t.id, s.kind === 'ai' ? new AIController(s.ai) : { human:s }); }
  view.build(world); hud.build(world);
  hide('menu'); hide('result'); hide('pause'); show('hud');
  const usesTouch = settings.seats.some(s => s.kind === 'human' && s.control === 'touch');
  $('touch').classList.toggle('hidden', !usesTouch); $('rotateHint').classList.toggle('need', usesTouch);
  fpTankId = isFP() ? world.tanks.find(t => t.kind === 'human').id : null;
  touch.lockId = null;
  if(view){view.fpYaw=null;view.motionSpeed=0;}
  $('minimap').classList.toggle('hidden', fpTankId == null);
  $('btnTarget').classList.toggle('hidden', settings.touchAim === 'off');
  showBanner('第 ' + match.round + ' 局', arenaType === 'crack' ? '裂地擂台 · 砲擊打裂，車重壓塌' : ARENA_NAMES[arenaType], 1.4);
  if (match.round === 1) showHints(); else $('hint').style.opacity = 0;
  state = 'playing'; acc = 0;
}
function finishRound() {
  const r = world.result; let msg, sub = '';
  if (r.winner == null) msg = '平手';
  else msg = sideLabel(r.winner) + ' 拿下這局';
  for (const t of world.tanks) if (t.kind === 'human' && t.kills) match.kills += t.kills;
  const champ = recordRound(match.score, r.winner, match.winsNeeded);
  if (champ != null) { endMatch(champ); return; }
  sub = scoreText();
  showBanner(msg, sub, 2.4); state = 'between'; betweenT = 2.6;
}
function endMatch(champ) {
  state = 'result'; $('rotateHint').classList.remove('need');
  stats.matches++; stats.kills += match.kills; const humanWon = match.humanSides.has(champ); if (humanWon) stats.wins++;
  store.set('stats', stats);
  $('resTitle').textContent = sideLabel(champ) + ' 獲勝！';
  const parts = []; for (const [s, n] of match.score) parts.push(sideLabel(s) + '：' + n + ' 勝');
  $('resBody').innerHTML = '每局 ' + world.roundTime + ' 秒 · 先拿 ' + match.winsNeeded + ' 勝<br>' + parts.join('　') + '<br>這場玩家擊落 ' + match.kills + ' 台' + '<br><br>總戰績：' + stats.matches + ' 場、玩家勝 ' + stats.wins + ' 場、擊落 ' + stats.kills + ' 台';
  hide('hud'); $('touch').classList.add('hidden'); $('minimap').classList.add('hidden'); show('result');
}
function pauseGame() { if (state !== 'playing') return; state = 'paused'; keys.clear(); mouse.l = mouse.r = false; show('pause'); }
function resumeGame() { if (state !== 'paused') return; state = 'playing'; hide('pause'); }
function toMenu() { $('minimap').classList.add('hidden'); state = 'menu'; world = null; match = null; if (view) view.clear(); hide('hud'); hide('pause'); hide('result'); $('touch').classList.add('hidden'); $('rotateHint').classList.remove('need'); show('menu'); goStage(0); }
const show = id => $(id).classList.remove('hidden'); const hide = id => $(id).classList.add('hidden');

$('pauseBtn').addEventListener('click', () => pauseGame());
$('btnPauseT').addEventListener('pointerdown', e => { e.preventDefault(); pauseGame(); });
$('btnResume').addEventListener('click', resumeGame);
$('btnRestart').addEventListener('click', () => { hide('pause'); startMatch(); });
$('btnQuit').addEventListener('click', toMenu);
$('btnAgain').addEventListener('click', () => { hide('result'); startMatch(); });
$('btnMenu').addEventListener('click', toMenu);

/* ---------- 主迴圈 ---------- */
window.addEventListener('keydown',e=>{
  if(e.code!=='F3'||!view||!world||e.repeat)return;
  e.preventDefault();settings.fx={...settings.fx,fps:!effectiveFx().fps};
  $('fps').classList.toggle('hidden',!settings.fx.fps);
  store.set('settings',settings);
});
let last = performance.now(), fpsN = 0, fpsT = 0;
let perfN = 0, perfT = 0, perfLow = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.max(0,(now-last)/1000), dt = Math.min(.1,elapsed); last = now;
  pollPads();
  const rotate = $('rotateHint').classList.contains('need') && matchMedia('(orientation:portrait) and (pointer:coarse)').matches;
  if (world && state === 'playing' && !rotate) {
    acc += dt; let n = 0;
    while (acc >= STEP && n < 6) {
      const cmds = {};
      for (const t of world.tanks) {
        if (!t.alive) continue; const c = controllers.get(t.id);
        cmds[t.id] = c.human ? humanCommand(c.human, t) : c.getCommand(t, world, STEP);
      }
      for (const t of world.tanks) { t._px = t.x; t._pz = t.z; t._pa = t.angle; t._pt = t.turret; }
      world.step(STEP, cmds); acc -= STEP; n++;
      for (const e of world.events) {
        view.handle(e); audio.play(e);
        if (e.type === 'banner') showBanner(e.text, '', 1.8);
        else if (e.type === 'count') showBanner(String(e.n), '', 0.8);
        else if (e.type === 'go') showBanner('開戰！', '', 0.7);
      }
      world.events.length = 0;
      if (world.roundDone) { finishRound(); break; }
    }
    if (acc > STEP * 6) acc = 0;
    // 畫面補間：模擬固定每秒 60 步，螢幕更新率較高時用前後兩步之間的位置來畫，移動才會順
    const al = clamp(acc / STEP, 0, 1);
    for (const t of world.tanks) {
      if (t._px == null || hyp(t.x - t._px, t.z - t._pz) > 3) { t.rx = t.x; t.rz = t.z; t.ra = t.angle; t.rt = t.turret; continue; }
      t.rx = lerp(t._px, t.x, al); t.rz = lerp(t._pz, t.z, al); t.ra = angNorm(t._pa + angDiff(t.angle, t._pa) * al); t.rt = angNorm(t._pt + angDiff(t.turret, t._pt) * al);
    }
    let sp = 0, hn = 0; for (const t of world.tanks) if (t.kind === 'human' && t.alive) { sp += t.speed / t.spec.maxSpeed; hn++; }
    audio.engineLevel(hn ? sp / hn : 0);
  } else audio.engineLevel(0);
  if (state === 'between' && !rotate) { betweenT -= dt; if (betweenT <= 0) nextRound(); }
  // setSize 會清空畫布，先調整畫質再繪製，避免看不到該幀的地形。
  if (!rotate && state === 'playing' && view && settings.quality === 'auto' && !document.hidden) {
    perfN++; perfT += elapsed;
    if (perfT >= 2) { const f = perfN / perfT; perfLow = f < 45 ? perfLow + 1 : 0; perfN = 0; perfT = 0;
      if (perfLow >= 2 && perfCut < PERF_DPR.length - 1) { perfCut++; perfLow = 0; view.applyDpr(); view.applyFx(); view.resize(); showBanner('', '畫面較卡，已自動調低畫質', 1.6); } }
  } else { perfN = 0; perfT = 0; }
  if (view) {
    if (world) { view.sync(world, state === 'playing' || state === 'between' ? dt : 0); hud.update(world); }
    else if (state !== 'menu') view.idle(dt);
  }
  fpsN++; fpsT += elapsed; if (fpsT >= 0.5) { if (view && !$('fps').classList.contains('hidden')) { const i = view.renderer.info; $('fps').textContent = `FPS ${(fpsN / fpsT).toFixed(1)}  ·  ${(1000*fpsT/fpsN).toFixed(1)} ms\n繪製 ${i.render.calls} 次・${(i.render.triangles / 1000).toFixed(0)}k 三角形\n${view.renderer.domElement.width} × ${view.renderer.domElement.height}\n畫質 ${detectQuality()}${perfCut && settings.quality === 'auto' ? '・自動降 ' + perfCut + ' 級' : ''}${view.composer ? '・後製開' : ''}`; } fpsN = 0; fpsT = 0; }
  if (hintT > 0 && state === 'playing' && !rotate) { hintT -= dt; if (hintT <= 0) $('hint').style.opacity = 0; }
  if (bannerT > 0 && !rotate) { bannerT -= dt; if (bannerT <= 0) $('banner').innerHTML = ''; }
}
window.__tankWorld = () => world; window.__tankView = () => view;
requestAnimationFrame(frame);

/* ---------- 選單 ---------- */
function opt(v, t, cur) { return `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`; }
function renderMenu() {
  const wrap = $('seats'); wrap.innerHTML = '';
  settings.seats.forEach((s, i) => {
    const row = document.createElement('div'); row.className = 'seat';
    const color = s.kind === 'none' ? '#64707a' : settings.mode === '2v2' ? TEAM_COLORS[s.team] : SEAT_COLORS[i];
    let html = `<div class="lbl"><span class="dot" style="background:${color}"></span>${seatLabel(i)}</div>`;
    html += `<select data-k="kind">${opt('human', '玩家', s.kind)}${opt('ai', '電腦 AI', s.kind)}${opt('none', '空位', s.kind)}</select>`;
    if (s.kind === 'human') html += `<select data-k="control">${opt('kbm', '鍵盤滑鼠', s.control)}${opt('kb2', '鍵盤右半', s.control)}${opt('pad1', '手把 1', s.control)}${opt('pad2', '手把 2', s.control)}${opt('touch', '觸控', s.control)}</select>`;
    else if (s.kind === 'ai') html += `<select data-k="ai">${opt('easy', '簡單', s.ai)}${opt('normal', '普通', s.ai)}${opt('hard', '困難', s.ai)}</select>`;
    else html += '<div></div>';
    if (s.kind !== 'none') html += `<select data-k="tank">${s.kind === 'ai' ? opt('random', '隨機車型', s.tank) : ''}${opt('light', '輕型', s.tank)}${opt('medium', '平衡型', s.tank)}${opt('heavy', '重型', s.tank)}</select>`;
    else html += '<div></div>';
    if (settings.mode === '2v2' && s.kind !== 'none') html += `<select data-k="team">${opt('0', '藍隊', String(s.team))}${opt('1', '紅隊', String(s.team))}</select>`;
    else html += '<div></div>';
    row.innerHTML = html;
    row.querySelectorAll('select').forEach(sel => sel.setAttribute('aria-label', '第 '+(i+1)+' 席'+labels[sel.dataset.k]));
    row.querySelectorAll('select').forEach(sel => sel.addEventListener('change', () => {
      const k = sel.dataset.k; let v = sel.value; if (k === 'team') v = +v;
      s[k] = v;
      if (k === 'tank' || (k === 'kind' && s.kind !== 'none')) activeSeat = i;
      if (k === 'kind' && v === 'human' && s.tank === 'random') s.tank = 'medium';
      store.set('settings', settings); renderMenu();
      wrap.children[i].querySelector('[data-k="'+k+'"]')?.focus({preventScroll:true});
    }));
    wrap.appendChild(row);
  });
  $('optMode').value = settings.mode; $('optArena').value = settings.arena; $('optObs').value = settings.obstacles;
  $('optItems').value = settings.items; $('optQuality').value = settings.quality; $('optSound').value = settings.sound; $('optObsHp').value = String(settings.obsHp); $('optKbMove').value = settings.kbMove; $('optTouchAim').value = settings.touchAim; $('optView').value = settings.view; $('optModel').value = settings.model || 'glb';
  const lays = store.get('layouts', []).filter(l=>l.arena===settings.arena);
  $('optLayout').replaceChildren();
  for(const l of lays) $('optLayout').add(new Option(l.name+'（'+ARENA_NAMES[l.arena]+'）', l.name));
  if(!lays.length) $('optLayout').add(new Option(settings.arena==='random'?'請先指定擂台':'此擂台尚無自訂配置',''));
  $('optLayout').disabled=!lays.length;
  $('optLayout').value = lays.some(l=>l.name===settings.layout) ? settings.layout : (lays[0]?.name||'');
  $('customWrap').classList.toggle('hidden', settings.obstacles !== 'custom');
  syncLobby();
  $('menuErr').textContent = '';
  refreshPrep();
}
function validateSettings(rosterOnly = false) {
  const act = settings.seats.filter(s => s.kind !== 'none');
  if (act.length < 2) return '至少要有 2 台坦克。';
  const ctrls = settings.seats.filter(s => s.kind === 'human').map(s => s.control);
  if (new Set(ctrls).size !== ctrls.length) return '兩位玩家選了同一種操作方式，請改成不同的。';
  if (ctrls.filter(c => c === 'touch').length > 1) return '一支手機只能一位玩家。';
  if (settings.mode === '2v2') { const t0 = act.filter(s => s.team === 0).length, t1 = act.filter(s => s.team === 1).length; if (!t0 || !t1) return '分隊戰需要藍隊和紅隊各至少 1 台。'; if (t0 > 2 || t1 > 2) return '分隊戰每隊最多 2 台。'; }
  if (rosterOnly) return '';
  if (settings.obstacles === 'custom' && settings.arena==='random') return '自訂配置需要指定擂台，請先選好擂台。';
  if (settings.obstacles === 'custom' && !store.get('layouts', []).some(l=>l.arena===settings.arena)) return '此擂台尚無自訂配置。請點「編輯障礙物」建立，或改用其他障礙物選項。';
  if (settings.obstacles==='custom' && !store.get('layouts',[]).some(l=>l.name===settings.layout && l.arena===settings.arena)) return '請重選自訂配置，讓擂台與配置相符。';
  return '';
}
const teamSize = () => settings.seats.filter(s => s.kind === 'human').length;
const isFP = () => settings.view === 'fp' && teamSize() === 1;
const cameraLabel = () => isFP() ? '第一人稱＋小地圖' : '全場俯視';
const mapTip = {
  sky:'30 秒後外圈開始崩落。看見地板閃紅光，立刻往內圈移動。',
  cage:'用大砲打破圍網，再朝缺口把對手撞出去。',
  crack:'砲擊會打裂地磚，車越重，壓塌越快。輕型不會壓壞輕裂格。見到紅色倒數，請在 1 秒內駛離。',
  random:'每局隨機抽選擂台。先看清地形，再決定往哪裡推。'
};
const setup = $('setup');
let stage = 0, activeSeat = 0;
const defaultControl = () => matchMedia('(pointer:coarse)').matches ? 'touch' : 'kbm';

function classify() {
  const kinds = settings.seats.map(s=>s.kind).join(',');
  if (settings.mode === '2v2') return settings.seats.filter(s=>s.kind!=='none').length === 4 ? 'team' : 'custom';
  if (kinds === 'human,ai,ai,none') return 'solo';
  if (kinds === 'human,human,none,none') return 'duo';
  return 'custom';
}
function saveLobby() {
  store.set('settings',settings);
  renderMenu();
}
function preset(kind) {
  if (kind === 'practice' && !settings.beforePractice) {
    const {arena, items, obstacles, layout} = settings;
    settings.beforePractice = {arena, items, obstacles, layout};
  }
  if (kind !== 'practice' && settings.beforePractice) {
    Object.assign(settings,settings.beforePractice);
    delete settings.beforePractice;
    if (settings.obstacles==='custom' && !store.get('layouts',[]).some(l=>l.name===settings.layout && l.arena===settings.arena)) settings.obstacles='random';
  }
  const first = settings.seats.find(s => s.kind === 'human');
  const control = first?.control || defaultControl();
  const seats = defaultSettings().seats;
  seats[0].control = control;
  seats[0].tank = first?.tank || 'medium';
  settings.mode = kind === 'team' ? '2v2' : 'ffa';
  if (kind === 'duo') {
    seats[1].kind = 'human';
    seats[1].control = control === 'kbm' ? 'kb2' : 'kbm';
    seats[1].tank = 'medium';
    seats[2].kind = 'none';
  } else if (kind === 'team') {
    seats[3].kind='ai';
  } else if (kind === 'practice') {
    seats[0].tank = 'medium';
    seats[1].ai = 'easy';
    seats[1].tank = 'medium';
    seats[2].kind = 'none';
    Object.assign(settings, { arena:'cage', obstacles:'none', items:'off' });
  }
  settings.seats = seats;
  saveLobby();
}
function syncLobby() {
  const mode = classify();
  const human = teamSize(), cpu = settings.seats.filter(s => s.kind === 'ai').length;
  const solution = settings.seats.find(s => s.kind === 'human');
  document.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', b.dataset.preset === mode));
  document.querySelectorAll('[data-arena]').forEach(b => b.setAttribute('aria-pressed',b.dataset.arena === settings.arena));
  const training = mode === 'custom' && human===1 && cpu===1 && settings.seats[1]?.kind==='ai' && settings.seats[1].ai==='easy' && settings.seats[1].tank==='medium' && solution?.tank==='medium' && settings.arena==='cage' && settings.items==='off' && settings.obstacles==='none';
  $('configure').setAttribute('aria-pressed',training);
  $('audioToggle').setAttribute('aria-pressed',settings.sound!=='off');
  $('audioToggle').title = settings.sound==='off' ? '開啟音效' : '關閉音效';
  const counts = [human ? human+' 人' : '電腦觀戰', cpu ? cpu+' AI' : null, human === 1 ? TANKS[solution.tank]?.name : null].filter(Boolean);
  if(training) counts.splice(0,3,'新手練習','簡單 AI');
  if(mode==='duo' && !cpu) counts.splice(1,0,settings.seats.some(s=>s.kind==='human' && s.control==='touch')?'需外接鍵盤或手把':'同機對決');
  if(settings.mode==='2v2' && mode==='custom'){
    const blue=settings.seats.filter(s=>s.kind!=='none' && s.team===0).length;
    counts.splice(0,counts.length,'藍 '+blue+' 對 紅 '+(human+cpu-blue),human ? human+' 人' : '電腦觀戰');
  }
  counts.push(cameraLabel());
  $('lineup').innerHTML = counts.join('<i></i>');
  $('seats').classList.toggle('teams',settings.mode==='2v2');
  $('rosterTable').classList.toggle('teams',settings.mode==='2v2');
  $('homeTime').textContent = '每局 '+roundSeconds(settings)+' 秒';
  $('homeWins').textContent = '先拿 '+winsNeeded(settings)+' 勝';
  $('seatInfo').textContent = settings.arena === 'crack' ? '輕型不會加深輕裂。重裂後，重型最快壓塌地磚，請保持移動。' :
    training ? '新手練習已套用。平衡型對簡單 AI，八角籠內無障礙物與道具。' :
    (settings.mode==='2v2' ? '每隊可排 1 到 2 台。點大廳的「2 對 2」可快速排滿四席。' :
     '輕型跑得快，重型擅長推擠。第一次玩，建議先用平衡型。');
  $('optView').disabled = human !== 1;
  $('optView').value = isFP() ? 'fp' : 'top';
  $('cameraNote').textContent = human!==1 ? '同機多人和觀戰使用全場俯視。切回單人時會恢復原本的視角。' :
    isFP() ? '第一人稱跟隨車身，右上角顯示小地圖。鍵盤前後移動、左右轉向。' : '俯視全場時，鍵盤可選方向式或坦克式移動。';
  $('optKbMove').disabled = isFP();
  if(isFP()) $('optKbMove').value='tank';
  $('optObsHp').disabled = settings.obstacles === 'none';
  $('statsLine').innerHTML = [[stats.matches,'總場次'],[stats.wins,'玩家勝場'],[stats.kills,'玩家擊落']].map(([n,label])=>'<div><strong>'+(Number(n)||0)+'</strong>'+label+'</div>').join('');
}
function setArena(value) {
  const custom = settings.obstacles === 'custom';
  settings.arena = value;
  if(settings.beforePractice)settings.beforePractice.arena=value;
  if (custom && store.get('layouts',[]).some(l=>l.arena===value)) matchLayout();
  if (custom && !store.get('layouts',[]).some(l => l.name===settings.layout && l.arena === value)) {
    settings.obstacles = 'random';
    saveLobby();
    const notice = '已切換擂台，障礙物改為隨機生成。原配置仍保留在編輯器。';
    $(stage ? 'setupError':'menuErr').textContent = notice;
  } else saveLobby();
}
function matchLayout() {
  const layouts = store.get('layouts',[]).filter(l=>l.arena===settings.arena);
  const item = layouts.find(l=>l.name===settings.layout) || layouts[0];
  settings.layout=item?.name||'';
}
function showOptions() {
  renderMenu();
  if(!setup.open) setup.showModal();
  setup.scrollTop = 0;
}
document.querySelectorAll('[data-dismiss]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('click',e=>{
  if(e.target!==dialog) return;
  const box=dialog.getBoundingClientRect();
  if(e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)dialog.close();
}));
$('configure').onclick=()=>{preset('practice'); activeSeat=0; goStage(1);};
$('preferences').onclick=$('reviewPrefs').onclick=showOptions;
$('doneSetup').onclick=()=>setup.close();
$('editLayout').onclick=()=>$('btnEditor').click();
$('btnStats').onclick=()=>$('profile').showModal();
$('audioToggle').onclick=()=>{settings.sound=settings.sound==='off'?'on':'off';saveLobby();};
document.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{ activeSeat=0; preset(b.dataset.preset); });
document.querySelectorAll('[data-arena]').forEach(b=>b.onclick=()=>setArena(b.dataset.arena==='random'&&settings.arena==='random'?'sky':b.dataset.arena));
const labels = {kind:'參戰者',control:'操作方式',tank:'坦克車型',team:'隊伍',ai:'AI 難度'};
function seatLabel(i) {
  return ({human:'P',ai:'AI',none:''})[settings.seats[i].kind]+(i+1);
}
function controlBrief() {
  if (!teamSize()) return '<div class="spectator"><h2>電腦觀戰</h2><p>全場俯視，所有坦克由電腦操控。按 Esc 暫停，或返回大廳。</p></div>';
  return settings.seats.map((s,i)=>{
    if(s.kind!=='human')return '';
    const fp=isFP(), tank=fp || settings.kbMove==='tank';
    const instructions={
      kbm:['鍵盤滑鼠',['W S',tank?'前進、後退':'向上、向下移動'],['A D',tank?'向左、向右轉向':'向左、向右移動'],['滑鼠','移動瞄準'],['左鍵 右鍵','機槍、大砲'],['空白鍵','朝車頭方向衝撞']],
      kb2:['鍵盤右半',['↑ ↓',tank?'前進、後退':'向上、向下移動'],['← →',tank?'向左、向右轉向':'向左、向右移動'],['K L','轉動砲塔'],[', . /','機槍、大砲、撞擊']],
      touch:['觸控 · 請橫放',['左手拖曳',fp?'前後移動，左右轉向':'移動坦克'],['右手拖曳',settings.touchAim==='off'?'瞄準目標':'暫時改為手動瞄準，放開後恢復自動'],['右下按鈕','發射機槍、大砲或撞擊']],
      pad:['手把 '+s.control.slice(-1),['左搖桿',fp?'前後移動，左右轉向':'移動坦克'],['右搖桿','瞄準對手'],['RT LT A','機槍、大砲、撞擊']]
    };
    const [name,...lines]=instructions[s.control.startsWith('pad')?'pad':s.control];
    return '<article><h3><b>'+seatLabel(i)+'</b>'+name+'<small>'+TANKS[s.tank].name+'</small></h3><div class="keyline">'+lines.map(([k,v])=>'<div><strong>'+k.split(' ').map(x=>'<kbd>'+x+'</kbd>').join('')+'</strong><span>'+v+'</span></div>').join('')+'</div></article>';
  }).join('');
}
const pages=['','rosterPage','rulesPage','controlsPage'];
const activeSeats=()=>settings.seats.map((s,i)=>s.kind==='none' ? -1 : i).filter(i=>i!==-1);
const firstDriver=()=>settings.seats.findIndex(s=>s.kind==='human');
const garage=[...document.querySelectorAll('.vehicle')];
for (const card of garage) {
  const spec = TANKS[card.dataset.type];
  card.querySelector('.vehicleSpec').innerHTML = [['血量',spec.hp],['車速',spec.maxSpeed],['砲傷',spec.cannon.dmg]].map(([key,value])=>'<span>'+key+' <b>'+value+'</b></span>').join('');
  card.onclick=()=>{
    if (!activeSeats().includes(activeSeat)) return;
    settings.seats[activeSeat].tank=card.dataset.type;
    saveLobby();
  };
}
$('chooseSeat').onchange=e=>{activeSeat=+e.target.value;refreshPrep();};
function refreshRoster() {
  const all=activeSeats();
  if (!all.includes(activeSeat)) activeSeat=firstDriver()>=0 ? firstDriver() : all[0];
  const select=$('chooseSeat');
  select.replaceChildren(...all.map(i=>new Option(seatLabel(i)+' · '+(settings.seats[i].kind==='human'?'玩家':'電腦'),i)));
  select.disabled=!all.length;
  select.value=String(activeSeat);
  const picked=settings.seats[activeSeat];
  for (const card of garage) {
    card.disabled=!picked;
    card.setAttribute('aria-pressed',picked?.tank===card.dataset.type);
  }
  [...$('seats').children].forEach((row,i)=>row.classList.toggle('editing',i===activeSeat));
}
function showField(prefix) {
  const image=$(prefix+'Art');
  const source=document.querySelector('.maps [data-arena="'+settings.arena+'"] img');
  image.hidden=!source;
  if (source && image.src!==source.src) image.src=source.src;
  $(prefix+'Name').textContent=ARENA_NAMES[settings.arena]||'隨機擂台';
  $(prefix+'Tip').textContent=mapTip[settings.arena];
}
function refreshPrep() {
  $('setupError').textContent=stage ? validateSettings(stage===1) : '';
  if (!stage) return;
  const map=ARENA_NAMES[settings.arena]||'隨機擂台';
  const mode=settings.mode==='2v2'?'分隊戰':teamSize()===0?'電腦觀戰':teamSize()===1?'單人混戰':'同機混戰';
  $('stageInfo').textContent=(stage===3 ? [mode,'道具 '+$('optItems').selectedOptions[0].textContent,
    settings.obstacles==='none'?'無障礙物':'障礙物 '+$('optObs').selectedOptions[0].textContent] : [mode,map,cameraLabel()]).join('　·　');
  $('stepNext').querySelector('span').textContent=stage===3?(teamSize()?'開始遊戲':'開始觀戰'):'下一步';
  if (stage===1) refreshRoster();
  if (stage===2) {
    showField('rule');
    document.querySelectorAll('[data-seconds]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.seconds===roundSeconds(settings)));
    document.querySelectorAll('[data-wins]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.wins===winsNeeded(settings)));
  }
  if (stage===3) {
    showField('ready');
    const touchPlayer=settings.seats.some(s=>s.kind==='human' && s.control==='touch');
    $('pilotGuide').innerHTML=controlBrief()+(touchPlayer?'<p class="explain">橫放手機，點「暫停」可查看完整操作指南。</p>':'<p class="explain">按 <b>Esc</b> 暫停，按 <b>H</b> 開啟完整操作指南。</p>');
    const rules=['每局 '+roundSeconds(settings)+' 秒','先拿 '+winsNeeded(settings)+' 勝',cameraLabel()];
    $('readyRules').textContent=rules.join('　·　');
    $('readyRoster').replaceChildren(...activeSeats().map(i=>{
      const s=settings.seats[i], row=document.createElement('div'), tag=document.createElement('b');
      tag.textContent=seatLabel(i);
      tag.style.color=settings.mode==='2v2'?TEAM_COLORS[s.team]:SEAT_COLORS[i];
      row.append(tag, (settings.mode==='2v2'?TEAM_NAMES[s.team]+' ':'')+(TANKS[s.tank]?.name||'隨機車型'));
      return row;
    }));
  }
}
function goStage(next) {
  if (next===1 && !stage) activeSeat=firstDriver()>=0?firstDriver():0;
  stage=next;
  $('menu').classList.toggle('preparing',stage>0);
  document.querySelectorAll('.homeNav,.intro,.deployment').forEach(el=>el.classList.toggle('hidden',stage>0));
  $('trail').classList.toggle('hidden',!stage);
  $('prep').classList.toggle('hidden',!stage);
  $('edBack').textContent=stage===2?'返回擂台規則':'返回選單';
  for (const id of pages.slice(1)) $(id).classList.toggle('hidden',pages[stage]!==id);
  document.querySelectorAll('[data-stage]').forEach(b=>{
    const index=+b.dataset.stage;
    b.disabled=index>=stage;
    if(index===stage)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');
  });
  renderMenu();
  $('menu').scrollTop=0;
  if(stage) $(pages[stage]).querySelector('h1').focus({preventScroll:true});
  else $('btnStart').focus({preventScroll:true});
}
$('stepBack').onclick=()=>goStage(stage-1);
document.querySelectorAll('[data-stage]').forEach(b=>b.onclick=()=>goStage(+b.dataset.stage));
document.querySelectorAll('[data-seconds]').forEach(b=>b.onclick=()=>{settings.roundSeconds=+b.dataset.seconds;saveLobby();});
document.querySelectorAll('[data-wins]').forEach(b=>b.onclick=()=>{settings.winsNeeded=+b.dataset.wins;saveLobby();});
$('stepNext').onclick=()=>{
  const err=validateSettings(stage===1);
  if(err){$('setupError').textContent=err;return;}
  if(stage<3) goStage(stage+1);
  else requestMatch();
};
function requestMatch() {
  pollPads();
  const missing=settings.seats.find(s=>s.kind==='human' && s.control.startsWith('pad') && !pads[Number(s.control[3])-1]);
  if(missing){$('setupError').textContent='尚未偵測到手把 '+missing.control[3]+'。請連接後按任一手把按鍵，或回到「坦克與陣容」更改操作方式。';return;}
  startMatch();
  if ($('menuErr').textContent) { $('setupError').textContent=$('menuErr').textContent; $('menuErr').textContent=''; }
}
window.addEventListener('keydown',e=>{
  if(e.key!=='Escape' || state!=='menu' || document.querySelector('dialog[open]'))return;
  if(!$('guide').classList.contains('hidden'))guide.close();
  else if(!$('fxPanel').classList.contains('hidden'))fxPanel.close();
  else if(!$('editor').classList.contains('hidden'))$('edBack').click();
  else if(stage>0 && !e.repeat && !$('menu').classList.contains('hidden'))goStage(stage-1);
});

const bindOpt = (id, key) => $(id).addEventListener('change', e => {
  if(key === 'arena') {setArena(e.target.value);return;}
  settings[key]=e.target.value;
  if (settings.beforePractice && key in settings.beforePractice) settings.beforePractice[key]=e.target.value;
  if (settings.obstacles==='custom' && (key==='obstacles'||key==='layout')) {matchLayout(); delete settings.beforePractice;}
  saveLobby();
});
bindOpt('optMode', 'mode'); bindOpt('optArena', 'arena'); bindOpt('optObs', 'obstacles'); bindOpt('optLayout', 'layout'); bindOpt('optItems', 'items'); bindOpt('optQuality', 'quality'); bindOpt('optSound', 'sound'); bindOpt('optObsHp', 'obsHp'); bindOpt('optKbMove', 'kbMove'); bindOpt('optTouchAim', 'touchAim'); bindOpt('optView', 'view'); bindOpt('optModel', 'model');
$('optQuality').addEventListener('change', () => { if (view) { view.destroy(); view = null; } });
$('arenaView').addEventListener('click',()=>{
  const live=$('arenaView').getAttribute('aria-pressed')!=='true';
  $('arenaView').setAttribute('aria-pressed',String(live));
  $('arenaViewLabel').textContent=live?'擂台插畫':'實戰視角';
  for(const el of document.querySelectorAll('.maps img')){
    if(!el.dataset.art)el.dataset.art=el.src;
    el.src=live?el.dataset.preview:el.dataset.art;
  }
});
$('btnStart').addEventListener('click',()=>goStage(1));
$('btnHelp').addEventListener('click', () => { hide('menu'); guide.open('menu'); });
$('btnEditor').addEventListener('click', () => { hide('menu'); show('editor'); editor.open(); });

/* ---------- 畫面效果面板 ---------- */
const fxPanel = {
  from:'menu',
  open(from) { this.from = from; this.render(); show('fxPanel'); },
  render() {
    const fx = effectiveFx();
    let html = FX_ITEMS.map(([k, name, desc]) => `<label class="fxrow"><input type="checkbox" data-k="${k}"${fx[k] ? ' checked' : ''}><span>${name}<small>${desc}</small></span></label>`).join('');
    html += `<div class="fxrow" style="display:block">曝光（畫面亮度）：<b id="expVal">${fx.exposure.toFixed(2)}</b><input type="range" id="expRange" min="0.6" max="1.6" step="0.05" value="${fx.exposure}"></div>`;
    for (const [key,label] of [['speedFov','加速時拉寬視野（60° 至 75°）'],['speedShake','行進震動'],['speedBlur','畫面邊緣動態模糊']]) {
      html+=`<label class="fxrow" style="display:block">${label}　<b>${Math.round(fx[key]*100)}%</b><input style="width:100%" type="range" aria-label="${label}" data-motion="${key}" min="0" max="100" step="1" value="${Math.round(fx[key]*100)}"></label>`;
    }
    html += `<div class="sub" style="margin-top:8px">目前畫質：${{ low:'低', medium:'中', high:'高' }[detectQuality()]}。${ADDONS ? '' : '後製模組還在載入或無法載入，凹凸、溢光等部分效果暫時不會出現。'}</div>`;
    $('fxList').innerHTML = html;
    $('fxList').querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', () => this.set(cb.dataset.k, cb.checked)));
    for(const range of $('fxList').querySelectorAll('[data-motion]')){
      range.addEventListener('input',()=>{
        const key=range.dataset.motion,v=Number(range.value)/100;
        range.previousElementSibling.textContent=range.value+'%';
        settings.fx={...settings.fx,[key]:v};store.set('settings',settings);
        if(view){const cfg=effectiveFx();if((cfg.grade||cfg.speedBlur>0)!==!!view.gradePass)view.applyFx();else view.motionSettings(cfg);}
      });
    }
    $('expRange').addEventListener('input', e => { const v = +e.target.value; $('expVal').textContent = v.toFixed(2); this.set('exposure', v, true); });
  },
  set(k, v, light) {
    settings.fx = Object.assign({}, settings.fx || {}, { [k]:v }); store.set('settings', settings);
    if(view){if(light)view.renderer.toneMappingExposure=v;else if(k==='fps')$('fps').classList.toggle('hidden',!v);else view.applyFx();}
    else $('fps').classList.toggle('hidden', !effectiveFx().fps);
  },
  close() { hide('fxPanel'); if (this.from === 'pause') show('pause'); else {show('menu');showOptions();} },
};
$('btnFx').addEventListener('click', () => { setup.close(); hide('menu'); fxPanel.open('menu'); });
$('btnPauseFx').addEventListener('click', () => { hide('pause'); fxPanel.open('pause'); });
$('fxClose').addEventListener('click', () => fxPanel.close());
$('fxReset').addEventListener('click', () => { settings.fx = {}; store.set('settings', settings); if (view) view.applyFx(); fxPanel.render(); });

/* ---------- 操作說明與新手說明 ---------- */
const MOUSE_SVG = `<svg width="58" height="78" viewBox="0 0 58 78" aria-label="滑鼠"><rect x="3" y="3" width="52" height="72" rx="24" fill="#e9e4d6" stroke="#8f8a7c" stroke-width="3"/><path d="M29 3v28M3 31h52" stroke="#8f8a7c" stroke-width="3"/><path d="M5 31V27A24 24 0 0 1 27 4v27z" fill="#d9a441"/><path d="M53 31V27A24 24 0 0 0 31 4v27z" fill="#ef6b5b"/></svg>`;
function moveCaption(keysName) {
  return isFP() || settings.kbMove === 'tank'
    ? `${keysName}：上前進、下後退，左右轉車身`
    : `${keysName}：按哪個方向，坦克就往那邊走（會自己轉向，按反方向會直接倒車）`;
}
function guideCtrlHTML() {
  return `<div class="gcards">
  <div class="gcard"><h3>玩家一：鍵盤＋滑鼠</h3><div class="gl">
    <div class="keys"><span></span><kbd>W</kbd><span></span><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></div>${MOUSE_SVG}
    <div class="cap"><b>移動</b> ${moveCaption('W A S D')}<br><b>瞄準</b> 移動滑鼠，砲塔會轉向游標<br><span style="color:#d9a441">■</span> <b>左鍵</b> 機槍（按住連射）<br><span style="color:#ef6b5b">■</span> <b>右鍵</b> 大砲<br><kbd class="wide">空白鍵</kbd> <b>撞擊衝刺</b></div></div></div>
  <div class="gcard"><h3>玩家二：鍵盤右半</h3><div class="gl">
    <div class="keys"><span></span><kbd>↑</kbd><span></span><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd></div>
    <div class="cap"><b>移動</b> ${moveCaption('方向鍵')}<br><b>轉砲塔</b> <kbd>4</kbd> <kbd>6</kbd>（數字鍵盤）或 <kbd>K</kbd> <kbd>L</kbd><br><b>機槍</b> <kbd>1</kbd> 或 <kbd>,</kbd>　<b>大砲</b> <kbd>2</kbd> 或 <kbd>.</kbd><br><b>撞擊</b> <kbd>3</kbd> 或 <kbd>/</kbd>（數字是數字鍵盤）</div></div></div>
  <div class="gcard"><h3>遊戲手把</h3><div class="cap"><b>左搖桿</b> 移動（第一人稱時左右轉向）<br><b>右搖桿</b> 瞄準<br><b>右板機 RT</b> 機槍　<b>左板機 LT</b> 大砲<br><b>A 鍵</b> 撞擊　<b>Start</b> 暫停</div></div>
  <div class="gcard"><h3>手機（請橫放）</h3><div class="cap"><b>左半邊</b> 按住拖曳＝虛擬搖桿移動<br><b>瞄準</b> 預設自動瞄準敵人（腳下會出現紅色框），按「換目標」切換下一台；右半邊拖曳可以改成手動瞄準，放開 1.5 秒後恢復自動<br><b>右下按鈕</b> 機槍、大砲、撞擊<br>左上「暫停」按鈕</div></div>
  </div><div class="cap" style="margin-top:8px"><b>視角</b>：只有一位真人玩家時可選第一人稱，右上角圓形小地圖是俯視全場（白框三角形是你，扇形是你看的方向）；第一人稱時一律用坦克式開法：W 前進、S 後退、A/D 轉向，鏡頭跟著車身，滑鼠游標在畫面上指哪裡，砲口就轉向哪裡。兩位以上真人玩家同機時自動改成俯視全場。<br><b>推擠不用按鍵</b>，貼著對手往前開就會推。遊戲中按 <kbd>Esc</kbd> 暫停，按 <kbd>H</kbd> 看這張說明。</div>`;
}
function guideTipsHTML() {
  const n = settings.obsHp === '0' || settings.obsHp === 0 ? '' : `被打 ${settings.obsHp} 次會碎，上方的小方塊顯示還剩幾次`;
  return `<ol class="tips">
  <li><b>目標</b>　把對手打到血量歸零，或推出擂台。先拿 ${winsNeeded(settings)} 勝。每局 ${roundSeconds(settings)} 秒，時間到比較剩餘總血量，最高分並列則進入 ${SD_TIME} 秒驟死。</li>
  <li><b>機槍</b>傷害低、可以一直打，但會過熱（看面板的黃色熱度條，變紅就要等冷卻）。<b>大砲</b>傷害高、能把人轟飛，打完要冷卻（面板「大砲」變灰＝冷卻中）。</li>
  <li>打對手的<b>側面和背面</b>傷害比較高，正面裝甲最厚。</li>
  <li><b>撞擊</b>會往車頭方向衝一段，撞到人會造成傷害並把人撞飛，最適合把人撞出場。重型最會推，輕型衝得最遠。</li>
  <li><b>小心邊緣</b>　高空平台 30 秒後外圈開始崩落，紅色閃爍的地板就快掉了。八角籠要先把鐵絲網打壞才能把人推出去。</li>
  <li><b>裂地擂台</b>　完整地磚不怕車重。用大砲、撞擊或地雷打出裂痕，再逼對手停在上面。黃框代表輕裂，橘框代表重裂，紅框出現後 1 秒崩塌。小地圖的叉號是坑洞。</li>
  <li><b>留意車重</b>　輕型不會加深輕裂。平衡型壓 ${TILE_SECONDS.medium[1]} 秒會變成重裂，重型只需 ${TILE_SECONDS.heavy[1]} 秒。重裂後，輕型再壓 ${TILE_SECONDS.light[2]} 秒、平衡型 ${TILE_SECONDS.medium[2]} 秒、重型 ${TILE_SECONDS.heavy[2]} 秒就會開始紅色倒數。離開後累積的進度會保留，同格多車壓得更快。</li>
  <li><b>空投箱</b>：地上出現黃色光圈就是快掉箱子了，開上去就拿到。一次只能有一種效果：修理包、護盾、氮氣、重錨、散彈砲、震盪彈、地雷。</li>
  <li><b>障礙物</b>能擋子彈，${n || '這場設定成打不壞'}。機槍打不動，大砲、撞擊、地雷才算數。</li>
  <li>新手建議：先用<b>平衡型</b>、對手 AI 選<b>簡單</b>，熟了再換。</li></ol>`;
}
const guide = {
  tab:'ctrl', from:'menu',
  open(from) {
    this.from = from;
    show('guide'); $('guide').querySelector('.card').scrollTop = 0; this.render(); },
  render() { document.querySelectorAll('#guide .tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab)); $('guideBody').innerHTML = this.tab === 'ctrl' ? guideCtrlHTML() : guideTipsHTML(); },
  close() { hide('guide'); if (this.from === 'pause') show('pause'); else if (state === 'menu') show('menu'); },
};
document.querySelectorAll('#guide .tabs button').forEach(b => b.addEventListener('click', () => { guide.tab = b.dataset.tab; guide.render(); }));
$('guideClose').addEventListener('click', () => guide.close());
$('btnPauseHelp').addEventListener('click', () => { hide('pause'); guide.open('pause'); });
function seatHint(s, i) {
  const who = 'P' + (i + 1);
  const mv = settings.kbMove === 'tank' ? '（上下前後、左右轉）' : '（按哪往哪走）';
  const fp = isFP();
  if (s.control === 'kbm') return fp ? `<b>${who}</b> W 前進・S 後退・A/D 轉向・滑鼠游標指哪砲口打哪・左鍵機槍・右鍵大砲・空白鍵撞擊` : `<b>${who}</b> WASD 移動${mv}・滑鼠瞄準・左鍵機槍・右鍵大砲・空白鍵撞擊`;
  if (s.control === 'kb2') return `<b>${who}</b> 方向鍵移動・4/6 或 K/L 轉砲塔・1 或 , 機槍・2 或 . 大砲・3 或 / 撞擊`;
  if (s.control === 'touch') return `<b>${who}</b> 左手搖桿移動・${settings.touchAim === 'off' ? '右手拖曳瞄準' : '自動瞄準紅框目標・換目標鍵切換（右手拖曳可手動）'}・按鈕開火與撞擊`;
  return `<b>${who}</b> 左搖桿移動・右搖桿瞄準・RT 機槍・LT 大砲・A 撞擊`;
}
let hintT = 0;
function showHints() {
  const html = settings.seats.map((s, i) => s.kind === 'human' ? '<div>' + seatHint(s, i) + '</div>' : '').join('') + '<div>按 <b>H</b> 看操作圖・<b>Esc</b> 暫停</div>';
  $('hint').innerHTML = html; $('hint').style.opacity = 1; hintT = 9;
}

/* ---------- 障礙物編輯器 ---------- */
const editor = {
  blocks:[], arena:'sky', drag:null, press:null,
  open() { this.arena = settings.arena === 'random' ? 'sky' : settings.arena; $('edArena').value = this.arena; this.cv = $('edCanvas'); this.g = this.cv.getContext('2d'); this.list(); this.draw(); },
  toCanvas(x, z) { const W = this.cv.width; return [W / 2 + x / 25 * W / 2, W / 2 + z / 25 * W / 2]; },
  toWorld(px, py) { const r = this.cv.getBoundingClientRect(); const W = this.cv.width; const cx = (px - r.left) / r.width * W, cy = (py - r.top) / r.height * W; return { x:(cx - W / 2) / (W / 2) * 25, z:(cy - W / 2) / (W / 2) * 25 }; },
  at(p) { for (let i = this.blocks.length - 1; i >= 0; i--) { const b = this.blocks[i]; if (Math.abs(b.x - p.x) < 1.4 && Math.abs(b.z - p.z) < 1.4) return i; } return -1; },
  valid(p) { const A = makeArena(this.arena); return A.isGround(p.x, p.z) && hyp(p.x, p.z) < 19; },
  draw() {
    const g = this.g, W = this.cv.width; g.clearRect(0, 0, W, W); const A = makeArena(this.arena); const sc = W / 50;
    g.fillStyle = '#3a3f45'; g.strokeStyle = '#d9a441'; g.lineWidth = 2;
    if (A.type === 'sky') { g.beginPath(); g.arc(W / 2, W / 2, A.R * sc, 0, TAU); g.fill(); g.stroke(); g.setLineDash([4, 4]); g.beginPath(); g.arc(W / 2, W / 2, A.ringW * A.minRing * sc, 0, TAU); g.stroke(); g.setLineDash([]); }
    else if (A.type === 'cage') { g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; const [x, y] = this.toCanvas(Math.cos(a) * A.R, Math.sin(a) * A.R); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.fill(); g.stroke(); }
    else { for (const t of A.tiles) { g.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; const [x, y] = this.toCanvas(t.x + Math.cos(a) * A.s * 0.95, t.z + Math.sin(a) * A.s * 0.95); k ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.fill(); g.strokeStyle = '#555c63'; g.stroke(); } }
    spawnPoints('ffa').forEach((s, i) => { const [x, y] = this.toCanvas(s.x, s.z); g.fillStyle = SEAT_COLORS[i]; g.beginPath(); g.arc(x, y, 9, 0, TAU); g.fill(); });
    for (const b of this.blocks) { const [x, y] = this.toCanvas(b.x - 1.1, b.z - 1.1); g.fillStyle = '#b5b2aa'; g.fillRect(x, y, 2.2 * sc, 2.2 * sc); g.strokeStyle = '#555'; g.strokeRect(x, y, 2.2 * sc, 2.2 * sc); }
    $('edErr').textContent = this.blocks.length + ' / 10 個';
  },
  list() {
    const lays = store.get('layouts', []); const el = $('edList');
    el.innerHTML = lays.length ? '' : '<div class="sub">還沒有儲存的配置。</div>';
    lays.forEach((l, idx) => {
      const row = document.createElement('div'); row.className = 'lay';
      row.innerHTML = `<span>${l.name.replace(/[<>&]/g, '')}（${ARENA_NAMES[l.arena]}，${l.blocks.length} 個）</span><span><button data-a="load">載入</button> <button data-a="del">刪除</button></span>`;
      row.querySelector('[data-a=load]').onclick = () => { this.blocks = l.blocks.map(b => ({ ...b })); this.arena = l.arena; $('edArena').value = l.arena; $('edName').value = l.name; this.draw(); };
      row.querySelector('[data-a=del]').onclick = () => { lays.splice(idx, 1); store.set('layouts', lays);
        if(settings.layout===l.name){settings.layout=''; if(settings.obstacles==='custom')settings.obstacles='random'; saveLobby();}
        this.list(); };
      el.appendChild(row);
    });
  },
};
(() => {
  const cv = $('edCanvas');
  cv.addEventListener('contextmenu', e => { e.preventDefault(); const p = editor.toWorld(e.clientX, e.clientY); const i = editor.at(p); if (i >= 0) { editor.blocks.splice(i, 1); editor.draw(); } });
  cv.addEventListener('pointerdown', e => {
    if (e.button === 2) return; cv.setPointerCapture(e.pointerId);
    const p = editor.toWorld(e.clientX, e.clientY); const i = editor.at(p);
    if (i >= 0) { editor.drag = i; editor.press = { x:e.clientX, y:e.clientY, moved:false, timer:setTimeout(() => { if (editor.press && !editor.press.moved) { editor.blocks.splice(i, 1); editor.drag = null; editor.press = null; editor.draw(); } }, 600) }; }
    else if (editor.blocks.length < 10 && editor.valid(p)) { editor.blocks.push({ x:+p.x.toFixed(1), z:+p.z.toFixed(1) }); editor.draw(); }
    else if (editor.blocks.length >= 10) $('edErr').textContent = '最多 10 個障礙物。';
  });
  cv.addEventListener('pointermove', e => {
    if (editor.drag == null) return;
    if (editor.press && hyp(e.clientX - editor.press.x, e.clientY - editor.press.y) > 6) editor.press.moved = true;
    if (editor.press && !editor.press.moved) return;
    const p = editor.toWorld(e.clientX, e.clientY); if (editor.valid(p)) { editor.blocks[editor.drag].x = +p.x.toFixed(1); editor.blocks[editor.drag].z = +p.z.toFixed(1); editor.draw(); }
  });
  const end = () => { if (editor.press) clearTimeout(editor.press.timer); editor.press = null; editor.drag = null; };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  $('edArena').addEventListener('change', e => { editor.arena = e.target.value; editor.blocks = editor.blocks.filter(b => editor.valid(b)); editor.draw(); });
  $('edClear').addEventListener('click', () => { editor.blocks = []; editor.draw(); });
  $('edSave').addEventListener('click', () => {
    const name = $('edName').value.trim(); if (!name) { $('edErr').textContent = '請先輸入配置名稱。'; return; }
    if (!editor.blocks.length) { $('edErr').textContent = '至少放 1 個障礙物。'; return; }
    const lays = store.get('layouts', []); const i = lays.findIndex(l => l.name === name);
    const item = { name, arena:editor.arena, blocks:editor.blocks.map(b => ({ ...b })) };
    if (i >= 0) lays[i] = item; else lays.push(item);
    store.set('layouts', lays);
    delete settings.beforePractice;
    Object.assign(settings,{layout:name,arena:editor.arena,obstacles:'custom'});
    saveLobby(); editor.list(); $('edErr').textContent = '已儲存並套用「' + name + '」。';
  });
  $('edBack').addEventListener('click', () => { hide('editor'); show('menu'); renderMenu(); });
})();

renderMenu();
}

})();
