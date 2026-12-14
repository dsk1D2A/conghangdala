/* ===================================================================
   从夯到拉 —— 排序引擎（浏览器版，engine.py 的 1:1 移植）

   支持两种作答：
     · 1v1 三档：d = θa-θb，允许「差不多」（有序响应模型）
     · k 人排序：Plackett-Luce 全排名似然
   推断：MAP(牛顿+回溯线搜索) → 拉普拉斯后验 → 蒙特卡洛排名抽样 → 档位概率
   出题：EIG × 档位相关性软加权 × 覆盖率惩罚；多人模式用贪心组队
   =================================================================== */
(function (root) {
  const LA = root.LA;

  const GH_X = [-7.6190485416797591, -6.5105901570136551, -5.5787388058932015,
    -4.7345813340460552, -3.9439673506573163, -3.18901481655339,
    -2.4586636111723679, -1.745247320814127, -1.0429453488027511,
    -0.34696415708135592, 0.34696415708135592, 1.0429453488027511,
    1.745247320814127, 2.4586636111723679, 3.18901481655339,
    3.9439673506573163, 4.7345813340460552, 5.5787388058932015,
    6.5105901570136551, 7.6190485416797591];
  const GH_W = [1.2578006724379234e-13, 2.4820623623151755e-10,
    6.127490259982928e-08, 4.402121090230851e-06, 0.00012882627996192928,
    0.00183010313108049, 0.013997837447101022, 0.061506372063976897,
    0.16173933398399998, 0.26079306344955488, 0.26079306344955488,
    0.16173933398399998, 0.061506372063976897, 0.013997837447101022,
    0.00183010313108049, 0.00012882627996192928, 4.402121090230851e-06,
    6.127490259982928e-08, 2.4820623623151755e-10, 1.2578006724379234e-13];

  const DELTA = 0.45;
  const PRIOR_SD = 2.0;
  const N_DRAWS = 240;
  const SEL = "soft";

  const sigmoid = (x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  function ent3(p0, p1, p2) {
    let s = 0;
    if (p0 > 0) s -= p0 * Math.log(p0);
    if (p1 > 0) s -= p1 * Math.log(p1);
    if (p2 > 0) s -= p2 * Math.log(p2);
    return s;
  }

  /* 把目标比例换成每档人数（人数少时退化为均分） */
  function tierSizes(n, props) {
    const k = props.length;
    if (n <= 0) return new Array(k).fill(0);
    if (n < 30) {
      const base = Math.floor(n / k);
      const out = new Array(k).fill(base);
      for (let i = 0; i < n - base * k; i++) out[i] += 1;
      return out;
    }
    const raw = props.map((p) => p * n);
    const sizes = raw.map((v) => Math.max(Math.floor(v), 1));
    let diff = n - sizes.reduce((a, b) => a + b, 0);
    const order = raw
      .map((v, i) => [v - Math.floor(v), i])
      .sort((a, b) => b[0] - a[0])
      .map((x) => x[1]);
    let i = 0, guard = 0;
    while (diff !== 0 && guard < 2000) {
      const j = order[i % k];
      if (diff > 0) { sizes[j] += 1; diff -= 1; }
      else if (sizes[j] > 1) { sizes[j] -= 1; diff += 1; }
      i += 1; guard += 1;
    }
    while (sizes.reduce((a, b) => a + b, 0) < n) {
      sizes[sizes.indexOf(Math.min(...sizes))] += 1;
    }
    return sizes;
  }

  class Ranker {
    constructor(n, delta = DELTA, priorSd = PRIOR_SD) {
      this.n = n;
      this.delta = delta;
      this.priorSd = priorSd;
      this.P0 = LA.eye(n, 1 / (priorSd * priorSd));
      this.thetaRaw = new Float64Array(n);
      this.alpha = 1.0;
      this.theta = new Float64Array(n);
      this.Sigma = LA.eye(n, priorSd * priorSd);
      this.obs = [];
      this.pairSeen = new Map();
      this.ask = new Float64Array(n);
      this._summKey = null;
      this._summ = null;
    }

    /* ---------------- 似然 ---------------- */
    _pairArrays() {
      const a = [], b = [], y = [];
      for (const o of this.obs) {
        if (o.type === "p") { a.push(o.i); b.push(o.j); y.push(o.y); }
      }
      return [a, b, y];
    }

    /* 把排序观测展开成 PL 事件：(m,K) 索引 + mask，胜者都在第 0 列 */
    _events() {
      const rows = [];
      for (const o of this.obs) {
        if (o.type !== "r") continue;
        const seq = o.seq;
        for (let t = 0; t < seq.length - 1; t++) rows.push(seq.slice(t));
      }
      if (!rows.length) return [[], []];
      const K = Math.max(...rows.map((r) => r.length));
      const S = [], mask = [];
      for (const r of rows) {
        const si = new Array(K).fill(0), mi = new Array(K).fill(0);
        for (let c = 0; c < r.length; c++) { si[c] = r[c]; mi[c] = 1; }
        S.push(si); mask.push(mi);
      }
      return [S, mask];
    }

    _pairTerms(theta, a, b, y) {
      const g = new Float64Array(y.length), h = new Float64Array(y.length);
      for (let e = 0; e < y.length; e++) {
        const d = theta[a[e]] - theta[b[e]];
        const s1 = sigmoid(d + this.delta);
        const s2 = sigmoid(d - this.delta);
        const A = s1 * (1 - s1), B = s2 * (1 - s2);
        if (y[e] === 2) { g[e] = -s1; h[e] = A; }
        else if (y[e] === 1) {
          const dd = s1 - s2;
          const dA = A * (1 - 2 * s1), dB = B * (1 - 2 * s2);
          g[e] = (A - B) / dd;
          h[e] = -(dA - dB) / dd + ((A - B) * (A - B)) / (dd * dd);
        } else { g[e] = 1 - s2; h[e] = B; }
        if (!(h[e] > 1e-9)) h[e] = 1e-9;
      }
      return [g, h];
    }

    _plSoftmax(theta, S, mask) {
      const m = S.length, K = S[0].length;
      const P = [];
      for (let r = 0; r < m; r++) {
        const lg = new Float64Array(K);
        let mx = -Infinity;
        for (let c = 0; c < K; c++) {
          lg[c] = mask[r][c] ? theta[S[r][c]] : -1e9;
          if (lg[c] > mx) mx = lg[c];
        }
        let sum = 0;
        const e = new Float64Array(K);
        for (let c = 0; c < K; c++) {
          const v = Math.exp(lg[c] - mx) * mask[r][c];
          e[c] = v; sum += v;
        }
        for (let c = 0; c < K; c++) e[c] = e[c] / sum;
        P.push(e);
      }
      return P;
    }

    _objective(theta) {
      const [a, b, y] = this._pairArrays();
      let ll = 0;
      if (y.length) {
        for (let e = 0; e < y.length; e++) {
          const d = theta[a[e]] - theta[b[e]];
          const s1 = sigmoid(d + this.delta), s2 = sigmoid(d - this.delta);
          const p = y[e] === 0 ? s2 : y[e] === 1 ? s1 - s2 : 1 - s1;
          ll += Math.log(Math.max(p, 1e-15));
        }
      }
      const [S, mask] = this._events();
      for (let r = 0; r < S.length; r++) {
        let mx = -Infinity;
        const K = S[r].length;
        const lg = new Float64Array(K);
        for (let c = 0; c < K; c++) {
          lg[c] = mask[r][c] ? theta[S[r][c]] : -1e9;
          if (lg[c] > mx) mx = lg[c];
        }
        let sum = 0;
        for (let c = 0; c < K; c++) sum += Math.exp(lg[c] - mx);
        ll += lg[0] - mx - Math.log(sum);
      }
      let quad = 0;
      for (let i = 0; i < this.n; i++) {
        quad += theta[i] * this.P0[i][i] * theta[i];
      }
      return ll - 0.5 * quad;
    }

    /* ---------------- 拟合 ---------------- */
    fit(iters = 4, tol = 1e-7) {
      const n = this.n;
      const [a, b, y] = this._pairArrays();
      const [S, mask] = this._events();
      let theta = Float64Array.from(this.thetaRaw);
      let f = this._objective(theta);
      let H = LA.mat(n, n);
      for (let i = 0; i < n; i++) H[i][i] = this.P0[i][i];

      for (let it = 0; it < iters; it++) {
        const grad = new Float64Array(n);
        H = LA.mat(n, n);
        for (let i = 0; i < n; i++) {
          H[i][i] = this.P0[i][i];
          grad[i] = -this.P0[i][i] * theta[i];
        }
        if (y.length) {
          const [g, h] = this._pairTerms(theta, a, b, y);
          for (let e = 0; e < y.length; e++) {
            grad[a[e]] += g[e];
            grad[b[e]] -= g[e];
            H[a[e]][a[e]] += h[e];
            H[b[e]][b[e]] += h[e];
            H[a[e]][b[e]] -= h[e];
            H[b[e]][a[e]] -= h[e];
          }
        }
        if (S.length) {
          const P = this._plSoftmax(theta, S, mask);
          const K = S[0].length;
          for (let r = 0; r < S.length; r++) {
            const p = P[r];
            for (let c = 0; c < K; c++) if (mask[r][c]) grad[S[r][c]] -= p[c];
            grad[S[r][0]] += 1.0;
            for (let u = 0; u < K; u++) {
              if (!mask[r][u]) continue;
              for (let v = 0; v < K; v++) {
                if (!mask[r][v]) continue;
                let blk = -p[u] * p[v];
                if (u === v) blk += p[u];
                H[S[r][u]][S[r][v]] += blk;
              }
            }
          }
        }
        LA.sym(H);
        const step = LA.solveSym(H, grad);
        let mx = 0;
        for (let i = 0; i < n; i++) {
          step[i] = clamp(step[i], -3, 3);
          if (Math.abs(step[i]) > mx) mx = Math.abs(step[i]);
        }
        let t = 1.0, ok = false, cand = null, fc = 0;
        for (let ls = 0; ls < 8; ls++) {
          cand = new Float64Array(n);
          for (let i = 0; i < n; i++) cand[i] = theta[i] + t * step[i];
          fc = this._objective(cand);
          if (fc >= f - 1e-12) { ok = true; break; }
          t *= 0.5;
        }
        if (!ok) break;
        theta = cand; f = fc;
        let moved = 0;
        for (let i = 0; i < n; i++) moved = Math.max(moved, Math.abs(t * step[i]));
        if (moved < tol) break;
      }

      let mean = 0;
      for (let i = 0; i < n; i++) mean += theta[i];
      mean /= n;
      for (let i = 0; i < n; i++) theta[i] -= mean;

      LA.sym(H);
      this.thetaRaw = theta;
      this.alpha = 1.0;
      this.theta = theta;
      this.Sigma = LA.invSym(H);
      this._summKey = null;
      return [this.theta, this.Sigma];
    }

    /* ---------------- 后验 ---------------- */
    draws(rng, nDraws = N_DRAWS) {
      const n = this.n;
      const A = LA.mat(n, n);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) A[i][j] = this.Sigma[i][j] + (i === j ? 1e-7 : 0);
      const L = LA.cholesky(A);
      // z[:,d] = theta + L @ eps
      const ranks = new Int16Array(n * nDraws);
      const z = new Float64Array(n);
      const eps = new Float64Array(n);
      const idx = new Array(n);
      for (let d = 0; d < nDraws; d++) {
        for (let i = 0; i < n; i++) eps[i] = rng.normal();
        for (let i = 0; i < n; i++) {
          const Li = L[i];
          let s = this.theta[i];
          for (let k = 0; k <= i; k++) s += Li[k] * eps[k];
          z[i] = s;
          idx[i] = i;
        }
        idx.sort((p, q) => z[q] - z[p]);
        for (let r = 0; r < n; r++) ranks[idx[r] * nDraws + d] = r + 1;
      }
      return ranks;
    }

    cuts(props) {
      const sizes = tierSizes(this.n, props);
      const out = [];
      let acc = 0;
      for (let i = 0; i < sizes.length - 1; i++) { acc += sizes[i]; out.push(acc); }
      return out;
    }

    summarize(props) {
      const key = this.obs.length + "|" + props.join(",");
      if (this._summKey === key && this._summ) return this._summ;
      const n = this.n, nd = N_DRAWS, K = props.length;
      const rng = LA.rng(12345);
      const ranks = this.draws(rng, nd);
      const cuts = this.cuts(props);

      const order = new Array(n);
      for (let i = 0; i < n; i++) order[i] = i;
      order.sort((p, q) => this.theta[q] - this.theta[p]);
      const rep = new Int16Array(n);
      for (let r = 0; r < n; r++) rep[order[r]] = r + 1;

      const tier = new Int8Array(n);
      for (let i = 0; i < n; i++) {
        let t = 1;
        for (const c of cuts) if (rep[i] > c) t++;
        tier[i] = t;
      }

      const tierP = LA.mat(n, K);
      for (let i = 0; i < n; i++)
        for (let d = 0; d < nd; d++) {
          const rk = ranks[i * nd + d];
          let t = 1;
          for (const c of cuts) if (rk > c) t++;
          tierP[i][t - 1] += 1;
        }
      for (let i = 0; i < n; i++)
        for (let k = 0; k < K; k++) tierP[i][k] /= nd;

      // 5% / 95% 分位（线性插值，同 numpy 默认）
      const lo = new Float64Array(n), hi = new Float64Array(n);
      const buf = new Float64Array(nd);
      const pct = (q) => {
        const pos = (nd - 1) * q;
        const b = Math.floor(pos), c = Math.min(b + 1, nd - 1);
        const w = pos - b;
        return buf[b] * (1 - w) + buf[c] * w;
      };
      for (let i = 0; i < n; i++) {
        for (let d = 0; d < nd; d++) buf[d] = ranks[i * nd + d];
        buf.sort();
        lo[i] = pct(0.05); hi[i] = pct(0.95);
      }

      // 平均 Kendall τ：以第 0 次抽样为基准，看有多少次抽样与它同序
      let agreeSum = 0, nPairs = 0;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const base = ranks[i * nd] < ranks[j * nd];
          let agree = 0;
          for (let d = 0; d < nd; d++) {
            if ((ranks[i * nd + d] < ranks[j * nd + d]) === base) agree++;
          }
          agreeSum += agree / nd;
          nPairs++;
        }
      }
      const tau = 2 * (agreeSum / Math.max(nPairs, 1)) - 1;

      let flip = 0;
      for (let i = 0; i < n; i++) {
        let mx = 0;
        for (let k = 0; k < K; k++) if (tierP[i][k] > mx) mx = tierP[i][k];
        flip += 1 - mx;
      }

      const out = { tier, tierP, tau, order, rep, flip, lo, hi, ranks, nd };
      this._summKey = key;
      this._summ = out;
      return out;
    }

    /* ---------------- 出题 ---------------- */
    _eigAll() {
      const n = this.n, th = this.theta, Sig = this.Sigma;
      const s = new Float64Array(n);
      for (let i = 0; i < n; i++) s[i] = Sig[i][i];
      const E = LA.mat(n, n);
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const mu = th[i] - th[j];
          const v = Math.max(s[i] + s[j] - 2 * Sig[i][j], 1e-8);
          const sd = Math.sqrt(v);
          let pb0 = 0, pb1 = 0, pb2 = 0, ee = 0;
          for (let k = 0; k < 20; k++) {
            const z = mu + sd * GH_X[k];
            const s1 = sigmoid(z + this.delta), s2 = sigmoid(z - this.delta);
            const p0 = s2, p1 = s1 - s2, p2 = 1 - s1;
            pb0 += GH_W[k] * p0; pb1 += GH_W[k] * p1; pb2 += GH_W[k] * p2;
            ee += GH_W[k] * ent3(p0, p1, p2);
          }
          const val = (ent3(pb0, pb1, pb2) - ee) / Math.LN2;
          const w = Math.max(val, 1e-6);
          E[i][j] = w; E[j][i] = w;
        }
      }
      return E;
    }

    _relevance(props) {
      const tp = this.summarize(props).tierP;
      const n = this.n;
      const R = LA.mat(n, n);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          let s = 0;
          for (let k = 0; k < tp[i].length; k++) s += tp[i][k] * tp[j][k];
          R[i][j] = 1 - s;
        }
      return R;
    }

    _score(props, answered) {
      const n = this.n;
      const E = this._eigAll();
      let W;
      if (SEL === "eig" || this.obs.length < 6) {
        W = E;
      } else {
        const rel = this._relevance(props);
        W = LA.mat(n, n);
        for (let i = 0; i < n; i++)
          for (let j = 0; j < n; j++) W[i][j] = E[i][j] * (0.30 + 0.70 * rel[i][j]);
      }
      const sc = LA.mat(n, n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          let pen = 1 / (1 + 0.55 * (this.ask[i] + this.ask[j]));
          const c = this.pairSeen.get(i * n + j) || 0;
          pen = pen / (1 + 4 * c);
          let v = W[i][j] * pen;
          if (answered < 2 * n && (this.ask[i] === 0 || this.ask[j] === 0)) v *= 1.9;
          sc[i][j] = v;
        }
        sc[i][i] = -1;
      }
      return [W, sc];
    }

    nextSet(k, rng, answered, props) {
      const n = this.n;
      const [W, sc] = this._score(props, answered);
      let best = -Infinity, bi = 0, bj = 1;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++)
          if (sc[i][j] > best) { best = sc[i][j]; bi = i; bj = j; }
      if (k <= 2) return [bi, bj];
      const chosen = [bi, bj];
      while (chosen.length < k) {
        let bestG = -Infinity, bestI = -1;
        for (let c = 0; c < n; c++) {
          if (chosen.indexOf(c) >= 0) continue;
          let s = 0;
          for (const ch of chosen) s += W[ch][c];
          const g = s * (1 / (1 + 0.55 * this.ask[c]));
          if (g > bestG) { bestG = g; bestI = c; }
        }
        chosen.push(bestI);
      }
      return chosen;
    }

    predict(i, j) {
      const d = this.theta[i] - this.theta[j];
      const s = this.Sigma[i][i] + this.Sigma[j][j] - 2 * this.Sigma[i][j];
      const z = d / Math.sqrt(1 + (Math.PI * s) / 8);
      const s1 = sigmoid(z + this.delta), s2 = sigmoid(z - this.delta);
      return [s2, Math.max(s1 - s2, 0), Math.max(1 - s1, 0)];
    }

    /* ---------------- 记录 ---------------- */
    addPair(i, j, y) {
      this.obs.push({ type: "p", i, j, y });
      const key = Math.min(i, j) * this.n + Math.max(i, j);
      this.pairSeen.set(key, (this.pairSeen.get(key) || 0) + 1);
      this.ask[i] += 1; this.ask[j] += 1;
    }

    addRank(seq) {
      this.obs.push({ type: "r", seq: seq.slice() });
      for (const i of seq) this.ask[i] += 1;
      for (let a = 0; a < seq.length; a++)
        for (let b = a + 1; b < seq.length; b++) {
          const key = Math.min(seq[a], seq[b]) * this.n + Math.max(seq[a], seq[b]);
          this.pairSeen.set(key, (this.pairSeen.get(key) || 0) + 1);
        }
    }

    pop() {
      if (!this.obs.length) return null;
      const o = this.obs.pop();
      const dec = (i, j) => {
        const key = Math.min(i, j) * this.n + Math.max(i, j);
        const c = (this.pairSeen.get(key) || 0) - 1;
        if (c <= 0) this.pairSeen.delete(key); else this.pairSeen.set(key, c);
      };
      if (o.type === "p") {
        this.ask[o.i] -= 1; this.ask[o.j] -= 1;
        dec(o.i, o.j);
      } else {
        for (const i of o.seq) this.ask[i] -= 1;
        for (let a = 0; a < o.seq.length; a++)
          for (let b = a + 1; b < o.seq.length; b++) dec(o.seq[a], o.seq[b]);
      }
      this.fit(5);
      return o;
    }
  }

  root.Ranker = Ranker;
  root.TIER_SIZES = tierSizes;
  root.ENGINE_CONST = { DELTA, PRIOR_SD, N_DRAWS };
})(window);
