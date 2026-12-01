// The physics of "Opposites Attract", in one set of rules (no DOM, no drawing):
//   1. Every proton and free electron is a point charge. Each step it is pushed by the Coulomb pull or
//      push of every other charge and by the magnet's force on a moving charge (q v × B), moved with
//      the Boris method (the standard magnet-safe step of plasma codes), with steps made short enough
//      for the closest pass.
//   2. A charge that turns gives off light at the Larmor rate, P = (2/3)·ke·a²/c³. Light is only ever
//      given off in whole photons of energy ħω, where ω is how fast the charge is turning, so each step
//      a photon leaves with chance P·dt/(ħω), exactly as the forces give it (no boost), and its
//      energy is taken from the electron's motion. This is Kramers' semiclassical picture.
//   3. Nothing else decides a catch: an electron whose energy relative to the proton falls below zero
//      stays, because it no longer has the energy to leave. Light carrying energy off is a catch by
//      light; another electron carrying it off is a three-body catch.
//   4. Paths of points are trustworthy for loosely held electrons (high n). Below N_FREEZE the electron
//      is handed to hydrogen's exact states (hydrogen.js): the atom becomes neutral, and its level and
//      shape come from the electron's energy and angular momentum at that moment.
// Units: nm, ps, eV, charge in e, mass in eV·ps²/nm², magnetic field in tesla.

export const C = 299792.458;          // nm/ps
export const HBAR = 6.582119569e-4;   // eV·ps
export const KE = 1.43996448;         // eV·nm, e²/(4πε₀)
export const ME = 510998.95 / (C * C);
export const MP = 938272088.16 / (C * C);
export const A0 = 0.0529177;          // nm
export const RY = 13.605693;          // eV
export const QB = 1e-6;               // eV/nm of force per (e · nm/ps · T)
export const T_AU_PS = 2.4188843e-5;  // ps per atomic unit of time
export const R_SYS = 600;             // nm, the system's radius (it is 1.2 µm across)
export const EXIT_R = R_SYS + 20;     // electrons this far out have left and are removed
export const PHOTON_BOOST = 1;        // light comes only from the computed forces: nothing is boosted
export const N_FREEZE = 4;            // at and below this level the electron is handled as a wave
export const N_CAUGHT_MAX = 40;       // above this the orbit is wider than the system: not yet a catch
// An electron is never a sharper point than its own wave allows: no closer to a proton than about a Bohr
// radius. So the pull is softened inside A0 (Plummer softening, force and energy kept consistent).
// Only passes that come within a few hundredths of a nanometre feel it, and those are in the quantum
// regime anyway, where the exact states take over.
export const EPS2 = 0.0529177 ** 2;

const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
export { v3 };

let nextId = 1;
export function createSim(opts = {}) {
  return { t: 0, ps: [], B: opts.B || [0, 0, 0], Bzone: opts.Bzone || null, centre: opts.centre || [0, 0, 0], rng: opts.rng || Math.random, boost: opts.boost ?? PHOTON_BOOST, events: [], substeps: 0 };
}
export function addProton(sim, pos = [0, 0, 0], vel = [0, 0, 0]) {
  const p = { id: nextId++, kind: 'proton', q: 1, m: MP, pos: [...pos], vel: [...vel], alive: true, atom: null };
  sim.ps.push(p); dirty(sim); return p;
}
export function addElectron(sim, pos, vel, extra = {}) {
  const e = { id: nextId++, kind: 'electron', q: -1, m: ME, pos: [...pos], vel: [...vel], alive: true, a: [0, 0, 0], P: 0, omega: 0, bound: null, born: sim.t, lastPhoton: -1, ...extra };
  sim.ps.push(e); dirty(sim); return e;
}
// Cached fields are stale whenever a charge appears, leaves or changes.
export function dirty(sim) { for (const p of sim.ps) p.f = null; }
export const speedOf = E => Math.sqrt(2 * E / ME);   // nm/ps for an electron of energy E (eV)
// Potential energy (eV) a lone electron would have at x, from every charge but `skip`.
export function electronPotential(sim, x, skip = null) {
  let U = 0;
  for (const p of sim.ps) {
    if (!p.alive || p === skip || !p.q) continue;
    const d = v3.sub(x, p.pos); U -= KE * p.q / Math.sqrt(v3.dot(d, d) + EPS2);
  }
  return U;
}
// The speed an electron has at x if it came in from far away with energy E: it has already fallen in
// (or climbed up) to get there, so starting it with only E would quietly change its energy.
export const arrivalSpeed = (sim, x, E) => Math.sqrt(2 * Math.max(1e-6, E - electronPotential(sim, x)) / ME);

