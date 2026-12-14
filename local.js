/* ===================================================================
   从夯到拉 —— 浏览器本地后端（server.py 的移植）

   GitHub Pages 只能托管静态文件，跑不了 Python。所以这一层把原先
   /api/* 的六个接口全部在浏览器里实现：
     · 角色表、数据集筛选、会话状态
     · 作答记录写进 localStorage（关掉页面不丢）
     · 引擎与报告复用 engine.js / xp.js
   对外形状和 Python 版完全一致，所以 app.js 一行都不用改。
   =================================================================== */
(function (root) {
  const LA = root.LA;
  const MODE_K = { "1v1": 2, r3: 3, r4: 4, r5: 5 };
  const PROPS = [0.05, 0.15, 0.30, 0.30, 0.20];
  const FLIP_START = 0.66, FLIP_BASIC = 0.38, FLIP_FINE = 0.24;
  const INIT_ETA = { "1v1": 3.10, r3: 1.49, r4: 0.84, r5: 0.58 };
  const DEFAULT_MODE = "r4";
  const STORE_KEY = "conghangdala.session.v1";

  const REGION_MAP = {
    MONSTADT: "蒙德", MONDSTADT: "蒙德", LIYUE: "璃月", INAZUMA: "稻妻",
    SUMERU: "须弥", FONTAINE: "枫丹", NATLAN: "纳塔",
    SNEZHNAYA: "至冬", SNEZHNAYA_STAR: "至冬", "至冬": "至冬", FATUI: "至冬",
    NODKRAI: "挪德卡莱", NODKRAI_ZIBAI: "挪德卡莱",
    RANGER: "异界", HVISION: "异界", OMNI_SCOURGE: "深渊",
  };

  const STATE = { all: null, byId: null, session: null };
  const nowIso = () => new Date().toISOString();

  const r2 = (x) => Math.round(x * 100) / 100;
  const r3d = (x) => Math.round(x * 1000) / 1000;

  /* ---------------- 角色表 ---------------- */
  async function loadRoster() {
    const res = await fetch("data/characters.json");
    const d = await res.json();
    const chars = Array.isArray(d) ? d : d.characters;
    for (const c of chars) {
      c.img = "assets/avatars/" + c.id + ".png";
      c.region = REGION_MAP[c.region] || c.region || "其他";
      c.name = (c.name || "").trim();
    }
    STATE.all = chars.filter((c) => c.name);
    STATE.byId = new Map(STATE.all.map((c) => [c.id, c]));
  }

  function applyDataset(spec) {
    const full = STATE.all;
    if (!spec || spec.type === "all") return full.slice();
    if (spec.type === "custom") {
      const ids = new Set(spec.ids || []);
      return full.filter((c) => ids.has(c.id));
    }
    const dims = spec.dims || {};
    return full.filter((c) => {
      for (const [key, vals] of Object.entries(dims)) {
        if (!vals || !vals.length) continue;
        if (key === "rarity") {
          if (!vals.map(Number).includes(Number(c.rarity || 0))) return false;
        } else if (!vals.map(String).includes(String(c[key] ?? ""))) return false;
      }
      return true;
    });
  }

  function datasetOptions() {
    const out = [];
    for (const [key, label] of [["region", "地区"], ["rarity", "星级"],
      ["gender", "性别"], ["body", "体型"]]) {
      const cnt = new Map();
      for (const c of STATE.all) {
        const v = c[key];
        if (v === null || v === undefined || v === "") continue;
        const s = String(v);
        cnt.set(s, (cnt.get(s) || 0) + 1);
      }
      const values = [...cnt.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([v, n]) => ({ v, n }));
      out.push({ key, label, values });
    }
    return out;
  }

  /* ---------------- 会话 ---------------- */
  class Session {
    constructor(cards, mode = DEFAULT_MODE, dataset = null) {
      this.id = "local-" + Date.now().toString(36);
      this.started = nowIso();
      this.mode = mode;
      this.k = MODE_K[mode] || 2;
      this.dataset = dataset || { type: "all" };
      this.props = PROPS;
      this.delta = 0.45;
      this.qseq = 0;
      this.answers = [];
      this.pending = null;
      this.lastQ = null;
      this.qhist = [];
      this.flipHist = [];
      this.rng = LA.rng((Date.now() ^ 0x9e3779b9) >>> 0);
      this.cards = this.rng.shuffle(cards);
      this.ranker = new Ranker(this.cards.length, 0.45);
    }

    card(i) {
      const c = this.cards[i];
      return {
        i, id: c.id, name: c.name, img: c.img,
        elem: c.element || "", weapon: c.weapon || "", rarity: c.rarity || 0,
        region: c.region || "", body: c.body || "", gender: c.gender || "",
        version: c.version || "",
      };
    }

    makeQuestion() {
      const n = this.cards.length;
      const k = Math.max(2, Math.min(this.k, n));
      const idx = this.ranker.nextSet(k, this.rng, this.answers.length, this.props);
      if (this.k <= 2) {
        const i = idx[0], j = idx[1];
        const pred = this.ranker.predict(i, j);
        const swapped = !!this.rng.int(2);
        this.qseq += 1;
        this.pending = { qid: this.qseq, kind: "1v1", i, j, pred, swapped };
        return {
          qid: this.qseq, kind: "1v1",
          left: this.card(swapped ? j : i), right: this.card(swapped ? i : j),
        };
      }
      const shown = this.rng.shuffle(idx);
      this.qseq += 1;
      this.pending = { qid: this.qseq, kind: "rank", items: shown };
      return {
        qid: this.qseq, kind: "rank", k: shown.length,
        items: shown.map((i) => this.card(i)),
      };
    }

    currentQuestion() {
      const p = this.pending;
      if (!p) return this.makeQuestion();
      if (p.kind === "1v1") {
        return {
          qid: p.qid, kind: "1v1",
          left: this.card(p.swapped ? p.j : p.i),
          right: this.card(p.swapped ? p.i : p.j),
        };
      }
      return {
        qid: p.qid, kind: "rank", k: p.items.length,
        items: p.items.map((i) => this.card(i)),
      };
    }

    answer(qid, payload) {
      const p = this.pending;
      if (!p || qid !== p.qid) return [null, "stale"];
      const rec = {
        type: "answer", qid, kind: p.kind,
        latency_ms: Math.round(payload.latency || 0),
        n_ans: this.answers.length + 1, ts: nowIso(),
      };
      if (p.kind === "1v1") {
        const choice = payload.choice;
        if (!["left", "right", "tie"].includes(choice)) return [null, "bad choice"];
        const iIsLeft = !p.swapped;
        let y;
        if (choice === "tie") y = 1;
        else y = (choice === "left") === iIsLeft ? 0 : 2;
        rec.i = p.i; rec.j = p.j;
        rec.id_a = this.cards[p.i].id; rec.id_b = this.cards[p.j].id;
        rec.left_is_b = !!p.swapped; rec.choice = choice; rec.y = y;
        rec.pred_a = r3d(p.pred[0]); rec.pred_tie = r3d(p.pred[1]);
        this.ranker.addPair(p.i, p.j, y);
      } else {
        let order = payload.order || [];
        const items = p.items.slice();
        order = order.map(Number);
        if (order.length !== items.length ||
          order.slice().sort((a, b) => a - b).join() !== items.slice().sort((a, b) => a - b).join()) {
          return [null, "bad order"];
        }
        rec.order = order;
        rec.ids = order.map((i) => this.cards[i].id);
        this.ranker.addRank(order);
      }
      this.answers.push(rec);
      this.qhist.push({ ...p });
      this.ranker.fit(3);
      this.lastQ = p;
      this.pending = null;
      save();
      return [rec, null];
    }

    undo() {
      if (!this.answers.length) return null;
      const a = this.answers.pop();
      const q = this.qhist.pop() || null;
      this.ranker.pop();
      this.pending = q;
      save();
      return a;
    }

    summarize() { return this.ranker.summarize(this.props); }

    progress(s) {
      s = s || this.summarize();
      const n = this.cards.length;
      const f = s.flip / n;
      let prog = (FLIP_START - f) / (FLIP_START - FLIP_FINE);
      prog = Math.max(0, Math.min(1, prog));
      const basicAt = (FLIP_START - FLIP_BASIC) / (FLIP_START - FLIP_FINE);
      if (!this.flipHist.length || this.flipHist[this.flipHist.length - 1][0] !== this.answers.length) {
        this.flipHist.push([this.answers.length, f]);
        if (this.flipHist.length > 240) this.flipHist = this.flipHist.slice(-240);
      }
      const per = INIT_ETA[this.mode] || 1.4;
      const baseEta = n * per;
      const frac = Math.max(0, (f - FLIP_BASIC) / (FLIP_START - FLIP_BASIC));
      let eta = Math.round(baseEta * frac);
      const h = this.flipHist;
      if (h.length >= 12) {
        const w = h.slice(-Math.min(40, h.length));
        const dq = w[w.length - 1][0] - w[0][0];
        const df = w[0][1] - w[w.length - 1][1];
        if (dq > 5 && df > 1e-4) {
          const dyn = Math.max(0, Math.min(900, Math.round((f - FLIP_BASIC) / (df / dq))));
          eta = Math.min(eta, dyn);
        }
      }
      if (f <= FLIP_BASIC) eta = 0;
      let decided = 0;
      for (let i = 0; i < n; i++) {
        let mx = 0;
        for (let k = 0; k < s.tierP[i].length; k++) mx = Math.max(mx, s.tierP[i][k]);
        if (mx > 0.75) decided++;
      }
      return {
        progress: r3d(prog), flip: r3d(f),
        basic: f <= FLIP_BASIC, fine: f <= FLIP_FINE,
        basic_at: r3d(basicAt), eta, tau: r3d(s.tau), decided, n,
      };
    }

    stats() {
      const n = this.cards.length;
      if (this.answers.length < 10) {
        return {
          answered: this.answers.length, decided: 0, tau: null, n,
          progress: 0, basic: false, fine: false,
          basic_at: r3d((FLIP_START - FLIP_BASIC) / (FLIP_START - FLIP_FINE)),
          eta: Math.round(n * (INIT_ETA[this.mode] || 1.4)), flip: FLIP_START,
        };
      }
      return { answered: this.answers.length, ...this.progress() };
    }

    quality() {
      const ans = this.answers;
      if (!ans.length) return null;
      const lat = ans.map((a) => (a.latency_ms || 0) / 1000).sort((a, b) => a - b);
      const med = lat.length % 2
        ? lat[(lat.length - 1) / 2]
        : (lat[lat.length / 2 - 1] + lat[lat.length / 2]) / 2;
      const p90 = lat[Math.min(lat.length - 1, Math.floor(0.9 * (lat.length - 1)))];
      const q = { latency_med: r2(med), latency_p90: r2(p90) };
      const ties = ans.filter((a) => a.kind === "1v1");
      if (ties.length) {
        q.tie_rate = r3d(ties.filter((a) => a.choice === "tie").length / ties.length);
        const lb = ties.filter((a) => a.choice === "left" || a.choice === "right");
        if (lb.length) {
          const l = lb.filter((a) => a.choice === "left").length / lb.length;
          q.left_rate = r3d(l);
          q.pos_bias = r3d(Math.abs(l - 0.5) * 2);
        }
      }
      const th = this.ranker.theta;
      let contra = 0, tot = 0;
      for (const a of ans) {
        if (a.kind === "1v1") {
          if (a.y === 1) continue;
          tot += 1;
          if (a.y === 0) { if (th[a.i] < th[a.j]) contra++; }
          else if (th[a.i] > th[a.j]) contra++;
        } else {
          for (let x = 0; x < a.order.length; x++)
            for (let y = x + 1; y < a.order.length; y++) {
              tot += 1;
              if (th[a.order[x]] < th[a.order[y]]) contra++;
            }
        }
      }
      q.contradiction = r3d(contra / Math.max(tot, 1));
      return q;
    }

    results() {
      const rk = this.ranker;
      const s = this.summarize();
      const n = this.cards.length;
      const sizes = TIER_SIZES(n, this.props);
      const cards = [];
      for (let i = 0; i < n; i++) {
        const t = s.tier[i];
        cards.push({
          ...this.card(i),
          rank: s.rep[i], rank_lo: s.lo[i], rank_hi: s.hi[i],
          theta: r3d(rk.theta[i]), tier: t,
          tier_p: Array.from(s.tierP[i]).map(r3d),
          conf: r3d(s.tierP[i][t - 1]),
          asked: rk.ask[i],
        });
      }
      cards.sort((a, b) => a.rank - b.rank);
      const byI = new Array(n);
      for (const c of cards) byI[c.i] = c;
      const tiers = [1, 2, 3, 4, 5].map((k) => cards.filter((c) => c.tier === k));
      const prog = this.progress(s);
      const xp = root.XPReport.build(byI, rk.theta, rk.Sigma, this.props);
      const elapsed = this.answers.reduce((a, b) => a + (b.latency_ms || 0), 0) / 60000;
      return {
        session: this.id, mode: this.mode, n, answered: this.answers.length,
        tiers, cards, props: this.props.slice(), sizes,
        elapsed_min: Math.round(elapsed * 10) / 10,
        quality: this.quality(), ...prog, xp,
      };
    }

    serialize() {
      return {
        id: this.id, started: this.started, mode: this.mode,
        dataset: this.dataset, qseq: this.qseq,
        ids: this.cards.map((c) => c.id), answers: this.answers,
      };
    }
  }

  /* ---------------- 持久化 ---------------- */
  function save() {
    const s = STATE.session;
    if (!s) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(s.serialize())); } catch (_) {}
  }

  function loadSession() {
    let d;
    try { d = JSON.parse(localStorage.getItem(STORE_KEY) || "null"); } catch (_) { return null; }
    if (!d || !d.ids) return null;
    const cards = d.ids.map((id) => STATE.byId.get(id)).filter(Boolean);
    if (!cards.length) return null;
    const s = Object.create(Session.prototype);
    s.id = d.id; s.started = d.started;
    s.mode = d.mode || DEFAULT_MODE; s.k = MODE_K[s.mode] || 2;
    s.dataset = d.dataset || { type: "all" };
    s.props = PROPS; s.delta = 0.45;
    s.qseq = d.qseq || 0;
    s.answers = []; s.pending = null; s.lastQ = null; s.qhist = [];
    s.flipHist = [];
    s.rng = LA.rng(20260101);
    s.cards = cards;
    s.ranker = new Ranker(cards.length, 0.45);
    for (const a of d.answers || []) {
      s.answers.push(a);
      if (a.kind === "rank") s.ranker.addRank(a.order);
      else s.ranker.addPair(a.i, a.j, a.y);
    }
    if (s.answers.length) s.ranker.fit(8);
    return s;
  }

  function newSession(dataset, mode) {
    const cards = applyDataset(dataset);
    if (cards.length < 6) return null;
    return new Session(cards, mode, dataset);
  }

  /* ---------------- 接口 ---------------- */
  async function localApi(path, body) {
    if (!STATE.all) await loadRoster();
    const p = path.split("?")[0];

    if (p === "/api/bootstrap") {
      let s = STATE.session || loadSession();
      STATE.session = s;
      if (!s) {
        const total = STATE.all.length;
        return {
          ok: true, needs_choice: true, dims: datasetOptions(), total,
          etas: Object.fromEntries(Object.entries(INIT_ETA).map(([m, v]) => [m, Math.round(total * v)])),
        };
      }
      return {
        ok: true, session: s.id, n: s.cards.length, mode: s.mode, k: s.k,
        dataset: s.dataset, question: s.currentQuestion(), stats: s.stats(),
      };
    }

    if (p === "/api/roster") {
      const total = STATE.all.length;
      return {
        ok: true, total, dims: datasetOptions(),
        etas: Object.fromEntries(Object.entries(INIT_ETA).map(([m, v]) => [m, Math.round(total * v)])),
        cards: STATE.all.map((c) => ({
          id: c.id, name: c.name, img: c.img, rarity: c.rarity,
          region: c.region, body: c.body, gender: c.gender, elem: c.element,
        })),
      };
    }

    if (p === "/api/reset") {
      const s = newSession(body.dataset || { type: "all" }, body.mode || DEFAULT_MODE);
      if (!s) return { ok: false, err: "数据集太小（至少 6 人）" };
      STATE.session = s;
      save();
      return {
        ok: true, session: s.id, n: s.cards.length, mode: s.mode, k: s.k,
        question: s.makeQuestion(), stats: s.stats(),
      };
    }

    if (p === "/api/answer") {
      const s = STATE.session;
      if (!s) return { ok: false, err: "no session" };
      const [rec, err] = s.answer(body.qid, body);
      if (err) return { ok: false, err, question: s.currentQuestion() };
      return { ok: true, question: s.currentQuestion(), stats: s.stats() };
    }

    if (p === "/api/undo") {
      const s = STATE.session;
      if (!s) return { ok: false, err: "no session" };
      const a = s.undo();
      if (!a) return { ok: false, err: "nothing to undo" };
      return { ok: true, question: s.currentQuestion(), stats: s.stats() };
    }

    if (p === "/api/results") {
      const s = STATE.session;
      if (!s) return { ok: false, err: "no session" };
      if (!s.answers.length) return { ok: false, err: "no answers" };
      return { ok: true, ...s.results() };
    }

    return { ok: false, err: "not found" };
  }

  root.__apiImpl = localApi;
  root.LOCAL_BUILD = true;
})(window);
