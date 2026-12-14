/* 从夯到拉 v2 */
const TIERS = ["夯", "顶级", "人上人", "npc", "拉完了"];
const TIER_SUB = ["前 5%", "前 20%", "中上", "中下", "后 20%"];
const DIM_LABEL = { all: "全部", region: "地区", rarity: "星级", gender: "性别", body: "体型", custom: "自定义" };

const $ = (s) => document.querySelector(s);
const el = (t, c, h) => { const e = document.createElement(t); if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };

/* 元素色（原神官方色值），用来给每张卡打一道色标 */
const EL = { 火: "#ef7a35", 水: "#4cc2f1", 风: "#74c2a8", 雷: "#af8ec1",
             草: "#a5c83b", 冰: "#9fd6e3", 岩: "#fab632" };
const elVar = (c) => (c && EL[c.elem] ? ` style="--el:${EL[c.elem]}"` : "");

let Q = null, T0 = 0, busy = false, MODE = "r4", K = 4, picked = [], roster = [], dims = [], ETAS = {}, TOTAL = 122, wiz = { dim: "all", vals: {}, custom: new Set() };

/* ================= 工具 ================= */
async function api(path, body) {
  // 静态托管（GitHub Pages）时由 local.js 提供浏览器内后端，形状完全一致
  if (window.__apiImpl) return window.__apiImpl(path, body);
  const opt = body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  };
  const r = await fetch(path, opt);
  const j = await r.json().catch(() => ({ ok: false, err: "bad json" }));
  return j;
}
const fmtInt = (x) => (x == null ? "—" : String(x));

/* ================= 启动 ================= */
async function boot() {
  const b = await api("/api/bootstrap");
  if (b.needs_choice) { await openWizard(b); return; }
  MODE = b.mode; K = b.k;
  const ro = await api("/api/roster");
  roster = ro.cards || [];
  applyMeta(ro);
  basicShown = !!(b.stats && b.stats.basic);   // 续排时已经过了线，别再弹一次
  showGame(); applyStats(b.stats); renderQuestion(b.question);
  if (location.hash === "#report") openReport();   // 可直接拿链接跳到报告
}

/* 每模式的题量估算只有服务端知道（是实测出来的常量），
   所以凡是有机会拿到就不要用猜的。之前「换一局」丢了这个数据，
   四张卡就全显示 122×1.5=183 题。 */
function applyMeta(src) {
  if (!src) return;
  if (src.dims && src.dims.length) dims = src.dims;
  if (src.etas) ETAS = src.etas;
  if (src.total) TOTAL = src.total;
}

async function openWizard(b) {
  applyMeta(b);
  if (!roster.length) roster = (await api("/api/roster")).cards || [];
  $("#wizard").classList.remove("hidden");
  $("#game").classList.add("hidden");
  buildDimTabs();
  buildValues();
  buildCustom();
  updateCount();
}

function showGame() {
  $("#wizard").classList.add("hidden");
  $("#report").classList.add("hidden");
  $("#game").classList.remove("hidden");
}

/* ================= 向导 ================= */
function buildDimTabs() {
  const box = $("#dimtabs"); box.innerHTML = "";
  ["all", "region", "rarity", "gender", "body", "custom"].forEach((k) => {
    const b = el("button", "dimbtn" + (wiz.dim === k ? " on" : ""), DIM_LABEL[k]);
    b.onclick = () => {
      wiz.dim = k;
      buildDimTabs(); buildValues(); buildCustom(); updateCount();
    };
    box.appendChild(b);
  });
  $("#custom").classList.toggle("hidden", wiz.dim !== "custom");
  $("#dimvals").classList.toggle("hidden", wiz.dim === "custom" || wiz.dim === "all");
}

function buildValues() {
  const box = $("#dimvals"); box.innerHTML = "";
  if (wiz.dim === "all" || wiz.dim === "custom") return;
  const d = dims.find((x) => x.key === wiz.dim);
  if (!d) return;
  wiz.vals[wiz.dim] = wiz.vals[wiz.dim] || new Set();
  d.values.forEach((v) => {
    const on = wiz.vals[wiz.dim].has(v.v);
    const b = el("button", "val" + (on ? " on" : ""), `${v.v} <em>${v.n}</em>`);
    b.onclick = () => {
      on ? wiz.vals[wiz.dim].delete(v.v) : wiz.vals[wiz.dim].add(v.v);
      buildValues(); updateCount();
    };
    box.appendChild(b);
  });
  $("#btn-clear").classList.toggle("hidden", !wiz.vals[wiz.dim].size);
}

