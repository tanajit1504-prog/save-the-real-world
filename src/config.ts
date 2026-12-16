// ตัวเลขเกมทั้งหมดที่ไม่เกี่ยวกับภาพ (เครื่อง 1 เป็นเจ้าของ)
// ห้าม import three/DOM ในไฟล์นี้ เพราะต้องรันใน Node ได้
// แก้ตัวเลขแล้วต้องรัน `npm run balance` และ `npm run test:sim` ทุกครั้ง

export type UnitKind = 'puncher' | 'shield' | 'gunner' | 'drone' | 'giant';

/** ลำดับนี้ = ลำดับการ์ด และปุ่ม 1–5 */
export const UNIT_KINDS: UnitKind[] = ['puncher', 'shield', 'gunner', 'drone', 'giant'];

export interface UnitStats {
  cost: number;
  hp: number;
  damage: number;
  /** วินาทีต่อการโจมตีหนึ่งครั้ง */
  interval: number;
  /** จากจุดกลางผู้ตีถึงขอบตัวเป้า (โดรน: ถึงจุดกลางเป้า คืออยู่เหนือเป้า) */
  range: number;
  speed: number;
  radius: number;
  /** รัศมีดาเมจวงกว้าง 0 = โดนตัวเดียว */
  splash: number;
  canHitAir: boolean;
  flying: boolean;
  knockback: number;
  /** 0 = กระเด็นเต็มแรง, 1 = ไม่กระเด็น */
  knockResist: number;
}

export const UNITS: Record<UnitKind, UnitStats> = {
  puncher: {
    cost: 1, hp: 100, damage: 5, interval: 0.5, range: 1.2, speed: 3.5, radius: 0.4,
    splash: 0, canHitAir: false, flying: false, knockback: 1.2, knockResist: 0,
  },
  shield: {
    cost: 2, hp: 400, damage: 8, interval: 1.0, range: 1.2, speed: 2.2, radius: 0.6,
    splash: 0, canHitAir: false, flying: false, knockback: 2.0, knockResist: 0.5,
  },
  gunner: {
    cost: 3, hp: 120, damage: 15, interval: 0.6, range: 11, speed: 2.5, radius: 0.4,
    splash: 0, canHitAir: true, flying: false, knockback: 0.6, knockResist: 0,
  },
  drone: {
    cost: 4, hp: 100, damage: 70, interval: 2.0, range: 0.8, speed: 3.0, radius: 0.5,
    splash: 2.0, canHitAir: false, flying: true, knockback: 4.0, knockResist: 1,
  },
  giant: {
    cost: 6, hp: 900, damage: 80, interval: 2.0, range: 2.4, speed: 1.5, radius: 1.0,
    splash: 1.8, canHitAir: false, flying: false, knockback: 7.0, knockResist: 0.9,
  },
};

export const SIM = {
  dt: 1 / 60,
  timeLimit: 45,
  arenaHalfWidth: 12,
  arenaHalfLength: 16,
  droneHeight: 6,
  bulletSpeed: 30,
  bombFallSpeed: 12,
  shieldBlockRadius: 1.0,
  gravity: 22,
  knockFriction: 6,
  getUpTime: 0.35,
  pushStrength: 6,
  retargetInterval: 0.4,
};

/** เขตวางหุ่นของผู้เล่น */
export const PLACE_ZONE = { minX: -11.2, maxX: 11.2, minZ: 2, maxZ: 15.2 };

export type Mood = 'day' | 'evening' | 'night';

export interface EnemySpawn {
  kind: UnitKind;
  x: number;
  z: number;
}

export interface LevelDef {
  budget: number;
  enemies: EnemySpawn[];
  mood: Mood;
}

export const LEVELS: LevelDef[] = [
  {
    budget: 7,
    mood: 'day',
    enemies: [
      { kind: 'puncher', x: -4, z: -6 },
      { kind: 'puncher', x: -2, z: -6 },
      { kind: 'puncher', x: 0, z: -6 },
      { kind: 'puncher', x: 2, z: -6 },
      { kind: 'puncher', x: 4, z: -6 },
    ],
  },
  {
    budget: 11,
    mood: 'evening',
    enemies: [
      { kind: 'shield', x: 0, z: -5 },
      { kind: 'puncher', x: -2.5, z: -5.5 },
      { kind: 'puncher', x: 2.5, z: -5.5 },
      { kind: 'puncher', x: -4.5, z: -6 },
      { kind: 'gunner', x: -2.5, z: -11 },
      { kind: 'gunner', x: 2.5, z: -11 },
    ],
  },
  {
    budget: 18,
    mood: 'night',
    enemies: [
      { kind: 'giant', x: 0, z: -6 },
      { kind: 'gunner', x: -4, z: -11 },
      { kind: 'gunner', x: 4, z: -11 },
      { kind: 'drone', x: -2, z: -13 },
      { kind: 'drone', x: 2, z: -13 },
    ],
  },
];
