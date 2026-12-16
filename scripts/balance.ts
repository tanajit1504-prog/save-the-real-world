// npm run balance [-- --verbose]
// จำลองทุกทีมของแต่ละด่าน แล้วเช็กเป้าหมายสมดุล (exit code 1 ถ้าไม่ผ่าน)

import { LEVELS, PLACE_ZONE, UNITS, UNIT_KINDS } from '../src/config';
import type { UnitKind } from '../src/config';
import { Battle, makeRng } from '../src/sim/battle';
import type { SpawnSpec } from '../src/sim/battle';

type Counts = Record<UnitKind, number>;
type Pos = { x: number; z: number };
type Formation = (team: UnitKind[], seed: number) => Pos[];
interface TeamResult { counts: Counts; winRate: number }

const SEEDS = [1, 2, 3, 4];
const MAX_UNITS = 20;
const STRONG = 0.7;
const verbose = process.argv.includes('--verbose');

// ---------- ทีม ----------

/** ทุกทีมที่ใช้งบเหลือไม่เกิน 1 และไม่เกิน MAX_UNITS ตัว */
function allTeams(budget: number): Counts[] {
  const teams: Counts[] = [];
  const counts: Counts = { puncher: 0, shield: 0, gunner: 0, drone: 0, giant: 0 };
  const fill = (i: number, left: number, size: number): void => {
    if (i === UNIT_KINDS.length) {
      if (left <= 1 && size > 0) teams.push({ ...counts });
      return;
    }
    const kind = UNIT_KINDS[i];
    for (let n = 0; n * UNITS[kind].cost <= left && size + n <= MAX_UNITS; n++) {
      counts[kind] = n;
      fill(i + 1, left - n * UNITS[kind].cost, size + n);
    }
    counts[kind] = 0;
  };
  fill(0, budget, 0);
  return teams;
}

function expand(counts: Counts): UnitKind[] {
  return UNIT_KINDS.flatMap((k) => Array<UnitKind>(counts[k]).fill(k));
}

function label(counts: Counts): string {
  return UNIT_KINDS.filter((k) => counts[k] > 0).map((k) => `${k}×${counts[k]}`).join(' + ');
}

// ---------- รูปแบบการวาง ----------

/** ตำแหน่งที่ i จาก n ตัว เรียงกลางสนาม */
const centered = (i: number, n: number, gap: number): number => (i - (n - 1) / 2) * gap;