function buildCustom() {
  const box = $("#custom");
  if (wiz.dim !== "custom") { box.innerHTML = ""; return; }
  if (box.dataset.built === String(roster.length)) { paintCustom(); return; }
  box.innerHTML = "";
  roster.forEach((c) => {
    const d = el("div", "citem", `<img src="${c.img}" alt=""><span>${c.name}</span>`);
    d.dataset.id = c.id;
    d.onclick = () => {
      wiz.custom.has(c.id) ? wiz.custom.delete(c.id) : wiz.custom.add(c.id);
      paintCustom(); updateCount();
    };
    box.appendChild(d);
  });
  box.dataset.built = String(roster.length);
  paintCustom();
}
function paintCustom() {
  document.querySelectorAll(".citem").forEach((d) =>
    d.classList.toggle("on", wiz.custom.has(d.dataset.id)));
}

function currentIds() {
  if (wiz.dim === "all") return roster.map((c) => c.id);
  if (wiz.dim === "custom") return [...wiz.custom];
  const set = wiz.vals[wiz.dim] || new Set();
  if (!set.size) return roster.map((c) => c.id);
  return roster.filter((c) => {
    const v = wiz.dim === "rarity" ? String(c.rarity) : String(c[wiz.dim] || "");
    return set.has(v);
  }).map((c) => c.id);
}

/* 每个模式的题量常数（每人多少题）由服务端实测得到，见 server.py 的 INIT_ETA。
   客户端不再自己瞎猜——猜出来的是 n×1.5，四个人全是 183 题。 */
function estFor(mode, n) {
  const full = ETAS[mode];
  if (!full) return null;
  return Math.max(8, Math.round(full * n / Math.max(TOTAL, n)));
}

function updateCount() {
  // 以高亮的那张卡为准。恢复旧会话时 MODE 会被改成存档里的模式，
  // 和界面上的选中态对不上，于是「预计多少题」和实际开局差一个模式。
  const selEl = document.querySelector(".mode.sel");
  if (selEl) MODE = selEl.dataset.mode;
  const ids = currentIds();
  const n = ids.length;
  const ok = n >= 6;
  $("#cnt").textContent = n;
  $("#btn-start").disabled = !ok;
  // 每张模式卡显示当前数据集下的预计题数
  document.querySelectorAll(".mode").forEach((b) => {
    const em = b.querySelector("em");
    if (!em) return;
    const q = estFor(b.dataset.mode, n);
    em.textContent = ok && q ? `≈ ${q} 题` : "";
  });
  if (!ok) { $("#gonote").textContent = "至少选 6 个人"; return; }
  const q = estFor(MODE, n);
  if (!q) { $("#gonote").textContent = ""; return; }
  const clicks = q * (MODE === "1v1" ? 1 : parseInt(MODE[1]) - 1);
  $("#gonote").innerHTML =
    `预计 <b>${q}</b> 题（约 ${clicks} 次点击）可以出基础报告。` +
    `<br>题数按「需要思考的次数」算；多人排序每题要多点几下，但一次决定的信息量大得多。`;
}

document.querySelectorAll(".mode").forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll(".mode").forEach((x) => x.classList.remove("sel"));
    b.classList.add("sel"); MODE = b.dataset.mode;
    updateCount();
  };
});

$("#btn-clear").onclick = () => { if (wiz.vals[wiz.dim]) wiz.vals[wiz.dim].clear(); buildValues(); updateCount(); };

