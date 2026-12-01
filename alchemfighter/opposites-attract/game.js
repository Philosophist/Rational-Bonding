// Alchemfighter, Level 1: "Opposites Attract".
// The physics lives in sim.js (point charges, Coulomb + magnet, light in whole photons) and
// hydrogen.js (the exact states). This file is the story, the controls, the gauges and the drawing.
import * as S from './sim.js';
import * as H from './hydrogen.js';
import * as M from './mat4.js';
import { createRenderer, Lines, Dots } from './render.js';

const { v3 } = S;
const $ = id => document.getElementById(id);
const KB = 8.617333e-5;                       // eV per kelvin
const VOL_M3 = 4 / 3 * Math.PI * (S.R_SYS * 1e-9) ** 3;
const PS_PER_S = 4;                           // game clock at ×1: 2 ps of system time per second of play
const SPEEDS = [0.25, 0.5, 1, 2, 4];
const HOLD_LAPS = 10;
const TRAP_EVERY = 10;                        // ps of game time between electrons drifting in on the magnet
const TRAP_T = 10;                            // K, the trap electrons' temperature
const B_T = 4;                                // tesla
const R_CYL = 150;                            // nm, radius of the tube the magnet's field fills
const COL = {
  plus: [1, 0.17, 0.82], minus: [0.1, 0.45, 1], cyan: [0.01, 0.91, 0.96], purple: [0.72, 0.22, 1],
  lav: [0.66, 0.56, 1], amber: [1, 0.72, 0.25], grid: [0.02, 0.55, 0.6], mag: [1, 0.91, 0.3], gold: [1, 0.91, 0.3],
};
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;   // phones: lighter clouds
const phaseColor = ph => {
  // Blended by the squares of cos and sin, which add to 1, so neighbouring colours mix into a hue
  // between them instead of adding up to white.
  const c = Math.cos(ph), s = Math.sin(ph), w = (k, a) => COL[k].map(x => x * Math.max(a, 0) ** 2);
  const a = w('cyan', c), b = w('purple', -c), d = w('lav', s), e = w('amber', -s);
  return [a[0] + b[0] + d[0] + e[0], a[1] + b[1] + d[1] + e[1], a[2] + b[2] + d[2] + e[2]];
};

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------
const renderer = createRenderer($('gl'));
const lines = new Lines(), dots = new Dots();
const L = lines;   // the scene's line batch, for code that wraps it
const START = [0, 0, 520];   // far back, so the whole system is in view
const cam = { p: [...START], yaw: 0, pitch: 0, v: [0, 0, 0], fov: 60 * Math.PI / 180 };
let G;
function restart() {
  const sim = S.createSim({ B: [0, 0, 0] });
  const proton = S.addProton(sim, [0, 0, 0]);
  G = {
    sim, proton, beat: -1, speed: 2, playing: false, showProton: false, gunOn: false, magnet: false,
    energy: 5, miss: 1, aim: null, aimT: 0, shots: [], firstShot: null, photons: 0, rays: [], trails: new Map(),
    nextTrap: 0, hold: null, timelapse: null, done: false, fieldT: 0, fieldLines: [], clouds: new Map(), log: [],
  };
  cam.p = [...START]; cam.yaw = 0; cam.pitch = 0; cam.v = [0, 0, 0];
  $('logBox').textContent = '';
  setSpeed(2);
  updateGunPanel();
}

// ---------------------------------------------------------------------------------------------
// The story. Each line is typed out; Next appears once it is all shown.
// ---------------------------------------------------------------------------------------------
const MASS_P = '1.673 × 10⁻²⁷ kg', MASS_E = '9.109 × 10⁻³¹ kg';
const BEATS = [
  { text: 'Welcome to the system! A system holds some materials in, and lets others enter or escape freely. Over time, a system can arrive at many interesting states. Your goal in every system is to reach a target state.' },
  { text: 'This is a proton. It has a positive electric charge.', enter() { G.showProton = true; } },
  { text: `It also has mass (${MASS_P}). Your gun fires electrons. They have a negative electric charge. They also have mass (${MASS_E}): 1,836 times lighter than a proton, with an equal and opposite charge.` },
  { text: 'These are two fundamental building blocks of all matter that make up atoms. In this system, your goal is to form the first neutral atomic element, hydrogen (H).' },
  { text: 'Opposite charges attract, so you will see that the proton (which is also called H⁺) and the electron are drawn to one another. Try firing an electron at the proton.', enter() { G.tagOn = true; } },
  { id: 'free', text: 'Aim with the crosshair and press FIRE (or Space) whenever you choose. When you aim near the proton, the ship lines the shot up to pass it at the miss distance you set.', next: false,
    goal: 'Fire an electron at the proton', enter() { G.gunOn = true; $('gun').hidden = false; } },
  { id: 'luck', text: () => `Your electron caught the proton and settled into ${orbitalPhrase(G.luck.n, G.luck.l)}. That is a rare 1 in ${fmtInt(G.luck.odds)} chance in these conditions.` },
  { id: 'rare', text: 'Even under very cold and slow conditions, it\'s actually rare for these two to just connect and form an atom.' },
  { text: 'In a real experiment, with millions of electrons crowding each proton, neutral hydrogen forms in a few millionths of a second, mostly with help from a third particle.' },
  { text: () => `But in these conditions, that would take about ${fmtWait(waitEstimate())} of gameplay.` },
  { text: 'The reason is energy. To stay, the electron has to get rid of the energy it gained falling in, and on its own it almost never manages to. Light can carry it away, but a single swing past the proton rarely makes a whole photon.' },
  { text: 'What we need is a magnetic field.', enter() { magnetOn(); } },
  { text: `The magnet's field fills a tube ${2 * R_CYL} nm across, running left to right through the proton at ${B_T} tesla. Outside the tube there is no field. A magnetic field pushes a moving charge sideways, at right angles to its motion, so charges circle around the field lines.` },
  { text: 'In real experiments, a field like this holds a cloud of electrons for hours. As they circle, they give off light and cool down. Cold electrons from that cloud now drift in from the right, circling the field lines as they come.', enter() { G.trapsOn = true; } },
  { id: 'side', next: false, text: 'Try firing at the proton again.', goal: 'Fire at the proton with the magnet on', enter() { G.sideFails = 0; } },
  { id: 'sideHint', next: false, text: 'Your electrons circle the field lines instead of reaching the proton. A charge moves freely along a magnetic field, but the field turns it whenever it moves across. To reach the proton, fly round to its left or right and fire along the field lines.',
    goal: 'Fly in line with the proton along the field, then fire' },
  { id: 'three', next: false, text: 'Now your shots slide along the field to the proton. On its own an electron still swings past and leaves. A second electron can carry the energy away: time a shot so your electron reaches the proton while a drifting electron is passing it.',
    goal: 'Catch an electron' },
  { id: 'held', text: () => `Caught! The electron is held at n = ${G.hold.n}. It no longer has the energy to escape, so this is a neutral hydrogen atom.`, goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'wave1', text: 'Every electron is a tiny particle with a wave that travels along with it, called its matter wave. The wave spreads out around the particle. The faster the electron moves, the shorter the wave\'s ripples.', goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'wave2', text: 'Around a proton, the matter wave can only settle into certain shapes, the way a guitar string can only ring with certain notes. These shapes are called orbitals. The number n counts them: n = 1 is the smallest, closest and lowest in energy. The coloured bands are a slice through the wave around the proton.', goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'wave3', text: 'This game follows the pilot-wave picture of the atom. The electron is always a real particle at one place, and its wave steers it: toward where the wave is strong, and away from where the wave cancels itself out.', goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'wave4', text: 'You can see something like this with oil droplets bouncing on a vibrating oil bath. Each droplet makes ripples, and its own ripples steer it. Sent at a wall with two slits, a droplet goes through one slit while its ripples go through both, and in the first experiments many droplets built up a striped pattern like the one electrons make. Later repeats found the stripes harder to get, so it is a helpful picture rather than proof.', goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'hunt', next: false, text: 'This atom is fragile. Passing electrons can knock it free, or take some of its energy and knock it lower. Keep firing past it and see how low you can knock it.',
    goal: () => `Now n = ${G.hold.n} · lowest so far n = ${G.hold.low}` },
  { id: 'lapse', next: false, text: () => `From here the fall to the lowest level takes about ${fmtReal(G.timelapse.total)} of real time, far longer than a game, so the ship speeds time up to show it. Each step down gives off one photon.`,
    goal: () => G.timelapse ? `Real time passed: ${fmtReal(G.timelapse.shownT)} · level ${G.timelapse.cur.n}${'spdfghiklmnoqrtuv'[G.timelapse.cur.l] || ''}` : '' },
];
const beatIndex = id => BEATS.findIndex(b => b.id === id);
const HELD_IDS = ['held', 'wave1', 'wave2', 'wave3', 'wave4', 'hunt'];
const inHeld = () => HELD_IDS.includes(BEATS[G.beat].id);
const typing = { full: '', shown: 0, t: 0 };
function startBeat(i) {
  G.beat = i;
  const b = BEATS[i];
  if (b.enter) b.enter();
  typing.full = typeof b.text === 'function' ? b.text() : b.text; typing.shown = 0; typing.t = 0;
  $('nextBtn').hidden = true;
  $('story').classList.remove('collapsed');
  updateGoal();
  panelDirty();
}
function refreshBeatText() { const b = BEATS[G.beat]; if (typeof b.text === 'function') { const t = b.text(); if (typing.shown >= typing.full.length) typing.shown = t.length; typing.full = t; } }
function updateGoal() { const b = BEATS[G.beat]; $('goal').textContent = b && b.goal ? (typeof b.goal === 'function' ? b.goal() : b.goal) : ''; }
function typeStep(dt) {
  if (typing.shown < typing.full.length) {
    typing.t += dt; const n = Math.floor(typing.t * 55);
    if (n > typing.shown) typing.shown = Math.min(typing.full.length, n);
  }
  const done = typing.shown >= typing.full.length, el = $('storyText');
  const want = typing.full.slice(0, typing.shown);
  if (el.dataset.t !== want + done) { el.textContent = want; if (!done) { const c = document.createElement('span'); c.className = 'cursor'; el.append(c); } el.dataset.t = want + done; }
  const b = BEATS[G.beat];
  $('nextBtn').hidden = !(done && b && b.next !== false);
}
function next() {
  if (typing.shown < typing.full.length) { typing.shown = typing.full.length; return; }
  const b = BEATS[G.beat];
  let i = G.beat + 1;
  if (BEATS[i] && BEATS[i].id === 'luck') i++;
  if (i < BEATS.length && BEATS[i].id !== 'held' && BEATS[i].id !== 'lapse') startBeat(i);
}
$('nextBtn').addEventListener('click', next);
$('lapseBtn').addEventListener('click', () => { if (G.hold) startTimelapse({ n: G.hold.n, l: G.hold.l, axis: G.hold.e && G.hold.e.bound ? G.hold.e.bound.axis : G.proton.atom ? G.proton.atom.axis : [0, 1, 0] }); });

