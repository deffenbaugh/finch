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

/** Inverse of a symmetric positive (semi)definite matrix via Gauss–Jordan with pivoting. */
export function invert(Ain: Matrix): Matrix | null {
  const n = Ain.length;
  const A = Ain.map((r) => [...r]);
  const I = zeros(n, n);
  for (let i = 0; i < n; i++) I[i][i] = 1;
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    if (Math.abs(A[piv][col]) < 1e-300) return null;
    [A[col], A[piv]] = [A[piv], A[col]];
    [I[col], I[piv]] = [I[piv], I[col]];
    const d = A[col][col];
    for (let j = 0; j < n; j++) {
      A[col][j] /= d;
      I[col][j] /= d;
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
  return I;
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
export function leastSquares(X: Matrix, y: number[]): { beta: number[]; rss: number; rank: number } {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  const A = X.map((r) => [...r]);
  const b = [...y];
  const R_diag: number[] = [];
  const active: boolean[] = new Array(p).fill(true);
  for (let k = 0; k < p && k < n; k++) {
    let norm = 0;
    for (let i = k; i < n; i++) norm += A[i][k] ** 2;
    norm = Math.sqrt(norm);
    if (norm < 1e-12) {
      active[k] = false;
      R_diag.push(0);
      continue;
    }
    const alpha = A[k][k] > 0 ? -norm : norm;
    const v = new Array<number>(n).fill(0);
    for (let i = k; i < n; i++) v[i] = A[i][k];
    v[k] -= alpha;
    let vnorm = 0;
    for (let i = k; i < n; i++) vnorm += v[i] ** 2;
    if (vnorm === 0) {
      R_diag.push(alpha);
      continue;
    }
    for (let j = k; j < p; j++) {
      let s = 0;
      for (let i = k; i < n; i++) s += v[i] * A[i][j];
      const f = (2 * s) / vnorm;
      for (let i = k; i < n; i++) A[i][j] -= f * v[i];
    }
    let s = 0;
    for (let i = k; i < n; i++) s += v[i] * b[i];
    const f = (2 * s) / vnorm;
    for (let i = k; i < n; i++) b[i] -= f * v[i];
    R_diag.push(A[k][k]);
  }
  const beta = new Array<number>(p).fill(0);
  for (let i = Math.min(p, n) - 1; i >= 0; i--) {
    if (!active[i]) continue;
    let s = b[i];
    for (let j = i + 1; j < p; j++) s -= A[i][j] * beta[j];
    beta[i] = s / A[i][i];
  }
  let rss = 0;
  for (let i = 0; i < n; i++) {
    let fit = 0;
    for (let j = 0; j < p; j++) fit += X[i][j] * beta[j];
    rss += (y[i] - fit) ** 2;
  }
  return { beta, rss, rank: active.filter(Boolean).length };
}
