import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UnitKind } from '../../src/config';
import { Battle } from '../../src/sim/battle';
import type { SimEvent, SimUnit, SpawnSpec, Team } from '../../src/sim/battle';

const at = (kind: UnitKind, team: Team, x: number, z: number): SpawnSpec => ({ kind, team, x, z });

/** ทำให้ยืนเฉยๆ ตลอดการทดสอบ */
function freeze(...units: SimUnit[]): void {
  for (const u of units) u.stun = 999;
}

/** เดินทีละก้าวแล้วรวมเหตุการณ์ทั้งหมด */
function run(b: Battle, steps: number): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < steps; i++) {
    b.step();
    events.push(...b.takeEvents());
  }
  return events;
}

const MIXED: SpawnSpec[] = [
  at('giant', 0, 0, 4), at('shield', 0, 2, 4), at('gunner', 0, -2, 10), at('drone', 0, 3, 9),
  at('giant', 1, 0, -6), at('gunner', 1, -4, -11), at('gunner', 1, 4, -11), at('drone', 1, -2, -13),
];

// ---------- แพ้ชนะและหมดเวลา ----------

test('โดรน 1 vs โดรน 1 ตีกันไม่ได้ จึงเสมอตอนหมดเวลา', () => {
  const b = new Battle([at('drone', 0, 0, 8), at('drone', 1, 0, -8)], 1);
  assert.equal(b.runToEnd(), 'draw');
  assert.ok(Math.abs(b.time - 45) < 0.05, `จบที่ ${b.time}`);
});

test('โดรน 2 vs โดรน 1 เสมอ เพราะเทียบสัดส่วนเลือด ไม่ใช่จำนวน', () => {
  const b = new Battle([at('drone', 0, -2, 8), at('drone', 0, 2, 8), at('drone', 1, 0, -8)], 1);
  assert.equal(b.runToEnd(), 'draw');
});

test('หมดเวลาแล้วฝั่งที่เหลือสัดส่วนเลือดมากกว่าชนะ', () => {
  const b = new Battle([at('drone', 0, 0, 8), at('drone', 1, 0, -8)], 1);
  b.units[0].hp = 50;
  assert.equal(b.runToEnd(), 'red');
});

test('มือปืนยิงโดรนตก', () => {
  const b = new Battle([at('puncher', 0, 0, 5), at('gunner', 0, 2, 8), at('drone', 1, 0, -8)], 1);
  assert.equal(b.runToEnd(), 'blue');
});

for (const first of [0, 1] as Team[]) {
  test(`ต่อยกันตายในก้าวเดียวกัน = เสมอ (ทีม ${first} อยู่ก่อนในอาเรย์)`, () => {
    const second = (1 - first) as Team;
    const b = new Battle([at('puncher', first, 0, 0.5), at('puncher', second, 0, -0.5)], 1);
    for (const u of b.units) {
      u.hp = 1;
      u.cooldown = 0;
    }
    b.step();
    assert.equal(b.outcome, 'draw');
  });
}

test('ไม่มีศัตรูในสนาม ชนะทันที', () => {
  const b = new Battle([at('puncher', 0, 0, 5)], 1);
  b.step();
  assert.equal(b.outcome, 'blue');
});

test('จบแล้วเรียก step ต่อก็ไม่เดินเวลา', () => {
  const b = new Battle([at('puncher', 0, 0, 5)], 1);
  b.step();
  const t = b.time;
  assert.ok(t > 0);
  b.step();
  assert.equal(b.time, t);
});

// ---------- ผลซ้ำได้ ----------

test('seed เดียวกันได้ผลเท่ากันทุกตำแหน่ง', () => {
  const snapshot = () => {
    const b = new Battle(MIXED, 42);
    b.runToEnd();
    return { time: b.time, units: b.units.map((u) => [u.x, u.y, u.z, u.hp]) };
  };
  const first = snapshot();
  assert.ok(first.time > 1);
  assert.deepEqual(snapshot(), first);
});

test('seed ต่างกันทำให้จังหวะตีแรกต่างกัน', () => {
  // เริ่มในระยะประชิด ไม่งั้น cooldown ที่สุ่มไว้หมดไปก่อนเดินถึงกัน
  const firstAttack = (seed: number) => {
    const b = new Battle([at('puncher', 0, 0, 0.5), at('giant', 1, 0, -0.5)], seed);
    freeze(b.units[1]);
    while (b.time < 2) {
      b.step();
      if (b.takeEvents().some((e) => e.type === 'attack')) return b.time;
    }
    return assert.fail('ไม่มีการโจมตีเลย');
  };
  assert.ok(new Set([1, 2, 3, 4, 5].map(firstAttack)).size > 1);
});

