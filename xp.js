/* ===================================================================
   从夯到拉 —— XP 报告（浏览器版，xpreport.py 的 1:1 移植）
   1) 边际效应：某个标签组的平均喜好分比全体高多少（给人看）
   2) 岭回归：theta ~ 独热属性，用来算「标签能解释多少偏好」(R²)
      以及每个角色的预测残差 —— 残差大的就是「说不上来但就是喜欢」的私货
   =================================================================== */
(function (root) {
  const ALIAS = { element: "elem" };
  const LABELS = {
    body: "体型", element: "元素", region: "地区", weapon: "武器",
    rarity: "星级", gender: "性别", version: "上线年代",
  };
  const ORDER = ["body", "element", "region", "weapon", "rarity", "gender", "version"];
  const NAME_FIX = { "5": "五星", "4": "四星", "女": "女性", "男": "男性" };
  const DIM_CODE = {
    body: "B", region: "R", element: "E", weapon: "W",
    rarity: "S", gender: "G", version: "V",
  };

  const val = (c, key) => String(c[ALIAS[key] || key] ?? "");
  const sigmoid = (x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));

  function mean(a) { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; }
  function variance(a) { const m = mean(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return a.length ? s / a.length : 0; }

  /* d 很小（≈20），直接用高斯消元求逆，不折腾 Cholesky */
  function invSmall(A) {
    const n = A.length;
    const M = A.map((r, i) => {
      const row = new Float64Array(2 * n);
      for (let j = 0; j < n; j++) row[j] = r[j];
      row[n + i] = 1;
      return row;
    });
    for (let c = 0; c < n; c++) {
      let piv = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-12) { M[piv][c] = 1e-12; }
      [M[c], M[piv]] = [M[piv], M[c]];
      const p = M[c][c];
      for (let j = 0; j < 2 * n; j++) M[c][j] /= p;
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c];
        if (f === 0) continue;
        for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
      }
    }
    return M.map((row) => Array.from(row.slice(n)));
  }

  function design(cards) {
    const cols = [], names = [];
    for (const key of ORDER) {
      const vals = [...new Set(cards.map((c) => val(c, key)).filter(Boolean))].sort();
      if (vals.length < 2) continue;
      for (const v of vals.slice(1)) {
        cols.push(cards.map((c) => (val(c, key) === v ? 1 : 0)));
        names.push([key, v]);
      }
    }
    const n = cards.length, d = cols.length;
    const X = [];
    for (let i = 0; i < n; i++) {
      const row = new Float64Array(d);
      for (let j = 0; j < d; j++) row[j] = cols[j][i];
      X.push(row);
    }
    return { X, names, d };
  }

  function fitRidge(X, y, varDiag) {
    const n = X.length, d = X[0] ? X[0].length : 0;
    if (!d) return null;
    const w = varDiag.map((v) => 1 / Math.max(v, 1e-6));
    // A = Xᵀ W X ; b = Xᵀ W y
    const A = [], b = new Float64Array(d);
    for (let i = 0; i < d; i++) A.push(new Float64Array(d));
    for (let r = 0; r < n; r++) {
      const Xr = X[r], wr = w[r];
      for (let i = 0; i < d; i++) {
        const xi = Xr[i] * wr;
        b[i] += xi * y[r];
        if (xi === 0) continue;
        for (let j = 0; j < d; j++) A[i][j] += xi * Xr[j];
      }
    }
    let tr = 0;
    for (let i = 0; i < d; i++) tr += A[i][i];
    const lam = Math.max(tr / d, 1e-6);
    for (let i = 0; i < d; i++) A[i][i] += lam;
    const M = invSmall(A);
    const beta = new Float64Array(d);
    for (let i = 0; i < d; i++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += M[i][j] * b[j];
      beta[i] = s;
    }
    return beta;
  }

  function strengthWord(b) {
    const a = Math.abs(b);
    if (a >= 1.0) return "非常明显";
    if (a >= 0.55) return "明显";
    if (a >= 0.25) return "有一点";
    return "几乎没有";
  }

  function makeIdentity(dimsSorted, r2) {
    const cands = [];
    for (const d of dimsSorted) {
      if (!["body", "region", "element", "rarity", "weapon"].includes(d.key)) continue;
      const top = d.rows[0];
      if (top.sig && top.eff > 0.25) cands.push([d, top]);
    }
    let title, dom, domVal;
    if (cands.length) {
      const parts = cands.slice(0, 2).map(([d, t]) =>
        (NAME_FIX[t.v] || t.v) + (d.key === "element" ? "系" : ""));
      title = parts.map((p) => p + "控").join("·");
      dom = cands[0][0]; domVal = cands[0][1];
    } else {
      title = "杂食控";
      dom = dimsSorted[0] || null;
      domVal = dom ? dom.rows[0] : null;
    }
    let driver, dcode;
    if (r2 >= 0.5) { driver = "标签驱动型"; dcode = "T"; }
    else if (r2 >= 0.35) { driver = "半标签半直觉型"; dcode = "H"; }
    else { driver = "直觉驱动型"; dcode = "S"; }
    const code = `${dcode}-${dom ? (DIM_CODE[dom.key] || "X") : "X"}`;
    const sub = dom
      ? `${driver} · 最挑「${dom.label}」 · 标签解释度 ${Math.round(r2 * 100)}%`
      : driver;

    const lines = [];
    if (domVal && domVal.sig && domVal.eff > 0) {
      lines.push(`「${NAME_FIX[domVal.v] || domVal.v}」是你的第一加分项——` +
        `其他条件相同时，你有 ${Math.round(domVal.p_win * 100)}% 的概率选它。`);
    }
    const weak = dimsSorted.length ? dimsSorted[dimsSorted.length - 1] : null;
    if (weak && weak !== dom) {
      lines.push(`你对「${weak.label}」几乎不挑：组间最大差距只有 ` +
        `${weak.span.toFixed(2)}，统计上站不住。`);
    }
    lines.push(`角色标签能解释你 ${Math.round(r2 * 100)}% 的偏好，剩下的 ` +
      `${100 - Math.round(r2 * 100)}% 是别人模仿不来的私货。`);
    return { title, code, sub, lines, driver };
  }

  function build(cards, theta, Sigma, props) {
    const n = cards.length;
    const out = { ok: true, n, insufficient: false };
    if (n < 12) { out.insufficient = true; return out; }

    const varDiag = Sigma.map((r, i) => r[i]);
    const varT = variance(theta);
    const { X, d } = design(cards);
    const beta = fitRidge(X, theta, varDiag);

    let pred, resid, r2;
    if (beta) {
      pred = X.map((row) => {
        let s = 0;
        for (let j = 0; j < row.length; j++) s += row[j] * beta[j];
        return s;
      });
      resid = theta.map((t, i) => t - pred[i]);
      r2 = 1 - variance(resid) / Math.max(varT, 1e-9);
      out.r2 = Math.round(Math.max(0, Math.min(1, r2)) * 1000) / 1000;
    } else {
      pred = new Array(n).fill(0);
      resid = theta.map((t) => t - mean(theta));
      r2 = 0; out.r2 = 0;
    }

    /* ---------------- 边际效应 ---------------- */
    const dims = [];
    for (const key of ORDER) {
      const vals = [...new Set(cards.map((c) => val(c, key)).filter(Boolean))].sort();
      if (vals.length < 2) continue;
      const rows = [];
      for (const v of vals) {
        const idx = [];
        cards.forEach((c, i) => { if (val(c, key) === v) idx.push(i); });
        const m = idx.length;
        if (m < 2) continue;
        const eff = mean(idx.map((i) => theta[i]));
        let vsum = 0;
        for (const i of idx) vsum += varDiag[i];
        const se = Math.sqrt(vsum / (m * m) + varT / Math.max(m, 1));
        const z = se > 0 ? eff / se : 0;
        rows.push({
          v, eff: Math.round(eff * 1000) / 1000,
          se: Math.round(se * 1000) / 1000, z: Math.round(z * 100) / 100,
          n: m, p_win: Math.round(sigmoid(eff) * 1000) / 1000,
          sig: Math.abs(z) >= 2.0,
        });
      }
      rows.sort((a, b) => b.eff - a.eff);
      if (rows.length < 2) continue;
      const span = rows[0].eff - rows[rows.length - 1].eff;
      const top = rows[0], bot = rows[rows.length - 1];
      const bits = [];
      if (top.sig && top.eff > 0) {
        bits.push(`${strengthWord(top.eff)}偏爱 **${top.v}**` +
          `（${top.eff >= 0 ? "+" : ""}${top.eff.toFixed(2)}，其他条件相同时有 ` +
          `${Math.round(top.p_win * 100)}% 的概率选它）`);
      }
      if (bot.sig && bot.eff < 0) {
        bits.push(`相对不吃 **${bot.v}**（${bot.eff >= 0 ? "+" : ""}${bot.eff.toFixed(2)}）`);
      }
      if (!bits.length) {
        bits.push(`你在${LABELS[key] || key}上基本没有系统性偏好` +
          `（组间最大差距只有 ${span.toFixed(2)}，统计上不显著）`);
      }
      dims.push({
        key, label: LABELS[key] || key, rows,
        span: Math.round(span * 1000) / 1000,
        text: bits.join("，") + "。",
      });
    }

    const dimsSorted = dims.slice().sort((a, b) => b.span - a.span);
    out.dims = dims;
    out.dim_rank = dimsSorted.map((d) => ({ label: d.label, span: d.span }));
    out.identity = makeIdentity(dimsSorted, out.r2);

    /* ---------------- 私货 ---------------- */
    const orderIdx = new Array(n);
    for (let i = 0; i < n; i++) orderIdx[i] = i;
    orderIdx.sort((a, b) => theta[b] - theta[a]);
    const rank = new Int16Array(n);
    orderIdx.forEach((i, r) => { rank[i] = r + 1; });

    const predOrder = new Array(n);
    for (let i = 0; i < n; i++) predOrder[i] = i;
    predOrder.sort((a, b) => pred[b] - pred[a]);
    const predRank = new Int16Array(n);
    predOrder.forEach((i, r) => { predRank[i] = r + 1; });

    const sdR = Math.sqrt(variance(resid)) || 1.0;
    const loved = [], hated = [];
    const byResid = new Array(n);
    for (let i = 0; i < n; i++) byResid[i] = i;
    byResid.sort((a, b) => resid[b] - resid[a]);
    for (const i of byResid) {
      const zr = resid[i] / sdR;
      const c = cards[i];
      if (zr > 0.8 && (c.tier ?? 3) <= 2 && loved.length < 5) {
        loved.push({
          name: c.name, img: c.img, rank: rank[i], elem: c.elem || "",
          resid: Math.round(zr * 100) / 100,
          why: `按画像本该第 ${predRank[i]} 名`,
        });
      }
      if (zr < -0.8 && (c.tier ?? 3) >= 4 && hated.length < 5) {
        hated.push({
          name: c.name, img: c.img, rank: rank[i], elem: c.elem || "",
          resid: Math.round(zr * 100) / 100,
          why: `按画像本该第 ${predRank[i]} 名`,
        });
      }
    }
    out.loved = loved;
    out.hated = hated;

    /* ---------------- 头部 ---------------- */
    out.head = orderIdx.slice(0, 5).map((i) => ({
      name: cards[i].name, img: cards[i].img, elem: cards[i].elem || "",
      rank: rank[i], conf: cards[i].conf ?? 0,
    }));

    /* ---------------- 一句话 ---------------- */
    let s = "";
    if (dimsSorted.length) {
      s = `你在「${dimsSorted[0].label}」上最有讲究`;
      if (dimsSorted.length > 1) s += `，在「${dimsSorted[dimsSorted.length - 1].label}」上几乎不设限`;
      s += "。";
    }
    if (loved.length) {
      s += `最典型的例外是 ${loved[0].name}——它并不符合你的标签画像。`;
    } else if (!s) {
      s = "数据还不够，再排几题会更清楚。";
    }
    out.summary = s;
    return out;
  }

  root.XPReport = { build };
})(window);