// ---------------------------------------------------------------------------------------------
// Words and numbers
// ---------------------------------------------------------------------------------------------
const fmt = (x, d = 2) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const fmtInt = x => Math.round(x).toLocaleString('en-US');
const L_LETTERS = 'spdfghiklmnoqrtuv';
const orbitR = n => n * n * S.A0 * 1.5;   // mean radius of a level, nm
function shapeWord(l, n) {
  if (l >= n - 2) return 'an almost round path';
  if (l <= 1) return 'a long, thin, swinging path';
  return 'an oval path';
}
const orbitalName = (n, l) => (l < L_LETTERS.length ? `${n}${L_LETTERS[l]}` : `l = ${l}`);
function orbitalPhrase(n, l) {
  return l < L_LETTERS.length && n <= 30 ? `a ${n}${L_LETTERS[l]} orbital` : `level n = ${n} (l = ${l})`;
}
function fmtWait(s) {
  if (!isFinite(s)) return 'forever';
  const u = [[365.25 * 86400, 'year'], [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
  for (const [k, name] of u) if (s >= k) { const v = s / k; return `${v < 10 ? fmt(v, 1) : fmtInt(v)} ${name}${v >= 1.05 ? 's' : ''}`; }
  return `${fmt(s, 1)} seconds`;
}
function fmtReal(sec) {
  if (sec < 1e-6) return `${fmt(sec * 1e9, 1)} nanoseconds`;
  if (sec < 1e-3) return `${fmt(sec * 1e6, 1)} microseconds`;
  if (sec < 1) return `${fmt(sec * 1e3, 2)} milliseconds`;
  return `${fmt(sec, 2)} seconds`;
}
function fmtPs(ps) { return ps < 1000 ? `${fmt(ps, 1)} ps` : ps < 1e6 ? `${fmt(ps / 1000, 2)} ns` : `${fmt(ps / 1e6, 2)} µs`; }
// Odds of a catch by light for the shots fired so far, and how long play would take to land one.
function waitEstimate() {
  const shots = G.shots.filter(s => s.odds > 0);
  if (!shots.length) return Infinity;
  const p = shots.reduce((a, s) => a + s.odds, 0) / shots.length;
  const span = shots.length > 1 ? (shots[shots.length - 1].real - shots[0].real) / (shots.length - 1) : 4;
  return Math.max(2, Math.min(span, 30)) / p;
}
function log(html, cls = '') {
  const d = document.createElement('div'); d.innerHTML = html; if (cls) d.className = cls;
  $('logBox').prepend(d);
  while ($('logBox').children.length > 30) $('logBox').lastChild.remove();
}

// ---------------------------------------------------------------------------------------------
// The gun
// ---------------------------------------------------------------------------------------------
const ENERGIES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];            // meV, energy far from the proton
const MISSES = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];          // nm, how far the aim line passes the proton
function updateGunPanel() {
  $('eOut').textContent = `${G.energy} meV`;
  $('bmOut').textContent = `${G.miss} nm`;
  G.aimT = 0;
}
$('eDown').addEventListener('click', () => { G.energy = ENERGIES[Math.max(0, ENERGIES.indexOf(G.energy) - 1)]; updateGunPanel(); });
$('eUp').addEventListener('click', () => { G.energy = ENERGIES[Math.min(ENERGIES.length - 1, ENERGIES.indexOf(G.energy) + 1)]; updateGunPanel(); });
$('bDown').addEventListener('click', () => { G.miss = MISSES[Math.max(0, MISSES.indexOf(G.miss) - 1)]; updateGunPanel(); });
$('bUp').addEventListener('click', () => { G.miss = MISSES[Math.min(MISSES.length - 1, MISSES.indexOf(G.miss) + 1)]; updateGunPanel(); });
$('fireBtn').addEventListener('click', () => fire());

function camBasis() {
  const cp = Math.cos(cam.pitch), f = [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), -Math.cos(cam.yaw) * cp];
  const r = v3.norm([Math.cos(cam.yaw), 0, Math.sin(cam.yaw)]), u = v3.cross(r, f);
  return { f, r, u };
}
// The shot: from the muzzle toward where you aim. When the aim line comes within 30 nm of a bare
// proton, the ship lines it up to pass it at exactly the miss distance, on the side you aimed.
function shotFrom(dir) {
  // The muzzle sits below and right of your eye (in VR, at your hand), so you see the shot fly.
  const view = aimView(), d = dir || view.f;
  const muzzle = xr.session ? v3.add(view.o, v3.scale(d, 0.3)) : v3.add(view.o, v3.add(v3.scale(view.u, -5), v3.add(v3.scale(view.r, 6), v3.scale(view.f, 4))));
  let target = v3.add(muzzle, v3.scale(d, 100)), locked = false;
  const p = G.proton;
  if (p.alive && p.q > 0) {
    const rel = v3.sub(p.pos, muzzle), along = v3.dot(rel, d);
    if (along > 5) {
      const closest = v3.sub(v3.add(muzzle, v3.scale(d, along)), p.pos), off = v3.len(closest);
      if (off < 30) {
        const side = off > 1e-6 ? v3.norm(closest) : view.u;
        target = v3.add(p.pos, v3.scale(side, G.miss)); locked = true;
      }
    }
  }
  const speed = S.arrivalSpeed(G.sim, muzzle, G.energy / 1000);
  return { muzzle, vel: v3.scale(v3.norm(v3.sub(target, muzzle)), speed), locked };
}
function aimView() {
  if (xr.session && xr.aim) return { o: xr.aim.o, f: xr.aim.d, u: xr.head ? xr.head.u : [0, 1, 0], r: xr.head ? xr.head.r : [1, 0, 0] };
  const b = camBasis(); return { o: cam.p, f: b.f, u: b.u, r: b.r };
}
function fire(dir) {
  if (!G.gunOn || G.timelapse) return;
  const s = shotFrom(dir), E = G.energy / 1000;
  const pred = dir ? S.predict(G.sim, s.muzzle, s.vel, 40, 300) : (G.aim || S.predict(G.sim, s.muzzle, s.vel, 40, 300));
  const e = S.addElectron(G.sim, s.muzzle, s.vel, { shot: true });
  const odds = G.sim.boost * (pred.expectCatch || 0);
  const shot = { id: e.id, odds, real: performance.now() / 1000, E, locked: s.locked };
  G.shots.push(shot);
  if (!G.firstShot) G.firstShot = shot;
  log(`Shot ${G.shots.length}: ${G.energy} meV${s.locked ? `, passing ${G.miss} nm off` : ''} · catch by light 1 in ${odds > 0 ? fmtInt(1 / odds) : '∞'}`, 'muted');
  G.aimT = 0;
}

