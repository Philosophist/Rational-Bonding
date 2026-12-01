// Hydrogen's exact bound states, up to n = 30, worked out once (atomic units: lengths in Bohr radii a₀,
// energies in hartree). Used for the orbitals drawn round a proton and for the light an atom gives
// off as it steps down. Pure numbers: no DOM, no drawing.

export const N_MAX = 30;
export const TABLE_N = 512;   // samples per radial table (√r spacing, so the inner lobes get plenty)
export const ALPHA = 1 / 137.035999;
export const T_AU_S = 2.4188843265857e-17;   // seconds per atomic unit of time
export const HARTREE_EV = 27.211386245988;

const logFact = (() => { const a = [0]; for (let i = 1; i <= 200; i++) a[i] = a[i - 1] + Math.log(i); return a; })();

// Generalised Laguerre polynomial L_k^a(x), by its three-term recursion (double precision holds it).
export function laguerre(k, a, x) {
  if (k === 0) return 1;
  let L0 = 1, L1 = 1 + a - x;
  for (let i = 1; i < k; i++) { const L2 = ((2 * i + 1 + a - x) * L1 - (i + a) * L0) / (i + 1); L0 = L1; L1 = L2; }
  return L1;
}
// The normalised radial function R_nl(r), ∫R²r²dr = 1. Built in logs so n = 30 neither overflows nor underflows.
export function radial(n, l, r) {
  r = Math.max(r, 1e-9);
  const rho = 2 * r / n, k = n - l - 1;
  const logN = 0.5 * (3 * Math.log(2 / n) + logFact[k] - Math.log(2 * n) - logFact[n + l]);
  const L = laguerre(k, 2 * l + 1, rho);
  if (L === 0) return 0;
  return Math.sign(L) * Math.exp(logN + l * Math.log(rho) - rho / 2 + Math.log(Math.abs(L)));
}
// How far out a level's cloud is worth drawing (a₀): past its outermost lobe, where little is left.
export const reach = (n, l) => { const outer = n * n * (1 + Math.sqrt(Math.max(0, 1 - l * (l + 1) / (n * n)))); return outer + 9 * n + 10; };

// Legendre functions normalised so ∫P̄²dx = 1 on [−1, 1] (the same recursion the shader uses).
export function nlegendre(l, m, x) {
  const s = Math.sqrt(Math.max(0, 1 - x * x));
  let pmm = Math.SQRT1_2;
  for (let i = 1; i <= m; i++) pmm *= -Math.sqrt((2 * i + 1) / (2 * i)) * s;
  if (l === m) return pmm;
  let pm1 = x * Math.sqrt(2 * m + 3) * pmm;
  if (l === m + 1) return pm1;
  let pll = 0;
  for (let ll = m + 2; ll <= l; ll++) {
    const a = Math.sqrt((4 * ll * ll - 1) / (ll * ll - m * m)), b = Math.sqrt(((ll - 1) * (ll - 1) - m * m) / (4 * (ll - 1) * (ll - 1) - 1));
    pll = a * (x * pm1 - b * pmm); pmm = pm1; pm1 = pll;
  }
  return pll;
}

// Radial table for the shader: R_nl at r_j = rmax·(j/(N−1))², plus the cloud's peak density (for
// scaling its brightness). Cached: each level is worked out once.
const tables = new Map();
export function orbitalTable(n, l, m) {
  const key = `${n},${l},${Math.abs(m)}`;
  let t = tables.get(key);
  if (t) return t;
  const rmax = reach(n, l), table = new Float32Array(TABLE_N);
  let maxR2 = 0;
  for (let j = 0; j < TABLE_N; j++) {
    const r = rmax * (j / (TABLE_N - 1)) ** 2, R = radial(n, l, Math.max(r, 1e-6));
    table[j] = R; maxR2 = Math.max(maxR2, R * R);
  }
  let maxY2 = 0;
  for (let i = 0; i <= 400; i++) { const P = nlegendre(l, Math.abs(m), -1 + i / 200); maxY2 = Math.max(maxY2, P * P / (2 * Math.PI)); }
  t = { n, l, m, rmax, table, peak: maxR2 * maxY2 };
  tables.set(key, t);
  return t;
}

export const levelEnergy = n => -0.5 / (n * n);   // hartree
// Spontaneous rate (per second) for n,l → n2,l2 (l2 = l ± 1), from the exact dipole radial integral.
function radialIntegral(n, l, n2, l2) {
  const R = Math.max(reach(n, l), reach(n2, l2)), N = 6000;
  let s = 0;
  for (let j = 1; j <= N; j++) { const r = R * (j / N) ** 2, dr = 2 * R * j / (N * N); s += radial(n, l, r) * radial(n2, l2, r) * r * r * r * dr; }
  return s;
}
const rateCache = new Map();
export function decays(n, l) {
  const key = `${n},${l}`;
  let out = rateCache.get(key);
  if (out) return out;
  out = [];
  for (let n2 = 1; n2 < n; n2++) for (const l2 of [l - 1, l + 1]) {
    if (l2 < 0 || l2 >= n2) continue;
    const w = levelEnergy(n) - levelEnergy(n2), I = radialIntegral(n, l, n2, l2);
    const A = 4 / 3 * ALPHA ** 3 * w ** 3 * Math.max(l, l2) / (2 * l + 1) * I * I / T_AU_S;
    out.push({ n: n2, l: l2, A, eV: w * HARTREE_EV });
  }
  rateCache.set(key, out);
  return out;
}