// ---------- การเดินและการหาเป้า ----------

test('นักต่อยที่ไม่มีเป้าให้ตีเดินวน ไม่ค้าง และโดรนไม่แพ้', () => {
  const b = new Battle([at('puncher', 0, -3, 8), at('puncher', 0, 3, 8), at('drone', 1, 0, -15)], 3);
  freeze(b.units[2]); // โดรนลอยนิ่ง นักต่อยจึงต้องเดินวนจนหมดเวลา
  let last = { x: b.units[0].x, z: b.units[0].z };
  for (let second = 0; second < 40; second++) {
    run(b, 60);
    const u = b.units[0];
    assert.ok(Math.hypot(u.x - last.x, u.z - last.z) > 0.01, `ค้างที่วินาที ${second}`);
    last = { x: u.x, z: u.z };
  }
  assert.equal(b.units[2].hp, 100);
});

test('นักต่อยล้วนเจอโดรน: โดรนชนะหรือหมดเวลา', () => {
  const b = new Battle([at('puncher', 0, -3, 8), at('puncher', 0, 3, 8), at('drone', 1, 0, -8)], 3);
  const outcome = b.runToEnd();
  assert.ok(outcome === 'red' || outcome === 'draw', `ได้ ${outcome}`);
});

test('ระยะตีวัดถึงขอบตัวเป้า: 2.1 ม. ตียักษ์ถึง แต่ตีนักต่อยไม่ถึง', () => {
  const attacksAt = (kind: UnitKind) => {
    const b = new Battle([at('puncher', 0, 0, 2.1), at(kind, 1, 0, 0)], 1);
    b.units[0].cooldown = 0;
    freeze(b.units[1]);
    return run(b, 1).some((e) => e.type === 'attack');
  };
  assert.equal(attacksAt('giant'), true);
  assert.equal(attacksAt('puncher'), false);
});

test('โดรนต้องอยู่เหนือเป้าจึงทิ้งระเบิด: 0.7 ม. ถึง แต่ 1.0 ม. ยังไม่ถึง', () => {
  const attacksAt = (z: number) => {
    const b = new Battle([at('drone', 0, 0, z), at('giant', 1, 0, 0)], 1);
    b.units[0].cooldown = 0;
    freeze(b.units[1]);
    return run(b, 1).some((e) => e.type === 'attack');
  };
  assert.equal(attacksAt(0.7), true);
  assert.equal(attacksAt(1.0), false);
});

test('หุ่นที่วางทับกันพอดีแยกออกจากกัน', () => {
  const b = new Battle([at('drone', 0, 0, 8), at('drone', 0, 0, 8), at('drone', 1, 0, -8)], 1);
  freeze(...b.units);
  run(b, 120);
  const [a, c] = b.units;
  assert.ok(Math.hypot(a.x - c.x, a.z - c.z) > 0.9, 'รัศมีรวมคือ 1.0');
});

test('ทุกตัวอยู่ในสนามตลอดการต่อสู้', () => {
  const b = new Battle(MIXED, 7);
  for (let i = 0; i < 2701 && !b.outcome; i++) {
    b.step();
    for (const u of b.units) {
      assert.ok(Math.abs(u.x) <= 12 - u.stats.radius + 1e-9 && Math.abs(u.z) <= 16 - u.stats.radius + 1e-9);
      assert.ok(u.y >= 0);
    }
  }
});

// ---------- การโจมตี ----------