// ---------------------------------------------------------------------------------------------
// The magnet and the electrons drifting in on it
// ---------------------------------------------------------------------------------------------
function glideStep(dt) {
  const g = G.glide; g.t = Math.min(1, g.t + dt / 3);
  const k = g.t * g.t * (3 - 2 * g.t);
  cam.p = v3.add(v3.scale(g.from, 1 - k), v3.scale(g.to, k)); cam.v = [0, 0, 0];
  if (!xr.session) { cam.yaw = g.yaw0 + (Math.PI / 2 - g.yaw0) * k; cam.pitch = g.pitch0 * (1 - k); }
  if (g.t >= 1) G.glide = null;
}
function magnetOn() {
  G.magnet = true; G.sim.B = [B_T, 0, 0]; G.sim.Bzone = { y: G.proton.pos[1], z: G.proton.pos[2], r: R_CYL }; G.nextTrap = G.sim.t + 3; G.trapsOn = false;
  $('bOut').textContent = `${B_T} T, left → right`;
  log(`Magnet on: ${B_T} tesla through the proton, left to right.`, 'gold');

}
function gauss(rng = Math.random) { return Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); }
function trapElectron() {
  const sim = G.sim, kT = KB * TRAP_T, rho = 55 * Math.sqrt(Math.random()), ph = 2 * Math.PI * Math.random();
  const y = rho * Math.cos(ph), z = rho * Math.sin(ph), x = Math.sqrt(S.R_SYS ** 2 - rho * rho) - 1;
  // Speeds from a 30 K gas: along the field it streams in (flux-weighted), across it is cyclotron-cooled.
  const vt = Math.sqrt(kT / S.ME), vPar = vt * Math.sqrt(-2 * Math.log(1 - Math.random())) + 0.2 * vt;
  const vel = [-vPar, gauss() * vt, gauss() * vt];
  const pos = v3.add(sim.centre, [x, y, z]);
  // It arrives with the energy it had far away, so it has already fallen part way in.
  const Einf = 0.5 * S.ME * v3.dot(vel, vel), speed = S.arrivalSpeed(sim, pos, Einf);
  S.addElectron(sim, pos, v3.scale(v3.norm(vel), speed), { trap: true });
}

// ---------------------------------------------------------------------------------------------
// Events from the physics
// ---------------------------------------------------------------------------------------------
function handleEvents() {
  const sim = G.sim;
  for (const ev of sim.events) {
    if (ev.type === 'photon') {
      G.photons++;
      G.rays.push({ pos: ev.pos, dir: ev.dir, eV: ev.eV, born: performance.now() / 1000 });
      if (ev.eV > 0.001) log(`Photon: ${lightWords(ev.eV)}`, 'muted');
    } else if (ev.type === 'left') {
      G.trails.delete(ev.e.id);
      if (G.hold && G.hold.e === ev.e && !G.timelapse && !G.hold.frozen) lost('knocked out of the system');
      sideCheck(ev.e);
      if (G.firstShot && ev.e.id === G.firstShot.id && !G.firstShot.outcome) {
        G.firstShot.outcome = 'miss';
        log('Your first electron swung past and left the system.', 'muted');
        if (BEATS[G.beat].id === 'free') startBeat(beatIndex('rare'));
      }
    } else if (ev.type === 'caught' || ev.type === 'atom') {
      const n = ev.n, l = ev.l, how = ev.byLight ? 'light carried the energy away' : 'another electron carried the energy away';
      log(`<b>Caught</b> at n = ${n}: ${how}.`, 'good');
      if (G.firstShot && ev.e.id === G.firstShot.id && !G.firstShot.outcome) G.firstShot.outcome = 'caught';
      if (G.timelapse) continue;
      if (ev.type === 'atom') {
        // Held so tightly (n ≤ 4) that it is now treated as hydrogen's exact state.
        if (G.hold) { G.hold.n = n; G.hold.l = l; G.hold.low = Math.min(G.hold.low, n); G.hold.frozen = true; }
        else G.hold = { e: ev.e, n, l, low: n, frozen: true };
        log(`Knocked all the way down to ${n}${L_LETTERS[l] || ''}: the electron is now a settled cloud.`, 'good');
        refreshBeatText(); continue;
      }
      if (BEATS[G.beat].id === 'free') {
        const shot = G.shots.find(s => s.id === ev.e.id);
        G.luck = { n, l, odds: shot && shot.odds > 0 ? 1 / shot.odds : Infinity };
        G.hold = { e: ev.e, n, l, low: n };
        startBeat(beatIndex('luck'));
      } else if (!G.hold) {
        G.hold = { e: ev.e, n, l, low: n };
        if (G.beat >= beatIndex('three')) startBeat(beatIndex('held'));
      }
    } else if (ev.type === 'freed') {
      if (G.hold && G.hold.e === ev.e && !G.timelapse && !G.hold.frozen) { lost('knocked free'); }
    }
  }
  sim.events.length = 0;
  if (!G.hold && !G.timelapse) {
    // Any electron held by the proton is the caught one, whichever event announced it.
    const e = G.sim.ps.find(x => x.alive && x.kind === 'electron' && x.bound && x.bound.said);
    if (e) { const n = Math.round(e.bound.n); G.hold = { e, n, l: e.bound.l, low: n }; if (G.beat >= beatIndex('three') && !inHeld()) startBeat(beatIndex('held')); }
    else if (G.proton.atom) G.hold = { n: G.proton.atom.n, l: G.proton.atom.l, low: G.proton.atom.n, frozen: true };
  }
  if (G.hold && !G.timelapse && !G.hold.frozen) {
    const b = G.hold.e.bound;
    if (G.hold.e.alive && b) {
      const n = Math.round(b.n);
      if (n !== G.hold.n) {
        const nowS = performance.now() / 1000;
        if (n < G.hold.low && nowS - (G.hold.loggedAt || 0) > 2) { log(`Knocked lower: n = ${n}.`, 'good'); G.hold.loggedAt = nowS; }
        G.hold.n = n; G.hold.l = b.l; G.hold.low = Math.min(G.hold.low, n); refreshBeatText();
      }
    }
  }
  if (G.hold) updateGoal();
  $('lapseBtn').hidden = !(G.hold && !G.timelapse && inHeld());
}