$("#btn-start").onclick = async () => {
  const ids = currentIds();
  const dataset = wiz.dim === "all" ? { type: "all" }
    : wiz.dim === "custom" ? { type: "custom", ids }
      : { type: "filter", dims: { [wiz.dim]: [...(wiz.vals[wiz.dim] || [])] } };
  $("#btn-start").disabled = true; $("#btn-start").textContent = "准备中…";
  const r = await api("/api/reset", { dataset, mode: MODE });
  $("#btn-start").textContent = "开始";
  if (!r.ok) { alert(r.err || "启动失败"); $("#btn-start").disabled = false; return; }
  K = r.k; showGame(); basicShown = false; applyStats(r.stats); renderQuestion(r.question);
};

/* ================= 出题渲染 ================= */
function cardMeta(c) { return [c.rarity ? c.rarity + "★" : "", c.elem, c.weapon].filter(Boolean).join(" · "); }

function renderQuestion(q) {
  Q = q; picked = []; busy = false;
  $("#q1v1").classList.toggle("hidden", q.kind !== "1v1");
  $("#qrank").classList.toggle("hidden", q.kind !== "rank");
  if (q.kind === "1v1") {
    fillPick($("#pick-left"), q.left); fillPick($("#pick-right"), q.right);
  } else {
    renderRank(q.items);
  }
  T0 = performance.now();
  [q.left, q.right].forEach((c) => { if (c) { const im = new Image(); im.src = c.img; } });
}

function fillPick(node, c) {
  node.querySelector("img").src = c.img;
  node.querySelector("img").alt = c.name;
  node.querySelector(".pname").textContent = c.name;
  node.querySelector(".pmeta").textContent = cardMeta(c);
  if (EL[c.elem]) node.style.setProperty("--el", EL[c.elem]);
  else node.style.removeProperty("--el");
  node.classList.remove("picked", "dimmed");
  node.onclick = () => answer1v1(c === Q.left ? "left" : "right");
}

$("#btn-tie").onclick = () => answer1v1("tie");

async function answer1v1(choice) {
  if (busy || !Q || Q.kind !== "1v1") return;
  busy = true;
  const lat = Math.round(performance.now() - T0);
  if (choice === "left") { $("#pick-left").classList.add("picked"); $("#pick-right").classList.add("dimmed"); }
  else if (choice === "right") { $("#pick-right").classList.add("picked"); $("#pick-left").classList.add("dimmed"); }
  else { $("#pick-left").classList.add("dimmed"); $("#pick-right").classList.add("dimmed"); }
  const r = await api("/api/answer", { qid: Q.qid, choice, latency: lat });
  if (!r.ok) { busy = false; if (r.question) renderQuestion(r.question); return; }
  applyStats(r.stats);
  setTimeout(() => renderQuestion(r.question), 100);
}

/* ---------- 多人排序 ---------- */
function renderRank(items) {
  const row = $("#rankrow"); row.innerHTML = "";
  K = items.length;
  row.dataset.k = String(K);          // 手机端按人数选列数（4 人排 2×2 比 3+1 好看）
  items.forEach((c) => {
    const b = el("button", "rcard",
      `<span class="badge"></span><img src="${c.img}" alt=""><div class="rn">${c.name}</div>`);
    if (EL[c.elem]) b.style.setProperty("--el", EL[c.elem]);
    b.dataset.i = c.i;
    b.onclick = () => pickRank(c.i);
    row.appendChild(b);
  });
  paintRank();
}

function paintRank() {
  document.querySelectorAll(".rcard").forEach((b) => {
    const i = +b.dataset.i, p = picked.indexOf(i);
    b.classList.toggle("on", p >= 0);
    b.querySelector(".badge").textContent = p >= 0 ? p + 1 : "";
  });
  const left = K - 1 - picked.length;
  $("#rankhint").textContent = picked.length === 0
    ? `点第 1 个 = 最喜欢，依次点到第 ${K - 1} 个`
    : left > 0 ? `还差 ${left} 个` : "提交中…";
}

function pickRank(i) {
  if (busy) return;
  const p = picked.indexOf(i);
  if (p >= 0) { picked.splice(p, 1); paintRank(); return; }
  picked.push(i);
  paintRank();
  if (picked.length >= K - 1) finishRank();
}