test('โล่รับกระสุนแทนเพื่อนที่อยู่ข้างหลัง', () => {
  const b = new Battle([at('gunner', 0, 0, 5), at('puncher', 1, 0, -4), at('shield', 1, 0, 0)], 1);
  const [gunner, puncher, shield] = b.units;
  freeze(puncher, shield);
  gunner.cooldown = 0;
  gunner.targetId = puncher.id;
  gunner.retarget = 999;
  const hits = run(b, 30).filter((e) => e.type === 'hit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, shield.id);
  assert.equal(hits[0].cause, 'block');
  assert.equal(shield.hp, 385);
  assert.equal(puncher.hp, 100);
});

test('กระสุนที่เป้าตายไปก่อนหายไปเอง ไม่ทำดาเมจ', () => {
  const b = new Battle([at('gunner', 0, 0, 5), at('puncher', 1, 0, -4), at('puncher', 1, 9, -14)], 1);
  const [gunner, target, other] = b.units;
  freeze(target, other);
  gunner.cooldown = 0;
  run(b, 1);
  assert.equal(b.projectiles.length, 1);
  target.hp = 0;
  target.alive = false;
  freeze(gunner);
  const events = run(b, 60);
  assert.equal(b.projectiles.length, 0);
  assert.deepEqual(events.filter((e) => e.type === 'hit'), []);
});

test('ระเบิดโดนเฉพาะศัตรูบนพื้น ไม่โดนพวกเดียวกันหรือหุ่นบิน', () => {
  const b = new Battle([at('drone', 0, 0, 0), at('puncher', 0, 1, 0), at('puncher', 1, 0, 0), at('drone', 1, 1, 1)], 1);
  const [bomber, ally, enemy, enemyDrone] = b.units;
  freeze(ally, enemy, enemyDrone);
  bomber.cooldown = 0;
  const events = run(b, 40);
  assert.equal(events.filter((e) => e.type === 'explode').length, 1);
  assert.equal(enemy.hp, 30);
  assert.equal(ally.hp, 100);
  assert.equal(enemyDrone.hp, 100);
});

test('ยักษ์ทุบโดนหลายตัวและส่งให้กระเด็นออกจากตัวยักษ์', () => {
  const b = new Battle([at('giant', 0, 0, 2), at('puncher', 1, -0.5, 0), at('puncher', 1, 0.5, 0)], 1);
  const [giant, left, right] = b.units;
  giant.cooldown = 0;
  freeze(left, right);
  const events = run(b, 1);
  assert.equal(events.filter((e) => e.type === 'smash').length, 1);
  for (const u of [left, right]) {
    assert.equal(u.hp, 20);
    assert.equal(u.airborne, true);
    assert.ok(u.vz < -5, 'กระเด็นไป -z');
  }
  assert.ok(left.vx < 0 && right.vx > 0);
});

test('หุ่นที่ลอยตกถึงพื้นแล้วหยุด', () => {
  const b = new Battle([at('giant', 0, 0, 2), at('shield', 1, 0, 0)], 1);
  const [giant, shield] = b.units;
  giant.cooldown = 0;
  freeze(shield);
  run(b, 1);
  assert.equal(shield.airborne, true);
  freeze(giant);
  run(b, 180);
  assert.equal(shield.airborne, false);
  assert.equal(shield.y, 0);
  assert.equal(Math.hypot(shield.vx, shield.vz), 0);
});

test('โดรนที่ถูกยิงตกร่วงถึงพื้นและส่ง event die ครั้งเดียว', () => {
  const b = new Battle([at('gunner', 0, 0, 5), at('drone', 1, 0, 0), at('drone', 1, 9, -14)], 1);
  freeze(b.units[1], b.units[2]);
  b.units[1].hp = 1;
  const events = run(b, 180);
  assert.equal(b.units[1].alive, false);
  assert.equal(b.units[1].y, 0);
  assert.equal(events.filter((e) => e.type === 'die' && e.id === 2).length, 1);
});

test('takeEvents คืนแต่ละเหตุการณ์ครั้งเดียว', () => {
  const b = new Battle([at('puncher', 0, 0, 0.5), at('puncher', 1, 0, -0.5)], 1);
  b.units[0].cooldown = 0;
  freeze(b.units[1]);
  b.step();
  assert.deepEqual(b.takeEvents().map((e) => e.type), ['attack', 'hit']);
  assert.deepEqual(b.takeEvents(), []);
});

// ---------- ความเร็ว ----------

test('25 ตัวใช้ CPU เฉลี่ยต่ำกว่า 1 ms ต่อก้าว', () => {
  const kinds: UnitKind[] = ['puncher', 'shield', 'gunner', 'drone', 'giant'];
  const spawns: SpawnSpec[] = [];
  for (let i = 0; i < 25; i++) {
    const team = (i % 2) as Team;
    spawns.push(at(kinds[i % 5], team, -10 + (i % 9) * 2.5, (team === 0 ? 1 : -1) * (4 + (i % 4) * 3)));
  }
  const b = new Battle(spawns, 5);
  const start = performance.now();
  b.runToEnd();
  const steps = Math.round(b.time * 60);
  assert.ok(steps > 60);
  const perStep = (performance.now() - start) / steps;
  assert.ok(perStep < 1, `${perStep.toFixed(3)} ms ต่อก้าว`);
});