// The electric field (eV/nm per unit charge) at x from every charge except `skip`.
export function fieldAt(sim, x, skip = null) {
  let E = [0, 0, 0];
  for (const p of sim.ps) {
    if (!p.alive || p === skip || !p.q) continue;
    const d = v3.sub(x, p.pos), r2 = v3.dot(d, d) + EPS2;
    E = v3.add(E, v3.scale(d, KE * p.q / (r2 * Math.sqrt(r2))));
  }
  return E;
}

// The magnet's field where a charge is. With a zone, the field fills a straight tube along x
// (centre y, z and radius r, in nm) and is zero outside, like the inside of a long, perfect coil.
// A field that is the same all along x and changes only across it has no ends inside the system,
// so it obeys Maxwell's equations; its sharp wall stands for a coil no real material could make.
export function bAt(sim, pos) {
  const z = sim.Bzone;
  if (!z) return sim.B;
  const dy = pos[1] - z.y, dz = pos[2] - z.z;
  return dy * dy + dz * dz <= z.r * z.r ? sim.B : null;
}

function stepLength(sim, charged, left) {
  let dt = Math.min(left, 0.05);
  const Bm = v3.len(sim.B);
  if (Bm > 0) dt = Math.min(dt, 0.05 * ME / (QB * Bm));   // a twentieth of a radian of circling
  for (let i = 0; i < charged.length; i++) for (let j = i + 1; j < charged.length; j++) {
    const a = charged[i], b = charged[j];
    if (a.kind === 'proton' && b.kind === 'proton') continue;
    const d = v3.sub(a.pos, b.pos), r = Math.sqrt(v3.dot(d, d) + EPS2);
    const vr = v3.len(v3.sub(a.vel, b.vel)), vff = Math.sqrt(2 * KE / (ME * r));
    dt = Math.min(dt, 0.02 * r / (vr + vff));
  }
  return Math.max(dt, 1e-9);
}

// Moves everything forward by dt (ps). Returns false if it ran out of steps (the caller slows the game).
export function step(sim, dt, maxSub = 40000) {
  let left = dt, n = 0;
  while (left > 1e-12) {
    const charged = sim.ps.filter(p => p.alive && p.q);
    if (!charged.length) { sim.t += left; break; }
    const h = stepLength(sim, charged, left);
    // Velocity Verlet with the Boris turn in the middle: half electric kick, magnetic turn, drift,
    // then the other half kick with the field at the new place. Positions and speeds stay in step,
    // so the energy we read off is the true one.
    for (const p of charged) if (!p.f) p.f = fieldAt(sim, p.pos, p);
    const v0s = charged.map(p => p.vel);
    for (const p of charged) {
      const k = p.q / p.m;
      let vm = v3.add(p.vel, v3.scale(p.f, k * h / 2));
      const B = bAt(sim, p.pos);
      if (B && (B[0] || B[1] || B[2])) {
        const t = v3.scale(B, k * QB * h / 2), s = v3.scale(t, 2 / (1 + v3.dot(t, t)));
        const vp = v3.add(vm, v3.cross(vm, t));
        vm = v3.add(vm, v3.cross(vp, s));
      }
      p.vel = vm; p.pos = v3.add(p.pos, v3.scale(vm, h));
    }
    for (const p of charged) p.f = fieldAt(sim, p.pos, p);
    charged.forEach((p, i) => {
      p.vel = v3.add(p.vel, v3.scale(p.f, p.q / p.m * h / 2));
      if (p.kind === 'electron') radiate(sim, p, v3.scale(v3.sub(p.vel, v0s[i]), 1 / h), h);
    });
    sim.t += h; left -= h; n++;
    if (n >= maxSub) { sim.substeps += n; return false; }
  }
  sim.substeps += n;
  if (settle(sim)) dirty(sim);
  return true;
}

