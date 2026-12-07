/** Minimal dense linear algebra used by regression and ANOVA. */

export type Matrix = number[][];

export function zeros(r: number, c: number): Matrix {
  return Array.from({ length: r }, () => new Array<number>(c).fill(0));
}

export function transpose(A: Matrix): Matrix {
  const r = A.length;
  const c = A[0]?.length ?? 0;
  const T = zeros(c, r);
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) T[j][i] = A[i][j];
  return T;
}

export function matMul(A: Matrix, B: Matrix): Matrix {
  const r = A.length;
  const n = B.length;
  const c = B[0]?.length ?? 0;
  const C = zeros(r, c);
  for (let i = 0; i < r; i++)
    for (let k = 0; k < n; k++) {
      const a = A[i][k];
      if (a === 0) continue;
      for (let j = 0; j < c; j++) C[i][j] += a * B[k][j];
    }
  return C;
}

/**
 * Inverse of a symmetric positive (semi)definite matrix via Gauss–Jordan with
 * pivoting. Returns null when the matrix is singular to working precision:
 * the matrix is first scaled to unit diagonal (so that badly scaled but
 * well-conditioned matrices are fine), and a pivot that is tiny relative to
 * the norm of the scaled matrix means it is singular.
 */
export function invert(Ain: Matrix): Matrix | null {
  const n = Ain.length;
  if (n === 0) return [];
  if (!Ain.every((r) => r.every(Number.isFinite))) return null;
  // Diagonal scaling D A D with D = 1/sqrt(diag), when the diagonal is positive
  const scaleOK = Ain.every((r, i) => r[i] > 0);
  const d = Ain.map((r, i) => (scaleOK ? 1 / Math.sqrt(r[i]) : 1));
  const A = Ain.map((r, i) => r.map((v, j) => v * d[i] * d[j]));
  let normA = 0;
  for (const r of A) normA = Math.max(normA, r.reduce((s, v) => s + Math.abs(v), 0));
  if (!(normA > 0)) return null;
  const tol = Math.max(n, 10) * Number.EPSILON * normA;
  const I = zeros(n, n);
  for (let i = 0; i < n; i++) I[i][i] = 1;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (!(Math.abs(A[piv][col]) > tol)) return null;
    [A[col], A[piv]] = [A[piv], A[col]];
    [I[col], I[piv]] = [I[piv], I[col]];
    const pv = A[col][col];
    for (let j = 0; j < n; j++) {
      A[col][j] /= pv;
      I[col][j] /= pv;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = A[r][col];
      if (f === 0) continue;
      for (let j = 0; j < n; j++) {
        A[r][j] -= f * A[col][j];
        I[r][j] -= f * I[col][j];
      }
    }
  }
  return I.map((r, i) => r.map((v, j) => v * d[i] * d[j]));
}

/** Solve A x = b for square A with partial pivoting. */
export function solve(Ain: Matrix, bin: number[]): number[] | null {
  const n = Ain.length;
  const A = Ain.map((r, i) => [...r, bin[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-300) return null;
    [A[col], A[piv]] = [A[piv], A[col]];
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] / A[col][col];
      if (f === 0) continue;
      for (let j = col; j <= n; j++) A[r][j] -= f * A[col][j];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = A[i][n];
    for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j];
    x[i] = s / A[i][i];
  }
  return x;
}

/**
 * Ordinary least squares via Householder QR (numerically stable).
 * Returns coefficients and the residual sum of squares.
 */
