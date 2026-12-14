/* ===================================================================
   从夯到拉 —— 稠密线性代数（浏览器版）
   n ≈ 122，Cholesky 足够，不需要任何外部库。
   矩阵统一用「行数组 + Float64Array」表示。
   =================================================================== */
(function (root) {
  const LA = {};

  LA.mat = (n, m) => {
    const a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = new Float64Array(m);
    return a;
  };
  LA.eye = (n, s = 1) => {
    const a = LA.mat(n, n);
    for (let i = 0; i < n; i++) a[i][i] = s;
    return a;
  };
  LA.vec = (n) => new Float64Array(n);

  LA.matVec = (A, x) => {
    const n = A.length, y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const Ai = A[i];
      let s = 0;
      for (let j = 0; j < n; j++) s += Ai[j] * x[j];
      y[i] = s;
    }
    return y;
  };

  LA.sym = (A) => {           // 就地镜像上三角，保证严格对称
    const n = A.length;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) A[i][j] = A[j][i];
    return A;
  };

  /* Cholesky：A = L Lᵀ，L 下三角。失败则加抖动重试。 */
  LA.cholesky = (A) => {
    const n = A.length;
    let jitter = 0.0;
    for (let attempt = 0; attempt < 8; attempt++) {
      const L = LA.mat(n, n);
      let bad = false;
      for (let i = 0; i < n && !bad; i++) {
        const Li = L[i], Ai = A[i];
        for (let j = 0; j <= i; j++) {
          let s = Ai[j] + (i === j ? jitter : 0);
          const Lj = L[j];
          for (let k = 0; k < j; k++) s -= Li[k] * Lj[k];
          if (i === j) {
            if (!(s > 0) || !isFinite(s)) { bad = true; break; }
            Li[j] = Math.sqrt(s);
          } else {
            Li[j] = s / Lj[j];
          }
        }
      }
      if (!bad) return L;
      jitter = jitter === 0 ? 1e-9 : jitter * 10;
    }
    throw new Error("cholesky failed");
  };

  function forward(L, b) {       // 解 L y = b
    const n = L.length, y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const Li = L[i];
      let s = b[i];
      for (let k = 0; k < i; k++) s -= Li[k] * y[k];
      y[i] = s / Li[i];
    }
    return y;
  }

  function back(L, b) {          // 解 Lᵀ x = b
    const n = L.length, x = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i];
      for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
      x[i] = s / L[i][i];
    }
    return x;
  }

  LA.solveSym = (A, b) => { const L = LA.cholesky(A); return back(L, forward(L, b)); };

  /* A⁻¹ = L⁻ᵀ L⁻¹ */
  LA.invSym = (A) => {
    const n = A.length, L = LA.cholesky(A);
    // 先求 L 的逆（下三角）
    const X = LA.mat(n, n);
    for (let i = 0; i < n; i++) {
      X[i][i] = 1 / L[i][i];
      for (let j = 0; j < i; j++) {
        let s = 0;
        for (let k = j; k < i; k++) s += L[i][k] * X[k][j];
        X[i][j] = -s / L[i][i];
      }
    }
    // A⁻¹ = Xᵀ X
    const out = LA.mat(n, n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let s = 0;
        for (let k = j; k < n; k++) s += X[k][i] * X[k][j];
        out[i][j] = s; out[j][i] = s;
      }
    }
    return out;
  };

  /* ---------------- 随机数（可复现） ---------------- */
  LA.rng = function (seed) {
    let a = seed >>> 0;
    let spare = null;
    const next = () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const api = {
      next,
      int: (n) => Math.floor(next() * n),
      normal() {
        if (spare !== null) { const v = spare; spare = null; return v; }
        let u = 0, v = 0, s = 0;
        do {
          u = next() * 2 - 1; v = next() * 2 - 1; s = u * u + v * v;
        } while (s === 0 || s >= 1);
        const m = Math.sqrt(-2 * Math.log(s) / s);
        spare = v * m;
        return u * m;
      },
      shuffle(arr) {
        const b = arr.slice();
        for (let i = b.length - 1; i > 0; i--) {
          const j = Math.floor(next() * (i + 1));
          [b[i], b[j]] = [b[j], b[i]];
        }
        return b;
      },
    };
    return api;
  };

  root.LA = LA;
})(window);
