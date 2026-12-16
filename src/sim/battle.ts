// การจำลองการต่อสู้ (เครื่อง 1 เป็นเจ้าของ)
// ห้าม import three/DOM และห้ามใช้ Math.random หรือเวลาจริง: seed เดียวกันต้องได้ผลเหมือนเดิมเสมอ

import { SIM, UNITS } from '../config';
import type { UnitKind, UnitStats } from '../config';

/** 0 = เรา (ฟ้า), 1 = ศัตรู (แดง) */
export type Team = 0 | 1;
export type Outcome = 'blue' | 'red' | 'draw';

export interface SpawnSpec {
  kind: UnitKind;
  team: Team;
  x: number;
  z: number;
}

export interface SimUnit {
  id: number;
  kind: UnitKind;
  team: Team;
  stats: UnitStats;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** เรเดียนรอบแกน y, 0 = หันไป +z */
  facing: number;
  moving: boolean;
  airborne: boolean;
  /** วินาทีตั้งแต่โจมตี/โดนตีครั้งล่าสุด */
  sinceAttack: number;
  sinceHit: number;
  hitDirX: number;
  hitDirZ: number;
  everHit: boolean;

  // ---- ใช้ภายใน sim ----
  cooldown: number;
  retarget: number;
  stun: number;
  /** id ของเป้า, 0 = ไม่มี */
  targetId: number;
  deathTime: number;
  wanderX: number;
  wanderZ: number;
  wandering: boolean;
}

export interface Projectile {
  id: number;
  kind: 'bullet' | 'bomb';
  team: Team;
  x: number;
  y: number;
  z: number;
  /** จุดที่กำลังมุ่งไป */
  tx: number;
  ty: number;
  tz: number;
  /** id ของเป้า, 0 = ไม่ตามใคร */
  targetId: number;
  damage: number;
  knockback: number;
  done: boolean;
}

export type HitCause = 'punch' | 'bullet' | 'smash' | 'bomb' | 'block';

export type SimEvent =
  | { type: 'attack'; id: number }
  | { type: 'hit'; id: number; x: number; y: number; z: number; cause: HitCause }
  | { type: 'explode'; x: number; z: number; r: number }
  | { type: 'smash'; x: number; z: number; r: number }
  | { type: 'die'; id: number };

/** mulberry32: สุ่มแบบกำหนด seed ได้ คืนค่า [0, 1) */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOUNCE = 0.3;
const WANDER_SPEED = 0.6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function canTarget(u: SimUnit, enemy: SimUnit): boolean {
  return !enemy.stats.flying || u.stats.canHitAir;
}

/** ระยะแนวราบระหว่างจุดกลางที่เริ่มตีเป้าได้ */
function reachTo(u: SimUnit, target: SimUnit): number {
  return u.stats.flying ? u.stats.range : u.stats.range + target.stats.radius;
}

export class Battle {
  units: SimUnit[] = [];
  projectiles: Projectile[] = [];
  time = 0;
  outcome: Outcome | null = null;

  private readonly rng: () => number;
  private readonly byId = new Map<number, SimUnit>();
  private readonly startHp: [number, number] = [0, 0];
  private events: SimEvent[] = [];
  private nextId = 1;

  constructor(spawns: SpawnSpec[], seed: number) {
    this.rng = makeRng(seed);
    for (const s of spawns) {
      const stats = UNITS[s.kind];
      const unit: SimUnit = {
        id: this.nextId++,
        kind: s.kind,
        team: s.team,
        stats,
        x: s.x,
        y: stats.flying ? SIM.droneHeight : 0,
        z: s.z,
        vx: 0,
        vy: 0,
        vz: 0,
        hp: stats.hp,
        maxHp: stats.hp,
        alive: true,
        facing: s.team === 0 ? Math.PI : 0,
        moving: false,
        airborne: false,
        sinceAttack: 99,
        sinceHit: 99,
        hitDirX: 0,
        hitDirZ: 0,
        everHit: false,
        // ให้จังหวะโจมตีของแต่ละตัวไม่ตรงกัน
        cooldown: this.rng() * stats.interval * 0.6,
        retarget: 0,
        stun: 0,
        targetId: 0,
        deathTime: -1,
        wanderX: 0,
        wanderZ: 0,
        wandering: false,
      };
      this.units.push(unit);
      this.byId.set(unit.id, unit);
      this.startHp[s.team] += stats.hp;
    }
  }