// ---------------------------------------------------------------------------------------------
// The fall to 1s, from hydrogen's exact rates (a time-lapse: real milliseconds in seconds of play)
// ---------------------------------------------------------------------------------------------
// The held electron got away: back to trying.
function lost(how) {
  G.hold = null;
  log(`The caught electron was ${how}.`, 'gold');
  if (inHeld()) startBeat(beatIndex('three'));
}
// With the magnet on, a shot that never comes near the proton teaches the side-shot lesson.
function sideCheck(e) {
  if (!e.shot) return;
  if (BEATS[G.beat].id === 'side' && !e.nearProton && ++G.sideFails >= 2) startBeat(beatIndex('sideHint'));
}
function inLine() {
  const d = v3.sub(G.proton.pos, cam.p), L = v3.len(d);
  return L > 60 && Math.abs(d[0]) / L > 0.97;
}
function startTimelapse(from) {
  const n0 = Math.max(1, Math.min(60, Math.round(from.n))), l0 = Math.max(0, Math.min(n0 - 1, from.l));
  const steps = []; let n = n0, l = l0, total = 0;
  while (n > 1) {
    const ds = H.decays(n, l), A = ds.reduce((a, d) => a + d.A, 0);
    if (!(A > 0)) break;
    const wait = -Math.log(1 - Math.random()) / A;
    let pick = Math.random() * A, d = ds[0];
    for (const x of ds) { pick -= x.A; if (pick <= 0) { d = x; break; } }
    total += wait;
    steps.push({ from: { n, l }, to: { n: d.n, l: d.l }, wait, at: total, eV: d.eV });
    n = d.n; l = d.l;
  }
  // The electron becomes the atom's cloud: the proton is neutral from here on.
  const p = G.proton;
  if (G.hold && G.hold.e && G.hold.e.alive) { G.hold.e.alive = false; G.trails.delete(G.hold.e.id); }
  if (from.e && from.e.alive) { from.e.alive = false; G.trails.delete(from.e.id); }
  if (p.q) { p.q = 0; S.dirty(G.sim); }
  const axis = from.axis && v3.len(from.axis) > 0 ? from.axis : [0, 1, 0];
  p.atom = { n: n0, l: l0, m: l0, axis };
  G.hold = null;
  G.timelapse = { steps, i: 0, total, shownT: 0, cur: { n: n0, l: l0 }, axis, clock: 0, per: 2.4, camFrom: [...cam.p] };
  log(`The fall to 1s: ${steps.length} step${steps.length === 1 ? '' : 's'}, ${fmtReal(total)} in real time.`, 'gold');
  startBeat(beatIndex('lapse'));
}
function timelapseStep(dt) {
  const T = G.timelapse;
  T.clock += dt;
  if (T.i < T.steps.length && T.clock >= T.per) {
    const s = T.steps[T.i++]; T.clock = 0;
    T.prev = T.cur; T.cur = s.to; T.shownT = s.at; T.morph = 0;
    G.proton.atom.n = s.to.n; G.proton.atom.l = s.to.l; G.proton.atom.m = s.to.l;
    G.photons++;
    const dir = v3.norm([gauss(), gauss(), gauss()]);
    G.rays.push({ pos: [...G.proton.pos], dir, eV: s.eV, born: performance.now() / 1000, big: true });
    log(`${s.from.n}${L_LETTERS[s.from.l] || ''} → ${s.to.n}${L_LETTERS[s.to.l] || ''} after ${fmtReal(s.wait)}: photon of ${lightWords(s.eV)}`, 'good');
  }
  if (T.morph !== undefined) T.morph = Math.min(1, T.morph + dt / 0.9);
  // The camera eases toward the atom so its cloud stays a good size on screen.
  const want = Math.max(0.6, 7 * orbitR(T.cur.n));
  const toCam = v3.sub(cam.p, G.proton.pos), d = v3.len(toCam);
  const nd = d + (want - d) * Math.min(1, dt * 1.2);
  if (!xr.session) cam.p = v3.add(G.proton.pos, v3.scale(v3.norm(toCam), nd));
  updateGoal();
  if (T.i >= T.steps.length && T.clock > 3 && !G.done) finish();
}
function finish() {
  G.done = true;
  $('doneText').textContent = `Your proton and electron are now one neutral hydrogen atom in its lowest state, 1s. The fall took ${fmtReal(G.timelapse.total)} of real time and gave off ${G.timelapse.steps.length} photon${G.timelapse.steps.length === 1 ? '' : 's'}. Opposites attract.`;
  if (!xr.session) $('doneBox').hidden = false;
  panelDirty();
}