export function leastSquares(X: Matrix, y: number[]): { beta: number[]; rss: number; rank: number; unscaledCov: Matrix | null } {
  // Householder QR that skips (linearly dependent) columns: accepted columns occupy rows 0..rank-1 of R.
  const n = X.length;
  const p = X[0]?.length ?? 0;
  const A = X.map((r) => [...r]);
  const b = [...y];
  const rowOf: number[] = new Array(p).fill(-1); // row of R holding each accepted column
  const colNorm = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) for (let i = 0; i < n; i++) colNorm[j] += X[i][j] ** 2;
  let r = 0;
  for (let k = 0; k < p && r < n; k++) {
    let norm = 0;
    for (let i = r; i < n; i++) norm += A[i][k] ** 2;
    norm = Math.sqrt(norm);
    // dependent on earlier columns (what is left is round-off)
    // (relative to the column's own norm, so the test does not depend on units)
    if (!(norm > 1e-10 * Math.sqrt(colNorm[k]))) continue;
    const alpha = A[r][k] > 0 ? -norm : norm;
    const v = new Array<number>(n).fill(0);
    for (let i = r; i < n; i++) v[i] = A[i][k];
    v[r] -= alpha;
    let vnorm = 0;
    for (let i = r; i < n; i++) vnorm += v[i] ** 2;
    if (vnorm > 0) {
      for (let j = k; j < p; j++) {
        let s2 = 0;
        for (let i = r; i < n; i++) s2 += v[i] * A[i][j];
        const f = (2 * s2) / vnorm;
        for (let i = r; i < n; i++) A[i][j] -= f * v[i];
      }
      let s2 = 0;
      for (let i = r; i < n; i++) s2 += v[i] * b[i];
      const f = (2 * s2) / vnorm;
      for (let i = r; i < n; i++) b[i] -= f * v[i];
    }
    rowOf[k] = r;
    r++;
  }
  const beta = new Array<number>(p).fill(0);
  for (let k = p - 1; k >= 0; k--) {
    const i = rowOf[k];
    if (i < 0) continue;
    let s2 = b[i];
    for (let j = k + 1; j < p; j++) if (rowOf[j] >= 0) s2 -= A[i][j] * beta[j];
    beta[k] = s2 / A[i][k];
  }
  let rss = 0;
  for (let i = 0; i < n; i++) {
    let fit = 0;
    for (let j = 0; j < p; j++) fit += X[i][j] * beta[j];
    rss += (y[i] - fit) ** 2;
  }
  // (X'X)⁻¹ = R⁻¹ R⁻ᵀ when X has full column rank
  let unscaledCov: Matrix | null = null;
  if (r === p && p > 0) {
    const Rm = zeros(p, p);
    for (let k = 0; k < p; k++) for (let j = k; j < p; j++) Rm[k][j] = A[k][j];
    const Ri = zeros(p, p);
    for (let j = 0; j < p; j++) {
      Ri[j][j] = 1 / Rm[j][j];
      for (let i = j - 1; i >= 0; i--) {
        let s2 = 0;
        for (let k = i + 1; k <= j; k++) s2 += Rm[i][k] * Ri[k][j];
        Ri[i][j] = -s2 / Rm[i][i];
      }
    }
    unscaledCov = zeros(p, p);
    for (let i = 0; i < p; i++)
      for (let j = i; j < p; j++) {
        let s2 = 0;
        for (let k = j; k < p; k++) s2 += Ri[i][k] * Ri[j][k];
        unscaledCov[i][j] = unscaledCov[j][i] = s2;
      }
  }
  return { beta, rss, rank: r, unscaledCov };
}

/**
 * Eigen decomposition of a real symmetric matrix by the cyclic Jacobi method.
 * Returns eigenvalues in decreasing order and the matching unit eigenvectors
 * as the columns of `vectors` (vectors[i][k] = component i of eigenvector k).
 */
export function symmetricEigen(Ain: Matrix): { values: number[]; vectors: Matrix } {
  const n = Ain.length;
  const A = Ain.map((r) => [...r]);
  const V = zeros(n, n);
  for (let i = 0; i < n; i++) V[i][i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let scale = 0;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if (i !== j) off += A[i][j] * A[i][j];
        scale += A[i][j] * A[i][j];
      }
    if (!(off > 1e-30 * scale)) break;
    for (let p = 0; p < n - 1; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (apq === 0) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = V[k][p];
          const vkq = V[k][q];
          V[k][p] = c * vkp - s * vkq;
          V[k][q] = s * vkp + c * vkq;
        }
      }
  }
  const order = A.map((_, i) => i).sort((a, b) => A[b][b] - A[a][a]);
  return { values: order.map((i) => A[i][i]), vectors: V.map((row) => order.map((i) => row[i])) };
}