async function finishRank() {
  if (busy) return;
  busy = true;
  const rest = Q.items.map((c) => c.i).filter((i) => !picked.includes(i));
  const order = [...picked, ...rest];
  const lat = Math.round(performance.now() - T0);
  document.querySelectorAll(".rcard").forEach((b) => {
    if (rest.includes(+b.dataset.i)) { b.classList.add("on"); b.querySelector(".badge").textContent = K; }
  });
  const r = await api("/api/answer", { qid: Q.qid, order, latency: lat });
  if (!r.ok) { busy = false; picked = []; if (r.question) renderQuestion(r.question); return; }
  applyStats(r.stats);
  setTimeout(() => renderQuestion(r.question), 160);
}

/* 第一次跨过基础线时问一句：现在就看，还是继续排得更准 */
let basicShown = false;
function maybePromptBasic(s) {
  if (basicShown || !s || !s.basic) return;
  basicShown = true;
  $("#basicdlg").classList.remove("hidden");
}

/* ================= 进度与统计 ================= */
function applyStats(s) {
  if (!s) return;
  const p = Math.max(0, Math.min(1, s.progress || 0));
  const ba = s.basic_at != null ? s.basic_at : 0.5;
  $("#pfill").style.width = (p * 100).toFixed(1) + "%";
  $("#ptick").style.left = (ba * 100).toFixed(1) + "%";
  $("#ptick").classList.toggle("hit", p >= ba);
  let txt;
  if (s.basic) {
    txt = `已过基础报告线（就绪度 ${Math.round(p * 100)}%）· 随时可以看报告，继续排会更精细`;
  } else if (s.eta != null) {
    txt = `报告就绪度 ${Math.round(p * 100)}% · 大概还要 ${s.eta} 题`;
  } else {
    txt = `报告就绪度 ${Math.round(p * 100)}%`;
  }
  if (s.tau != null) txt += ` · 置信度 τ ${s.tau.toFixed(2)}`;
  $("#ptext").textContent = txt;
  $("#counter").textContent = `已答 ${s.answered} 题 · 档位已定 ${s.decided}/${s.n}`;
  maybePromptBasic(s);
}

/* ================= 回退 ================= */
async function undo() {
  if (busy) return;
  busy = true;
  const r = await api("/api/undo", {});
  busy = false;
  if (!r.ok) { $("#ptext").textContent = "没有可回退的题了"; return; }
  applyStats(r.stats);
  renderQuestion(r.question);
}

/* ================= 报告 ================= */
let LAST = null, shareUrl = null, shareBlob = null;

async function openReport() {
  const r = await api("/api/results");
  if (!r.ok) { alert("还没有数据"); return; }
  LAST = r;
  $("#game").classList.add("hidden");
  $("#report").classList.remove("hidden");
  $("#report").scrollTop = 0;
  renderReport(r);
}

/* ---------- 分享长图 ---------- */
function closeShare() {
  $("#share").classList.add("hidden");
  if (shareUrl) { URL.revokeObjectURL(shareUrl); shareUrl = null; }
  shareBlob = null;
}

$("#share-close").onclick = closeShare;
$("#share").onclick = (e) => { if (e.target.id === "share") closeShare(); };
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#share").classList.contains("hidden")) closeShare();
  else if (!$("#basicdlg").classList.contains("hidden")) $("#basicdlg").classList.add("hidden");
});

$("#btn-share").onclick = async () => {
  if (!LAST) return;
  const btn = $("#btn-share"), label = btn.textContent;
  btn.disabled = true; btn.textContent = "生成中…";
  try {
    const canvas = await window.buildShareCard(LAST, (done, total) => {
      if (total > 6) btn.textContent = `生成中 ${done}/${total}`;
    });
    shareBlob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    if (!shareBlob) throw new Error("浏览器不支持导出");
    if (shareUrl) URL.revokeObjectURL(shareUrl);
    shareUrl = URL.createObjectURL(shareBlob);
    $("#share-img").src = shareUrl;
    $("#share-dl").href = shareUrl;
    // 支持系统分享就多给一个按钮（微信/相册/文件都走这里）
    let can = false;
    try {
      can = !!(navigator.canShare &&
        navigator.canShare({ files: [new File([shareBlob], "a.png", { type: "image/png" })] }));
    } catch (_) {}
    $("#share-native").classList.toggle("hidden", !can);
    $("#share").classList.remove("hidden");
  } catch (e) {
    alert("生成失败：" + (e && e.message ? e.message : e));
  } finally {
    btn.disabled = false; btn.textContent = label;
  }
};