// ---------------------------------------------------------------------------------------------
// Light: what a photon looks like. Visible light in its real colour; the rest shown by an effect.
// ---------------------------------------------------------------------------------------------
const nmOf = eV => 1239.84193 / eV;
function lightWords(eV) {
  const nm = nmOf(eV);
  let band;
  if (nm > 1e6) band = `${fmt(nm / 1e6, 1)} mm microwave`;
  else if (nm > 750) band = nm > 1e4 ? `${fmt(nm / 1000, 0)} µm far infrared` : `${fmt(nm / 1000, 2)} µm infrared`;
  else if (nm >= 380) band = `${fmt(nm, 0)} nm visible ${colourName(nm)}`;
  else band = `${fmt(nm, 0)} nm ultraviolet`;
  return `${eV >= 0.1 ? fmt(eV, 2) + ' eV' : fmt(eV * 1000, 2) + ' meV'}, ${band}`;
}
function colourName(nm) { return nm < 450 ? 'violet' : nm < 495 ? 'blue' : nm < 570 ? 'green' : nm < 590 ? 'yellow' : nm < 620 ? 'orange' : 'red'; }
function visibleRGB(nm) {
  let r = 0, g = 0, b = 0;
  if (nm < 440) { r = (440 - nm) / 60; b = 1; } else if (nm < 490) { g = (nm - 440) / 50; b = 1; }
  else if (nm < 510) { g = 1; b = (510 - nm) / 20; } else if (nm < 580) { r = (nm - 510) / 70; g = 1; }
  else if (nm < 645) { r = 1; g = (645 - nm) / 65; } else r = 1;
  const f = nm < 420 ? 0.3 + 0.7 * (nm - 380) / 40 : nm > 700 ? 0.3 + 0.7 * (750 - nm) / 50 : 1;
  return [r * f, g * f, b * f];
}
const MIN_A = 0.28;   // no photon is fainter than this against black
function drawRay(r, now) {
  const age = now - r.born, life = r.big ? 2.2 : r.flow ? 0.7 : 1.2;
  if (age > life) return false;
  const fade = (1 - age / life) * (r.flow ? 0.45 : 1), nm = nmOf(r.eV);
  // Light crosses the whole system in under a femtosecond: at game speed it is there at once.
  const len = Math.max(20, S.EXIT_R - v3.dot(v3.sub(r.pos, G.sim.centre), r.dir)), a = Math.max(r.flow ? 0.14 : MIN_A, fade);
  const end = v3.add(r.pos, v3.scale(r.dir, len));
  if (nm >= 380 && nm <= 750) { lines.seg(r.pos, end, visibleRGB(nm), a, a * 0.5); return true; }
  // Not visible: drawn as a wave whose wiggle grows with the wavelength (infrared and microwave are
  // a dim, warm ripple) or as a violet line throwing sparks (ultraviolet).
  const side = v3.norm(v3.cross(r.dir, Math.abs(r.dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  if (nm > 750) {
    const per = Math.min(30, 4 + 3 * Math.log10(nm / 750)), amp = Math.min(4, 0.8 + 0.6 * Math.log10(nm / 750)), pts = [];
    for (let s = 0; s <= len; s += per / 10) pts.push(v3.add(v3.add(r.pos, v3.scale(r.dir, s)), v3.scale(side, amp * Math.sin(2 * Math.PI * (s / per - age * 2)))));
    lines.strip(pts, [1, 0.42, 0.18], a * 0.8);
  } else {
    lines.seg(r.pos, end, [0.62, 0.35, 1], a, a * 0.4);
    for (let k = 0; k < 14; k++) {
      const s = ((k * 37.3 + age * 90) % len), q = v3.add(r.pos, v3.scale(r.dir, s));
      dots.dot(v3.add(q, v3.scale(side, Math.sin(k * 7.1 + age * 20) * 1.5)), [0.8, 0.65, 1], a * 0.9, -4);
    }
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------
function fib(n) { const out = []; for (let i = 0; i < n; i++) { const z = 1 - 2 * (i + 0.5) / n, s = Math.sqrt(1 - z * z), ph = i * 2.399963; out.push([s * Math.cos(ph), s * Math.sin(ph), z]); } return out; }
const SEEDS_P = fib(20), SEEDS_E = fib(6);
// Field lines traced through the total electric field of every charge. Pink start on a proton,
// blue start on an electron (followed backwards, the way its field points in).
function traceFieldLines() {
  const sim = G.sim, out = [];
  const charges = sim.ps.filter(p => p.alive && p.q);
  for (const c of charges) {
    if (c.kind === 'proton' && !G.showProton) continue;
    const seeds = c.kind === 'proton' ? SEEDS_P : SEEDS_E, sign = c.q > 0 ? 1 : -1;
    for (const s of seeds) {
      let x = v3.add(c.pos, v3.scale(s, 1.2)); const pts = [[...x]];
      let end = null;
      for (let i = 0; i < 160; i++) {
        const E = S.fieldAt(sim, x), m = v3.len(E);
        if (!(m > 0)) break;
        const r = v3.len(v3.sub(x, c.pos)), ds = Math.min(6, Math.max(0.4, 0.12 * r));
        x = v3.add(x, v3.scale(E, sign * ds / m)); pts.push([...x]);
        if (v3.len(v3.sub(x, sim.centre)) > S.R_SYS) break;
        let hit = false;
        for (const o of charges) if (o !== c && o.q * c.q < 0 && v3.len(v3.sub(x, o.pos)) < 1.2) { hit = true; end = o; }
        if (hit) { pts.push([...end.pos]); break; }
      }
      // A line runs from a + charge to a − one: it is pink at the + end and blue at the − end,
      // changing colour halfway, so lines traced from either charge read as one line.
      out.push({ src: c, srcAt: [...c.pos], end, endAt: end ? [...end.pos] : null, pts: [[...c.pos], ...pts], col: c.q > 0 ? COL.plus : COL.minus, to: end ? (end.q > 0 ? COL.plus : COL.minus) : null, near: 0.55 });
    }
  }
  return out;
}
function drawFieldLines() {
  const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  for (const f of G.fieldLines) {
    // Lines are traced a few times a second; in between, each end is carried along with its charge
    // so a line never comes loose from a fast electron.
    const N = f.pts.length, dS = v3.sub(f.src.pos, f.srcAt), dE = f.end ? v3.sub(f.end.pos, f.endAt) : [0, 0, 0];
    const P = k => { const fr = k / (N - 1); return v3.add(f.pts[k], v3.add(v3.scale(dS, 1 - fr), v3.scale(dE, f.end ? fr : 0))); };
    let prevP = P(0);
    for (let i = 1; i < N; i++) {
      const fr = i / N;
      // Lines that end on a charge stay bright all the way; open lines fade as they go out.
      const aA = f.to ? 1 : Math.max(0.06, 1 - (i - 1) / N), aB = f.to ? 1 : Math.max(0.06, 1 - i / N);
      const col = f.to ? mix(f.col, f.to, Math.min(1, Math.max(0, (fr - 0.4) / 0.2))) : f.col;
      const q = P(i); lines.seg(prevP, q, col, f.near * aA, f.near * aB); prevP = q;
    }
  }
}
// The system's wall: a clear sphere with a faint latitude and longitude grid every 15°, drawn only
// on the far side (where your view leaves the sphere), as in the earlier build.
function drawSphere() {
  const R = S.R_SYS, N = 96, C = G.sim.centre, eye = v3.sub(cam.p, C);
  const far = p => v3.dot(p, v3.sub(p, eye)) > 0;
  const seg = (a, b) => { if (far(a) && far(b)) lines.seg(v3.add(a, C), v3.add(b, C), [0.15, 0.6, 1], 0.24); };
  for (let k = -5; k <= 5; k++) {
    const y = R * Math.sin(k * Math.PI / 12), rr = Math.sqrt(R * R - y * y); let prev = null;
    for (let i = 0; i <= N; i++) { const a = 2 * Math.PI * i / N, p = [rr * Math.cos(a), y, rr * Math.sin(a)]; if (prev) seg(prev, p); prev = p; }
  }
  for (let m = 0; m < 24; m++) {
    const b = m * Math.PI / 12; let prev = null;
    for (let i = 0; i <= N / 2; i++) { const a = -Math.PI / 2 + Math.PI * i / (N / 2), p = [R * Math.cos(a) * Math.cos(b), R * Math.sin(a), R * Math.cos(a) * Math.sin(b)]; if (prev) seg(prev, p); prev = p; }
  }
}
// The magnet's tube: its wall drawn as a wireframe outline, and straight field lines inside,
// the middle one through the proton.
function drawMagnet() {
  // Drawn relative to the system's centre, which follows the proton.
  const R = S.R_SYS, z0 = G.sim.Bzone, C = G.sim.centre, cy = z0.y - C[1], cz = z0.z - C[2], rc = z0.r;
  const lines = { seg: (a, b, c, al, al2) => L.seg(v3.add(a, C), v3.add(b, C), c, al, al2) };
  const line = (y, z, a, arrows) => {
    const rho2 = y * y + z * z;
    if (rho2 > R * R * 0.98) return;
    const xe = Math.sqrt(R * R - rho2);
    lines.seg([-xe, y, z], [xe, y, z], COL.mag, a);
    if (arrows) for (let x = -xe + 60; x < xe - 20; x += 120) {     // arrowheads point the way the field runs
      lines.seg([x, y, z], [x - 8, y + 4, z], COL.mag, a * 1.3);
      lines.seg([x, y, z], [x - 8, y - 4, z], COL.mag, a * 1.3);
    }
  };
  line(cy, cz, 0.5, true);
  for (let i = 0; i < 6; i++) { const a = Math.PI * i / 3; line(cy + 0.55 * rc * Math.cos(a), cz + 0.55 * rc * Math.sin(a), 0.2, true); }
  // The wall drawn like a wireframe in a CAD program: the two edges you see from where you are
  // (where your line of sight just grazes the tube), plus the curves where the tube meets the
  // system's wall at each end.
  const eye = v3.sub(xr.session && xr.head ? xr.head.p : cam.p, C), ey = eye[1] - cy, ez = eye[2] - cz, d = Math.hypot(ey, ez);
  if (d > rc * 1.001) {
    const base = Math.atan2(ez, ey), off = Math.acos(rc / d);
    for (const sgn of [-1, 1]) line(cy + rc * Math.cos(base + sgn * off), cz + rc * Math.sin(base + sgn * off), 0.55, false);
  }
  for (const side of [-1, 1]) {
    let prev = null;
    for (let i = 0; i <= 64; i++) {
      const a = 2 * Math.PI * i / 64, y = cy + rc * Math.cos(a), z = cz + rc * Math.sin(a), q = R * R - y * y - z * z;
      const p = q > 0 ? [side * Math.sqrt(q), y, z] : null;
      if (prev && p) lines.seg(prev, p, COL.mag, 0.4);
      prev = p;
    }
  }
}
// A free electron's matter wave: a packet a few de Broglie wavelengths long, crests square to its
// motion, travelling with it. Coloured by phase; dim, so the particle and field lines read first.
function drawMatterWave(e, t) {
  const v = v3.len(e.vel);
  if (v < 1e-6) return;
  // A packet a few de Broglie wavelengths long, crests square to its motion. Drawn as a flat slice
  // through the electron, facing you, worked out on a grid like the orbitals: crests show as clean
  // bright bands, coloured by the wave's phase.
  const lam = 2 * Math.PI * S.HBAR / (S.ME * v), k = 2 * Math.PI / lam, w = 0.5 * S.ME * v * v / S.HBAR;
  const u = v3.scale(e.vel, 1 / v), eye = xr.session && xr.head ? xr.head.p : cam.p, look = v3.norm(v3.sub(e.pos, eye));
  let side = v3.cross(look, u); if (v3.len(side) < 0.2) side = v3.cross(u, Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  side = v3.norm(side);
  const sigS = 0.9 * lam, sigT = 0.7 * lam, h = lam / 9;
  for (let i = -24; i <= 24; i++) for (let j = -15; j <= 15; j++) {
    const sp = i * h, tp = j * h, env = Math.exp(-(sp * sp / (2 * sigS * sigS) + tp * tp / (2 * sigT * sigT)));
    if (env < 0.05) continue;
    const ph = k * sp - w * t, crest = 0.5 + 0.5 * Math.cos(ph);
    dots.dot(v3.add(e.pos, v3.add(v3.scale(u, sp), v3.scale(side, tp))), phaseColor(ph), 0.45 * env * (0.15 + 0.85 * crest), h * 2);
  }
}
// The cloud of an exact state: dots drawn where |ψ|² says the electron is likely to be found,
// coloured by the wave's phase. Worked out once per state from the radial tables.
function sampleCloud(n, l, m, N) {
  const key = `${n},${l},${m}`;
  if (G.clouds.has(key)) return G.clouds.get(key);
  const T = H.orbitalTable(n, l, m), J = H.TABLE_N, cdf = new Float64Array(J);
  for (let j = 1; j < J; j++) {
    const r = T.rmax * (j / (J - 1)) ** 2, dr = 2 * T.rmax * j / ((J - 1) ** 2);
    cdf[j] = cdf[j - 1] + T.table[j] ** 2 * r * r * dr;
  }
  let maxP = 0; for (let i = 0; i <= 200; i++) maxP = Math.max(maxP, H.nlegendre(l, Math.abs(m), -1 + i / 100) ** 2);
  const pts = [];
  for (let i = 0; i < N; i++) {
    const want = Math.random() * cdf[J - 1];
    let lo = 0, hi = J - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cdf[mid] < want) lo = mid; else hi = mid; }
    const f = (want - cdf[lo]) / Math.max(1e-30, cdf[hi] - cdf[lo]), jj = lo + f;
    const rA0 = T.rmax * (jj / (J - 1)) ** 2;
    let x, P;
    for (let k = 0; k < 400; k++) { x = 2 * Math.random() - 1; P = H.nlegendre(l, Math.abs(m), x); if (Math.random() * maxP <= P * P) break; }
    const ph = 2 * Math.PI * Math.random(), s = Math.sqrt(1 - x * x), Rv = T.table[Math.min(J - 1, Math.round(jj))];
    const r = rA0 * S.A0;
    pts.push({ p: [r * s * Math.cos(ph), r * x, r * s * Math.sin(ph)], phase: m * ph + (Rv * P < 0 ? Math.PI : 0) });
  }
  G.clouds.set(key, pts);
  return pts;
}
// The cloud of a state, drawn as a cross-section: a flat slice through the nucleus, facing you, with
// |ψ|² worked out on a grid across it, so every shell and lobe shows as a clean band of colour.
// The slice's edge is outlined.
function drawCloud(n, l, centre, axis, alpha, t) {
  const m = l, T = H.orbitalTable(n, l, m), J = H.TABLE_N;
  const y = v3.norm(axis), x = v3.norm(v3.cross(Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], y)), z = v3.cross(x, y);
  const eye = xr.session && xr.head ? xr.head.p : cam.p, look = v3.norm(v3.sub(centre, eye));
  const a = v3.norm(v3.cross(look, Math.abs(look[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), b = v3.cross(a, look);
  const Rr = T.rmax * S.A0, NG = COARSE ? 64 : 96, h = 2 * Rr / NG;
  const cells = [];
  let peak = 0;
  for (let i = 0; i < NG; i++) for (let j = 0; j < NG; j++) {
    const u = -Rr + (i + 0.5) * h, w = -Rr + (j + 0.5) * h, r = Math.hypot(u, w);
    if (r > Rr) continue;
    const off = v3.add(v3.scale(a, u), v3.scale(b, w));
    const lx = v3.dot(off, x), ly = v3.dot(off, y), lz = v3.dot(off, z), rA0 = r / S.A0;
    const jj = (J - 1) * Math.sqrt(rA0 / T.rmax), j0 = Math.min(J - 2, Math.floor(jj)), f = jj - j0;
    const R = T.table[j0] * (1 - f) + T.table[j0 + 1] * f, P = H.nlegendre(l, m, r > 1e-9 ? ly / r : 1);
    const amp = R * P, d = amp * amp;
    if (d > peak) peak = d;
    cells.push(off, d, m * Math.atan2(lz, lx) + (amp < 0 ? Math.PI : 0));
  }
  for (let k = 0; k < cells.length; k += 3) {
    const v = Math.sqrt(cells[k + 1] / (peak || 1));     // square root lifts the faint outer shells
    if (v < 0.03) continue;
    dots.dot(v3.add(centre, cells[k]), phaseColor(cells[k + 2]), alpha * 1.6 * v, h * 2.2);
  }
  let prev = null;
  for (let k = 0; k <= 64; k++) {
    const q = 2 * Math.PI * k / 64, p = v3.add(centre, v3.add(v3.scale(a, Rr * Math.cos(q)), v3.scale(b, Rr * Math.sin(q))));
    if (prev) lines.seg(prev, p, COL.lav, 0.18);
    prev = p;
  }
}
// The electron itself inside a settled atom, moved the pilot-wave way: it goes where the wave's phase
// sends it. In a state like this the phase turns only around the axis, so the electron circles the
// axis at speed mħ/(mₑρ), keeping its distance; with m = 0 (an s state) it sits still.
function drawBohmElectron(atom, centre) {
  const key = `${atom.n},${atom.l}`;
  if (!atom.bohm || atom.bohm.key !== key) {
    const pts = sampleCloud(atom.n, atom.l, atom.l, 3000), q = pts[(Math.random() * pts.length) | 0];
    atom.bohm = { key, p: [...q.p], t: G.sim.t };
  }
  const B = atom.bohm, dt = G.sim.t - B.t, rho2 = B.p[0] ** 2 + B.p[2] ** 2;
  B.t = G.sim.t;
  if (rho2 > 0 && atom.l > 0) {
    const ang = atom.l * S.HBAR / (S.ME * rho2) * dt, c = Math.cos(ang), s = Math.sin(ang);
    B.p = [B.p[0] * c - B.p[2] * s, B.p[1], B.p[0] * s + B.p[2] * c];
  }
  const y = v3.norm(atom.axis), x = v3.norm(v3.cross(Math.abs(y[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], y)), z = v3.cross(x, y);
  const pos = v3.add(centre, v3.add(v3.scale(x, B.p[0]), v3.add(v3.scale(y, B.p[1]), v3.scale(z, B.p[2]))));
  dots.dot(pos, COL.minus, 0.9, Math.max(0.01, orbitR(atom.n) * 0.05));
  dots.dot(pos, COL.minus, 0.7, -4);
}
function buildScene(now) {
  lines.clear(); dots.clear();
  const sim = G.sim, t = sim.t;
  drawSphere();
  if (G.magnet) drawMagnet();
  drawFieldLines();
  const p = G.proton;
  if (G.showProton) {
    // The proton itself is 1.7 femtometres across: far too small to see. The glow marks where it is.
    dots.dot(p.pos, COL.plus, p.q ? 0.95 : 0.5, p.atom ? Math.min(1.6, 0.12 * orbitR(p.atom.n)) : 1.6);
    dots.dot(p.pos, [1, 0.8, 0.95], 0.9, -5);
  }
  if (p.atom) {
    const T = G.timelapse;
    if (T && T.prev && T.morph < 1) drawCloud(T.prev.n, T.prev.l, p.pos, T.axis, 0.35 * (1 - T.morph), t);
    drawCloud(p.atom.n, p.atom.l, p.pos, p.atom.axis, 0.35 * (T && T.prev ? T.morph : 1), t);
    drawBohmElectron(p.atom, p.pos);
  }
  for (const e of sim.ps) {
    if (!e.alive || e.kind !== 'electron') continue;
    // Trails only while it is near the proton and swinging round it.
    let tr = G.trails.get(e.id); if (!tr) G.trails.set(e.id, tr = []);
    const near = v3.len(v3.sub(e.pos, p.pos)) < 70;
    if (near && (!tr.length || v3.len(v3.sub(e.pos, tr[tr.length - 1])) > 0.4)) { tr.push([...e.pos]); if (tr.length > 500) tr.shift(); }
    if (!near && tr.length) tr.shift();
    for (let i = 1; i < tr.length; i++) lines.seg(tr[i - 1], tr[i], COL.minus, 0.5 * i / tr.length, 0.5 * (i + 1) / tr.length);
    const b = e.bound && e.bound.said ? e.bound : null;
    if (b) drawCloud(Math.round(b.n), b.l, b.p.pos, b.axis, 0.25, t);
    else drawMatterWave(e, t);
    // Brighter the more energy it carries relative to the proton: a held electron glows more as it
    // is nudged up toward the edge of its level.
    const glow = b ? 0.55 + 0.45 * Math.min(1, b.n / 40) : 0.9;
    dots.dot(e.pos, COL.minus, glow, 1.1);
    dots.dot(e.pos, COL.minus, glow * 0.8, -4);
    dots.dot(e.pos, [0.75, 0.88, 1], 0.9, -5);      // bright core, matching the proton's
    // Light from a turning charge: rays that leave the system, sent off in the real pattern (strongest
    // square to the push, none along it). More rays the more power; whole photons are drawn bolder.
    if (e.P > 0 && e.a && e.omega > 0) {
      const lp = Math.log10(e.P / 1e-16);
      if (lp > 0 && Math.random() < Math.min(0.5, 0.04 * lp)) G.rays.push({ pos: [...e.pos], dir: S.dipoleDir(Math.random, e.a), eV: S.HBAR * e.omega, born: now, flow: true });
    }
  }
  if (G.gunOn && G.aim && !G.timelapse) lines.strip(G.aim.pts, COL.minus, 0.25, true);
  G.rays = G.rays.filter(r => drawRay(r, now));
}

// ---------------------------------------------------------------------------------------------
// Gauges
// ---------------------------------------------------------------------------------------------
function updateHud() {
  const sim = G.sim;
  const free = sim.ps.filter(e => e.alive && e.kind === 'electron' && !(e.bound && e.bound.said));
  const atoms = sim.ps.filter(p => p.kind === 'proton' && (p.atom || p.q === 0)).length;
  $('cHp').textContent = sim.ps.filter(p => p.alive && p.kind === 'proton' && p.q > 0).length;
  $('cH').textContent = atoms;
  $('cE').textContent = free.length;
  // Temperature from the free electrons' energy far from the proton; pressure from the ideal gas law.
  if (free.length) {
    const Em = free.reduce((a, e) => a + Math.max(0, 0.5 * S.ME * v3.dot(e.vel, e.vel) + S.electronPotential(sim, e.pos, e)), 0) / free.length;
    const T = 2 / 3 * Em / KB, P = free.length * 1.380649e-23 * T / VOL_M3;
    $('tOut').textContent = `${fmt(T, 0)} K`;
    $('pOut').textContent = P < 0.01 ? `${P.toExponential(1)} Pa` : `${fmt(P, 3)} Pa`;
  } else { $('tOut').textContent = '–'; $('pOut').textContent = '0 Pa'; }
  $('phOut').textContent = fmtInt(G.photons);
  $('timeOut').textContent = G.timelapse ? `${fmtReal(G.timelapse.shownT)} (time-lapse)` : fmtPs(sim.t);
  $('speedOut').textContent = G.timelapse ? 'time-lapse' : `${fmt(PS_PER_S * SPEEDS[G.speed] * (G.slowed ? 0.3 : 1), 2)} ps per second${G.slowed ? ' (slowed: close pass)' : ''}`;
  if (G.gunOn) {
    const a = G.aim;
    $('oddsOut').textContent = G.timelapse ? '' : !a ? '' : a.locked
      ? `Catch by light: 1 in ${a.expectCatch > 0 ? fmtInt(1 / (S.PHOTON_BOOST * a.expectCatch)) : '∞'}`
      : 'Aim near the proton to line up a pass';
  }
  $('crosshair').classList.toggle('on', !!(G.aim && G.aim.locked));
  // The H⁺ label sits just above the proton.
  const tag = $('tagP');
  if (G.tagOn && G.showProton && !xr.session) {
    const v = view(), q = M.transformPoint(v.VP, G.proton.pos), w = v.VP[3] * G.proton.pos[0] + v.VP[7] * G.proton.pos[1] + v.VP[11] * G.proton.pos[2] + v.VP[15];
    if (w > 0) {
      tag.hidden = false; tag.textContent = G.hold ? `H · n = ${G.hold.n} · ${orbitalName(G.hold.n, G.hold.l)}` : G.proton.atom ? `H · ${orbitalName(G.proton.atom.n, G.proton.atom.l)}` : 'H⁺';
      tag.style.left = `${(q[0] / w * 0.5 + 0.5) * innerWidth}px`; tag.style.top = `${(1 - (q[1] / w * 0.5 + 0.5)) * innerHeight}px`;
    } else tag.hidden = true;
  } else tag.hidden = true;
}
function setSpeed(i) {
  G.speed = i;
  const box = $('speeds'); box.textContent = '';
  SPEEDS.forEach((s, k) => { const b = document.createElement('button'); b.textContent = `×${s}`; b.setAttribute('aria-pressed', String(k === i)); b.onclick = () => setSpeed(k); box.append(b); });
}
for (const b of document.querySelectorAll('.minBtn')) b.addEventListener('click', () => { const p = b.parentElement; p.classList.toggle('collapsed'); b.textContent = p.classList.contains('collapsed') ? '+' : '–'; });

// ---------------------------------------------------------------------------------------------
// Flying and looking
// ---------------------------------------------------------------------------------------------
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.tagName === 'BUTTON' && (e.code === 'Space' || e.code === 'Enter')) return;
  keys.add(e.code);
  if (e.code === 'Space') { e.preventDefault(); fire(); }
  if (e.code === 'Enter' && !$('nextBtn').hidden) next();
});
addEventListener('keyup', e => keys.delete(e.code));
for (const b of document.querySelectorAll('#dpad button')) {
  const k = b.dataset.k;
  const on = ev => { ev.preventDefault(); keys.add(k); b.classList.add('held'); }, off = () => { keys.delete(k); b.classList.remove('held'); };
  b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('pointerleave', off);
}
const THRUST = 220;   // nm/s² of play
function fly(dt) {
  const { f, r } = camBasis();
  let m = [0, 0, 0];
  if (keys.has('KeyW')) m = v3.add(m, f); if (keys.has('KeyS')) m = v3.sub(m, f);
  if (keys.has('KeyD')) m = v3.add(m, r); if (keys.has('KeyA')) m = v3.sub(m, r);
  if (keys.has('KeyQ')) m = v3.add(m, [0, 1, 0]); if (keys.has('KeyE')) m = v3.sub(m, [0, 1, 0]);
  if (keys.has('ArrowLeft')) cam.yaw -= 1.2 * dt; if (keys.has('ArrowRight')) cam.yaw += 1.2 * dt;
  if (keys.has('ArrowUp')) cam.pitch = Math.min(1.5, cam.pitch + dt); if (keys.has('ArrowDown')) cam.pitch = Math.max(-1.5, cam.pitch - dt);
  cam.v = v3.add(cam.v, v3.scale(m, THRUST * dt));
  if (keys.has('KeyX')) cam.v = v3.scale(cam.v, Math.max(0, 1 - 4 * dt));
  cam.v = v3.scale(cam.v, Math.max(0, 1 - 0.6 * dt));
  cam.p = v3.add(cam.p, v3.scale(cam.v, dt));
  const C = G.sim.centre, rel = v3.sub(cam.p, C), d = v3.len(rel); if (d > S.R_SYS - 2) cam.p = v3.add(C, v3.scale(rel, (S.R_SYS - 2) / d));   // the ship stays inside
}
let drag = null;
const canvas = $('gl');
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
  cam.yaw += dx * 0.004; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch - dy * 0.004));
});
canvas.addEventListener('pointerup', e => {
  // A plain click (not a drag) while the story is still typing shows the whole text at once.
  if (drag && drag.moved < 6 && e.button === 0 && typing.shown < typing.full.length) typing.shown = typing.full.length;
  drag = null;
});   // looking only: firing is always a deliberate press of FIRE (or Space)
function view() {
  const { f, r, u } = camBasis();
  const P = M.perspective(cam.fov, innerWidth / innerHeight, 0.01, 2000), V = M.viewFromBasis(cam.p, r, u, f);
  const VP = M.multiply(P, V);
  return { VP, invVP: M.invert(VP), focal: P[5], viewport: [0, 0, canvas.width, canvas.height] };
}