// Rule 2: light from a turning charge, in whole photons. A burst of turning that lasts about 1/ω
// gives light spread evenly over all frequencies up to ω (Kramers' spectrum), so each step the
// energy P·dt is shared evenly between ω_MIN and ω, photons are counted from it, and a photon's
// energy is drawn from that spread. Light below ω_MIN (0.1 meV) is too soft to matter here.
export const EV_MIN = 1e-4;
function radiate(sim, e, a, h) {
  const a2 = v3.dot(a, a), v2 = v3.dot(e.vel, e.vel);
  e.a = a; e.P = 2 / 3 * KE * a2 / (C * C * C);   // eV/ps
  // How fast the velocity changes, |a|/|v|: the turning rate on a circle, the inverse push time on a line.
  e.omega = v2 > 1e-12 ? Math.sqrt(a2 / v2) : 0;
  const top = HBAR * e.omega;
  if (!(top > EV_MIN) || !(e.P > 0)) return;
  const spread = Math.log(top / EV_MIN), count = e.P * h / top * spread;
  e.expect = (e.expect || 0) + count;   // photons nature would have given off so far (unboosted)
  // ...and how many of those carry more than e.need, the energy the electron has to lose to stay.
  if (e.need > 0 && top > e.need) e.expectCatch = (e.expectCatch || 0) + e.P * h / top * Math.log(top / e.need);
  if (sim.rng() >= Math.min(1, sim.boost * count)) return;
  const eps = EV_MIN * Math.exp(spread * sim.rng());   // even energy per frequency means log-even photon counts
  const K = 0.5 * ME * v2, take = Math.min(eps, 0.999 * K);
  e.vel = v3.scale(e.vel, Math.sqrt((K - take) / K));
  e.lastPhoton = sim.t;
  sim.events.push({ type: 'photon', t: sim.t, pos: [...e.pos], eV: take, dir: dipoleDir(sim.rng, a), from: e.id });
}
// A direction drawn from a turning charge's light pattern (strongest square to its acceleration).
export function dipoleDir(rng, a) {
  const ah = v3.norm(a);
  for (let i = 0; i < 50; i++) {
    const z = 2 * rng() - 1, ph = 2 * Math.PI * rng(), s = Math.sqrt(1 - z * z), u = [s * Math.cos(ph), s * Math.sin(ph), z];
    if (rng() < 1 - v3.dot(u, ah) ** 2) return u;
  }
  return [1, 0, 0];
}

// The electron's energy and angular momentum relative to a proton (reduced mass).
export function pairState(e, p) {
  const mu = ME * p.m / (ME + p.m), r = v3.sub(e.pos, p.pos), v = v3.sub(e.vel, p.vel), d = v3.len(r);
  const E = 0.5 * mu * v3.dot(v, v) - KE / Math.sqrt(d * d + EPS2);
  const L = v3.scale(v3.cross(r, v), mu / HBAR);   // in units of ħ
  return { E, L, r: d };
}
export const nOf = E => Math.sqrt(RY / -E);
export const lapPs = n => 2 * Math.PI * n * n * n * T_AU_PS;