const FORMATIONS: Record<string, Formation> = {
  lines: (team) => {
    const total = { front: 0, mid: 0, back: 0 };
    const rowOf = (k: UnitKind) =>
      k === 'shield' || k === 'giant' ? 'front' : k === 'puncher' ? 'mid' : 'back';
    for (const k of team) total[rowOf(k)]++;
    const used = { front: 0, mid: 0, back: 0 };
    return team.map((k) => {
      const row = rowOf(k);
      const i = used[row]++;
      if (row === 'front') return { x: centered(i, total.front, 2.4), z: 3.5 };
      if (row === 'back') return { x: centered(i, total.back, 2), z: 11 };
      const line = Math.floor(i / 8);
      return { x: centered(i % 8, Math.min(8, total.mid - line * 8), 1.2), z: 6 + line * 1.2 };
    });
  },
  blob: (team) => {
    const cols = Math.ceil(Math.sqrt(team.length));
    const rows = Math.ceil(team.length / cols);
    return team.map((_, i) => ({
      x: centered(i % cols, cols, 1.5),
      z: 8 + centered(Math.floor(i / cols), rows, 1.5),
    }));
  },
  wide: (team) => {
    const front = Math.ceil(team.length / 2);
    return team.map((_, i) => {
      const inFront = i < front;
      const n = inFront ? front : team.length - front;
      const col = inFront ? i : i - front;
      return { x: n === 1 ? 0 : centered(col, n, 20 / (n - 1)), z: inFront ? 5 : 9 };
    });
  },
  random: (team, seed) => {
    const rng = makeRng(seed);
    return team.map(() => ({
      x: PLACE_ZONE.minX + rng() * (PLACE_ZONE.maxX - PLACE_ZONE.minX),
      z: PLACE_ZONE.minZ + rng() * (PLACE_ZONE.maxZ - PLACE_ZONE.minZ),
    }));
  },
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ---------- จำลอง ----------

const fightTimes: number[] = [];

function playTeam(levelIndex: number, counts: Counts): TeamResult {
  const team = expand(counts);
  const enemies: SpawnSpec[] = LEVELS[levelIndex].enemies.map((e) => ({ ...e, team: 1 }));
  let wins = 0;
  let fights = 0;
  for (const formation of Object.values(FORMATIONS)) {
    for (const seed of SEEDS) {
      const ours = formation(team, seed).map((p, i): SpawnSpec => ({
        kind: team[i],
        team: 0,
        x: clamp(p.x, PLACE_ZONE.minX, PLACE_ZONE.maxX),
        z: clamp(p.z, PLACE_ZONE.minZ, PLACE_ZONE.maxZ),
      }));
      const battle = new Battle([...ours, ...enemies], seed * 101 + levelIndex + 1);
      if (battle.runToEnd() === 'blue') wins++;
      fights++;
      fightTimes.push(battle.time);
    }
  }
  return { counts, winRate: wins / fights };
}

// ---------- รายงาน ----------

const pct = (v: number): string => `${Math.round(v * 100)}%`.padStart(4);
let failed = false;

function check(ok: boolean, text: string): void {
  if (!ok) failed = true;
  console.log(`  ${ok ? '✔' : '✘'} ${text}`);
}

const started = performance.now();
const levels = LEVELS.map((level, i) => {
  const results = allTeams(level.budget).map((t) => playTeam(i, t));
  results.sort((a, b) => b.winRate - a.winRate);
  const average = results.reduce((sum, r) => sum + r.winRate, 0) / results.length;
  return { results, average, strong: results.filter((r) => r.winRate > STRONG) };
});
// เก็บก่อนรันทีมชนิดเดียวล้วน สถิติเวลาจะได้นับเฉพาะทีมในรายการหลัก
const times = [...fightTimes].sort((a, b) => a - b);

levels.forEach(({ results, average, strong }, i) => {
  console.log(`\nด่าน ${i + 1} (งบ ${LEVELS[i].budget}) ${results.length} ทีม ชนะเฉลี่ย ${pct(average).trim()} ทีมที่ชนะ > 70%: ${strong.length}`);
  for (const r of verbose ? results : results.slice(0, 8)) console.log(`  ${pct(r.winRate)}  ${label(r.counts)}`);
  const worst = results[results.length - 1];
  console.log(`  แย่สุด ${pct(worst.winRate)}  ${label(worst.counts)}`);
});

console.log('\nเป้าหมาย');
levels.forEach(({ strong }, i) => {
  check(strong.length >= 3, `ด่าน ${i + 1} มีทีมชนะ > 70% อย่างน้อย 3 ทีม (${strong.length})`);
});

const easy = levels[0].results.filter((r) => r.winRate >= 0.5).length / levels[0].results.length;
check(
  easy >= 0.7 && levels[0].average >= 0.6,
  `ด่าน 1 ง่าย: ${pct(easy).trim()} ของทีมชนะ ≥ 50% (ต้อง ≥ 70%), เฉลี่ย ${pct(levels[0].average).trim()} (ต้อง ≥ 60%)`,
);

const last = LEVELS.length - 1;
for (const kind of UNIT_KINDS) {
  const counts: Counts = { puncher: 0, shield: 0, gunner: 0, drone: 0, giant: 0 };
  counts[kind] = Math.min(MAX_UNITS, Math.floor(LEVELS[last].budget / UNITS[kind].cost));
  const { winRate } = playTeam(last, counts);
  check(winRate <= 0.5, `ด่าน ${last + 1} ${label(counts)} ล้วน ชนะไม่เกิน 50% (${pct(winRate).trim()})`);
}

const strongTeams = levels.flatMap((l) => l.strong);
const required = UNIT_KINDS.filter((k) => strongTeams.length > 0 && strongTeams.every((r) => r.counts[k] > 0));
check(required.length === 0, `ไม่มีหุ่นที่ขาดไม่ได้ในทุกทีมเก่ง${required.length ? ` (${required.join(', ')})` : ''}`);

const inRange = times.filter((t) => t >= 10 && t <= 35).length / times.length;
const median = times[Math.floor(times.length / 2)];
check(inRange > 0.5, `การสู้จบใน 10–35 วิ ${pct(inRange).trim()} (ต้อง > 50%), มัธยฐาน ${median.toFixed(1)} วิ`);

// ---------- ตัวต่อตัว ----------

/** คู่แพ้ทาง: ตัวหน้าชนะตัวหลังได้โดยไม่สนราคา */
const COUNTERS = new Set(['shield>gunner', 'drone>puncher', 'drone>shield', 'drone>giant', 'gunner>drone']);

/** คะแนนของ a ต่อ b: ชนะ 1 เสมอ 0.5 แพ้ 0 เฉลี่ยทั้งสองฝั่งสนาม */
function duel(a: UnitKind, b: UnitKind): number {
  let score = 0;
  for (const seed of SEEDS) {
    for (const team of [0, 1] as const) {
      const z = team === 0 ? 6 : -6;
      const outcome = new Battle(
        [{ kind: a, team, x: 0, z }, { kind: b, team: team === 0 ? 1 : 0, x: 0, z: -z }],
        seed * 101,
      ).runToEnd();
      if (outcome === 'draw') score += 0.5;
      else if ((outcome === 'blue') === (team === 0)) score += 1;
    }
  }
  return score / (SEEDS.length * 2);
}

console.log('\nตัวต่อตัว (แถวชนะคอลัมน์กี่ %)');
console.log(`  ${''.padEnd(8)}${UNIT_KINDS.map((k) => k.padStart(9)).join('')}`);
const wrong: string[] = [];
for (const a of UNIT_KINDS) {
  const row = UNIT_KINDS.map((b) => {
    const score = duel(a, b);
    const shouldWin =
      COUNTERS.has(`${a}>${b}`) || (UNITS[a].cost > UNITS[b].cost && !COUNTERS.has(`${b}>${a}`));
    if (shouldWin && score <= 0.5) wrong.push(`${a}>${b}`);
    return pct(score).padStart(9);
  });
  console.log(`  ${a.padEnd(8)}${row.join('')}`);
}
check(wrong.length === 0, `ตัวแพงชนะตัวถูก ยกเว้นคู่แพ้ทาง${wrong.length ? ` (ผิด: ${wrong.join(', ')})` : ''}`);

console.log(`\n${failed ? '✘ ไม่ผ่าน' : '✔ ผ่านทุกข้อ'} (${((performance.now() - started) / 1000).toFixed(1)} วิ)`);
process.exitCode = failed ? 1 : 0;