// ---------------------------------------------------------------------------------------------
// The loop. Time never stops; if the device can't keep up, the system simply runs slower.
// ---------------------------------------------------------------------------------------------
let last = performance.now();
// The system follows the proton: its centre, the magnet's tube and your ship move along with the
// proton's drift, so it stays in the middle. Nothing inside depends on where the system is.
function follow() {
  const sim = G.sim, d = v3.sub(G.proton.pos, sim.centre);
  if (!d[0] && !d[1] && !d[2]) return;
  sim.centre = [...G.proton.pos];
  if (sim.Bzone) { sim.Bzone.y = sim.centre[1]; sim.Bzone.z = sim.centre[2]; }
  cam.p = v3.add(cam.p, d);
  if (G.glide) { G.glide.from = v3.add(G.glide.from, d); G.glide.to = v3.add(G.glide.to, d); }
}
function update(dt) {
  if (!$('startBox').hidden) return;
  typeStep(dt);
  if (!xr.session) fly(dt);
  if (G.glide) glideStep(dt);
  if (G.timelapse) { timelapseStep(dt); handleEvents(); return; }
  // The system sends the next electron only once every one it sent before has left (or been caught).
  // ...and none at all while an electron is caught on the proton.
  if (G.trapsOn && !G.hold && !G.sim.ps.some(e => e.alive && e.trap && !(e.bound && e.bound.said))) {
    if (G.nextTrap < 0) G.nextTrap = G.sim.t + 2;
    else if (G.sim.t >= G.nextTrap) { trapElectron(); G.nextTrap = -1; }
  }
  if (G.sim.ps.length > 40) G.sim.ps = G.sim.ps.filter(p => p.alive);
  const t0 = performance.now();
  // Time runs at the chosen speed, slowing (never stopping) only while an electron is close to the
  // proton or atom, so close interactions can be seen.
  const p = G.proton, zone = (G.hold ? orbitR(G.hold.n) : 0) + 20;
  let close = false;
  for (const e of G.sim.ps) if (e.alive && e.kind === 'electron' && (!G.hold || e !== G.hold.e)) {
    const d = v3.len(v3.sub(e.pos, p.pos));
    if (d < zone) close = true;
    if (e.shot && d < 25) { e.nearProton = true; if (BEATS[G.beat].id === 'side' || BEATS[G.beat].id === 'sideHint') startBeat(beatIndex('three')); }
  }
  G.slowed = close;
  S.step(G.sim, PS_PER_S * SPEEDS[G.speed] * (close ? 0.3 : 1) * dt, 30000);
  follow();
  G.stepMs = performance.now() - t0;
  handleEvents();
  // Field lines and the aim path are refreshed a few times a second.
  G.fieldT -= dt; if (G.fieldT <= 0) { G.fieldLines = traceFieldLines(); G.fieldT = 1 / 20; }
  G.aimT -= dt;
  if (G.gunOn && G.aimT <= 0) { const s = shotFrom(); G.aim = { ...S.predict(G.sim, s.muzzle, s.vel, 40, 300, 12000), locked: s.locked }; G.aimT = 0.3; }
}
function frame(now) {
  if (xr.session) return;
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  update(dt);
  renderer.resize();
  buildScene(now / 1000);
  updateHud();
  renderer.draw([view()], lines, dots);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------------------------
// VR (WebXR). 1 metre in the headset is 1 nanometre, so the system is a sphere 300 m across.
// Left stick: fly where you look. Right stick: turn, rise and sink. Trigger: fire.
// A / B: more or less energy. X: Next. Y: game speed. Left grip: brake.
// ---------------------------------------------------------------------------------------------
const xr = { session: null, ref: null, head: null, aim: null, buttons: {}, panelCanvas: document.createElement('canvas'), panelVersion: 0, panelT: 0 };
xr.panelCanvas.width = 1024; xr.panelCanvas.height = 560;
function panelDirty() { xr.panelT = 0; }
async function vrSupported() { try { return !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-vr')); } catch { return false; } }
async function toggleVR() {
  if (xr.session) { xr.session.end(); return; }
  if (!(await vrSupported())) { $('vrNote').hidden = false; return; }
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
    await renderer.gl.makeXRCompatible();
    session.updateRenderState({ baseLayer: new XRWebGLLayer(session, renderer.gl), depthNear: 0.01, depthFar: 2000 });
    xr.ref = await session.requestReferenceSpace('local');
    xr.session = session;
    begin();
    $('doneBox').hidden = true;
    session.addEventListener('select', ev => { if (ev.inputSource.handedness !== 'left') fire(); });
    session.addEventListener('end', () => { xr.session = null; xr.head = null; xr.aim = null; last = performance.now(); requestAnimationFrame(frame); });
    last = performance.now();
    session.requestAnimationFrame(xrFrame);
  } catch (err) { console.error(err); $('vrNote').textContent = `Couldn't start VR: ${err.message}`; $('vrNote').hidden = false; }
}
const shipMatrix = () => M.translateRotY(cam.p, -cam.yaw);
function poseToWorld(ship, t) {
  const m = t.matrix;
  return { o: M.transformPoint(ship, [t.position.x, t.position.y, t.position.z]), d: v3.norm(M.transformDir(ship, [-m[8], -m[9], -m[10]])),
    u: v3.norm(M.transformDir(ship, [m[4], m[5], m[6]])), r: v3.norm(M.transformDir(ship, [m[0], m[1], m[2]])) };
}
function xrInput(frame, dt) {
  let move = [0, 0, 0]; xr.aim = null;
  const ship = shipMatrix();
  for (const src of xr.session.inputSources) {
    const gp = src.gamepad, hand = src.handedness;
    if (hand === 'right' || (!xr.aim && hand !== 'left')) { const pose = frame.getPose(src.targetRaySpace, xr.ref); if (pose) { const w = poseToWorld(ship, pose.transform); xr.aim = { o: w.o, d: w.d }; } }
    if (hand === 'left') { const pose = src.gripSpace && frame.getPose(src.gripSpace, xr.ref); xr.leftGrip = pose ? poseToWorld(ship, pose.transform) : null; }
    if (!gp) continue;
    const ax = gp.axes.length >= 4 ? [gp.axes[2], gp.axes[3]] : [gp.axes[0] || 0, gp.axes[1] || 0];
    const dz = v => (Math.abs(v) < 0.15 ? 0 : v), pressed = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
    const edge = (key, i) => { const p = pressed(i), was = xr.buttons[key]; xr.buttons[key] = p; return p && !was; };
    if (hand === 'left') {
      if (xr.head) move = v3.add(move, v3.add(v3.scale(xr.head.f, -dz(ax[1])), v3.scale(xr.head.r, dz(ax[0]))));
      if (edge('X', 4)) next();
      if (edge('Y', 5)) setSpeed((G.speed + 1) % SPEEDS.length);
      xr.brake = pressed(1);
    } else {
      cam.yaw += dz(ax[0]) * 1.5 * dt;
      move = v3.add(move, [0, -dz(ax[1]), 0]);
      if (edge('A', 4)) $('eUp').click();
      if (edge('B', 5)) $('eDown').click();
    }
  }
  cam.v = v3.add(cam.v, v3.scale(move, THRUST * dt));
  if (xr.brake) cam.v = v3.scale(cam.v, Math.max(0, 1 - 4 * dt));
  cam.v = v3.scale(cam.v, Math.max(0, 1 - 0.6 * dt));
  cam.p = v3.add(cam.p, v3.scale(cam.v, dt));
}
function xrFrame(t, frame) {
  const session = frame.session;
  if (xr.session !== session) return;
  session.requestAnimationFrame(xrFrame);
  const dt = Math.min(0.05, Math.max(0, (t - last) / 1000)); last = t;
  const pose = frame.getViewerPose(xr.ref);
  if (!pose) return;
  xrInput(frame, dt);
  const ship = shipMatrix(), invShip = M.invert(ship), h = poseToWorld(ship, pose.transform);
  xr.head = { p: h.o, f: h.d, r: h.r, u: h.u };
  update(dt);
  buildScene(t / 1000);
  updateHud();
  const layer = session.renderState.baseLayer, gl = renderer.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
  gl.clearColor(0.004, 0.006, 0.012, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const views = pose.views.map(v => {
    const vp = layer.getViewport(v);
    const VP = M.multiply(v.projectionMatrix, M.multiply(v.transform.inverse.matrix, invShip));
    return { viewport: [vp.x, vp.y, vp.width, vp.height], VP, focal: v.projectionMatrix[5] };
  });
  renderer.draw(views, lines, dots, vrPanel(dt));
}
function vrPanel(dt) {
  xr.panelT -= dt;
  if (xr.panelT <= 0) { drawPanelCanvas(); xr.panelT = 0.2; xr.panelVersion++; }
  const W = 0.5, Hh = W * xr.panelCanvas.height / xr.panelCanvas.width;
  let c, r, u;
  if (xr.leftGrip) {
    const g = xr.leftGrip, toHead = v3.norm(v3.sub(xr.head.p, g.o));
    r = v3.norm(v3.cross([0, 1, 0], toHead)); u = v3.cross(toHead, r); c = v3.add(g.o, v3.scale(u, 0.25));
  } else { const f = xr.head.f; r = xr.head.r; u = v3.norm(v3.cross(r, f)); c = v3.add(xr.head.p, v3.add(v3.scale(f, 0.9), v3.scale(u, -0.35))); }
  const o = v3.sub(c, v3.add(v3.scale(r, W / 2), v3.scale(u, Hh / 2)));
  return { canvas: xr.panelCanvas, version: xr.panelVersion, o, x: v3.scale(r, W), y: v3.scale(u, Hh) };
}
function wrap(g, text, x, y, maxW, lh) {
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(' ')) { const t = line ? `${line} ${w}` : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; }
    g.fillText(line, x, y); y += lh;
  }
  return y;
}
function drawPanelCanvas() {
  const c = xr.panelCanvas, g = c.getContext('2d'), W = c.width, Hc = c.height;
  g.clearRect(0, 0, W, Hc);
  g.fillStyle = 'rgba(8,14,26,0.88)'; g.strokeStyle = 'rgba(47,227,230,0.5)'; g.lineWidth = 3;
  g.beginPath(); g.roundRect ? g.roundRect(2, 2, W - 4, Hc - 4, 18) : g.rect(2, 2, W - 4, Hc - 4); g.fill(); g.stroke();
  g.fillStyle = '#2fe3e6'; g.font = '700 24px system-ui, sans-serif'; g.fillText('ALCHEMFIGHTER · LEVEL 1 · OPPOSITES ATTRACT', 28, 44);
  g.fillStyle = '#d6e2ee'; g.font = '27px system-ui, sans-serif';
  let y = wrap(g, G.done ? $('doneText').textContent : typing.full, 28, 90, W - 56, 34);
  g.font = '24px ui-monospace, monospace'; g.fillStyle = '#5cf29a'; if ($('goal').textContent) y = wrap(g, $('goal').textContent, 28, y + 6, W - 56, 30);
  g.fillStyle = '#ffe94d'; wrap(g, `Gun ${G.energy} meV · ${$('oddsOut').textContent}`, 28, Hc - 70, W - 56, 30);
  g.fillStyle = '#8a9db1'; g.font = '21px ui-monospace, monospace';
  g.fillText(`H⁺ ${$('cHp').textContent}  H ${$('cH').textContent}  e⁻ ${$('cE').textContent} · ${$('tOut').textContent} · X: Next · Y: speed · A/B: energy`, 28, Hc - 24);
}

// ---------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------
function begin() { $('startBox').hidden = true; $('story').hidden = false; if (G.beat < 0) startBeat(0); }
// Phones start with the gauges folded down to the census, to keep the screen clear.
if (matchMedia('(max-width: 760px)').matches) { $('gauges').classList.add('collapsed'); $('gauges').querySelector('.minBtn').textContent = '+'; }
$('startBtn').addEventListener('click', begin);
$('againBtn').addEventListener('click', () => { $('doneBox').hidden = true; $('gun').hidden = true; G.tagOn = false; restart(); startBeat(0); });
for (const id of ['vrBtn', 'vrBtn2']) $(id).addEventListener('click', toggleVR);
restart();
// Test hook for automated browser checks. Harmless for players.
window.__oa = { get G() { return G; }, cam, fire, next, startBeat, setSpeed, startTimelapse, magnetOn, trapElectron, S, beatIndex };
requestAnimationFrame(frame);