  /** เดิน 1 ก้าว (SIM.dt วินาที) */
  step(): void {
    if (this.outcome) return;
    this.time += SIM.dt;
    for (const u of this.units) this.updateUnit(u);
    this.separate();
    for (const p of this.projectiles) {
      if (p.kind === 'bullet') this.updateBullet(p);
      else this.updateBomb(p);
    }
    this.projectiles = this.projectiles.filter((p) => !p.done);
    this.checkOutcome();
  }

  /** ดึงเหตุการณ์ที่เกิดตั้งแต่เรียกครั้งก่อน */
  takeEvents(): SimEvent[] {
    const taken = this.events;
    this.events = [];
    return taken;
  }

  getUnit(id: number): SimUnit | undefined {
    return this.byId.get(id);
  }

  aliveCount(team: Team): number {
    let n = 0;
    for (const u of this.units) if (u.alive && u.team === team) n++;
    return n;
  }

  /** เลือดรวมที่เหลือ / เลือดรวมตอนเริ่ม */
  hpRatio(team: Team): number {
    if (this.startHp[team] === 0) return 0;
    let hp = 0;
    for (const u of this.units) if (u.team === team) hp += u.hp;
    return hp / this.startHp[team];
  }

  runToEnd(): Outcome {
    while (!this.outcome) {
      this.step();
      this.events.length = 0;
    }
    return this.outcome;
  }

  // ---------- หุ่นหนึ่งตัว ----------

  private updateUnit(u: SimUnit): void {
    const dt = SIM.dt;
    u.sinceAttack += dt;
    u.sinceHit += dt;
    this.physics(u);
    // ตัวที่เพิ่งตายในก้าวนี้ยังได้ลงมืออีกครั้ง ลำดับในอาเรย์จึงไม่เข้าข้างฝั่งใด
    if (!u.alive && u.deathTime !== this.time) return;

    u.cooldown -= dt;
    u.retarget -= dt;
    u.moving = false;
    if (u.alive && u.stun > 0) {
      u.stun -= dt;
      return;
    }

    let target = this.byId.get(u.targetId);
    if ((target && !target.alive) || u.retarget <= 0) {
      target = this.findTarget(u);
      u.targetId = target ? target.id : 0;
      u.retarget = SIM.retargetInterval;
    }
    if (!target) {
      if (u.alive) this.wander(u);
      return;
    }
    u.wandering = false;

    const dx = target.x - u.x;
    const dz = target.z - u.z;
    const dist = Math.hypot(dx, dz);
    const reach = reachTo(u, target);
    if (dist > 1e-6) u.facing = Math.atan2(dx, dz);
    if (dist <= reach) {
      if (u.cooldown <= 0) {
        this.attack(u, target, dist);
        u.cooldown = u.stats.interval;
      }
    } else if (u.alive) {
      const move = Math.min(u.stats.speed * dt, dist - reach * 0.9);
      u.x += (dx / dist) * move;
      u.z += (dz / dist) * move;
      u.moving = true;
    }
  }

