import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from './sim.js';
import * as H from './hydrogen.js';

test('radial functions are normalised up to n = 30', () => {
  for (const [n, l] of [[1, 0], [2, 1], [7, 3], [30, 0], [30, 29]]) {
    const R = H.reach(n, l), N = 20000; let s = 0;
    for (let j = 1; j <= N; j++) { const r = R * (j / N) ** 2, dr = 2 * R * j / (N * N); s += H.radial(n, l, r) ** 2 * r * r * dr; }
    assert.ok(Math.abs(s - 1) < 2e-3, `${n},${l}: ${s}`);
  }
});
test('2p lives 1.6 ns and a round n = 30 about 2.2 ms', () => {
  assert.ok(Math.abs(1 / H.decays(2, 1)[0].A - 1.596e-9) < 0.01e-9);
  const t = 1 / H.decays(30, 29).reduce((a, b) => a + b.A, 0);
  assert.ok(t > 2.0e-3 && t < 2.4e-3, String(t));
});
test('an electron circles a 1 T field once every 35.7 ps', () => {
  const sim = S.createSim({ B: [1, 0, 0], boost: 0 });
  const e = S.addElectron(sim, [0, 0, 0], [0, 10, 0]);
  let t = 0, lastY = e.vel[1], crossings = [];
  while (t < 80) { S.step(sim, 0.01); t += 0.01; if (lastY < 0 && e.vel[1] >= 0) crossings.push(sim.t); lastY = e.vel[1]; }
  assert.ok(Math.abs(crossings[1] - crossings[0] - 35.72) < 0.1, String(crossings));
});
test('a round n = 30 orbit takes 4.1 ps and keeps its energy', () => {
  const sim = S.createSim({ boost: 0 });
  const p = S.addProton(sim);
  const r = 900 * S.A0, mu = S.ME * S.MP / (S.ME + S.MP), v = Math.sqrt(S.KE / (mu * r));
  const e = S.addElectron(sim, [r * S.MP / (S.MP + S.ME), 0, 0], [0, v * S.MP / (S.MP + S.ME), 0]);
  p.pos = [-r * S.ME / (S.MP + S.ME), 0, 0]; p.vel = [0, -v * S.ME / (S.MP + S.ME), 0];
  const E0 = S.pairState(e, p).E;
  for (let i = 0; i < 82; i++) S.step(sim, 0.05);
  const st = S.pairState(e, p);
  assert.ok(Math.abs(st.E / E0 - 1) < 1e-3, `${st.E} vs ${E0}`);
  assert.ok(Math.abs(S.nOf(st.E) - 30) < 0.05);
  assert.ok(Math.abs(S.lapPs(30) - 4.10) < 0.01);
});
test('a lone electron passing a proton keeps its energy and leaves', () => {
  const sim = S.createSim({ boost: 0 }); const p = S.addProton(sim);
  const x = [-60, 1, 0], e = S.addElectron(sim, x, [S.arrivalSpeed(sim, x, 0.004), 0, 0]);
  const E0 = S.pairState(e, p).E;
  for (let i = 0; i < 40; i++) S.step(sim, 0.05, 1e6);
  assert.ok(Math.abs(S.pairState(e, p).E / E0 - 1) < 1e-2);   // within 0.04 meV of 4 meV
  assert.ok(!sim.events.some(ev => ev.type === 'caught' || ev.type === 'atom'));
});
test('light can carry off the energy: with enough light a close pass is caught', () => {
  let caught = 0;
  for (let k = 0; k < 10 && !caught; k++) {
    const sim = S.createSim({ boost: 1e6 }); S.addProton(sim);
    const x = [-60, 0.3 + 0.1 * k, 0]; S.addElectron(sim, x, [S.arrivalSpeed(sim, x, 0.004), 0, 0]);
    for (let i = 0; i < 100 && !caught; i++) { S.step(sim, 0.05, 1e6); caught += sim.events.filter(ev => ev.type === 'atom' || ev.type === 'caught').length; sim.events = sim.events.filter(ev => ev.type !== 'photon'); }
  }
  assert.ok(caught > 0);
});
test('a second electron can carry off the energy (three-body catch)', () => {
  const sim = S.createSim({ boost: 0, B: [1, 0, 0] }); S.addProton(sim);
  const x1 = [-80, 3, 2], x2 = [4, 80, -3];
  S.addElectron(sim, x1, [S.arrivalSpeed(sim, x1, 0.004), 0, 0]);
  S.addElectron(sim, x2, [0, -S.arrivalSpeed(sim, x2, 0.004), 0]);
  let got = null;
  for (let i = 0; i < 300 && !got; i++) { S.step(sim, 0.05, 2e6); got = sim.events.find(e => e.type === 'caught' || e.type === 'atom'); }
  assert.ok(got && got.n <= 40);
});
