/* ===================================================================
   从夯到拉 —— 分享长图
   纯 canvas 手绘，不引任何外部库：不联网、没有跨域图片问题，
   产出的是「设计过的长图」而不是网页截图（截图会带上按钮、
   滚动条，还会在段落中间被截断）。
   =================================================================== */
(function () {
  const EL = { 火: "#ef7a35", 水: "#4cc2f1", 风: "#74c2a8", 雷: "#af8ec1",
               草: "#a5c83b", 冰: "#9fd6e3", 岩: "#fab632" };
  const GOLD = "#d3bc8e", GOLD_HI = "#f2e7ca", CREAM = "#ece5d8";
  const DIM = "#96907f", DIM2 = "#6b6659";
  const LINE = "rgba(211,188,142,0.28)", LINE3 = "rgba(211,188,142,0.55)";
  const TIERS = ["夯", "顶级", "人上人", "npc", "拉完了"];
  const TIER_SUB = ["前 5%", "前 20%", "中上", "中下", "后 20%"];
  const TIER_COL = ["#f0c46a", "#b99ae0", "#79c2ea", "#8d99a6", "#b97a68"];
  const SERIF = '"Songti SC","STSong","SimSun",Georgia,serif';
  const SANS = '"PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif';

  const W = 1080, PAD = 68, CW = W - PAD * 2;
  const HEIGHT = { v: 1200 };

  /* ---------------- 小工具 ---------------- */
  const imgCache = new Map();
  function loadImg(src) {
    if (!src) return Promise.resolve(null);
    if (imgCache.has(src)) return imgCache.get(src);
    const p = new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = src;
    });
    imgCache.set(src, p);
    return p;
  }

  function rr(ctx, x, y, w, h, r) {
    const k = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.arcTo(x + w, y, x + w, y + h, k);
    ctx.arcTo(x + w, y + h, x, y + h, k);
    ctx.arcTo(x, y + h, x, y, k);
    ctx.arcTo(x, y, x + w, y, k);
    ctx.closePath();
  }

  function diamond(ctx, cx, cy, rad) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - rad);
    ctx.lineTo(cx + rad, cy);
    ctx.lineTo(cx, cy + rad);
    ctx.lineTo(cx - rad, cy);
    ctx.closePath();
  }

  function ls(ctx, px) {                         // 字距；老浏览器会静默忽略
    try { ctx.letterSpacing = px + "px"; } catch (_) {}
  }

  function clip(ctx, s, max) {
    if (s == null) return "";
    const t = String(s);
    if (ctx.measureText(t).width <= max) return t;
    let a = t;
    while (a.length > 1 && ctx.measureText(a + "…").width > max) a = a.slice(0, -1);
    return a + "…";
  }

  /* 中文按字断行；dry 那一遍也调用它，保证高度算得准 */
  function wrapLines(ctx, text, maxWidth) {
    if (!text) return [];
    const out = [];
    let line = "";
    for (const ch of String(text)) {
      const test = line + ch;
      if (line && ctx.measureText(test).width > maxWidth) {
        out.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    if (line) out.push(line);
    return out;
  }

  const titleFont = (s) => `700 ${s}px ${SERIF}`;
  const serifFont = (s) => `600 ${s}px ${SERIF}`;
  const bodyFont = (s) => `400 ${s}px ${SANS}`;

  function goldText(ctx, text, x, y, size, spacing) {
    const g = ctx.createLinearGradient(0, y - size, 0, y + size * 0.25);
    g.addColorStop(0, "#fdf7e8");
    g.addColorStop(0.46, "#e6d3a8");
    g.addColorStop(1, "#bda068");
    ctx.fillStyle = g;
    ctx.font = titleFont(size);
    ctx.textAlign = "left";
    ls(ctx, spacing || 0);
    ctx.fillText(text, x, y);
    ls(ctx, 0);
  }

  function hline(ctx, x, y, w, a0, a1) {
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, `rgba(211,188,142,${a0})`);
    g.addColorStop(1, `rgba(211,188,142,${a1})`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, 1);
  }

  /* 小节标题：菱形 + 衬线标题 + 渐隐线，和网页里的 h2 一致 */
  function sectionTitle(ctx, y, text) {
    ctx.fillStyle = GOLD;
    diamond(ctx, PAD + 5, y - 7, 4.5);
    ctx.fill();
    ctx.font = serifFont(21);
    ls(ctx, 6);
    const x0 = PAD + 22;
    ctx.fillText(text, x0, y);
    const tw = ctx.measureText(text).width;
    ls(ctx, 0);
    const lx = x0 + tw + 18;
    if (W - PAD - lx > 40) hline(ctx, lx, y - 7, W - PAD - lx, 0.34, 0.02);
  }

  /* ---------------- 主绘制 ---------------- */
  /* dry=true 只走一遍坐标累加，用来先算出总高度 */
  function draw(ctx, r, dry) {
    const xp = r.xp || {};
    const id = xp.identity || null;
    const tiers = r.tiers || [];
    const head = (xp.head || []).slice(0, 5);

    let y = 96;

    /* ---- 页眉 ---- */
    if (!dry) {
      goldText(ctx, "原神XP报告", PAD, y, 52, 12);
      const d = new Date();
      const ds = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
      ctx.font = serifFont(20);
      ls(ctx, 3);
      ctx.fillStyle = DIM2;
      ctx.textAlign = "right";
      ctx.fillText(ds, W - PAD, y - 6);
      ls(ctx, 0);
      ctx.textAlign = "left";
    }
    y += 34;
    if (!dry) {
      const g = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
      g.addColorStop(0, "rgba(211,188,142,0.05)");
      g.addColorStop(0.30, "rgba(211,188,142,0.40)");
      g.addColorStop(1, "rgba(211,188,142,0.06)");
      ctx.fillStyle = g;
      ctx.fillRect(PAD, y, CW, 1);
      ctx.fillStyle = GOLD;
      diamond(ctx, PAD + CW / 2, y + 0.5, 4);
      ctx.fill();
    }
    y += 56;

    /* ---- 称号名片 ---- */
    if (id) {
      const top = y;
      const ip = PAD + 44, ir = W - PAD - 44;
      let cy = top + 48;

      if (!dry) {
        ctx.font = bodyFont(18);
        ls(ctx, 9);
        ctx.fillStyle = "rgba(141,119,73,0.95)";
        ctx.fillText("你的称号", ip, cy);
        ls(ctx, 0);
      }
      cy += 62;

      if (!dry) {
        const bw = 96, bh = 44;
        const bx = ir - bw, by = cy - 34;
        ctx.font = titleFont(64);
        ls(ctx, 8);
        goldText(ctx, clip(ctx, id.title, ir - ip - bw - 34), ip, cy, 64, 8);
        ls(ctx, 0);

        ctx.strokeStyle = LINE;
        ctx.lineWidth = 1;
        rr(ctx, bx + 0.5, by + 0.5, bw, bh, 2);
        ctx.stroke();
        ctx.font = serifFont(19);
        ls(ctx, 5);
        ctx.fillStyle = GOLD;
        ctx.textAlign = "center";
        ctx.fillText(id.code, bx + bw / 2, by + 29);
        ctx.textAlign = "left";
        ls(ctx, 0);
      }
      cy += 44;

      if (!dry) {
        ctx.font = bodyFont(21);
        ls(ctx, 1.2);
        ctx.fillStyle = DIM;
        ctx.fillText(clip(ctx, id.sub, ir - ip), ip, cy);
        ls(ctx, 0);
      }
      cy += 38;

      if (!dry) {
        hline(ctx, ip, cy, ir - ip, 0.34, 0.06);
        ctx.fillStyle = GOLD;
        diamond(ctx, ip + (ir - ip) / 2, cy + 0.5, 3.5);
        ctx.fill();
      }
      cy += 42;

      (id.lines || []).forEach((line) => {
        if (!dry) {
          const txt = String(line).replace(/\*\*(.+?)\*\*/g, "$1");
          ctx.fillStyle = "rgba(141,119,73,0.9)";
          diamond(ctx, ip + 5, cy - 7, 3.5);
          ctx.fill();
          ctx.font = bodyFont(21);
          ctx.fillStyle = "#c8c4b8";
          ctx.fillText(clip(ctx, txt, ir - ip - 22), ip + 22, cy);
        }
        cy += 40;
      });

      const bot = cy + 14;
      if (!dry) {
        ctx.strokeStyle = LINE3;
        ctx.lineWidth = 1;
        rr(ctx, PAD + 0.5, top + 0.5, CW - 1, bot - top - 1, 2);
        ctx.stroke();
        const L = 18, o = 7;
        ctx.strokeStyle = "rgba(211,188,142,0.62)";
        [[PAD + o, top + o, 1, 1], [PAD + CW - o, top + o, -1, 1],
         [PAD + o, bot - o, 1, -1], [PAD + CW - o, bot - o, -1, -1]].forEach(([cx0, cy0, sx, sy]) => {
          ctx.beginPath();
          ctx.moveTo(cx0 + L * sx, cy0);
          ctx.lineTo(cx0, cy0);
          ctx.lineTo(cx0, cy0 + L * sy);
          ctx.stroke();
        });
      }
      y = bot + 62;
    }

    /* ---- TOP 5 ---- */
    if (head.length) {
      if (!dry) {
        ctx.font = serifFont(20);
        ls(ctx, 6);
        ctx.fillStyle = GOLD;
        const t = "TOP 5";
        ctx.fillText(t, PAD, y);
        const tw = ctx.measureText(t).width;
        ls(ctx, 0);
        ctx.font = bodyFont(17);
        ctx.fillStyle = DIM2;
        ctx.fillText("排在最前面的五个", PAD + tw + 18, y);
      }
      y += 26;
      const size = 132, gap = 20;
      head.forEach((c, i) => {
        if (dry) return;
        const cx0 = PAD + i * (size + gap);
        if (c.__img) {
          ctx.save();
          rr(ctx, cx0, y, size, size, 2);
          ctx.clip();
          ctx.drawImage(c.__img, cx0, y, size, size);
          ctx.restore();
        } else {
          ctx.fillStyle = "#12202b";
          ctx.fillRect(cx0, y, size, size);
        }
        ctx.strokeStyle = "rgba(211,188,142,0.34)";
        ctx.lineWidth = 1;
        rr(ctx, cx0 + 0.5, y + 0.5, size - 1, size - 1, 2);
        ctx.stroke();
        ctx.fillStyle = EL[c.elem] || GOLD;
        ctx.fillRect(cx0, y + size - 2, size, 2);

        ctx.font = serifFont(20);
        ctx.fillStyle = GOLD;
        ctx.fillText(String(i + 1), cx0, y + size + 26);
        ctx.font = bodyFont(18);
        ctx.fillStyle = CREAM;
        ctx.fillText(clip(ctx, c.name, size - 26), cx0 + 20, y + size + 26);
      });
      y += size + 52;
    }

    /* ---- 五档 ---- */
    const CELL = 62, GAP = 9, NAMEH = 17;
    const cols = Math.max(1, Math.floor((CW + GAP) / (CELL + GAP)));
    tiers.forEach((items, k) => {
      if (!dry) {
        ctx.font = serifFont(30);
        ls(ctx, 6);
        const label = TIERS[k];
        const lw = ctx.measureText(label).width;
        ctx.fillStyle = TIER_COL[k];
        ctx.fillText(label, PAD, y + 24);
        ls(ctx, 0);

        ctx.font = bodyFont(17);
        ctx.textAlign = "right";
        ctx.fillStyle = DIM2;
        ctx.fillText(`${items.length} 人 · ${TIER_SUB[k]}`, W - PAD, y + 22);
        ctx.textAlign = "left";

        // 标签右侧一道渐隐线，把标签和名单连起来
        const lx = PAD + lw + 20;
        const rx = W - PAD - 190;
        if (rx - lx > 60) hline(ctx, lx, y + 17, rx - lx, 0.22, 0.02);
      }
      y += 46;
      for (let i = 0; i < items.length; i += cols) {
        if (!dry) {
          items.slice(i, i + cols).forEach((c, j) => {
            const cx0 = PAD + j * (CELL + GAP);
            if (c.__img) {
              ctx.save();
              rr(ctx, cx0, y, CELL, CELL, 2);
              ctx.clip();
              ctx.drawImage(c.__img, cx0, y, CELL, CELL);
              ctx.restore();
            } else {
              ctx.fillStyle = "#12202b";
              ctx.fillRect(cx0, y, CELL, CELL);
            }
            ctx.strokeStyle = "rgba(211,188,142,0.20)";
            ctx.lineWidth = 1;
            rr(ctx, cx0 + 0.5, y + 0.5, CELL - 1, CELL - 1, 2);
            ctx.stroke();
            ctx.fillStyle = EL[c.elem] || GOLD;
            ctx.fillRect(cx0, y + CELL - 2, CELL, 2);
            ctx.font = bodyFont(13);
            ctx.fillStyle = "#bdbbb3";      // 统一色：图片看不出「把握高不高」，深浅只会让人困惑
            ctx.textAlign = "center";
            ctx.fillText(clip(ctx, c.name, CELL), cx0 + CELL / 2, y + CELL + 14);
            ctx.textAlign = "left";
          });
        }
        y += CELL + NAMEH + 10;
      }
      y += 24;
    });

    /* ---- 口味画像 ---- */
    const dims = (xp.dims || []).slice().sort((a, b) => b.span - a.span);
    if (dims.length) {
      y += 12;
      if (!dry) sectionTitle(ctx, y, "你的口味画像");
      y += 36;

      if (xp.dim_rank && xp.dim_rank.length > 1) {
        if (!dry) {
          ctx.font = serifFont(16);
          ls(ctx, 2);
          ctx.fillStyle = GOLD;
          ctx.fillText("维度重要性", PAD, y);
          const lw = ctx.measureText("维度重要性").width;
          ls(ctx, 0);
          ctx.font = bodyFont(16);
          ctx.fillStyle = DIM;
          const s = xp.dim_rank.map((d, i) => `${i + 1}. ${d.label} ${d.span.toFixed(2)}`).join("  ·  ");
          ctx.fillText(clip(ctx, s, CW - lw - 26), PAD + lw + 20, y);
        }
        y += 36;
      }

      const maxb = Math.max(0.4, ...dims.flatMap((d) => d.rows.map((q) => Math.abs(q.eff))));
      const ip = PAD + 36, ir = W - PAD - 28;
      const barX = ip + 94, barW = 600, barCX = barX + barW / 2;

      dims.forEach((d) => {
        if (!dry) {
          ctx.font = serifFont(21);
          ls(ctx, 5);
          ctx.fillStyle = CREAM;
          ctx.fillText(d.label, ip, y + 20);
          const lw = ctx.measureText(d.label).width;
          ls(ctx, 0);
          const lx = ip + lw + 16;
          if (barX - lx > 60) hline(ctx, lx, y + 13, barX - lx - 24, 0.18, 0.02);
          ctx.font = bodyFont(15);
          ctx.fillStyle = DIM2;
          ctx.textAlign = "right";
          ctx.fillText(`跨度 ${d.span.toFixed(2)}`, ir, y + 19);
          ctx.textAlign = "left";
        }
        y += 38;

        // 这一维的一句话结论（网页上鼠标悬停/看图就有，图片里得自己写出来）
        const line = String(d.text || "").replace(/\*\*/g, "");
        ctx.font = bodyFont(15);
        const wrapped = wrapLines(ctx, line, ir - ip);
        if (!dry) {
          ctx.fillStyle = DIM;
          wrapped.forEach((ln, i) => ctx.fillText(ln, ip, y + 15 + i * 23));
        }
        y += wrapped.length * 23 + 12;

        d.rows.forEach((q) => {
          if (!dry) {
            const w = Math.max(2, (Math.abs(q.eff) / maxb) * (barW / 2 - 6));
            ctx.font = bodyFont(16);
            ctx.fillStyle = q.sig ? CREAM : DIM;
            ctx.fillText(clip(ctx, q.v, 86), ip, y + 14);

            ctx.fillStyle = "rgba(255,255,255,0.045)";
            ctx.fillRect(barX, y + 4, barW, 10);
            ctx.fillStyle = "rgba(211,188,142,0.22)";
            ctx.fillRect(barCX, y + 1, 1, 16);

            if (q.eff >= 0) {
              const g = ctx.createLinearGradient(barCX, 0, barCX + w, 0);
              g.addColorStop(0, "#6d5c30");
              g.addColorStop(1, GOLD);
              ctx.fillStyle = g;
              ctx.fillRect(barCX, y + 4, w, 10);
            } else {
              const g = ctx.createLinearGradient(barCX - w, 0, barCX, 0);
              g.addColorStop(0, "#6a4034");
              g.addColorStop(1, "#c9705c");
              ctx.fillStyle = g;
              ctx.fillRect(barCX - w, y + 4, w, 10);
            }

            ctx.font = bodyFont(15);
            ctx.textAlign = "right";
            ctx.fillStyle = q.sig ? GOLD_HI : DIM2;
            ctx.fillText((q.eff >= 0 ? "+" : "") + q.eff.toFixed(2), ir, y + 14);
            ctx.textAlign = "left";
          }
          y += 29;
        });
        y += 18;
      });
    }

    /* ---- 私货 / 例外 ---- */
    const loved = (xp.loved || []).slice(0, 5);
    const hated = (xp.hated || []).slice(0, 5);
    if (loved.length || hated.length) {
      y += 8;
      if (!dry) sectionTitle(ctx, y, "说不清的部分");
      y += 42;

      const exGroup = (list, label) => {
        if (!list.length) return;
        if (!dry) {
          ctx.font = bodyFont(16);
          ls(ctx, 3);
          ctx.fillStyle = DIM2;
          ctx.fillText(label, PAD, y);
          ls(ctx, 0);
        }
        y += 24;
        const size = 152, gap = 21;
        list.forEach((c, i) => {
          if (dry) return;
          const cx0 = PAD + i * (size + gap);
          if (c.__img) {
            ctx.save();
            rr(ctx, cx0, y, size, size, 2);
            ctx.clip();
            ctx.drawImage(c.__img, cx0, y, size, size);
            ctx.restore();
          } else {
            ctx.fillStyle = "#12202b";
            ctx.fillRect(cx0, y, size, size);
          }
          ctx.strokeStyle = "rgba(211,188,142,0.28)";
          ctx.lineWidth = 1;
          rr(ctx, cx0 + 0.5, y + 0.5, size - 1, size - 1, 2);
          ctx.stroke();
          ctx.fillStyle = EL[c.elem] || GOLD;
          ctx.fillRect(cx0, y + size - 2, size, 2);

          ctx.font = bodyFont(18);
          ctx.fillStyle = CREAM;
          ctx.fillText(clip(ctx, c.name, size), cx0, y + size + 24);
          ctx.font = bodyFont(14);
          ctx.fillStyle = DIM2;
          ctx.fillText(`第 ${c.rank} 名`, cx0, y + size + 44);
        });
        y += size + 62;
      };

      exGroup(loved, "你喜欢得比画像预期更多");
      if (loved.length && hated.length) y += 14;
      exGroup(hated, "比画像预期更不喜欢");
    }

    /* ---- 页脚 ---- */
    y += 6;
    if (!dry) {
      hline(ctx, PAD, y, CW, 0.34, 0.05);
      ctx.font = bodyFont(18);
      ctx.fillStyle = DIM2;
      const modeTxt = r.mode === "1v1" ? "1v1" : (r.mode || "r3")[1] + " 人排序";
      ctx.fillText(
        `${r.n} 人 · ${modeTxt} · ${r.answered} 题 · ${r.elapsed_min} 分钟 · τ ${(r.tau || 0).toFixed(2)}`,
        PAD, y + 34);
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(141,119,73,0.85)";
      ctx.font = serifFont(18);
      ls(ctx, 4);
      ctx.fillText("原神XP报告", W - PAD, y + 34);
      ls(ctx, 0);
      ctx.textAlign = "left";
    }
    y += 64;

    return y + 36;
  }

  /* ---------------- 对外 ---------------- */
  window.buildShareCard = async function (r, onProgress) {
    const cards = new Set();
    ((r.xp && r.xp.head) || []).forEach((c) => cards.add(c));
    ((r.xp && r.xp.loved) || []).forEach((c) => cards.add(c));
    ((r.xp && r.xp.hated) || []).forEach((c) => cards.add(c));
    (r.tiers || []).forEach((row) => row.forEach((c) => cards.add(c)));

    // 头像要一张张下载，第一次会慢；报个进度，别让按钮看起来卡死
    const total = cards.size;
    let done = 0;
    await Promise.all([...cards].map(async (c) => {
      c.__img = await loadImg(c.img);
      done += 1;
      if (onProgress) onProgress(done, total);
    }));

    const probe = document.createElement("canvas").getContext("2d");
    const h = Math.ceil(draw(probe, r, true));
    HEIGHT.v = h;

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = W * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.textBaseline = "alphabetic";

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#0c1620");
    bg.addColorStop(0.55, "#0a1118");
    bg.addColorStop(1, "#070c11");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, h);

    const glow = ctx.createRadialGradient(W / 2, 0, 0, W / 2, 0, W * 0.95);
    glow.addColorStop(0, "rgba(28,70,94,0.5)");
    glow.addColorStop(1, "rgba(28,70,94,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, h);

    draw(ctx, r, false);
    return canvas;
  };
})();