  /** ศัตรูที่ยังมีชีวิตและตีได้ ที่ใกล้ที่สุดในแนวราบ */
  private findTarget(u: SimUnit): SimUnit | undefined {
    let best: SimUnit | undefined;
    let bestD = Infinity;
    for (const e of this.units) {
      if (!e.alive || e.team === u.team || !canTarget(u, e)) continue;
      const d = (e.x - u.x) ** 2 + (e.z - u.z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  /** ไม่มีเป้าที่ตีได้: เดินไปจุดสุ่มเรื่อยๆ */
  private wander(u: SimUnit): void {
    if (!u.wandering || Math.hypot(u.wanderX - u.x, u.wanderZ - u.z) < 0.8) {
      u.wanderX = (this.rng() * 2 - 1) * (SIM.arenaHalfWidth - 2);
      u.wanderZ = (this.rng() * 2 - 1) * (SIM.arenaHalfLength - 2);
      u.wandering = true;
    }
    const dx = u.wanderX - u.x;
    const dz = u.wanderZ - u.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return;
    const move = Math.min(u.stats.speed * WANDER_SPEED * SIM.dt, dist);
    u.x += (dx / dist) * move;
    u.z += (dz / dist) * move;
    u.facing = Math.atan2(dx, dz);
    u.moving = true;
  }

  private physics(u: SimUnit): void {
    const dt = SIM.dt;
    if (u.stats.flying) {
      if (!u.alive && u.y > 0) {
        u.airborne = true;
        u.vy -= SIM.gravity * dt;
        u.y += u.vy * dt;
        if (u.y <= 0) {
          u.y = 0;
          u.vy = 0;
          u.airborne = false;
        }
      }
    } else if (!u.airborne && Math.abs(u.vx) < 0.01 && Math.abs(u.vz) < 0.01) {
      u.vx = 0;
      u.vz = 0;
    } else {
      u.x += u.vx * dt;
      u.z += u.vz * dt;
      if (u.airborne) {
        u.y += u.vy * dt;
        u.vy -= SIM.gravity * dt;
        if (u.y <= 0) {
          u.y = 0;
          if (u.vy < -4) {
            u.vy = -u.vy * BOUNCE;
          } else {
            u.vy = 0;
            u.airborne = false;
            if (u.alive) u.stun = Math.max(u.stun, SIM.getUpTime);
          }
        }
      } else {
        const keep = Math.max(0, 1 - SIM.knockFriction * dt);
        u.vx *= keep;
        u.vz *= keep;
      }
    }
    this.keepInArena(u);
  }

  private keepInArena(u: SimUnit): void {
    const maxX = SIM.arenaHalfWidth - u.stats.radius;
    const maxZ = SIM.arenaHalfLength - u.stats.radius;
    if (Math.abs(u.x) > maxX) {
      u.x = clamp(u.x, -maxX, maxX);
      u.vx *= -BOUNCE;
    }
    if (Math.abs(u.z) > maxZ) {
      u.z = clamp(u.z, -maxZ, maxZ);
      u.vz *= -BOUNCE;
    }
  }

  // ---------- การโจมตี ----------

  private attack(u: SimUnit, target: SimUnit, dist: number): void {
    const s = u.stats;
    u.sinceAttack = 0;
    this.events.push({ type: 'attack', id: u.id });
    switch (u.kind) {
      case 'puncher':
      case 'shield':
        this.damage(target, s.damage, u.x, u.z, s.knockback, 'punch');
        break;
      case 'gunner':
        this.projectiles.push({
          id: this.nextId++,
          kind: 'bullet',
          team: u.team,
          x: u.x + Math.sin(u.facing) * 0.5,
          y: 1.1,
          z: u.z + Math.cos(u.facing) * 0.5,
          tx: target.x,
          ty: target.stats.flying ? target.y : target.y + 0.8,
          tz: target.z,
          targetId: target.id,
          damage: s.damage,
          knockback: s.knockback,
          done: false,
        });
        break;
      case 'drone':
        this.projectiles.push({
          id: this.nextId++,
          kind: 'bomb',
          team: u.team,
          x: u.x,
          y: u.y - 0.5,
          z: u.z,
          tx: u.x,
          ty: 0,
          tz: u.z,
          targetId: 0,
          damage: s.damage,
          knockback: s.knockback,
          done: false,
        });
        break;
      case 'giant': {
        const ahead = Math.min(dist, s.radius + 0.9);
        const x = u.x + Math.sin(u.facing) * ahead;
        const z = u.z + Math.cos(u.facing) * ahead;
        this.events.push({ type: 'smash', x, z, r: s.splash });
        this.splash(u.team, x, z, s.splash, s.damage, u.x, u.z, s.knockback, 'smash');
        break;
      }
    }
  }

  /** ดาเมจวงกว้างใส่ศัตรูบนพื้นทุกตัวในวง กระเด็นออกจาก (fromX, fromZ) */
  private splash(
    team: Team, x: number, z: number, r: number, amount: number,
    fromX: number, fromZ: number, kb: number, cause: HitCause,
  ): void {
    for (const e of this.units) {
      if (!e.alive || e.team === team || e.stats.flying) continue;
      if (Math.hypot(e.x - x, e.z - z) <= r + e.stats.radius) {
        this.damage(e, amount, fromX, fromZ, kb, cause);
      }
    }
  }

  private damage(t: SimUnit, amount: number, fromX: number, fromZ: number, kb: number, cause: HitCause): void {
    if (!t.alive) return;
    t.hp -= amount;
    t.sinceHit = 0;
    t.everHit = true;

    let dx = t.x - fromX;
    let dz = t.z - fromZ;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len;
      dz /= len;
    } else {
      const a = this.rng() * Math.PI * 2;
      dx = Math.sin(a);
      dz = Math.cos(a);
    }
    t.hitDirX = dx;
    t.hitDirZ = dz;
    this.events.push({ type: 'hit', id: t.id, x: t.x, y: t.y + 0.8, z: t.z, cause });

    if (t.hp <= 0) {
      t.hp = 0;
      t.alive = false;
      t.moving = false;
      t.deathTime = this.time;
      this.events.push({ type: 'die', id: t.id });
    }
    if (t.stats.flying) return;

    const k = kb * (1 - t.stats.knockResist) + (t.alive ? 0 : 2.5);
    t.vx += dx * k;
    t.vz += dz * k;
    if (k > 1.5) {
      t.airborne = true;
      t.vy = Math.max(t.vy, k * 0.7);
      t.stun = Math.max(t.stun, 0.12 + k * 0.05);
    }
  }

  // ---------- กระสุนและระเบิด ----------

  private updateBullet(p: Projectile): void {
    const target = this.byId.get(p.targetId);
    if (target?.alive) {
      p.tx = target.x;
      p.ty = target.stats.flying ? target.y : target.y + 0.8;
      p.tz = target.z;
    }

    const blocker = this.findBlocker(p);
    if (blocker) {
      this.damage(blocker, p.damage, p.x, p.z, p.knockback, 'block');
      p.done = true;
      return;
    }

    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const dz = p.tz - p.z;
    const dist = Math.hypot(dx, dy, dz);
    const move = SIM.bulletSpeed * SIM.dt;
    if (dist <= move + 0.05) {
      if (target) this.damage(target, p.damage, p.x, p.z, p.knockback, 'bullet');
      p.done = true;
      return;
    }
    p.x += (dx / dist) * move;
    p.y += (dy / dist) * move;
    p.z += (dz / dist) * move;
  }

  /** โล่ฝั่งตรงข้ามที่ขวางทางกระสุนอยู่ (ไม่นับตัวที่เป็นเป้าเอง) */
  private findBlocker(p: Projectile): SimUnit | undefined {
    if (p.y >= 2.6) return undefined;
    for (const s of this.units) {
      if (s.kind !== 'shield' || !s.alive || s.team === p.team || s.id === p.targetId) continue;
      if (Math.hypot(s.x - p.x, s.z - p.z) <= SIM.shieldBlockRadius) return s;
    }
    return undefined;
  }

  private updateBomb(p: Projectile): void {
    p.y -= SIM.bombFallSpeed * SIM.dt;
    if (p.y > 0.2) return;
    const r = UNITS.drone.splash;
    this.events.push({ type: 'explode', x: p.x, z: p.z, r });
    this.splash(p.team, p.x, p.z, r, p.damage, p.x, p.z, p.knockback, 'bomb');
    p.done = true;
  }

  // ---------- หลังทุกตัวขยับ ----------

  /** ผลักหุ่นที่ซ้อนกันออก ตัวใหญ่ขยับน้อยกว่า */
  private separate(): void {
    const strength = Math.min(1, SIM.pushStrength * SIM.dt);
    for (let i = 0; i < this.units.length; i++) {
      const a = this.units[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.units.length; j++) {
        const b = this.units[j];
        if (!b.alive || a.stats.flying !== b.stats.flying) continue;
        const min = a.stats.radius + b.stats.radius;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        const dist = Math.sqrt(d2);
        if (dist > 1e-6) {
          dx /= dist;
          dz /= dist;
        } else {
          dx = a.id < b.id ? 1 : -1;
          dz = 0;
        }
        const push = (min - dist) * strength;
        const wa = a.stats.radius ** 2;
        const wb = b.stats.radius ** 2;
        const shareA = wb / (wa + wb);
        a.x -= dx * push * shareA;
        a.z -= dz * push * shareA;
        b.x += dx * push * (1 - shareA);
        b.z += dz * push * (1 - shareA);
        this.keepInArena(a);
        this.keepInArena(b);
      }
    }
  }

  private checkOutcome(): void {
    const blue = this.aliveCount(0);
    const red = this.aliveCount(1);
    if (blue === 0 && red === 0) this.outcome = 'draw';
    else if (red === 0) this.outcome = 'blue';
    else if (blue === 0) this.outcome = 'red';
    else if (this.time >= SIM.timeLimit - 1e-9) {
      const diff = this.hpRatio(0) - this.hpRatio(1);
      this.outcome = Math.abs(diff) < 1e-9 ? 'draw' : diff > 0 ? 'blue' : 'red';
    }
  }
}