$("#share-native").onclick = async () => {
  if (!shareBlob) return;
  const f = new File([shareBlob], "原神XP报告.png", { type: "image/png" });
  try { await navigator.share({ files: [f], title: "原神XP报告" }); } catch (_) {}
};

/* ---------- 到了基础线之后的岔路 ---------- */
$("#dlg-report").onclick = () => { $("#basicdlg").classList.add("hidden"); openReport(); };
$("#dlg-continue").onclick = () => $("#basicdlg").classList.add("hidden");
$("#basicdlg").onclick = (e) => {
  if (e.target.id === "basicdlg") $("#basicdlg").classList.add("hidden");
};

function renderReport(r) {
  const q = r.quality || {};
  const xp = r.xp || {};
  const H = [];
  const pct = (x) => Math.round(x * 100) + "%";
  const md = (s) => String(s || "").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");

  H.push(`<h1>原神XP报告</h1>
    <div class="sub">${r.n} 人 · ${r.mode === "1v1" ? "1v1 模式" : r.mode[1] + " 人排序"} ·
      ${r.answered} 题 · ${r.elapsed_min} 分钟 · 置信度 τ = ${r.tau.toFixed(2)}</div>`);

  // ---- 摘要 ----
  const id = xp.identity;
  H.push(`<div class="hero">
    ${id ? `<div class="idcard orn">
      <div class="idlabel">你的称号</div>
      <div class="idtop"><div class="idmain">${id.title}</div><div class="idcode">${id.code}</div></div>
      <div class="idsub">${id.sub}</div>
      <div class="idrule"><i></i><b></b><i></i></div>
      <ul class="idlines">${id.lines.map((l) => `<li>${md(l)}</li>`).join("")}</ul>
    </div>` : ""}
    <p>${md(xp.summary) || "数据还不够，再排几题。"}</p>
    ${xp.head && xp.head.length ? `<div class="herotop">` + xp.head.map((c, i) =>
      `<div class="ht"${elVar(c)}><img src="${c.img}" alt=""><span><em>${i + 1}</em>${c.name}</span></div>`).join("") + `</div>` : ""}
    <div class="hstats">
      <div class="hstat"><b>${r.tau.toFixed(2)}</b><i>置信度 τ</i></div>
      <div class="hstat"><b>${r.decided}</b><i>档位已定（共 ${r.n}）</i></div>
      <div class="hstat"><b>${q.latency_med ?? "—"}s</b><i>每题中位耗时</i></div>
      <div class="hstat"><b>${q.contradiction != null ? pct(q.contradiction) : "—"}</b><i>作答矛盾率</i></div>
    </div></div>`);

  // ---- 五档 ----
  H.push(`<section><h2>五档名单</h2>`);
  for (let k = 1; k <= 5; k++) {
    const items = r.tiers[k - 1] || [];
    H.push(`<div class="tier tier-${k}"><div class="tlab"><b>${TIERS[k - 1]}</b>
      <i>${items.length} 人 · ${TIER_SUB[k - 1]}</i></div><div class="titems">`);
    for (const c of items) {
      H.push(`<div class="tcard${c.conf < 0.6 ? " amb" : ""}" data-i="${c.i}"${elVar(c)}>
        <img src="${c.img}" alt="" loading="lazy"><div class="nm">${c.name}</div></div>`);
    }
    H.push(`</div></div>`);
  }
  H.push(`</section>`);

  // ---- 口味画像 ----
  if (xp.dims && xp.dims.length) {
    H.push(`<section><h2>你的口味画像</h2>
      <p class="dnote">
      把每个人还原成一个「喜好分」（问得越多越准），再看每个标签组的平均喜好分比全体高多少。
      正数 = 你更吃这一口。单位是比较噪声，<b>+0.6 大致等于「其他条件相同时，你有 65% 概率选它」</b>。<br>
      <b>标签能解释你 ${Math.round((xp.r2 || 0) * 100)}% 的偏好，剩下 ${100 - Math.round((xp.r2 || 0) * 100)}% 是「说不上来但就是喜欢」。</b></p>`);
    if (xp.dim_rank && xp.dim_rank.length > 1) {
      H.push(`<div class="dimrank">
        <b>维度重要性排序</b>（跨度越大说明你在这上面越挑）：` +
        xp.dim_rank.map((d, i) => `${i + 1}. ${d.label} <span>${d.span.toFixed(2)}</span>`).join(" · ") +
        `</div>`);
    }
    const maxb = Math.max(0.4, ...xp.dims.flatMap((d) => d.rows.map((x) => Math.abs(x.eff))));
    xp.dims.forEach((d) => {
      H.push(`<div class="dimgroup"><div class="dname">${d.label}</div>
        <p class="dtext">${md(d.text)}</p>`);
      d.rows.slice(0, 7).forEach((row) => {
        const w = (Math.abs(row.eff) / maxb) * 50;
        H.push(`<div class="brow"><div class="bv${row.sig ? " win" : ""}">${row.v}</div>
          <div class="wbar"><i class="${row.eff >= 0 ? "pos" : "neg"}" style="width:${w.toFixed(1)}%"></i></div>
          <div class="bn${row.sig ? " sig" : ""}">${row.eff >= 0 ? "+" : ""}${row.eff.toFixed(2)}
            <span>n=${row.n}</span></div></div>`);
      });
      H.push(`</div>`);
    });
    H.push(`</section>`);
  }

  // ---- 例外 ----
  if ((xp.loved && xp.loved.length) || (xp.hated && xp.hated.length)) {
    H.push(`<section><h2>说不清的部分</h2>
      <p class="dnote">
      这部分角色没法被上面的标签解释——它们要么超出你的常规审美，要么正好踩中你的雷点。</p>`);
    if (xp.loved && xp.loved.length) {
      H.push(`<div class="exlabel">你喜欢得比画像预期更多</div><div class="exrow">`);
      xp.loved.forEach((c) => H.push(`<div class="excard"${elVar(c)}><img src="${c.img}" alt="">
        <div class="t"><b>${c.name}</b><span>第 <em>${c.rank}</em> 名<br>${c.why}</span></div></div>`));
      H.push(`</div>`);
    }
    if (xp.hated && xp.hated.length) {
      H.push(`<div class="exlabel">比画像预期更不喜欢</div><div class="exrow">`);
      xp.hated.forEach((c) => H.push(`<div class="excard"${elVar(c)}><img src="${c.img}" alt="">
        <div class="t"><b>${c.name}</b><span>第 <em>${c.rank}</em> 名<br>${c.why}</span></div></div>`));
      H.push(`</div>`);
    }
    H.push(`</section>`);
  }

  // ---- 数据质量 ----
  H.push(`<section><h2>这局数据质量</h2><div class="qgrid">`);
  const cells = [
    ["作答总数", `${r.answered} 题`, ""],
    ["覆盖角色", `${r.cards.filter((c) => c.asked > 0).length}/${r.n}`, ""],
    ["每题中位耗时", `${q.latency_med ?? "—"} 秒`, ""],
    ["作答矛盾率", q.contradiction != null ? pct(q.contradiction) : "—",
      q.contradiction > 0.3 ? "warn" : q.contradiction < 0.2 ? "good" : ""],
  ];
  if (q.tie_rate != null) cells.push(["「差不多」比例", pct(q.tie_rate), q.tie_rate > 0.35 ? "warn" : ""]);
  if (q.pos_bias != null) cells.push(["左右位置偏好", pct(q.pos_bias), q.pos_bias > 0.2 ? "warn" : "good"]);
  cells.forEach(([k, v, cls]) =>
    H.push(`<div class="qcell ${cls}"><b>${v}</b><i>${k}</i></div>`));
  H.push(`</div></section>`);

  // ---- 说明 ----
  H.push(`<section><h2>怎么读这份报告</h2><ul class="note-list">
    <li><b>五档是怎么切的</b>：按人数比例强制分配（夯 5%、顶级 15%、人上人 30%、npc 30%、拉完了 20%），
      使用的是正态分位点。所以「档」表示的是排名位置，不是绝对分数。</li>
    <li><b>τ（tau）是什么</b>：从后验里抽 ${240} 次排名，看它们和你眼前这份排名的平均一致度。
      τ = 0.85 表示「随便抽一对角色，有 92% 的概率这份排名和模型的判断同序」。
      它不是准确率——真实偏好本来就没有唯一答案。</li>
    <li><b>虚线框的 ?</b>：这个角色的档位概率还没过 60%，很可能在相邻两档之间摇摆。
      想让它确定下来，就继续排。</li>
    <li><b>口味权重的符号</b>：正数表示你比基线更偏爱这个标签。数字的单位是「比较噪声」，
      所以 +0.8 大致等于「在其他条件相同时，你有 69% 的概率选它」。</li>
    <li><b>为什么只有 ${Math.round((xp.r2 || 0) * 100)}% 能被解释</b>：角色标签是粗颗粒的。
      两个都是「稻妻·成女·雷」的角色，你也可能有天壤之别的喜好——那部分就是个人的私货，任何标签模型都测不出来。</li>
    <li><b>这份报告的边界</b>：它描述的是「你此刻的偏好快照」，不是权威排名，也不是对角色的评价。
      隔一周重排，相邻名次通常会翻动不少——这是人的正常波动，不是算法出错。</li>
    <li><b>数据派什么用</b>：每一题都带时间戳和模型当轮的预测概率，会用来做校准分析，
      改进出题策略和置信度估计。</li>
  </ul></section>`);

  $("#rp-body").innerHTML = H.join("");

  const byI = Object.fromEntries(r.cards.map((c) => [c.i, c]));
  document.querySelectorAll(".tcard").forEach((n) => {
    const c = byI[+n.dataset.i];
    if (!c) return;
    n.onmouseenter = (e) => showTip(e, c);
    n.onmousemove = moveTip;
    n.onmouseleave = hideTip;
  });
}