// Rules 3 and 4: who is caught, freed, or handed to the exact states.
function settle(sim) {
  const protons = sim.ps.filter(p => p.alive && p.kind === 'proton' && p.q === 1);
  let changed = false;
  for (const e of sim.ps) {
    if (!e.alive || e.kind !== 'electron') continue;
    if (v3.len(v3.sub(e.pos, sim.centre)) > EXIT_R) { e.alive = false; changed = true; sim.events.push({ type: 'left', t: sim.t, e }); continue; }
    let best = null, bd = Infinity;
    for (const p of protons) { const d = v3.len(v3.sub(e.pos, p.pos)); if (d < bd) { bd = d; best = p; } }
    if (!best) { e.bound = null; continue; }
    const st = pairState(e, best);
    if (st.E < 0) {
      const n = nOf(st.E);
      if (n <= N_FREEZE) { freeze(sim, e, best, st); changed = true; continue; }
      if (!e.bound || e.bound.p !== best) e.bound = { p: best, since: sim.t, laps: 0, said: false, byLight: sim.t - e.lastPhoton < 2 };
      const b = e.bound;
      b.n = n; b.l = Math.min(Math.round(n) - 1, Math.max(0, Math.round(v3.len(st.L) - 0.5))); b.axis = v3.norm(st.L); b.E = st.E;
      b.laps += (sim.t - (b.lastT ?? sim.t)) / lapPs(n); b.lastT = sim.t;
      if (!b.said && b.laps >= 1 && n <= N_CAUGHT_MAX) { b.said = true; sim.events.push({ type: 'caught', t: sim.t, e, p: best, n: Math.round(n), l: b.l, byLight: b.byLight }); }
    } else if (e.bound) {
      if (e.bound.said) sim.events.push({ type: 'freed', t: sim.t, e, p: e.bound.p });
      e.bound = null;
    }
  }
  return changed;
}
// Hands a tightly held electron to hydrogen's exact states: its level from its energy, its shape
// (l, and the axis m is counted about) from its angular momentum. The atom is neutral from now on.
function freeze(sim, e, p, st) {
  const n = Math.max(1, Math.round(nOf(st.E)));
  const l = Math.min(n - 1, Math.max(0, Math.round(v3.len(st.L) - 0.5)));
  const M = p.m + ME;
  p.vel = v3.scale(v3.add(v3.scale(p.vel, p.m), v3.scale(e.vel, ME)), 1 / M);
  p.pos = v3.scale(v3.add(v3.scale(p.pos, p.m), v3.scale(e.pos, ME)), 1 / M);
  p.m = M; p.q = 0;
  p.atom = { n, l, m: l, axis: v3.len(st.L) > 1e-9 ? v3.norm(st.L) : [0, 1, 0], since: sim.t, byLight: sim.t - e.lastPhoton < 2 };
  e.alive = false;
  sim.events.push({ type: 'atom', t: sim.t, e, p, n, l, byLight: p.atom.byLight });
}

// Where an electron fired now would go, and how many photons nature would give off on the way
// (its odds of a catch by light). It runs the same rules on a copy of the system's protons with light
// turned off, so the aim path is what the shot will do unless a photon leaves or another electron interferes.
export function predict(sim, pos, vel, T = 12, maxPts = 200, maxSub = 60000) {
  const copy = createSim({ B: sim.B, Bzone: sim.Bzone, centre: sim.centre, boost: 0 });
  // Only the protons: the other electrons keep moving in ways the aim can't know, and leaving them
  // out keeps the aim cheap enough to redraw several times a second.
  for (const p of sim.ps) if (p.alive && p.q && p.kind === 'proton') copy.ps.push({ ...p, pos: [...p.pos], vel: [...p.vel], f: null, bound: null, expect: 0 });
  const e = addElectron(copy, pos, vel, { need: Math.max(EV_MIN, 0.5 * ME * v3.dot(vel, vel) + electronPotential(copy, pos)) }), pts = [[...pos]], protons = copy.ps.filter(p => p.kind === 'proton');
  let minR = Infinity, used = 0;
  while (copy.t < T && e.alive && pts.length < maxPts) {
    const before = copy.substeps;
    if (!step(copy, 0.02, maxSub - used)) break;
    used += copy.substeps - before;
    for (const p of protons) minR = Math.min(minR, v3.len(v3.sub(e.pos, p.pos)));
    if (v3.len(v3.sub(e.pos, pts[pts.length - 1])) > 1.5) pts.push([...e.pos]);
  }
  pts.push([...e.pos]);
  return { pts, expect: e.expect || 0, expectCatch: e.expectCatch || 0, minR, bound: !!e.bound || copy.events.some(ev => ev.type === 'atom') };
}