let tipEl = null;
function showTip(ev, c) {
  hideTip();
  tipEl = el("div", "tip");
  tipEl.innerHTML = `<b>${c.name}</b><br>第 ${c.rank} 名（90% 区间 ${c.rank_lo}–${c.rank_hi}）
    <br>被比较 ${c.asked} 次<br><span class="tip-dim">${c.tier_p.map((p, i) => TIERS[i] + " " + Math.round(p * 100) + "%").join(" · ")}</span>`;
  document.body.appendChild(tipEl);
  moveTip(ev);
}
function moveTip(ev) {
  if (!tipEl) return;
  tipEl.style.left = Math.min(ev.clientX + 14, innerWidth - 260) + "px";
  tipEl.style.top = Math.min(ev.clientY + 14, innerHeight - 130) + "px";
}
function hideTip() { if (tipEl) { tipEl.remove(); tipEl = null; } }

/* ================= 事件 ================= */
document.addEventListener("keydown", (e) => {
  if (!$("#report").classList.contains("hidden")) {
    if (e.key === "Escape") { $("#report").classList.add("hidden"); $("#game").classList.remove("hidden"); }
    return;
  }
  if ($("#game").classList.contains("hidden")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); return; }
  if (Q && Q.kind === "1v1") {
    if (e.key === "ArrowLeft" || e.key === "1") { e.preventDefault(); answer1v1("left"); }
    else if (e.key === "ArrowRight" || e.key === "3") { e.preventDefault(); answer1v1("right"); }
    else if (e.key === " " || e.key === "2") { e.preventDefault(); answer1v1("tie"); }
  }
});

$("#btn-undo").onclick = undo;
$("#btn-report").onclick = openReport;
$("#btn-back").onclick = () => { $("#report").classList.add("hidden"); $("#game").classList.remove("hidden"); };
$("#btn-restart").onclick = async () => {
  $("#report").classList.add("hidden");
  // 直接拿 roster 的元数据（dims / total / etas）回填——
  // 恢复会话时这几个变量是空的，之前的「换一局」到这里就只剩一份空壳向导
  const ro = await api("/api/roster");
  roster = ro.cards || roster;
  await openWizard(ro);
  $("#game").classList.add("hidden");
};

boot();
