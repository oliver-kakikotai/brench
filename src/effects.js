import { requestDepth } from './depthMap.js';
import { requestPersonMask } from './personMask.js';
// 视觉效果引擎：全部在浏览器 Canvas 里运算，不需要服务器。
// 每个效果：{ id, name, zh, animated, params, render({ ctx, src, t, p, state }) }
// src = { canvas, w, h, data, gray }  gray: Float32Array 0..1

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mkCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const keyOf = (o) => JSON.stringify(o);

// ---------- 准备原图 ----------
export function makeSource(img, maxSide = 1080) {
  const k = Math.min(1, maxSide / Math.max(img.width, img.height));
  const w = Math.round(img.width * k), h = Math.round(img.height * k);
  const canvas = mkCanvas(w, h);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0, w, h);
  const data = c.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
  return { canvas, w, h, data, gray, id: Math.random() };
}


// 便宜又跨浏览器的模糊：缩小再放大
function blurred(canvas, factor) {
  const w = Math.max(1, Math.round(canvas.width / factor)), h = Math.max(1, Math.round(canvas.height / factor));
  const s = mkCanvas(w, h), c = s.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(canvas, 0, 0, w, h);
  return s;
}

let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  grainTile = mkCanvas(256, 256);
  const c = grainTile.getContext('2d');
  const id = c.createImageData(256, 256);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = Math.random() * 255;
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
    id.data[i + 3] = 255;
  }
  c.putImageData(id, 0, 0);
  return grainTile;
}
function drawGrain(ctx, w, h, alpha, t) {
  const g = grain();
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'overlay';
  const ox = Math.floor((Math.sin(t * 37.1) * 0.5 + 0.5) * 256), oy = Math.floor((Math.cos(t * 23.7) * 0.5 + 0.5) * 256);
  for (let y = -oy; y < h; y += 256) for (let x = -ox; x < w; x += 256) ctx.drawImage(g, x, y);
  ctx.restore();
}

// ---------- 1. 1-bit Dither · 抖动点云 ----------
// 先把照片做成 1-bit 抖动，再把每个“亮”的网点抬进三维，变成一颗点：
// · 点的疏密就是抖动图案本身；颜色取照片原色（提亮），暗处几乎融进黑
// · 一个细线透视盒子包住整团点云；越往下网点越大，像积木一样碎开
// · 一列从枝条最密处切下的方块，用彩色网点呈现，竖着叠压；两张用细线连起来，标一个小数字
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + 0.5) / 64);
const DITHER_TONES = {
  photo: null,
  gold: [[40, 22, 6], [196, 128, 40], [255, 226, 150]],
  white: [[30, 32, 36], [170, 176, 186], [255, 255, 255]],
};

function toneColor(tone, R, G, B, v) {
  const T = DITHER_TONES[tone];
  if (!T) {
    // 照片原色：保留色相，把亮度拉到 v
    const L = 0.299 * R + 0.587 * G + 0.114 * B + 1, k = (8 + 247 * v) / L;
    const sat = 1.5; // 稍微加饱和，暗枝条也能透出颜色
    const m = (R + G + B) / 3;
    return [clamp(((R - m) * sat + m) * k, 0, 255), clamp(((G - m) * sat + m) * k, 0, 255), clamp(((B - m) * sat + m) * k, 0, 255)];
  }
  const [c0, c1, c2] = T, f = v < 0.5 ? v * 2 : (v - 0.5) * 2, A = v < 0.5 ? c0 : c1, Z = v < 0.5 ? c1 : c2;
  return [A[0] + (Z[0] - A[0]) * f, A[1] + (Z[1] - A[1]) * f, A[2] + (Z[2] - A[2]) * f];
}

function buildDither(src, p) {
  const { w, h, data, gray } = src;
  const S = Math.max(w, h) / 1080;
  const r = seeded(Math.floor(src.id * 1e6) + 41);
  let mean = 0; for (let i = 0; i < gray.length; i += 7) mean += gray[i]; mean /= gray.length / 7;
  const inv = mean > 0.5; // 亮天空里的暗枝条 → 反过来，枝条才是“亮”的网点
  const step = Math.max(2, Math.round(Math.max(w, h) / (110 + 170 * p.dens)));
  const gw = Math.ceil(w / step), gh = Math.ceil(h / step);
  const dcell = Math.max(4, step * 2);
  const { d, cols: dc, rows: dr } = densityMap(src, dcell, dcell); // 参数是格子边长（像素）
  // 每格的强度：亮度（必要时反转）+ 细节
  const g = new Float32Array(gw * gh), col = [];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let R = 0, G = 0, B = 0, L = 0, n = 0;
    for (let y = j * step; y < Math.min(h, (j + 1) * step); y += 2) for (let x = i * step; x < Math.min(w, (i + 1) * step); x += 2) {
      const q = y * w + x; R += data[q * 4]; G += data[q * 4 + 1]; B += data[q * 4 + 2]; L += gray[q]; n++;
    }
    n = n || 1; L /= n;
    const det = d[Math.min(dr - 1, Math.floor(j * dr / gh)) * dc + Math.min(dc - 1, Math.floor(i * dc / gw))];
    g[j * gw + i] = clamp((inv ? 1 - L : L) * 0.55 + det * 0.8 - 0.12) + 0.02; // 一点点底噪，天空里留稀疏的点，免得出现断层
    col.push([R / n, G / n, B / n]);
  }
  const intensity = Float32Array.from(g);
  // Floyd–Steinberg 抖动 → 亮的网点变成点
  const pts = [];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const k = j * gw + i, v = g[k], on = v > 0.5, e = v - (on ? 1 : 0);
    if (i + 1 < gw) g[k + 1] += (e * 7) / 16;
    if (j + 1 < gh) { if (i > 0) g[k + gw - 1] += (e * 3) / 16; g[k + gw] += (e * 5) / 16; if (i + 1 < gw) g[k + gw + 1] += e / 16; }
    if (!on) continue;
    const x = (i + 0.5) * step, y = (j + 0.5) * step, I = intensity[k];
    const low = smooth(0.72, 1, y / h); // 越往下网点越大
    const [cr, cg, cb] = toneColor(p.tone, ...col[k], 0.5 + 0.5 * I);
    pts.push({
      x: x + (r() - 0.5) * step * 0.6, y: y + (r() - 0.5) * step * 0.6,
      z: ((r() - 0.5) * 0.7 + (I - 0.5) * 0.6) * w * 0.34 * p.depth,
      s: Math.max(1, (0.9 + I * 1.4 + low * 3.5) * step * 0.42), cr, cg, cb, ph: r() * 6.283, sq: low > 0.3,
    });
  }
  pts.sort((a, b) => a.z - b.z); // 远的先画
  // 切片：枝条最密的几处
  const pc = Math.max(8, Math.round(Math.max(w, h) / 24));
  const { d: pd, cols: pdc, rows: pdr } = densityMap(src, pc, pc);
  const cand = [];
  for (let j = 0; j < pdr; j++) for (let i = 0; i < pdc; i++) if (pd[j * pdc + i] > 0.3) cand.push([pd[j * pdc + i] + r() * 0.15, i, j]);
  cand.sort((a, b) => b[0] - a[0]);
  const picks = [];
  for (const [, i, j] of cand) {
    const x = (i + 0.5) * pc, y = (j + 0.5) * pc;
    if (y < h * 0.1 || y > h * 0.9) continue;
    if (picks.every((q) => Math.abs(q.y - y) > h * 0.08)) picks.push({ x, y });
    if (picks.length >= 6) break;
  }
  picks.sort((a, b) => a.y - b.y);
  const colX = w * (0.45 + r() * 0.12);
  const slices = picks.map((q, n) => {
    const sz = Math.round(w * [0.16, 0.2, 0.13, 0.24, 0.15, 0.18][n % 6]);
    const cs = Math.round(sz * 0.55), sx = clamp(q.x - cs / 2, 0, w - cs), sy = clamp(q.y - cs / 2, 0, h - cs);
    // 彩色网点：每个通道 4 阶 + Bayer
    const px = Math.max(2, Math.round(3 * S)), sw = Math.ceil(sz / px);
    const cv = mkCanvas(sw, sw), cc = cv.getContext('2d');
    cc.drawImage(src.canvas, sx, sy, cs, cs, 0, 0, sw, sw);
    const im = cc.getImageData(0, 0, sw, sw), D = im.data;
    for (let y = 0; y < sw; y++) for (let x = 0; x < sw; x++) {
      const o = (y * sw + x) * 4, th = BAYER[(y & 7) * 8 + (x & 7)] - 0.5;
      // 和点云同一套规则：亮天空里的暗枝条要反过来，枝条亮、天空暗
      const L = (0.299 * D[o] + 0.587 * D[o + 1] + 0.114 * D[o + 2]) / 255, I = inv ? 1 - L : L;
      const c3 = toneColor(p.tone, D[o], D[o + 1], D[o + 2], clamp(1.1 * Math.pow(I, 1.3) - 0.05));
      for (let c = 0; c < 3; c++) D[o + c] = clamp(Math.round((c3[c] / 255) * 3 + th) / 3) * 255;
    }
    cc.putImageData(im, 0, 0);
    return { cv, sz, x: lerpN(q.x, colX, 0.7) + (r() - 0.5) * w * 0.06, y: q.y, num: String(100000 + Math.floor(r() * 899999)) };
  });
  return { pts, slices, S, step, D: w * 0.32 };
}

const dither = {
  id: 'dither',
  name: '1-bit Dither',
  zh: '抖动点云',
  animated: true,
  interactive: true,
  hint: '在画面上移动手指或鼠标，转动这个盒子',
  params: [
    { key: 'dens', label: '网点', min: 0, max: 1, step: 0.05, def: 0.55 },
    { key: 'depth', label: '深度', min: 0, max: 1, step: 0.05, def: 0.6 },
    { key: 'slices', label: '切片', min: 0, max: 6, step: 1, def: 4 },
    { key: 'spin', label: '旋转', min: 0, max: 1, step: 0.05, def: 0.4 },
    { key: 'tone', label: '颜色', options: [['photo', '原色'], ['gold', '暖金'], ['white', '白']], def: 'photo' },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    const key = keyOf({ id: src.id, d: p.dens, z: p.depth, c: p.tone });
    if (state.key !== key) {
      state.key = key;
      state.T = buildDither(src, p);
      state.img = ctx.createImageData(w, h);
      state.u32 = new Uint32Array(state.img.data.buffer);
    }
    const T = state.T, S = T.S, u32 = state.u32;
    u32.fill(0xff000000);
    // 视角：缓慢摆动；手指在画面上时跟着转
    let yaw = Math.sin(t * 0.3) * 0.3 * p.spin, pitch = Math.sin(t * 0.19) * 0.08 * p.spin;
    const pt = state.pointer;
    if (pt && performance.now() - pt.time < 2500) { yaw = (pt.x - 0.5) * 1.1 * Math.max(0.3, p.spin); pitch = (pt.y - 0.5) * 0.4 * Math.max(0.3, p.spin); }
    state.yaw = (state.yaw ?? yaw) + (yaw - (state.yaw ?? yaw)) * 0.08;
    state.pitch = (state.pitch ?? pitch) + (pitch - (state.pitch ?? pitch)) * 0.08;
    const cyw = Math.cos(state.yaw), syw = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const cx = w / 2, cy = h / 2, F = w * 1.6, sc = 0.8; // 整体缩小一点，给盒子留空间
    const proj = (x, y, z) => {
      const dx = (x - cx) * sc, dy = (y - cy) * sc, zz = z * sc;
      const xr = dx * cyw + zz * syw, z1 = -dx * syw + zz * cyw;
      const yr = dy * cp - z1 * sp, zr = dy * sp + z1 * cp;
      const k = F / (F - zr);
      return [cx + xr * k, cy + yr * k, k];
    };
    // 点：直接写像素；大点带一颗高光
    for (const q of T.pts) {
      const [X, Y, k] = proj(q.x, q.y, q.z);
      const tw = 0.75 + 0.25 * Math.sin(t * 1.3 + q.ph);
      const s = Math.max(1, Math.round(q.s * k * sc)), x0 = Math.round(X - s / 2), y0 = Math.round(Y - s / 2);
      if (x0 < 0 || y0 < 0 || x0 + s >= w || y0 + s >= h) continue;
      const fog = clamp(0.6 + 0.6 * (k - 0.8) / 0.4) * tw; // 远处更暗
      const R = q.cr * fog, G = q.cg * fog, B = q.cb * fog;
      const c = 0xff000000 | (B << 16) | (G << 8) | R;
      const round = !q.sq && s >= 3, rr = (s / 2) * (s / 2);
      for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) {
        if (round) { const ax = xx - s / 2 + 0.5, ay = yy - s / 2 + 0.5; if (ax * ax + ay * ay > rr) continue; }
        u32[(y0 + yy) * w + x0 + xx] = c;
      }
      if (round) { // 高光
        const hx = x0 + Math.floor(s * 0.35), hy = y0 + Math.floor(s * 0.35);
        u32[hy * w + hx] = 0xff000000 | (Math.min(255, B + 90) << 16) | (Math.min(255, G + 90) << 8) | Math.min(255, R + 90);
      }
    }
    ctx.putImageData(state.img, 0, 0);
    // 线框盒子
    const bx = w * 0.5, by = h * 0.47, D = T.D;
    const C = [];
    for (const z of [D, -D]) for (const [x, y] of [[cx - bx, cy - by], [cx + bx, cy - by], [cx + bx, cy + by], [cx - bx, cy + by]]) C.push(proj(x, y, z));
    ctx.strokeStyle = 'rgba(235,235,230,0.75)'; ctx.lineWidth = Math.max(1, S * 1.1);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = C[i], b2 = C[(i + 1) % 4], c2 = C[4 + i], d2 = C[4 + (i + 1) % 4];
      ctx.moveTo(a[0], a[1]); ctx.lineTo(b2[0], b2[1]);
      ctx.moveTo(c2[0], c2[1]); ctx.lineTo(d2[0], d2[1]);
      ctx.moveTo(a[0], a[1]); ctx.lineTo(c2[0], c2[1]);
    }
    ctx.stroke();
    ctx.fillStyle = '#fff';
    for (const q of C) ctx.fillRect(Math.round(q[0] - 1.5 * S), Math.round(q[1] - 1.5 * S), Math.ceil(3 * S), Math.ceil(3 * S));
    // 切片：一列叠压，悬在点云前面
    const n = Math.min(p.slices, T.slices.length);
    ctx.imageSmoothingEnabled = false;
    const placed = [];
    for (let i = 0; i < n; i++) {
      const q = T.slices[i];
      const [X, Y, k] = proj(q.x, q.y, D * 0.55);
      const s = q.sz * k * sc, x0 = X - s / 2, y0 = Y - s / 2;
      ctx.drawImage(q.cv, x0, y0, s, s);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(1, S);
      ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.round(s), Math.round(s));
      placed.push({ X, Y, s, q });
    }
    ctx.imageSmoothingEnabled = true;
    // 两张小切片用细线连起来，标一个数字
    if (placed.length >= 2) {
      const sm = [...placed].sort((a, b) => a.s - b.s).slice(0, 2);
      const [a, b] = sm, y = (a.Y + b.Y) / 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = Math.max(1, S);
      ctx.beginPath(); ctx.moveTo(a.X, a.Y); ctx.lineTo(a.X, y); ctx.lineTo(b.X, y); ctx.lineTo(b.X, b.Y); ctx.stroke();
      ctx.fillStyle = '#fff';
      for (const e of [a, b]) ctx.fillRect(Math.round(e.X - 2 * S), Math.round(e.Y - 2 * S), Math.ceil(4 * S), Math.ceil(4 * S));
      const fs = Math.max(8, Math.round(11 * S));
      ctx.font = `500 ${fs}px ui-monospace, Menlo, monospace`; ctx.textBaseline = 'bottom';
      const blink = Math.floor(t * 4) % 9 !== 0;
      if (blink) { ctx.fillText(a.q.num, a.X + 5 * S, y - 3 * S); ctx.fillText(b.q.num, b.X + 5 * S, y - 3 * S); }
    }
    drawGrain(ctx, w, h, 0.05, t);
  },
};

// ---------- 2. Pink Phosphor ----------
// ---------- 3. Flashlight ----------
// ---------- 4. Edge Dissolve · 边缘溶解 ----------
// 照片本身完整不动，所有事情都发生在它的边界上：
// · 边框被一格格像素啃成阶梯状，左边有几层错开的重影，会一格格抖动
// · 有枝条的地方，画面顺着枝条长出画框外
// · 边缘碎成白色光尘往外飘，越远越稀；空心小方框散在边缘附近，偶尔闪
// · 大字压在照片上，和照片一起被边框裁掉
// 只有三种颜色：照片自己的颜色、纯黑、纯白
const EDGE_TEXT = { dead: ['dead', 'branch'], still: ['still', 'here'] };

function buildEdge(src, p) {
  const { w, h } = src;
  const S = Math.max(w, h) / 1080;
  const c = Math.max(4, Math.round(Math.max(w, h) / 72)); // 一格像素
  const cols = Math.ceil(w / c), rows = Math.ceil(h / c);
  const r = seeded(Math.floor(src.id * 1e6) + 23);
  const er = p.erode;
  // 基准画框（单位：格）
  const L0 = cols * (0.13 + 0.06 * er), R0 = cols * (0.87 - 0.06 * er), T0 = rows * (0.05 + 0.03 * er), B0 = rows * (0.95 - 0.03 * er);
  // 阶梯噪声：一段段常数，长度 1~5 格
  const steps = (n, amp) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n;) { const run = 1 + Math.floor(r() * 5), v = Math.round((r() * r()) * amp * (r() < 0.5 ? 1 : 0.4)); for (let k = 0; k < run && i < n; k++, i++) out[i] = v; }
    return out;
  };
  const amp = 2 + 5 * er;
  const nL = steps(rows, amp), nR = steps(rows, amp), nT = steps(cols, amp * 0.7), nB = steps(cols, amp * 0.7);
  const { d, cols: dc, rows: dr } = densityMap(src, c, c); // 参数是格子边长（像素）
  const dAt = (i, j) => d[Math.min(dr - 1, Math.floor(j * dr / rows)) * dc + Math.min(dc - 1, Math.floor(i * dc / cols))];
  const rnd = new Float32Array(cols * rows); for (let k = 0; k < rnd.length; k++) rnd[k] = r();
  // 每格到画框的距离（格），给“枝条长出去”用
  const outDist = (i, j) => Math.max(L0 - i, i - R0, T0 - j, j - B0, 0);
  return { S, c, cols, rows, L0, R0, T0, B0, nL, nR, nT, nB, dAt, rnd, outDist, er };
}

// 某一时刻的遮罩（每 1/6 秒换一次：少数几行的阶梯会跳一下）
function edgeMask(E, slot, grow) {
  const { cols, rows, L0, R0, T0, B0, nL, nR, nT, nB, dAt, rnd, outDist } = E;
  const rr = seeded(slot * 131 + 7);
  const jit = (n) => { const a = new Int8Array(n); for (let i = 0; i < n;) { const run = 1 + Math.floor(rr() * 4); const v = rr() < 0.12 ? Math.round((rr() - 0.4) * 4) : 0; for (let k = 0; k < run && i < n; k++, i++) a[i] = v; } return a; };
  const jL = jit(rows), jR = jit(rows), jT = jit(cols), jB = jit(cols);
  const m = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const k = j * cols + i;
    const inside = i >= L0 + nL[j] + jL[j] && i < R0 - nR[j] + jR[j] && j >= T0 + nT[i] + jT[i] && j < B0 - nB[i] + jB[i];
    if (inside) { m[k] = 1; continue; }
    const od = outDist(i, j);
    // 边缘外的零星碎块
    if (od < 3 && rnd[k] < 0.06) { m[k] = 1; continue; }
    // 枝条顺着画面长出去
    if (grow && od < cols * 0.16 && dAt(i, j) > 0.5 + od * 0.04 && rnd[k] > 0.15) m[k] = 1;
  }
  // 边缘内侧被啃掉几格
  for (let j = 1; j < rows - 1; j++) for (let i = 1; i < cols - 1; i++) {
    const k = j * cols + i;
    if (m[k] && (!m[k - 1] || !m[k + 1] || !m[k - cols] || !m[k + cols]) && rnd[(k * 7) % rnd.length] < 0.04) m[k] = 0;
  }
  return m;
}

function edgeExtras(E, src, base) {
  // 光尘和方框都从“基准遮罩”的边界出发
  const { S, c, cols, rows, rnd } = E;
  const r = seeded(Math.floor(src.id * 1e6) + 29);
  const border = [];
  for (let j = 1; j < rows - 1; j++) for (let i = 1; i < cols - 1; i++) {
    const k = j * cols + i;
    if (base[k] && (!base[k - 1] || !base[k + 1] || !base[k - cols] || !base[k + cols])) border.push([i, j]);
  }
  const cx = src.w / 2, cy = src.h / 2, D = Math.max(src.w, src.h);
  const dust = [];
  for (let n = 0; n < 4200 && border.length; n++) {
    const [i, j] = border[Math.floor(r() * border.length)];
    const x = (i + 0.5) * c, y = (j + 0.5) * c;
    let ux = x - cx, uy = y - cy; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
    // 混一点切向，免得排成放射线
    const a = (r() - 0.5) * 1.6, ca = Math.cos(a), sa = Math.sin(a);
    dust.push({ x, y, ux: ux * ca - uy * sa, uy: ux * sa + uy * ca, d: -Math.log(1 - r() * 0.98) * D * 0.035, sp: 0.2 + r() * 0.8, s: r() < 0.15 ? 3 : r() < 0.5 ? 2 : 1.4, ph: r() });
  }
  const boxes = [];
  for (let n = 0; n < 90 && border.length; n++) {
    const [i, j] = border[Math.floor(r() * border.length)];
    const x = (i + 0.5) * c, y = (j + 0.5) * c;
    let ux = x - cx, uy = y - cy; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
    const dd = (r() < 0.2 ? -r() * 0.02 : r() * r() * 0.14) * D; // 少数落在照片边上
    boxes.push({ x: x + ux * dd + (r() - 0.5) * c * 2, y: y + uy * dd + (r() - 0.5) * c * 2, ph: r() * 6.283, sp: 0.5 + r() * 2, rk: rnd[n % rnd.length] });
  }
  return { dust, boxes, S };
}

const edge = {
  id: 'edge',
  name: 'Edge Dissolve',
  zh: '边缘溶解',
  animated: true,
  params: [
    { key: 'erode', label: '侵蚀', min: 0, max: 1, step: 0.05, def: 0.5 },
    { key: 'dust', label: '光尘', min: 0, max: 1, step: 0.05, def: 0.6 },
    { key: 'boxes', label: '方框', min: 0, max: 1, step: 0.05, def: 0.5 },
    { key: 'grow', label: '枝条出框', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'text', label: '大字', options: [['dead', 'dead branch'], ['still', 'still here'], ['0', '无']], def: 'dead' },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    const k = keyOf({ id: src.id, e: p.erode });
    if (state.key !== k) {
      state.key = k;
      state.E = buildEdge(src, p);
      state.X = edgeExtras(state.E, src, edgeMask(state.E, -1, false));
      state.masks = new Map();
      state.lay = mkCanvas(w, h);
      state.mc = mkCanvas(state.E.cols, state.E.rows);
    }
    const E = state.E, X = state.X, S = E.S, c = E.c;
    // 照片层：照片 + 大字（大字属于照片，会一起被裁掉）
    const tk = p.text;
    if (state.tk !== tk) {
      state.tk = tk;
      const ph = mkCanvas(w, h), g = ph.getContext('2d');
      g.drawImage(src.canvas, 0, 0);
      if (EDGE_TEXT[tk]) {
        const [a, b] = EDGE_TEXT[tk];
        const fs = Math.round(Math.min(w, h) * 0.17);
        g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
        g.font = `800 ${fs}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        if ('letterSpacing' in g) g.letterSpacing = `${-fs * 0.06}px`;
        const x0 = w * 0.47;
        g.fillText(a, x0, h * 0.43);
        g.fillText(b, x0 - fs * 0.15, h * 0.43 + fs * 1.05);
        // 大大的笑脸，略微倾斜
        g.save();
        g.translate(w * 0.27, h * 0.47); g.rotate(-0.06);
        g.font = `700 ${Math.round(fs * 1.7)}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(':)', 0, 0);
        g.restore();
      }
      state.photo = ph;
    }
    const grow = p.grow === '1';
    const slot = Math.floor(t * 6);
    const mk = slot + (grow ? 'g' : '');
    let m = state.masks.get(mk);
    if (!m) { m = edgeMask(E, slot, grow); if (state.masks.size > 40) state.masks.clear(); state.masks.set(mk, m); }
    // 遮罩 → 小画布 → 放大（不平滑，保持像素阶梯）
    const mc = state.mc, mx = mc.getContext('2d'), id = mx.createImageData(E.cols, E.rows), u32 = new Uint32Array(id.data.buffer);
    for (let i = 0; i < m.length; i++) u32[i] = m[i] ? 0xffffffff : 0;
    mx.putImageData(id, 0, 0);
    const lay = state.lay, lg = lay.getContext('2d');
    lg.globalCompositeOperation = 'source-over'; lg.clearRect(0, 0, w, h);
    lg.imageSmoothingEnabled = false; lg.drawImage(mc, 0, 0, E.cols * c, E.rows * c);
    lg.globalCompositeOperation = 'source-in'; lg.drawImage(state.photo, 0, 0);
    // 黑底
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    // 光尘
    if (p.dust > 0) {
      ctx.fillStyle = '#fff';
      const n = Math.floor(X.dust.length * p.dust);
      for (let i = 0; i < n; i++) {
        const q = X.dust[i];
        const f = (q.ph + t * 0.04 * q.sp) % 1; // 慢慢往外飘
        const dd = q.d * (0.6 + f * 0.9);
        const a = (1 - f) * Math.exp(-dd / (Math.max(w, h) * 0.09));
        if (a < 0.04) continue;
        ctx.globalAlpha = Math.min(1, a * 1.3);
        const sz = Math.max(1, Math.round(q.s * S * 1.5));
        ctx.fillRect(Math.round(q.x + q.ux * dd), Math.round(q.y + q.uy * dd), sz, sz);
      }
      ctx.globalAlpha = 1;
    }
    // 左边几层错开的重影（时间抖动）
    const js = Math.floor(t * 3);
    ctx.globalAlpha = 0.35; ctx.drawImage(lay, -c * (2 + (js % 2)), 0);
    ctx.globalAlpha = 0.18; ctx.drawImage(lay, -c * (4 + (js % 3)), c * ((js % 2) - 0.5) * 2);
    ctx.globalAlpha = 1;
    ctx.drawImage(lay, 0, 0);
    // 空心方框
    if (p.boxes > 0) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1, Math.round(2.2 * S));
      const bs = Math.round(c * 1.1), n = Math.floor(X.boxes.length * p.boxes), hop = Math.floor(t * 1.5);
      for (let i = 0; i < n; i++) {
        const b = X.boxes[i];
        if (Math.sin(t * b.sp + b.ph) < -0.55) continue; // 偶尔熄掉
        const jx = ((i * 13 + hop) % 7 === 0) ? c : 0; // 偶尔跳一格
        ctx.strokeRect(Math.round(b.x + jx) + 0.5, Math.round(b.y) + 0.5, bs, bs);
      }
    }
    drawGrain(ctx, w, h, 0.06, t);
  },
};

// ---------- 5. Datamosh ----------
const noise = (x, y, z) => Math.sin(x * 1.7 + Math.sin(y * 1.3 + z) * 2.1) + Math.sin(y * 2.3 + Math.cos(x * 0.9 - z * 1.3) * 1.7);


// ---------- 0. Glitch Collage（像素拉伸 + 像素排序 + 区块错位 + 终端文字） ----------
const seeded = (seed) => {
  let s = (Math.abs(Math.floor(seed)) * 2654435761) % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

const CODE = [
  'vec2(%x, %y)  vec2(%y, %x)',
  'branch[%n].fork(%f) -> node[%n]',
  '0x%h 0x%h 0x%h 0x%h 0x%h',
  '> trace --node %n --depth %n',
  'dct_block[%n] = %f',
  'mv(%x,%y) => (%y,%x)  ref=P%n',
  'ERR: I-frame %n missing',
  'sakura.render(%f, %f)',
  'decodeMacroblock(%n, %n) FAIL',
  'winter.branch.exposure = %f',
];
function codeLine(r) {
  return CODE[Math.floor(r() * CODE.length)].replace(/%[xynfh]/g, (m) =>
    m === '%h' ? Math.floor(r() * 65535).toString(16).padStart(4, '0').toUpperCase()
      : m === '%f' ? (r() * 2 - 0.5).toFixed(3)
        : String(Math.floor(r() * (m === '%n' ? 999 : 1080)))
  );
}


const ACCENTS = ['#9fb4ff', '#8dffa8', '#ff9ec4', '#f3efe6'];
let grainCv = null;
function grainLayer(w, h) {
  if (grainCv && grainCv.width === w && grainCv.height === h) return grainCv;
  grainCv = mkCanvas(w, h);
  const gc = grainCv.getContext('2d'), im = gc.createImageData(w, h), d = im.data;
  for (let i = 0; i < d.length; i += 4) { const v = 128 + (Math.random() - 0.5) * 110; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  gc.putImageData(im, 0, 0);
  return grainCv;
}

// RGB 分色：红往左、蓝往右
function rgbSplit(g, x, y, bw, bh, d) {
  if (bw < 2 || bh < 1 || !d) return;
  const im = g.getImageData(x, y, bw, bh), s = im.data, o = new Uint8ClampedArray(s);
  for (let yy = 0; yy < bh; yy++) {
    const row = yy * bw;
    for (let xx = 0; xx < bw; xx++) {
      const i = (row + xx) * 4;
      s[i] = o[(row + clamp(xx + d, 0, bw - 1)) * 4];
      s[i + 2] = o[(row + clamp(xx - d, 0, bw - 1)) * 4 + 2];
    }
  }
  g.putImageData(im, x, y);
}


// 细节地图：每个格子里的平均梯度（枝叶多 → 值高，天空 → 值低）
const detailCache = new WeakMap();
function detailMap(src, cw, ch) {
  const key = cw + 'x' + ch;
  let cache = detailCache.get(src);
  if (!cache) detailCache.set(src, (cache = {}));
  if (cache[key]) return cache[key];
  const { w, h, gray } = src, cols = Math.ceil(w / cw), rows = Math.ceil(h / ch);
  const sum = new Float32Array(cols * rows), cnt = new Float32Array(cols * rows);
  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const i = y * w + x;
      const gr = Math.abs(gray[i + 1] - gray[i - 1]) + Math.abs(gray[i + w] - gray[i - w]);
      const c = Math.floor(y / ch) * cols + Math.floor(x / cw);
      sum[c] += gr; cnt[c]++;
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] = cnt[i] ? sum[i] / cnt[i] : 0;
  const sorted = Array.from(sum).sort((a, b) => a - b);
  return (cache[key] = { m: sum, cols, rows, sorted });
}



// ---------- 侵蚀引擎：沿主体结构、成群、有方向地把像素拉成线 ----------
// 密度图：细节（梯度）经过 3×3 平滑 → 枝叶、云边、花丛这些“细碎”的地方值高
function densityMap(src, cw, ch) {
  const { m, cols, rows } = detailMap(src, cw, ch);
  const key = 'd' + cw + 'x' + ch;
  const cache = detailCache.get(src);
  if (cache[key]) return cache[key];
  const d = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    let s = 0, n = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const x = i + a, y = j + b;
      if (x >= 0 && y >= 0 && x < cols && y < rows) { s += m[y * cols + x] * (a || b ? 1 : 2); n += a || b ? 1 : 2; }
    }
    d[j * cols + i] = s / n;
  }
  const sorted = Array.from(d).sort((a, b) => a - b);
  const hi = sorted[Math.floor(sorted.length * 0.97)] || 1e-6;
  for (let i = 0; i < d.length; i++) d[i] = Math.min(1, d[i] / hi);
  return (cache[key] = { d, cols, rows });
}




// ======================================================================
// 作品生成器（Datamosh）
// 美学准则：① 保留一个完整的“生命锚点” ② 破坏是一种有方向的自然之力
// ③ 细线 / 拖拽块 / 大块面 三种尺度并存 ④ 黑色是沉默 ⑤ 色彩克制 + 一道冷色
// ⑥ 物质感（颗粒、织纹） ⑦ 信息碎片只是纹理 ⑧ 留白，破坏区密度渐变
// ======================================================================
const COOL = ['#7f8cff', '#a3adff', '#b4a2ff'];
const PASTEL = ['#f2c6cf', '#a9c4e8', '#ece6d8', '#b9a6ff', '#9fbfae', '#f4d9a8', '#cfd8e6'];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

let weaveCv = null;
function weaveLayer(w, h) {
  if (weaveCv && weaveCv.width === w && weaveCv.height === h) return weaveCv;
  weaveCv = mkCanvas(w, h);
  const g = weaveCv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(0,0,0,0.55)';
  for (let x = 0; x < w; x += 2) g.fillRect(x, 0, 1, h);
  g.fillStyle = 'rgba(0,0,0,0.3)';
  for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  return weaveCv;
}

function finishMaterial(g, w, h, r, weave) {
  if (weave) {
    g.globalCompositeOperation = 'multiply';
    g.globalAlpha = weave;
    g.drawImage(weaveLayer(w, h), 0, 0);
  }
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.15;
  g.drawImage(grainLayer(w, h), -Math.round(r() * 40), -Math.round(r() * 40), w + 40, h + 40);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
}

// 信息碎片：小小的波形 / 日志 / 状态条，贴在角落，当纹理用
function infoFragments(g, w, h, r, corner) {
  const S = Math.max(w, h) / 1080, fs = Math.max(8, Math.round(9 * S));
  const pw = Math.round(w * (0.11 + r() * 0.06)), ph = Math.round(pw * (0.42 + r() * 0.2));
  const m = Math.round(w * 0.03);
  let x = corner.includes('r') ? w - pw - m : m, y = corner.includes('b') ? h - ph - m : m;
  const panels = r() < 0.7 ? 1 : 2;
  for (let p = 0; p < panels; p++) {
    g.fillStyle = 'rgba(10,11,12,0.86)';
    g.fillRect(x, y, pw, ph);
    g.strokeStyle = 'rgba(220,225,215,0.18)';
    g.lineWidth = 1;
    g.strokeRect(x + 0.5, y + 0.5, pw - 1, ph - 1);
    if ((p + Math.floor(r() * 2)) % 2 === 0) {
      // 波形
      g.strokeStyle = 'rgba(210,225,215,0.12)';
      for (let gx = x; gx < x + pw; gx += pw / 8) { g.beginPath(); g.moveTo(gx, y); g.lineTo(gx, y + ph); g.stroke(); }
      g.fillStyle = r() < 0.5 ? 'rgba(200,214,150,0.8)' : 'rgba(160,200,175,0.8)';
      const n = 60, base = y + ph * 0.85;
      let v = 0.2;
      for (let i = 0; i < n; i++) {
        v = clamp(v + (r() - 0.48) * 0.25, 0.05, 0.9);
        const bh = v * ph * 0.7 * (i > n * 0.3 && i < n * 0.55 ? 1.2 : 0.6);
        g.fillRect(x + (i / n) * pw, base - bh, Math.ceil(pw / n), bh);
      }
    } else {
      // 日志
      g.font = `${fs}px ui-monospace, Menlo, monospace`;
      g.textBaseline = 'top';
      g.save(); g.beginPath(); g.rect(x, y, pw, ph); g.clip();
      const lines = Math.floor((ph - fs) / (fs * 1.35));
      for (let l = 0; l < lines; l++) {
        g.fillStyle = l === 0 ? '#e9e9e2' : r() < 0.15 ? COOL[0] : 'rgba(210,214,205,0.7)';
        g.fillText(codeLine(r), x + fs * 0.6, y + fs * 0.6 + l * fs * 1.35);
      }
      g.restore();
    }
    x += corner.includes('r') ? -(pw * (0.4 + r() * 0.3)) : pw * (0.4 + r() * 0.3);
    y += (corner.includes('b') ? -1 : 1) * ph * (0.55 + r() * 0.3);
  }
}

// 锚点：在破坏区里找细节最集中的地方，留一个干净的“窗”（台阶状边缘）
function revealAnchor(g, src, ax, ay, R, r) {
  const B = Math.max(6, Math.round(R / 5));
  for (let y = Math.floor((ay - R) / B) * B; y < ay + R; y += B) {
    for (let x = Math.floor((ax - R) / B) * B; x < ax + R; x += B) {
      const dd = Math.hypot(x + B / 2 - ax, (y + B / 2 - ay) * 1.15) / R;
      if (dd < 0.75 || (dd < 1 && r() > (dd - 0.75) * 4)) {
        if (x >= 0 && y >= 0 && x + B <= src.w && y + B <= src.h) g.drawImage(src.canvas, x, y, B, B, x, y, B, B);
      }
    }
  }
}


// 记忆：主体周围被“数字记忆”的碎片覆盖——自己的截片、马赛克、粉彩圆环、细线；最核心保持清楚
// —— 「记忆」的三种元素，其他几种力也会少量借用 ——
function selfFragments(M, n) {
  const { g, src, r, w, h, S, cx, cy, rx, ry, GX, GY, pal, mosaicOn } = M;
  const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  // 碎片：从画面别处截一块，贴到主体周围（网格对齐）
  const nf = n;
  for (let i = 0; i < nf; i++) {
    const fw = GX * (1 + Math.floor(r() * r() * 5)), fh = GY * (1 + Math.floor(r() * r() * 5));
    const x = clamp(Math.round((cx + gauss() * rx) / GX) * GX, 0, w - fw), y = clamp(Math.round((cy + gauss() * ry) / GY) * GY, 0, h - fh);
    const sc = 0.5 + r() * 1.6;
    const sw = Math.min(w, Math.round(fw * sc)), shh = Math.min(h, Math.round(fh * sc));
    const ox = Math.round(r() * (w - sw)), oy = Math.round(r() * (h - shh));
    const v = r();
    if (v < 0.22 && mosaicOn) {
      const B = Math.max(4, Math.round((6 + r() * 10) * S));
      const sm = mkCanvas(Math.max(1, Math.round(fw / B)), Math.max(1, Math.round(fh / B)));
      sm.getContext('2d').drawImage(src.canvas, x, y, fw, fh, 0, 0, sm.width, sm.height);
      g.imageSmoothingEnabled = false; g.drawImage(sm, x, y, fw, fh); g.imageSmoothingEnabled = true;
    } else if (v < 0.35) {
      // 拖拽条纹块
      const st = Math.max(1, Math.round(2 * S));
      for (let yy = 0; yy < fh; yy += st) g.drawImage(src.canvas, clamp(ox + Math.floor(r() * sw), 0, w - 1), clamp(oy + yy, 0, h - 1), 1, st, x, y + yy, fw, st);
    } else {
      g.drawImage(src.canvas, ox, oy, sw, shh, x, y, fw, fh);
      if (v > 0.85) { g.globalCompositeOperation = 'color'; g.globalAlpha = 0.45; g.fillStyle = pal[0]; g.fillRect(x, y, fw, fh); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
      else if (v > 0.75) rgbSplit(g, x, y, fw, fh, Math.round((3 + r() * 6) * S));
    }
  }

}

function pastelShapes(M, n) {
  const { g, r, w, h, S, cx, cy, rx, ry, pal } = M;
  const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  // 粉彩圆环 / 圆点 / 胶囊——像贴纸，但颜色很柔
  const ns = n;
  for (let i = 0; i < ns; i++) {
    const x = cx + gauss() * rx * 1.1, y = cy + gauss() * ry * 1.1;
    const R = Math.min(w, h) * (0.012 + r() * r() * 0.07);
    const col = pal[Math.floor(r() * pal.length)];
    const v = r();
    g.save();
    g.shadowColor = 'rgba(0,0,0,0.25)'; g.shadowBlur = 6 * S; g.shadowOffsetY = 2 * S;
    if (v < 0.5) {
      g.strokeStyle = col; g.lineWidth = R * (0.3 + r() * 0.3);
      g.beginPath(); g.ellipse(x, y, R, R * (0.45 + r() * 0.55), r() * Math.PI, 0, Math.PI * 2); g.stroke();
    } else if (v < 0.75) {
      const gr = g.createRadialGradient(x - R * 0.3, y - R * 0.3, R * 0.1, x, y, R);
      gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, col);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, R * 0.6, 0, Math.PI * 2); g.fill();
    } else {
      g.fillStyle = col; const L = R * (2 + r() * 3);
      g.translate(x, y); g.rotate((r() - 0.5) * 0.6 + (r() < 0.5 ? Math.PI / 2 : 0));
      g.beginPath(); g.roundRect(-L / 2, -R * 0.4, L, R * 0.8, R * 0.4); g.fill();
    }
    g.restore();
  }

}

function lineCluster(M, n) {
  const { g, r, w, h, S, cx, cy, rx, ry } = M;
  const gauss = () => (r() + r() + r() - 1.5) / 1.5;
  // 一簇极细的红 / 蓝竖线
  {
    const x0 = cx + gauss() * rx * 0.6, y0 = cy + gauss() * ry * 0.4, ww = w * (0.06 + r() * 0.1), hh = h * (0.08 + r() * 0.15);
    for (let i = 0; i < n; i++) {
      g.fillStyle = r() < 0.7 ? 'rgba(220,40,50,0.85)' : COOL[0];
      g.fillRect(x0 + r() * ww, y0 + r() * hh, Math.max(1, S), hh * (0.1 + r() * 0.5));
    }
  }

}

function memoryCompose(src, seed, k, mosaicOn, withInfo) {
  const r = seeded(seed);
  const { w, h } = src;
  const S = Math.max(w, h) / 1080;
  const cw = Math.max(4, Math.round(w / 54)), ch = Math.max(4, Math.round(h / 54));
  const { d, cols, rows } = densityMap(src, cw, ch);
  let sx = 0, sy = 0, sd = 0, bx = 0, byy = 0, bv = -1;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const v = d[j * cols + i]; sx += v * i; sy += v * j; sd += v;
    if (v > bv) { bv = v; bx = i; byy = j; }
  }
  const cx = sd ? ((sx / sd + 0.5) / cols) * w : w / 2, cy = sd ? ((sy / sd + 0.5) / rows) * h : h / 2;
  const rx = w * (0.28 + 0.14 * k), ry = h * (0.26 + 0.14 * k);
  const c = mkCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src.canvas, 0, 0);
  const GX = Math.round(w / 22), GY = Math.round(h / 28);
  const pal = [...PASTEL].sort(() => r() - 0.5).slice(0, 3);

  const M = { g, src, r, w, h, S, cx, cy, rx, ry, GX, GY, pal, mosaicOn };
  selfFragments(M, Math.round((22 + 55 * k) * (0.8 + r() * 0.4)));
  // 核心保持清楚（细节最集中的那一点，例如眼睛或枝杈）
  revealAnchor(g, src, (bx + 0.5) * cw, (byy + 0.5) * ch, Math.min(w, h) * (0.07 + r() * 0.05), r);
  pastelShapes(M, Math.round((5 + 10 * k) * (0.7 + r() * 0.6)));
  lineCluster(M, Math.round(30 + 60 * k));


  if (withInfo && r() < 0.6) infoFragments(g, w, h, r, (r() < 0.5 ? 't' : 'b') + (r() < 0.5 ? 'l' : 'r'));
  finishMaterial(g, w, h, r, 0);
  return c;
}

// ======================================================================
// 地层（strata）：照片被分成明暗交替的几层——
// 纵向笔触的天空 / 接缝 / 吞没一切的黑 / 完整的生命层 / 数据残骸
// 一条“脊柱”把各层缝在一起；点缀色取自照片本身；有机的碎边 vs 硬直的数字边
// ======================================================================

// 从照片某个区域取主色，再加深饱和 → 点缀色（与照片“押韵”）
function accentFrom(src, y0, y1) {
  const { w, data } = src;
  let R = 0, G = 0, B = 0, n = 0;
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(src.h, Math.round(y1)); y += 4) {
    for (let x = 0; x < w; x += 4) { const i = (y * w + x) * 4; R += data[i]; G += data[i + 1]; B += data[i + 2]; n++; }
  }
  if (!n) return '#7f8cff';
  R /= n * 255; G /= n * 255; B /= n * 255;
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), dl = mx - mn;
  if (dl < 0.04) return '#7f8cff'; // 几乎无彩色时，回到钴蓝
  let hh = mx === R ? ((G - B) / dl) % 6 : mx === G ? (B - R) / dl + 2 : (R - G) / dl + 4;
  hh = (hh * 60 + 360) % 360;
  return `hsl(${Math.round(hh)}, 62%, 58%)`;
}

// 唯一的“异色”：一条窄窄的彩虹碎片（颜色按亮度映射色相）
function rainbowSliver(g, src, x, y, sw, sh) {
  x = Math.round(x); y = Math.round(y); sw = Math.max(2, Math.round(sw)); sh = Math.max(4, Math.round(sh));
  if (x < 0 || y < 0 || x + sw > src.w || y + sh > src.h) return;
  const im = g.getImageData(x, y, sw, sh), d = im.data;
  for (let j = 0; j < sh; j++) {
    for (let i = 0; i < sw; i++) {
      const p = (j * sw + i) * 4, l = (d[p] * 0.3 + d[p + 1] * 0.59 + d[p + 2] * 0.11) / 255;
      const hh = (l * 540 + j * 1.3) % 360, s = 0.75, v = 0.45 + l * 0.5;
      const c = v * s, xx = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
      const [r1, g1, b1] = hh < 60 ? [c, xx, 0] : hh < 120 ? [xx, c, 0] : hh < 180 ? [0, c, xx] : hh < 240 ? [0, xx, c] : hh < 300 ? [xx, 0, c] : [c, 0, xx];
      d[p] = (r1 + m) * 255; d[p + 1] = (g1 + m) * 255; d[p + 2] = (b1 + m) * 255;
    }
  }
  g.putImageData(im, x, y);
}

function strataCompose(src, seed, k, mosaicOn, withInfo) {
  const r = seeded(seed);
  const { w, h, data } = src;
  const S = Math.max(w, h) / 1080;

  // —— 1. 找生命层：饱和度 × 细节最高的一段横带（花、人、树冠）——
  const cw = Math.max(4, Math.round(w / 54)), ch = Math.max(4, Math.round(h / 54));
  const { d, cols, rows } = densityMap(src, cw, ch);
  const rowScore = new Float32Array(rows);
  for (let j = 0; j < rows; j++) {
    let sat = 0, n = 0, det = 0;
    const y = Math.min(h - 1, Math.round((j + 0.5) * ch));
    for (let x = 0; x < w; x += 3) {
      const i = (y * w + x) * 4, mx = Math.max(data[i], data[i + 1], data[i + 2]), mn = Math.min(data[i], data[i + 1], data[i + 2]);
      sat += mx ? (mx - mn) / mx : 0; n++;
    }
    for (let i = 0; i < cols; i++) det += d[j * cols + i];
    rowScore[j] = (sat / n) * 0.6 + (det / cols) * 0.8;
  }
  const bandRows = Math.round(rows * (0.22 + 0.06 * (1 - k)));
  let bestJ = Math.round(rows * 0.5), best = -1;
  for (let j = Math.round(rows * 0.38); j + bandRows <= Math.round(rows * 0.86); j++) {
    let s2 = 0; for (let t = 0; t < bandRows; t++) s2 += rowScore[j + t];
    if (s2 > best) { best = s2; bestJ = j; }
  }
  const A0 = bestJ * ch, A1 = Math.min(h, (bestJ + bandRows) * ch); // 生命层 [A0, A1)

  // —— 2. 各层的边界：每一列都有起伏，不是一刀切 ——
  const zb = r() * 50;
  const wavy = (base, amp, f) => { const a = new Float32Array(w); for (let x = 0; x < w; x++) a[x] = base + noise(x / w * f, zb + base / h * 7, zb) * amp; return a; };
  const topStripeEnd = A0 * (0.48 + r() * 0.12);
  const seamEnd = topStripeEnd + A0 * (0.08 + r() * 0.06);
  const yStripe = wavy(topStripeEnd, h * 0.012, 3);
  const yBlack0 = wavy(seamEnd, h * 0.03, 5);           // 黑色层的上缘（有机）
  const yBlack1 = wavy(A0 + h * 0.01, h * 0.025, 6);     // 黑色层下缘 = 生命层上缘
  const D0 = A1 + (h - A1) * (0.05 + r() * 0.1);
  const yData = wavy(D0, h * 0.01, 4);                    // 数据层上缘
  const accent = accentFrom(src, 0, topStripeEnd);

  const c = mkCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src.canvas, 0, 0);

  // —— 3. 天空：逐列错位的纵向笔触（不是单行拉伸 → 有颜料被拖开的感觉）——
  let walk = r() * topStripeEnd * 0.6;
  for (let x = 0; x < w; ) {
    const st = Math.max(1, Math.round((1 + r() * r() * 2.5) * S));
    walk = clamp(walk + (r() - 0.5) * h * 0.02 + (r() < 0.02 ? (r() - 0.5) * h * 0.2 : 0), 0, Math.max(1, topStripeEnd * 0.9));
    const srcH = Math.max(2, topStripeEnd * (0.04 + r() * r() * 0.25));
    const y1 = Math.round(yStripe[Math.min(w - 1, x)]);
    g.drawImage(src.canvas, x, Math.round(walk), Math.min(st, w - x), srcH, x, 0, st, y1);
    x += st;
  }
  // 脊柱：一道宽的亮色竖条，上下对齐，把各层缝起来
  const spineX = Math.round(w * (0.42 + r() * 0.2)), spineW = Math.max(4, Math.round(w * (0.025 + r() * 0.035)));
  {
    let by = 0, bl = -1;
    for (let y = 0; y < topStripeEnd; y += 3) { const i = (y * w + spineX) * 4, l = data[i] + data[i + 1] + data[i + 2]; if (l > bl) { bl = l; by = y; } }
    g.drawImage(src.canvas, spineX, by, spineW, 2, spineX, 0, spineW, Math.round(topStripeEnd));
    g.globalAlpha = 0.55; g.fillStyle = '#f6f7f4'; g.fillRect(spineX + Math.round(spineW * 0.2), 0, Math.round(spineW * 0.6), Math.round(topStripeEnd)); g.globalAlpha = 1;
  }

  // —— 4. 接缝：天空颜色横向抹平，一道白色细线 ——
  for (let y = Math.round(topStripeEnd); y < seamEnd + h * 0.02; y += 2) {
    const sx = Math.round(w * (0.1 + r() * 0.3));
    g.drawImage(src.canvas, sx, Math.round(topStripeEnd * (0.7 + r() * 0.25)), Math.round(w * 0.08), 1, 0, y, w, 2);
  }
  {
    const ly = Math.round(topStripeEnd + (seamEnd - topStripeEnd) * (0.4 + r() * 0.3));
    const lx = Math.round(w * (0.15 + r() * 0.15)), lw = Math.round(w - lx);
    const gr = g.createLinearGradient(lx, 0, w, 0);
    gr.addColorStop(0, 'rgba(250,250,246,0)'); gr.addColorStop(0.1, 'rgba(250,250,246,0.95)'); gr.addColorStop(0.85, 'rgba(250,250,246,0.95)'); gr.addColorStop(1, 'rgba(20,20,22,0.9)');
    g.fillStyle = gr; g.fillRect(lx, ly, lw, Math.max(2, Math.round(3 * S)));
  }

  // —— 5. 黑色层 + 数据层的底：整片压黑，边缘是像素粉尘 ——
  const id = g.getImageData(0, 0, w, h), px = id.data;
  const dust = h * 0.035;
  // 吞没门槛随这一段的平均亮度自动调整：亮的照片（白天空）也能被黑色吞没
  let avgL = 0, nL = 0;
  for (let y = Math.round(seamEnd); y < A0; y += 4) for (let x = 0; x < w; x += 4) { const i = (y * w + x) * 4; avgL += (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255; nL++; }
  avgL = nL ? avgL / nL : 0.5;
  const thr = Math.max(0.5 + 0.3 * k, Math.min(0.97, avgL + 0.12 + 0.1 * k)); // 低于这个亮度的像素会被吞没
  for (let x = 0; x < w; x++) {
    const b0 = yBlack0[x], b1 = yBlack1[x], dd0 = yData[x];
    const yStart = Math.max(0, Math.floor(b0 - dust));
    for (let y = yStart; y < h; y++) {
      let p, inData = false;
      if (y < b1 + dust * 0.6) p = smooth(b0 - dust, b0 + dust * 0.5, y) * (1 - smooth(b1 - dust * 0.4, b1 + dust * 0.6, y));
      else { p = smooth(dd0 - dust * 0.6, dd0 + dust, y); inData = true; }
      if (p <= 0.01) continue;
      const i = (y * w + x) * 4, l = (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11) / 255;
      // 区域内部 p≈1：暗部整片变黑；亮部只是变暗、留下少量星尘
      const dark = inData || l < thr ? 1 : smooth(thr + 0.25, thr, l) * 0.6;
      const q = p >= 0.97 ? dark : (r() < p ? dark : 0); // 只有边缘是随机的粉尘
      if (q > 0 && (q >= 1 || r() < q)) {
        const f = 0.02 + r() * 0.03;
        px[i] *= f; px[i + 1] *= f; px[i + 2] *= f;
      } else if (p > 0.5) {
        const f = 1 - 0.45 * p;
        px[i] *= f; px[i + 1] *= f; px[i + 2] *= f * 1.04;
      }
    }
  }
  g.putImageData(id, 0, 0);

  // 黑色层里：嵌几块点缀色小方块，一条细白线从天空穿下来
  g.fillStyle = accent;
  for (let b = 0, nb = 2 + Math.floor(r() * 3); b < nb; b++) {
    const bx = Math.round(r() * w * 0.4), byy = Math.round(seamEnd + (A0 - seamEnd) * (0.2 + r() * 0.6));
    g.fillRect(bx, byy, Math.round(w * (0.01 + r() * 0.05)), Math.max(2, Math.round(h * (0.004 + r() * 0.02))));
  }
  const hairX = Math.round(w * (0.2 + r() * 0.15));
  g.fillStyle = 'rgba(235,238,240,0.75)';
  g.fillRect(hairX, Math.round(topStripeEnd * 0.3), Math.max(1, Math.round(1.5 * S)), Math.round(A0 + (A1 - A0) * 0.3 - topStripeEnd * 0.3));

  // —— 6. 生命层：保持完整，只有几道纵向的白色拖影；脊柱在下方延续 ——
  for (let s2 = 0, ns = 2 + Math.floor(r() * 4 * (0.5 + k)); s2 < ns; s2++) {
    const sw = Math.max(2, Math.round(w * (0.008 + r() * 0.03))), sx = Math.round(r() * (w - sw));
    const sy = Math.round(A0 + (A1 - A0) * r() * 0.6), sh = Math.round((A1 - A0) * (0.15 + r() * 0.45));
    for (let x = sx; x < sx + sw && x < w; x++) {
      let by = sy, bl = -1;
      for (let t = 0; t < 8; t++) { const y = Math.min(h - 1, Math.round(sy + r() * sh)), i = (y * w + x) * 4, l = data[i] + data[i + 1] + data[i + 2]; if (l > bl) { bl = l; by = y; } }
      const y0 = Math.round(sy + r() * sh * 0.2), len = Math.round(sh * (0.6 + r() * 0.4));
      g.drawImage(src.canvas, x, by, 1, 2, x, y0, 1, len);
    }
  }
  {
    const sy = Math.round(A0 + (A1 - A0) * (0.45 + r() * 0.2));
    for (let x = spineX; x < spineX + spineW && x < w; x++) {
      let by = sy, bl = -1;
      for (let t = 0; t < 10; t++) { const y = Math.round(A0 + r() * (A1 - A0)), i = (Math.min(h - 1, y) * w + x) * 4, l = data[i] + data[i + 1] + data[i + 2]; if (l > bl) { bl = l; by = y; } }
      g.drawImage(src.canvas, x, by, 1, 2, x, sy, 1, h - sy);
    }
    g.globalCompositeOperation = 'screen'; g.globalAlpha = 0.45; g.fillStyle = '#e9ebe6';
    g.fillRect(spineX + Math.round(spineW * 0.15), sy, Math.round(spineW * 0.7), h - sy);
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  // 马赛克：生命层与黑色交界处，几块退化成大像素
  if (mosaicOn) {
    const B = Math.max(6, Math.round((10 + r() * 10) * S));
    const small = mkCanvas(Math.ceil(w / B), Math.ceil(h / B));
    small.getContext('2d').drawImage(c, 0, 0, small.width, small.height);
    g.imageSmoothingEnabled = false;
    for (let x = 0; x < w; x += B) {
      if (r() > 0.35) continue;
      const y = Math.floor((yBlack1[Math.min(w - 1, x)] + (r() - 0.3) * B * 3) / B) * B;
      for (let t = 0, n = 1 + Math.floor(r() * 3); t < n; t++) g.drawImage(small, x / B, y / B + t, 1, 1, x, y + t * B, B, B);
    }
    g.imageSmoothingEnabled = true;
  }

  // —— 7. 数据残骸层：一行一行的断带、渐变条、屏幕网格、细小文字、一张小照片 ——
  const DY = Math.round(Math.min(...yData));
  for (let y = DY; y < h; ) {
    const rh = Math.max(2, Math.round((2 + r() * r() * 14) * S));
    const v = r();
    const x0 = r() < 0.5 ? 0 : Math.round(r() * w * 0.6), ww = Math.round(w * (0.2 + r() * 0.7));
    if (v < 0.22) {
      // 生命层的颜色被横向拖进来
      g.drawImage(src.canvas, Math.round(r() * w), Math.round(A0 + r() * (A1 - A0)), 1, rh, x0, y, ww, rh);
    } else if (v < 0.42) {
      const gr = g.createLinearGradient(x0, 0, x0 + ww, 0);
      gr.addColorStop(0, r() < 0.5 ? '#dfe3ea' : accent); gr.addColorStop(0.7, '#8d929c'); gr.addColorStop(1, '#060607');
      g.fillStyle = gr; g.fillRect(x0, y, ww, rh);
    } else if (v < 0.52) {
      g.fillStyle = '#050506'; g.fillRect(x0, y, ww, rh * 3);
    }
    y += rh + (r() < 0.4 ? Math.round(rh * r() * 2) : 0);
  }
  // 屏幕网格面板
  {
    const pw = Math.round(w * (0.2 + r() * 0.15)), ph = Math.round((h - DY) * (0.4 + r() * 0.35));
    const pxx = Math.round(spineX + spineW + w * 0.02), pyy = Math.round(h - ph - (h - DY) * r() * 0.15);
    const cell = Math.max(3, Math.round(4 * S));
    const lo = mkCanvas(Math.max(1, Math.round(pw / cell)), Math.max(1, Math.round(ph / cell)));
    const lc = lo.getContext('2d');
    lc.filter = 'grayscale(1) contrast(1.4)';
    lc.drawImage(src.canvas, 0, Math.round(A0 - (A1 - A0) * 0.5), w, Math.round((A1 - A0) * 2), 0, 0, lo.width, lo.height);
    g.imageSmoothingEnabled = false; g.drawImage(lo, pxx, pyy, lo.width * cell, lo.height * cell); g.imageSmoothingEnabled = true;
    g.fillStyle = 'rgba(8,9,11,0.85)';
    for (let x = pxx; x <= pxx + lo.width * cell; x += cell) g.fillRect(x, pyy, 1, lo.height * cell);
    for (let y = pyy; y <= pyy + lo.height * cell; y += cell) g.fillRect(pxx, y, lo.width * cell, 1);
    // 几条横向的亮带穿过网格
    for (let t = 0; t < 3; t++) { g.fillStyle = 'rgba(240,240,236,0.8)'; g.fillRect(pxx + Math.round(pw * r() * 0.3), pyy + Math.round(ph * r()), Math.round(pw * (0.3 + r() * 0.5)), Math.max(1, Math.round(2 * S))); }
  }
  // 细小的乱码文字 + 一张小照片（记忆的彩蛋）
  if (withInfo) {
    const fs = Math.max(6, Math.round(7 * S));
    g.font = `${fs}px ui-monospace, Menlo, monospace`; g.textBaseline = 'top';
    const tx = Math.round(w * 0.01), tw = Math.round(w * (0.12 + r() * 0.08));
    const glyph = '░▒▓█▌▐■□▪▫◆◇○●0123456789ABCDEFabcdef#%&@$+=-_/\\|';
    for (let y = DY + fs * 2; y < h - fs; y += fs * 1.3) {
      let line = ''; for (let i = 0, n = Math.round(tw / (fs * 0.62)); i < n; i++) line += r() < 0.2 ? ' ' : glyph[Math.floor(r() * glyph.length)];
      g.fillStyle = r() < 0.08 ? accent : r() < 0.04 ? '#e2475a' : `rgba(205,208,212,${0.45 + r() * 0.4})`;
      g.fillText(line, tx, y);
    }
    const thW = Math.round(w * (0.05 + r() * 0.03)), thH = Math.round(thW * 1.3);
    const thX = Math.round(w * (0.78 + r() * 0.1)), thY = Math.round(DY + (h - DY) * (0.15 + r() * 0.3));
    g.drawImage(src.canvas, Math.round(w * r() * 0.6), Math.round(A0), Math.round(w * 0.4), Math.round((A1 - A0)), thX, thY, thW, thH);
    g.strokeStyle = 'rgba(230,230,226,0.6)'; g.lineWidth = 1; g.strokeRect(thX + 0.5, thY + 0.5, thW - 1, thH - 1);
  }
  // 点缀色方块押韵：右上一条长线，数据层里一两块
  g.fillStyle = accent;
  g.fillRect(Math.round(w * (0.55 + r() * 0.15)), Math.round(topStripeEnd * (0.15 + r() * 0.2)), w, Math.max(3, Math.round(h * 0.008)));
  for (let b = 0; b < 2; b++) g.fillRect(Math.round(r() * w * 0.9), Math.round(DY + (h - DY) * r() * 0.5), Math.round(w * (0.03 + r() * 0.08)), Math.max(3, Math.round(h * (0.006 + r() * 0.01))));

  // —— 8. 右上的黑条（带渐变尾巴）——
  for (let b = 0, nb = 1 + Math.floor(r() * 2); b < nb; b++) {
    const bw = Math.round(w * (0.25 + r() * 0.3)), bx = w - bw, byy = Math.round(topStripeEnd * (0.25 + r() * 0.3) + b * h * 0.015);
    const bh = Math.max(3, Math.round(h * (0.006 + r() * 0.008)));
    const gr = g.createLinearGradient(bx, 0, w, 0);
    if (r() < 0.5) { gr.addColorStop(0, '#050506'); gr.addColorStop(1, '#050506'); } else { gr.addColorStop(0, '#050506'); gr.addColorStop(0.55, '#050506'); gr.addColorStop(0.8, '#f4f4f0'); gr.addColorStop(1, '#2a2a2c'); }
    g.fillStyle = gr; g.fillRect(bx, byy, bw, bh);
  }

  // —— 9. 唯一的“异色”：右侧一条彩虹碎片 ——
  if (r() < 0.8) {
    const sw = w * (0.018 + r() * 0.02), sh = h * (0.08 + r() * 0.12);
    rainbowSliver(g, src, w - sw - w * (0.005 + r() * 0.03), A0 - sh * (0.2 + r() * 0.5), sw, sh);
  }

  finishMaterial(g, w, h, r, 0.03);
  return c;
}

// ======================================================================
// 追踪（track）：画面被机器“观看”——
// 底层：纵向切栏、上下错位、色调分离 + 横向拖拽（被压缩的生命）
// 中层：黑色方块“删除”（越往一侧越多）
// 上层：追踪框（落在细节处、框套框、旋转的编号、部分黑底）+ 细斜线连成网
// 锚点：最完整的一处，只套一个框
// ======================================================================
function trackCompose(src, seed, k, mosaicOn, withLabels) {
  const r = seeded(seed);
  const { w, h } = src;
  const S = Math.max(w, h) / 1080;
  const cw = Math.max(4, Math.round(w / 54)), ch = Math.max(4, Math.round(h / 54));
  const { d, cols, rows } = densityMap(src, cw, ch);
  const dAt = (x, y) => d[clamp(Math.floor(y / ch), 0, rows - 1) * cols + clamp(Math.floor(x / cw), 0, cols - 1)];

  // —— 1. 纵向切栏：每栏一个“破坏程度”L，从一侧到另一侧递增 ——
  const nCol = 3 + Math.floor(r() * 3);
  const cuts = [0];
  for (let i = 1; i < nCol; i++) cuts.push(Math.round((i / nCol + (r() - 0.5) * 0.12 / nCol * 3) * w));
  cuts.push(w);
  const ltr = r() < 0.5; // 破坏从左往右，还是从右往左
  const colL = [], colDy = [];
  for (let i = 0; i < nCol; i++) {
    const L = (ltr ? i : nCol - 1 - i) / (nCol - 1);
    colL.push(L);
    colDy.push(i === 0 && ltr || i === nCol - 1 && !ltr ? 0 : Math.round((r() - 0.5) * h * (0.08 + 0.3 * L * k)));
  }
  const colOf = new Uint8Array(w);
  for (let i = 0; i < nCol; i++) for (let x = cuts[i]; x < cuts[i + 1]; x++) colOf[x] = i;

  const c = mkCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < nCol; i++) {
    const x0 = cuts[i], cw2 = cuts[i + 1] - cuts[i], dy = colDy[i];
    if (cw2 <= 0) continue;
    g.drawImage(src.canvas, x0, 0, cw2, h, x0, dy, cw2, h);
    if (dy > 0) g.drawImage(src.canvas, x0, h - dy, cw2, dy, x0, 0, cw2, dy);
    if (dy < 0) g.drawImage(src.canvas, x0, 0, cw2, -dy, x0, h + dy, cw2, -dy);
  }
  const shifted = mkCanvas(w, h);
  shifted.getContext('2d').drawImage(c, 0, 0);
  // 错位之后的细节密度
  const dS = (x, y) => { const i = colOf[clamp(Math.round(x), 0, w - 1)]; return dAt(x, (((y - colDy[i]) % h) + h) % h); };

  // —— 2. 色调分离 + 饱和：越破坏的栏，颜色越平、越艳 ——
  const id = g.getImageData(0, 0, w, h), px = id.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const L = colL[colOf[x]] * (0.4 + 0.6 * k);
      if (L < 0.04) continue;
      const i = (y * w + x) * 4;
      let R = px[i], G = px[i + 1], B = px[i + 2];
      const lum = R * 0.299 + G * 0.587 + B * 0.114;
      const sat = 1 + 0.9 * L;
      R = lum + (R - lum) * sat; G = lum + (G - lum) * sat; B = lum + (B - lum) * sat;
      const lv = Math.round(lerpN(24, 4, L)), q = 255 / (lv - 1);
      R = Math.round(clamp(R, 0, 255) / q) * q; G = Math.round(clamp(G, 0, 255) / q) * q; B = Math.round(clamp(B, 0, 255) / q) * q;
      if (lum < 40 + 50 * L) { R *= 0.25; G *= 0.25; B *= 0.25; } // 暗部沉到黑
      px[i] = R; px[i + 1] = G; px[i + 2] = B;
    }
  }
  g.putImageData(id, 0, 0);

  // —— 3. 横向拖拽：细节处的宏块被横向拉长，颜色互相渗透 ——
  const snap = mkCanvas(w, h);
  snap.getContext('2d').drawImage(c, 0, 0); // 从快照取样：把画布画到自己身上会每次复制整张图，很慢
  const nDrag = Math.round((25 + 90 * k) * (0.7 + r() * 0.6));
  for (let b = 0; b < nDrag; b++) {
    let bx = 0, by = 0, best = -1;
    for (let t = 0; t < 6; t++) { const x = r() * w, y = r() * h, s2 = dS(x, y) * (0.2 + colL[colOf[Math.floor(x)]]); if (s2 > best) { best = s2; bx = x; by = y; } }
    const L = colL[colOf[Math.floor(bx)]];
    if (L < 0.2) continue;
    const bw = Math.round(w * (0.03 + r() * r() * 0.2) * (0.5 + L)), bh = Math.max(3, Math.round(h * (0.008 + r() * 0.03)));
    const x0 = clamp(Math.round(bx - bw * r()), cuts[colOf[Math.floor(bx)]], w - bw), y0 = clamp(Math.round(by), 0, h - bh);
    const st = Math.max(1, Math.round(2 * S));
    for (let y = y0; y < y0 + bh; y += st) g.drawImage(snap, clamp(x0 + Math.floor(r() * bw * 0.3), 0, w - 1), y, 1, st, x0, y, bw, st);
  }
  if (mosaicOn) {
    const B = Math.max(6, Math.round((8 + r() * 10) * S));
    const sm = mkCanvas(Math.ceil(w / B), Math.ceil(h / B));
    sm.getContext('2d').drawImage(c, 0, 0, sm.width, sm.height);
    g.imageSmoothingEnabled = false;
    for (let y = 0; y < h; y += B) for (let x = 0; x < w; x += B) {
      const L = colL[colOf[Math.min(w - 1, x)]];
      if (L > 0.3 && dS(x, y) > 0.5 && r() < 0.35 * L) g.drawImage(sm, x / B, y / B, 1, 1, x, y, B, B);
    }
    g.imageSmoothingEnabled = true;
  }

  // —— 4. 锚点：破坏最轻的栏里细节最集中的一处，恢复成（错位后的）原貌 ——
  let ax = w * 0.3, ay = h * 0.3, abest = -1;
  for (let t = 0; t < 160; t++) {
    const x = r() * w, y = h * (0.1 + r() * 0.8), L = colL[colOf[Math.floor(x)]];
    if (L > 0.4) continue;
    const s2 = dS(x, y);
    if (s2 > abest) { abest = s2; ax = x; ay = y; }
  }
  const AR = Math.min(w, h) * (0.11 + r() * 0.05);
  g.save();
  g.beginPath();
  g.rect(ax - AR, ay - AR, AR * 2, AR * 2);
  g.clip();
  g.drawImage(shifted, 0, 0);
  g.restore();

  // —— 5. 追踪（被追踪的框，越往破坏的一侧越常被“删除”成黑色）：在细节处找特征点 → 框、编号、连线 ——
  const nBox = Math.round((22 + 50 * k) * (0.8 + r() * 0.4));
  const boxes = [{ x: ax - AR, y: ay - AR, w: AR * 2, h: AR * 2, anchor: true }];
  for (let tries = 0; boxes.length < nBox && tries < nBox * 12; tries++) {
    const x = r() * w, y = r() * h, s2 = dS(x, y);
    if (r() > s2 * s2 * 1.4 + 0.02) continue;
    const L = colL[colOf[Math.floor(x)]];
    const bs = Math.min(w, h) * (0.018 + r() * r() * 0.11) * (0.6 + L * 0.7);
    const bw = Math.round(bs * (0.7 + r() * 0.8)), bh = Math.round(bs * (0.7 + r() * 0.9));
    boxes.push({ x: Math.round(x - bw / 2), y: Math.round(y - bh / 2), w: bw, h: bh, fill: r() < (0.03 + 0.45 * L * L) * (0.5 + k) });
  }
  // 连线：每个框连最近的 1~2 个，少数连很远，形成交错的网
  g.lineWidth = Math.max(0.6, 0.7 * S);
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i], acx = a.x + a.w / 2, acy = a.y + a.h / 2;
    const near = boxes.map((b, j) => [j, Math.hypot(b.x + b.w / 2 - acx, b.y + b.h / 2 - acy)]).filter(([j]) => j !== i).sort((p, q) => p[1] - q[1]);
    const links = [near[0], r() < 0.5 ? near[1] : null, r() < 0.12 ? near[Math.floor(r() * near.length)] : null].filter(Boolean);
    for (const [j] of links) {
      const b = boxes[j];
      g.strokeStyle = `rgba(245,245,240,${0.18 + r() * 0.25})`;
      g.beginPath(); g.moveTo(acx, acy); g.lineTo(b.x + b.w / 2, b.y + b.h / 2); g.stroke();
    }
  }
  // 框 + 框套框 + 旋转的编号
  const fs = Math.max(7, Math.round(8 * S));
  g.font = `500 ${fs}px ui-monospace, Menlo, monospace`;
  g.textBaseline = 'top';
  const tag = () => (r() < 0.5 ? String(Math.floor(r() * 9000) + 1000) : ['T', 'B', 'ID', 'N', 'F'][Math.floor(r() * 5)] + String(Math.floor(r() * 99)).padStart(2, '0'));
  for (const bx of boxes) {
    if (bx.fill) { g.fillStyle = '#040404'; g.fillRect(bx.x, bx.y, bx.w, bx.h); }
    g.strokeStyle = bx.anchor ? 'rgba(250,250,246,0.95)' : 'rgba(245,245,240,0.85)';
    g.lineWidth = Math.max(1, (bx.anchor ? 1.4 : 1) * S);
    g.strokeRect(bx.x + 0.5, bx.y + 0.5, bx.w, bx.h);
    if (!bx.anchor && bx.w > fs * 3 && r() < 0.35) {
      const iw = Math.round(bx.w * (0.3 + r() * 0.3)), ih = Math.round(bx.h * (0.25 + r() * 0.3));
      g.strokeRect(bx.x + Math.round((bx.w - iw) * r()) + 0.5, bx.y + Math.round((bx.h - ih) * r()) + 0.5, iw, ih);
    }
    if (withLabels && (bx.anchor || r() < 0.75)) {
      g.save();
      g.fillStyle = 'rgba(245,245,240,0.9)';
      if (r() < 0.6) { // 旋转 90° 的竖排编号，贴在框内左侧
        g.translate(bx.x + fs * 0.4, bx.y + bx.h - fs * 0.4);
        g.rotate(-Math.PI / 2);
        g.fillText(bx.anchor ? 'TRACK 001' : tag(), 0, 0);
      } else {
        g.fillText(bx.anchor ? 'TRACK 001' : tag(), bx.x + fs * 0.35, bx.y + fs * 0.3);
      }
      g.restore();
    }
  }

  finishMaterial(g, w, h, r, 0);
  return c;
}
const lerpN = (a, b, t) => a + (b - a) * t;

// ======================================================================
// Particle Trace · 粒子追踪
// 照片被“扫描”成点云：细节多的地方（枝干）很密，背景溶解成星点，粒子缓慢地做视差旋转；
// 同一棵树的几个局部被当作不同的“观看”，以缩略图悬浮在四周，
// 白点 + 细线把每次观看连回它在树上真正对应的位置；元数据标签用抽象的编号。
// ======================================================================
const TRACE_BG = [5, 5, 6];

function tintThumb(cv, mode) {
  const g = cv.getContext('2d');
  const { width: w, height: h } = cv;
  if (mode === 'mono') { g.globalCompositeOperation = 'saturation'; g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); }
  if (mode === 'warm') { g.globalCompositeOperation = 'soft-light'; g.fillStyle = 'rgba(255,170,100,0.55)'; g.fillRect(0, 0, w, h); }
  if (mode === 'cold') { g.globalCompositeOperation = 'soft-light'; g.fillStyle = 'rgba(110,160,255,0.55)'; g.fillRect(0, 0, w, h); }
  if (mode === 'faded') { g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgba(235,235,225,0.22)'; g.fillRect(0, 0, w, h); }
  g.globalCompositeOperation = 'source-over';
}

function buildTrace(src, p) {
  const r = seeded(p.seed);
  const { w, h, data } = src;
  const S = Math.max(w, h) / 1080;
  const cw = Math.max(4, Math.round(w / 64)), ch = Math.max(4, Math.round(h / 64));
  const { d, cols, rows } = densityMap(src, cw, ch);
  const dAt = (x, y) => d[clamp(Math.floor(y / ch), 0, rows - 1) * cols + clamp(Math.floor(x / cw), 0, cols - 1)];

  // —— 记号：枝干中段一两处，粒子被染成红色 ——
  const marks = [];
  if (p.mark === '1') {
    for (let m = 0, nm = 1 + Math.floor(r() * 2); m < nm; m++) {
      let mx = w / 2, my = h / 2, best = -1;
      for (let t = 0; t < 260; t++) { const x = r() * w, y = h * (0.3 + r() * 0.45), s2 = Math.min(dAt(x, y - h * 0.05), dAt(x, y), dAt(x, y + h * 0.05)); if (s2 > best && marks.every((q) => Math.hypot(q.x - x, q.y - y) > w * 0.12)) { best = s2; mx = x; my = y; } }
      marks.push({ x: mx, y: my, rx: w * (0.015 + r() * 0.02), ry: h * (0.04 + r() * 0.05), a: (r() - 0.5) * 1.2 });
    }
  }

  // —— 粒子 ——
  const N = Math.round(w * h * 1.1 * p.density);
  const X = new Float32Array(N), Y = new Float32Array(N), Z = new Float32Array(N);
  const R = new Uint8Array(N), G = new Uint8Array(N), B = new Uint8Array(N), PH = new Float32Array(N);
  let n = 0;
  for (let i = 0; i < N; i++) {
    const x = r() * w, y = r() * h, dd = dAt(x, y);
    const keep = 0.012 + 0.988 * smooth(0.06, 0.42, dd); // 主体几乎每个像素都有粒子，背景只剩星点
    if (r() > keep) continue;
    const xi = Math.min(w - 1, x | 0), yi = Math.min(h - 1, y | 0), k4 = (yi * w + xi) * 4;
    let cr = data[k4], cg = data[k4 + 1], cb = data[k4 + 2];
    const sparse = 1 - smooth(0.05, 0.32, dd);
    // 稀疏处（天空、背景）：变成淡淡的星点
    if (sparse > 0.3) { const l = (cr + cg + cb) / 3; const m = 0.55 * sparse; cr += (l * 1.1 - cr) * m; cg += (l * 1.1 - cg) * m; cb += (l * 1.15 - cb) * m; const f = 0.45 + 0.4 * (1 - sparse); cr *= f; cg *= f; cb *= f; }
    for (const mk of marks) {
      const ddx = x - mk.x, ddy = y - mk.y, ca = Math.cos(mk.a), sa = Math.sin(mk.a);
      const u = (ddx * ca + ddy * sa) / mk.rx, v = (-ddx * sa + ddy * ca) / mk.ry;
      const e = u * u + v * v + (r() - 0.5) * 0.6;
      if (e < 1) { const l = (cr + cg + cb) / 3; cr = cr * 0.25 + (150 + l * 0.6) * 0.75; cg = cg * 0.25 + l * 0.12 * 0.75; cb = cb * 0.25 + (25 + l * 0.15) * 0.75; }
    }
    // 伪深度：越下方越近（地面），越稀疏越远；再加一点随机
    const z = ((y / h) - 0.55) * 0.32 * w + (dd - 0.4) * 0.12 * w - sparse * 0.2 * w + (r() - 0.5) * 0.03 * w;
    // 边缘溶解：越稀疏，越往外飘
    const sc = sparse * w * 0.03;
    X[n] = x + (r() - 0.5) * (1.2 + sc); Y[n] = y + (r() - 0.5) * (1.2 + sc); Z[n] = z;
    R[n] = clamp(cr, 0, 255); G[n] = clamp(cg, 0, 255); B[n] = clamp(cb, 0, 255); PH[n] = r() * 6.283;
    n++;
  }

  // —— 观看：在主体上挑几个彼此分开的锚点 ——
  const minDim = Math.min(w, h);
  const cand = [];
  for (let t = 0; t < 600; t++) { const x = w * (0.06 + r() * 0.88), y = h * (0.06 + r() * 0.88), s2 = dAt(x, y); if (s2 > 0.3) cand.push([x, y, s2 + r() * 0.3]); }
  cand.sort((a, b) => b[2] - a[2]);
  const anchors = [];
  for (const sep of [0.24, 0.17, 0.11, 0.06]) {
    for (const c of cand) {
      if (anchors.length >= p.views) break;
      if (anchors.every((a) => Math.hypot(a[0] - c[0], a[1] - c[1]) > minDim * sep)) anchors.push(c);
    }
  }
  const cx = w / 2, cy = h / 2;
  const tints = ['normal', 'normal', 'warm', 'cold', 'faded', 'mono'];
  const views = [];
  const hex = () => Math.floor(r() * 65536).toString(16).toUpperCase().padStart(4, '0');
  const hm = () => `${String(Math.floor(r() * 24)).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}`;
  anchors.forEach(([axx, ayy], idx) => {
    const tw = Math.round(w * (0.085 + r() * 0.05)), th = Math.round(tw * (0.95 + r() * 0.35));
    // 截取：以锚点为中心、比缩略图大一些的范围（像另一次、更近的拍摄）
    const cs = minDim * (0.14 + r() * 0.16), cwid = cs, chei = cs * (th / tw);
    const thumb = mkCanvas(tw, th);
    thumb.getContext('2d').drawImage(src.canvas, clamp(axx - cwid / 2, 0, w - cwid), clamp(ayy - chei / 2, 0, h - chei), cwid, chei, 0, 0, tw, th);
    tintThumb(thumb, tints[Math.floor(r() * tints.length)]);
    // 放在锚点外侧（离画面中心更远的方向），少数直接叠在树上
    let best = null;
    const gap = minDim * 0.025;
    for (let t = 0; t < 48; t++) {
      const ang = Math.atan2(ayy - cy, axx - cx) + (r() - 0.5) * 1.4;
      const dist = r() < 0.25 ? minDim * (0.02 + r() * 0.05) : minDim * (0.12 + r() * 0.18);
      const tx = clamp(axx + Math.cos(ang) * dist - tw / 2, w * 0.01, w - tw - w * 0.01);
      const ty = clamp(ayy + Math.sin(ang) * dist - th / 2, h * 0.01, h - th - h * 0.09);
      const ov = views.reduce((s2, v) => s2 + Math.max(0, Math.min(tx + tw + gap, v.tx + v.tw + gap) - Math.max(tx - gap, v.tx - gap)) * Math.max(0, Math.min(ty + th + gap, v.ty + v.th + gap) - Math.max(ty - gap, v.ty - gap)), 0);
      const busy = (dAt(tx + tw / 2, ty + th / 2) + dAt(tx, ty) + dAt(tx + tw, ty + th)) / 3; // 别压住主体最密的地方
      const overlap = ov / (tw * th) * 4 + busy * 0.6;
      if (!best || overlap < best.overlap) best = { tx, ty, overlap };
    }
    const idn = String(idx + 1 + Math.floor(r() * 3)).padStart(2, '0');
    views.push({
      thumb, tw, th, tx: best.tx, ty: best.ty, ax: axx, ay: ayy,
      az: ((ayy / h) - 0.55) * 0.32 * w + (dAt(axx, ayy) - 0.4) * 0.12 * w,
      dotX: best.tx + tw * (0.3 + r() * 0.4), dotY: best.ty + th * (0.3 + r() * 0.4),
      double: r() < 0.45, dx2: Math.round((r() - 0.3) * tw * 0.25), dy2: Math.round((r() - 0.3) * th * 0.25),
      label: [`id: ${idn}   observer: Ø-${hex()}   time: ${hm()}   frame: ${String(Math.floor(r() * 9999)).padStart(4, '0')}`,
        `coordinates: ${(axx / w).toFixed(4)} x, ${(ayy / h).toFixed(4)} y, ${(r() * 0.3 - 0.15).toFixed(3)} z`],
      below: best.ty + th + h * 0.06 < h,
    });
  });
  // 网：按角度排一圈，相邻的相连，再加两条很长的线
  const order = views.map((v, i) => [i, Math.atan2(v.dotY - cy, v.dotX - cx)]).sort((a, b) => a[1] - b[1]).map(([i]) => i);
  const links = [];
  for (let i = 0; i < order.length; i++) if (r() < 0.7) links.push([order[i], order[(i + 1) % order.length]]);
  for (let i = 0; i < 2 && views.length > 3; i++) links.push([Math.floor(r() * views.length), Math.floor(r() * views.length)]);
  // 没有缩略图、贴在画面边缘被截断的标签
  const loose = [];
  for (let i = 0, nl = 2 + Math.floor(r() * 2); i < nl; i++) {
    loose.push({ x: -w * (0.04 + r() * 0.1), y: h * (0.78 + i * 0.055 + r() * 0.01), label: [`id: ${String(Math.floor(r() * 40)).padStart(2, '0')}   observer: Ø-${hex()}   time: ${hm()}`, `coordinates: ${r().toFixed(4)} x, ${r().toFixed(4)} y`] });
  }
  return { n, X, Y, Z, R, G, B, PH, views, links, loose, S };
}

function drawLabel(g, x, y, lines, fs, S) {
  g.font = `500 ${fs}px ui-monospace, "SF Mono", Menlo, monospace`;
  g.textBaseline = 'top';
  const pad = Math.round(fs * 0.45), lh = Math.round(fs * 1.3);
  const lw = Math.max(...lines.map((l) => g.measureText(l).width)) + pad * 2, bh = lines.length * lh + pad * 1.2;
  g.fillStyle = 'rgba(4,4,5,0.88)';
  g.fillRect(x, y, lw, bh);
  g.strokeStyle = 'rgba(240,240,235,0.75)';
  g.lineWidth = Math.max(1, S);
  g.strokeRect(x + 0.5, y + 0.5, lw - 1, bh - 1);
  g.fillStyle = 'rgba(240,240,235,0.92)';
  lines.forEach((l, i) => g.fillText(l, x + pad, y + pad * 0.7 + i * lh));
}

const trace = {
  id: 'trace',
  name: 'Particle Trace',
  zh: '粒子追踪',
  animated: true,
  interactive: true,
  hint: '在画面上移动手指或鼠标，转动这棵树',
  params: [
    { key: 'seed', label: '构图', min: 1, max: 99999, step: 1, def: 1024, dice: true },
    { key: 'density', label: '粒子', min: 0.3, max: 1, step: 0.05, def: 0.7 },
    { key: 'views', label: '观看', min: 3, max: 14, step: 1, def: 8 },
    { key: 'spin', label: '旋转', min: 0, max: 1, step: 0.05, def: 0.45 },
    { key: 'mark', label: '记号', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'text', label: '信息碎片', options: [['1', '有'], ['0', '无']], def: '1' },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    const key = keyOf({ id: src.id, s: p.seed, d: p.density, v: p.views, m: p.mark });
    if (state.key !== key) {
      state.key = key;
      state.T = buildTrace(src, p);
      state.img = ctx.createImageData(w, h);
      state.u32 = new Uint32Array(state.img.data.buffer);
    }
    const T = state.T, S = T.S, u32 = state.u32;
    const bg = (255 << 24) | (TRACE_BG[2] << 16) | (TRACE_BG[1] << 8) | TRACE_BG[0];
    u32.fill(bg);

    // 视角：缓慢摆动；手指 / 鼠标在画面上时，跟着它转
    let yaw = Math.sin(t * 0.32) * 0.38 * p.spin, pitch = Math.sin(t * 0.21) * 0.1 * p.spin;
    const pt = state.pointer;
    if (pt && performance.now() - pt.time < 2500) { yaw = (pt.x - 0.5) * 1.1 * Math.max(0.3, p.spin); pitch = (pt.y - 0.5) * 0.35 * Math.max(0.3, p.spin); }
    state.yaw = (state.yaw ?? yaw) + (yaw - (state.yaw ?? yaw)) * 0.08;
    state.pitch = (state.pitch ?? pitch) + (pitch - (state.pitch ?? pitch)) * 0.08;
    const cyw = Math.cos(state.yaw), syw = Math.sin(state.yaw), cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    const cx = w / 2, cy = h * 0.55, F = w * 2.2;
    const proj = (x, y, z) => {
      const dx = x - cx, dy = y - cy;
      const xr = dx * cyw + z * syw, z1 = -dx * syw + z * cyw;
      const yr = dy * cp - z1 * sp, zr = dy * sp + z1 * cp;
      const k = F / (F - zr);
      return [cx + xr * k, cy + yr * k, k];
    };

    // 粒子：直接写像素，十几万个也很快
    const { n, X, Y, Z, R, G, B, PH } = T;
    for (let i = 0; i < n; i++) {
      const jx = Math.sin(t * 0.8 + PH[i]) * 0.5;
      const dx = X[i] + jx - cx, dy = Y[i] - cy, z = Z[i];
      const xr = dx * cyw + z * syw, z1 = -dx * syw + z * cyw;
      const yr = dy * cp - z1 * sp, zr = dy * sp + z1 * cp;
      const k = F / (F - zr);
      const sx = (cx + xr * k) | 0, sy = (cy + yr * k) | 0;
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const f = Math.min(1.2, 0.62 + 0.52 * k); // 近亮远暗
      u32[sy * w + sx] = (255 << 24) | (Math.min(255, B[i] * f) << 16) | (Math.min(255, G[i] * f) << 8) | Math.min(255, R[i] * f);
    }
    ctx.putImageData(state.img, 0, 0);

    // 观看：缩略图、白点、连线、标签（屏幕空间，不随树转动 → 有视差的对比）
    const lw = Math.max(1, 1.2 * S), dotR = Math.max(2.5, 3.6 * S);
    ctx.lineWidth = lw;
    ctx.strokeStyle = 'rgba(240,240,235,0.78)';
    ctx.beginPath();
    for (const [a, b] of T.links) { const va = T.views[a], vb = T.views[b]; if (va && vb && a !== b) { ctx.moveTo(va.dotX, va.dotY); ctx.lineTo(vb.dotX, vb.dotY); } }
    const anchorsS = T.views.map((v) => proj(v.ax, v.ay, v.az));
    T.views.forEach((v, i) => { ctx.moveTo(v.dotX, v.dotY); ctx.lineTo(anchorsS[i][0], anchorsS[i][1]); });
    ctx.stroke();
    for (const v of T.views) {
      ctx.drawImage(v.thumb, v.tx, v.ty);
      ctx.strokeStyle = 'rgba(240,240,235,0.85)';
      ctx.strokeRect(v.tx + 0.5, v.ty + 0.5, v.tw - 1, v.th - 1);
      if (v.double) { ctx.strokeStyle = 'rgba(240,240,235,0.5)'; ctx.strokeRect(v.tx + v.dx2 + 0.5, v.ty + v.dy2 + 0.5, v.tw - 1, v.th - 1); }
    }
    ctx.fillStyle = '#f4f4ef';
    for (const v of T.views) { ctx.beginPath(); ctx.arc(v.dotX, v.dotY, dotR, 0, Math.PI * 2); ctx.fill(); }
    anchorsS.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, dotR * 0.6, 0, Math.PI * 2); ctx.fill(); });
    if (p.text === '1') {
      const fs = Math.max(7, Math.round(8.5 * S));
      T.views.forEach((v, i) => {
        if (i % 3 === 2) return; // 不是每一张都有标签
        drawLabel(ctx, Math.max(2, v.tx - v.tw * 0.15), v.below ? v.ty + v.th + 4 * S : v.ty - fs * 3.4, v.label, fs, S);
      });
      for (const l of T.loose) drawLabel(ctx, l.x, l.y, l.label, fs, S);
    }
  },
};

// ---------- Flashlight · 闪光灯 ----------
// 夜里直打闪光灯：最近的主体被烧成平的白色剪影 + 光晕；
// 闪光只照亮一小块世界（平方反比衰减），中间沉成黑；天空是环境光的蓝；可选一道错开的硬影子。
const SKY_STOPS = {
  night: [[0, [4, 8, 26]], [0.6, [12, 24, 66]], [1, [22, 40, 92]]],
  blue: [[0, [14, 20, 110]], [0.55, [26, 42, 178]], [1, [46, 70, 214]]],
  dusk: [[0, [3, 5, 12]], [0.4, [10, 28, 70]], [0.72, [22, 70, 112]], [0.88, [52, 92, 126]], [0.97, [150, 118, 118]], [1, [196, 132, 108]]],
};
function skyAt(stops, v) {
  v = clamp(v, 0, 1);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ca] = stops[i - 1], [b, cb] = stops[i], t = (v - a) / (b - a || 1);
      return [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t];
    }
  }
  return stops[stops.length - 1][1];
}

// 逐像素的盒式模糊（横竖各一次，两遍 ≈ 高斯）
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  r = Math.max(1, Math.round(r));
  for (let y = 0; y < h; y++) {
    let s = 0; const o = y * w;
    for (let x = -r; x <= r; x++) s += src[o + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) { tmp[o + x] = s / (2 * r + 1); s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = s / (2 * r + 1); s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
  return out;
}

// 闪光灯的“昼转夜”：不再先找出天空区域（真实照片里天空常被树冠切碎、有云、和建筑相接，很容易判断错），
// 而是逐像素地看：
// · 比整张照片的“亮暗分界”更亮的 → 天空（变成夜空，保留云的明暗）
// · 比分界暗的 → 天空前面的东西（树、建筑）；越靠近闪光点、越有纹理、越被天空包围（细枝），越容易被烧成白光
function buildFlash(src, p) {
  const { w, h, data, gray } = src;
  const N = w * h;
  const r = seeded(Math.floor(src.id * 1e6) + 7);
  // 亮暗分界：Otsu 阈值（树 / 天空 两群），用户可以用「天空」滑杆推一推
  const hist = new Float32Array(64);
  for (let i = 0; i < N; i += 3) hist[Math.min(63, (gray[i] * 64) | 0)]++;
  let tot = 0, sumAll = 0;
  for (let k = 0; k < 64; k++) { tot += hist[k]; sumAll += k * hist[k]; }
  let wB = 0, sB = 0, best = -1, th = 32;
  for (let k = 0; k < 64; k++) {
    wB += hist[k]; if (!wB) continue;
    const wF = tot - wB; if (!wF) break;
    sB += k * hist[k];
    const mB = sB / wB, mF = (sumAll - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = k; }
  }
  const T0 = clamp((th + 0.5) / 64 - (p.sky - 0.5) * 0.3, 0.15, 0.92);
  // 局部背景：大范围模糊。像素比它的背景暗很多 → 天空前面的细枝（即使整体偏亮）
  const bgL = boxBlur(boxBlur(gray, w, h, Math.max(w, h) / 60), w, h, Math.max(w, h) / 60);
  // 平坦度：小范围的亮度方差。又平、又不比周围暗、只是稍微偏暗的地方（天空上暗下亮的渐变）也算天空
  const rs = Math.max(2, Math.max(w, h) / 150);
  const g2 = new Float32Array(N); for (let i = 0; i < N; i++) g2[i] = gray[i] * gray[i];
  const mL = boxBlur(gray, w, h, rs), mL2 = boxBlur(g2, w, h, rs);
  // 局部天空亮度：每格最亮处，再向四周取最大、平滑插值。和它差不多亮的像素就是天空
  // （树冠缝隙里的天空、天空本身的明暗渐变都能认出来；大块的暗物体里面没有亮处，不会被认成天空）
  const ec = Math.max(4, Math.round(Math.max(w, h) / 70)), ecw = Math.ceil(w / ec), ech = Math.ceil(h / ec);
  const emx = new Float32Array(ecw * ech);
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const c = ((y / ec) | 0) * ecw + ((x / ec) | 0); if (gray[y * w + x] > emx[c]) emx[c] = gray[y * w + x]; }
  const emd = new Float32Array(ecw * ech);
  for (let cy = 0; cy < ech; cy++) for (let cx = 0; cx < ecw; cx++) {
    let m = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = cx + a, y = cy + b; if (x >= 0 && y >= 0 && x < ecw && y < ech) m = Math.max(m, emx[y * ecw + x]); }
    emd[cy * ecw + cx] = m;
  }
  const envAt = (x, y) => {
    const fx = clamp(x / ec - 0.5, 0, ecw - 1), fy = clamp(y / ec - 0.5, 0, ech - 1), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(ecw - 1, x0 + 1), y1 = Math.min(ech - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    return (emd[y0 * ecw + x0] * (1 - tx) + emd[y0 * ecw + x1] * tx) * (1 - ty) + (emd[y1 * ecw + x0] * (1 - tx) + emd[y1 * ecw + x1] * tx) * ty;
  };
  const Tlow = T0 - 0.15;
  const skyA = new Float32Array(N), tex = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    const T = T0 + 0.07 * smooth(0.55, 1, y / h); // 画面下方更不容易被当成天空（地面、白墙）
    for (let x = 0; x < w; x++) {
      const i = y * w + x, L = gray[i];
      const dark = smooth(0.03, 0.1, bgL[i] - L);     // 比周围暗：细枝
      const vr = mL2[i] - mL[i] * mL[i], flat = 1 - smooth(0.0005, 0.003, vr);
      const bright = smooth(T - 0.035, T + 0.035, L);
      const flatSky = flat * smooth(T - 0.24, T - 0.12, L);
      const E = envAt(x, y);
      const envSky = smooth(E - 0.13, E - 0.06, L) * smooth(Tlow - 0.05, Tlow + 0.05, E);
      skyA[i] = Math.max(bright, flatSky, envSky) * (1 - dark * smooth(T - 0.05, T + 0.1, bgL[i]));
      tex[i] = (1 - flat) * smooth(0.002, 0.012, vr) * smooth(0.4, 0.75, y / h);
    }
  }
  // 画面下半部有纹理的亮处（海面反光、亮的地面）不算天空，免得斑驳——
  // 但只在四周大多不是天空的地方这样做；被天空包围的枝干边缘不受影响
  const skyW0 = boxBlur(boxBlur(skyA, w, h, Math.max(w, h) / 30), w, h, Math.max(w, h) / 30);
  for (let i = 0; i < N; i++) skyA[i] *= 1 - tex[i] * (1 - smooth(0.4, 0.62, skyW0[i]));
  // 地面线：画面下半部第一条“几乎没有天空”的横带（建筑、地面）。它以下的亮处（晒亮的路面）不再算天空
  const rowSky = new Float32Array(h);
  for (let y = 0; y < h; y++) { let n = 0, c = 0; for (let x = 0; x < w; x += 3) { n += skyA[y * w + x]; c++; } rowSky[y] = n / c; }
  let ground = h + 1;
  const band = Math.max(3, Math.round(h * 0.03));
  for (let y = Math.round(h * 0.45); y < h - band; y++) {
    let m = 0; for (let k = 0; k < band; k++) m += rowSky[y + k];
    if (m / band < 0.3) { ground = y; break; } // 一整条横带里天空不到三成：建筑、地面
  }
  if (ground < h) for (let y = ground; y < h; y++) { const f = 1 - smooth(ground, ground + band * 2, y); for (let x = 0; x < w; x++) skyA[y * w + x] *= f; }
  // 被天空包围的程度（细枝、树冠边缘）和纹理
  const skyNear = boxBlur(boxBlur(skyA, w, h, Math.max(w, h) / 90), w, h, Math.max(w, h) / 90);
  // 剪影程度：四周大范围里有多少天空。只有衬着天空的东西会被烧白，地面、海面只被照亮
  const skyWide = boxBlur(boxBlur(skyA, w, h, Math.max(w, h) / 35), w, h, Math.max(w, h) / 35);
  const sil = new Float32Array(N);
  // 地面：越靠近镜头（画面越下方）被闪光照得越亮，往地平线暗下去（gT = 离地面线的远近 0~1）
  const gW = new Float32Array(h), gT = new Float32Array(h);
  if (ground < h) for (let y = 0; y < h; y++) { gW[y] = smooth(ground - band, ground + band * 2, y); gT[y] = clamp((y - ground) / Math.max(1, h - ground)); }
  for (let y = 0; y < h; y++) {
    const gf = ground < h ? 1 - smooth(ground - band * 2, ground, y) : 1; // 地面线以下不当剪影（只被照亮，不被烧白）
    for (let x = 0; x < w; x++) { const i = y * w + x; sil[i] = smooth(0.03, 0.22, skyWide[i]) * gf; }
  }
  // 树干：从衬着天空的树冠出发，顺着连在一起的深色、窄的部分往下找（树干），一直到地面。
  // 连着的就是同一棵树，整棵都会被烧白；宽的深色带（建筑、大片阴影）不会被顺下去
  const trunk = new Uint8Array(N);
  {
    const darkT = Math.min(0.5, T0 - 0.12), maxW = Math.round(w * 0.16);
    const yEnd = ground < h ? Math.min(h, Math.round(ground + (h - ground) * 0.45)) : h;
    const isDark = (i) => skyA[i] < 0.5 && gray[i] < darkT;
    const seedEnd = ground < h ? ground - h * 0.18 : h; // 地平线附近（远处的树林）不当起点
    for (let i = 0; i < N; i++) if (skyA[i] < 0.5 && sil[i] > 0.5 && (i / w | 0) < seedEnd) trunk[i] = 1; // 种子：树冠剪影
    let prevW = new Int32Array(w).fill(w), curW = new Int32Array(w);
    for (let y = 1; y < yEnd; y++) {
      const o = y * w, up = o - w, side = y % 3 === 0;
      for (let x = 1; x < w - 1; x++) {
        const i = o + x;
        if (trunk[i] || !isDark(i)) continue;
        if (trunk[up + x] || (side && (trunk[up + x - 1] || trunk[up + x + 1]))) trunk[i] = 1;
      }
      // 同一行里，窄的深色段只要碰到一点，就整段填满（整根树干的宽度）
      // 宽度不能突然变宽很多：树干是慢慢变粗的，碰到建筑会一下子变宽
      curW.fill(0);
      for (let x = 0; x < w;) {
        if (!isDark(o + x)) { x++; continue; }
        let e = x, hit = false, pw = 0;
        while (e < w && isDark(o + e)) { if (trunk[o + e]) { hit = true; pw = Math.max(pw, prevW[e]); } e++; }
        const rw = e - x;
        if (hit && rw < maxW && rw < Math.max(pw * 1.8, w * 0.02)) for (let k = x; k < e; k++) { trunk[o + k] = 1; curW[k] = rw; }
        else if (hit) for (let k = x; k < e; k++) if (trunk[o + k]) curW[k] = pw;
        x = e;
      }
      for (let x = 0; x < w; x++) if (trunk[o + x] && !curW[x]) curW[x] = w; // 树冠里的种子：不限制
      [prevW, curW] = [curW, prevW];
    }
  }
  const cs = Math.max(4, Math.round(Math.max(w, h) / 60));
  const { d, cols, rows } = densityMap(src, cs, cs);
  // 地平线：最后一行还有不少天空的地方（只用来铺夜空的渐变）
  let horizon = h * 0.4;
  for (let y = h - 1; y > 0; y -= 2) { let n = 0; for (let x = 0; x < w; x += 4) n += skyA[y * w + x] > 0.5; if (n > w / 4 * 0.15) { horizon = Math.max(h * 0.3, y + 1); break; } }
  let skyMeanL = 0, skyN = 0;
  for (let i = 0; i < N; i += 5) if (skyA[i] > 0.5) { skyMeanL += gray[i]; skyN++; }
  skyMeanL = skyN ? skyMeanL / skyN : 0.7;
  const hasSky = skyN > N / 5 * 0.03;

  const obj = new Uint8Array(N), lum = new Float32Array(N), lit = new Float32Array(N * 3), near = new Float32Array(N), skyRGB = new Uint8Array(N * 3);
  const stops = SKY_STOPS[p.time] || SKY_STOPS.dusk;
  const warm = p.grass === 'warm', cloudy = p.time === 'night';
  for (let y = 0; y < h; y++) {
    const fy = y / cs - 0.5, y0 = clamp(Math.floor(fy), 0, rows - 1), y1 = Math.min(rows - 1, y0 + 1), ty = clamp(fy - y0, 0, 1);
    const col = skyAt(stops, y / horizon);
    for (let x = 0; x < w; x++) {
      const i = y * w + x, k = i * 4;
      const R = data[k] / 255, G = data[k + 1] / 255, B = data[k + 2] / 255, L = gray[i];
      if (skyA[i] < 0.5) obj[i] = 1;
      let r2, g2, b2;
      if (warm) {
        r2 = L + (R - L) * 1.35; g2 = L + (G - L) * 1.35; b2 = L + (B - L) * 1.35;
        r2 *= 1.02; g2 *= 1.1; b2 *= 0.62;
      } else {
        const sat = 0.45 + 0.85 * gW[y]; // 地面保留颜色（草绿、沙色）
        r2 = L + (R - L) * sat; g2 = L + (G - L) * sat; b2 = L + (B - L) * sat;
        r2 = r2 * 0.9 + 0.03; g2 = g2 * 1.0 + 0.04; b2 = b2 * 1.02 + 0.05;
      }
      lum[i] = L;
      lit[i * 3] = clamp(r2, 0.01, 1); lit[i * 3 + 1] = clamp(g2, 0.01, 1); lit[i * 3 + 2] = clamp(b2, 0.01, 1);
      const fx = x / cs - 0.5, x0 = clamp(Math.floor(fx), 0, cols - 1), x1 = Math.min(cols - 1, x0 + 1), tx = clamp(fx - x0, 0, 1);
      const det = (d[y0 * cols + x0] * (1 - tx) + d[y0 * cols + x1] * tx) * (1 - ty) + (d[y1 * cols + x0] * (1 - tx) + d[y1 * cols + x1] * tx) * ty;
      near[i] = clamp(det * 0.6 + skyNear[i] * 0.8); // 有纹理、被天空包围 → 更容易被烧白
      // 夜空：渐变 + 原本云的明暗 + 噪点
      const lv = cloudy ? clamp((L - skyMeanL) * 2.6, -0.6, 1.4) + (r() - 0.5) * 0.06 : (L - skyMeanL) * 0.35 + (r() - 0.5) * 0.05;
      skyRGB[i * 3] = clamp(col[0] * (1 + lv), 0, 255); skyRGB[i * 3 + 1] = clamp(col[1] * (1 + lv), 0, 255); skyRGB[i * 3 + 2] = clamp(col[2] * (1 + lv), 0, 255);
    }
  }
  // 星点和一道卫星轨迹（暮色）
  if (hasSky && p.time === 'dusk') {
    for (let s = 0, ns = 30 + Math.floor(r() * 30); s < ns; s++) {
      const x = Math.floor(r() * w), y = Math.floor(r() * horizon * 0.7), i = y * w + x;
      if (skyA[i] < 0.95) continue;
      const v = 120 + r() * 135, sz = r() < 0.15 ? 2 : 1;
      for (let a = 0; a < sz; a++) for (let b = 0; b < sz; b++) { const j = Math.min(N - 1, i + a * w + b) * 3; skyRGB[j] = v; skyRGB[j + 1] = v; skyRGB[j + 2] = Math.min(255, v + 15); }
    }
    if (r() < 0.6) {
      const x0 = r() * w * 0.7, y0 = horizon * (0.2 + r() * 0.5), len = w * (0.12 + r() * 0.12), ang = -0.06 - r() * 0.12;
      for (let s = 0; s < len; s++) {
        const x = Math.round(x0 + Math.cos(ang) * s), y = Math.round(y0 + Math.sin(ang) * s);
        if (x < 0 || y < 0 || x >= w || y >= h || skyA[y * w + x] < 0.9) continue;
        const j = (y * w + x) * 3, a = 0.4 * Math.sin((s / len) * Math.PI);
        skyRGB[j] += (190 - skyRGB[j]) * a; skyRGB[j + 1] += (200 - skyRGB[j + 1]) * a; skyRGB[j + 2] += (210 - skyRGB[j + 2]) * a;
      }
    }
  }
  // 默认闪光点：天空前面、纹理最多、靠近画面中间的地方
  let fx0 = 0.5, fy0 = 0.55, bestS = -1;
  const st = Math.max(4, Math.round(Math.max(w, h) / 40));
  for (let y = st; y < h - st; y += st) for (let x = st; x < w - st; x += st) {
    const i = y * w + x;
    const v = near[i] * sil[i] * (1 - skyA[i]) * (1 - 0.6 * Math.abs(x / w - 0.5) - 0.3 * Math.abs(y / h - 0.5));
    if (v > bestS) { bestS = v; fx0 = x / w; fy0 = y / h; }
  }
  // 前景：离镜头极近、被烧白又失焦的枝条（取自照片自己），从边缘框住画面
  let fg = null;
  if (p.fore === '1') {
    const M = mkCanvas(w, h), mc = M.getContext('2d'), mid = mc.createImageData(w, h);
    for (let i = 0; i < N; i++) mid.data[i * 4 + 3] = (obj[i] ? 1 : smooth(0.45, 0.7, near[i]) * (1 - skyA[i])) * 255;
    mc.putImageData(mid, 0, 0);
    const L1 = mkCanvas(w, h), lc = L1.getContext('2d'), md = Math.min(w, h);
    const spots = [[-0.08, 0.2 + r() * 0.4], [1.06, 0.55 + r() * 0.35], [0.15 + r() * 0.3, 1.08]].filter((_, i) => i < 2 || r() < 0.35);
    for (const [sx, sy] of spots) {
      let bx = 0, by = 0, bs = -1; const cw2 = md * 0.22;
      for (let t = 0; t < 40; t++) {
        const x = r() * (w - cw2), y = r() * (h - cw2);
        const sc = near[Math.floor(y + cw2 / 2) * w + Math.floor(x + cw2 / 2)] + obj[Math.floor(y + cw2 / 2) * w + Math.floor(x + cw2 / 2)];
        if (sc > bs) { bs = sc; bx = x; by = y; }
      }
      const S2 = md * (0.75 + r() * 0.3);
      // 圆形羽化：去掉截取的方形边
      const tile = mkCanvas(Math.ceil(cw2), Math.ceil(cw2)), tc = tile.getContext('2d');
      tc.drawImage(M, bx, by, cw2, cw2, 0, 0, cw2, cw2);
      tc.globalCompositeOperation = 'destination-in';
      const rg = tc.createRadialGradient(cw2 / 2, cw2 / 2, 0, cw2 / 2, cw2 / 2, cw2 / 2);
      rg.addColorStop(0, '#000'); rg.addColorStop(0.55, '#000'); rg.addColorStop(1, 'rgba(0,0,0,0)');
      tc.fillStyle = rg; tc.fillRect(0, 0, cw2, cw2);
      lc.save(); lc.translate(sx * w, sy * h); lc.rotate((r() - 0.5) * 1.4);
      lc.drawImage(tile, -S2 / 2, -S2 / 2, S2, S2);
      lc.restore();
    }
    const sm0 = mkCanvas(Math.ceil(w / 10), Math.ceil(h / 10)), s0 = sm0.getContext('2d');
    s0.imageSmoothingQuality = 'high'; s0.drawImage(L1, 0, 0, sm0.width, sm0.height);
    const sm = mkCanvas(Math.ceil(w / 34), Math.ceil(h / 34)), sc2 = sm.getContext('2d');
    sc2.imageSmoothingQuality = 'high'; sc2.drawImage(sm0, 0, 0, sm.width, sm.height); // 失焦：很大的模糊
    const B1 = mkCanvas(w, h), b1 = B1.getContext('2d', { willReadFrequently: true });
    b1.imageSmoothingQuality = 'high'; b1.drawImage(sm, 0, 0, w, h);
    const bd = b1.getImageData(0, 0, w, h), fd = b1.createImageData(w, h);
    for (let i = 0; i < N; i++) {
      const m = bd.data[i * 4 + 3] / 255, a = smooth(0.03, 0.42, m) * 0.92, core = smooth(0.2, 0.55, m);
      fd.data[i * 4] = 170 + 85 * core; fd.data[i * 4 + 1] = 215 + 40 * core; fd.data[i * 4 + 2] = 150 + 102 * core; fd.data[i * 4 + 3] = a * 255;
    }
    fg = mkCanvas(w, h); fg.getContext('2d').putImageData(fd, 0, 0);
  }
  // 树干遮罩：边缘稍微柔一点；往下到终点前慢慢淡出，不留一条横切线
  const trunkF = boxBlur(Float32Array.from(trunk), w, h, Math.max(1, Math.max(w, h) / 500));
  {
    const yEnd = ground < h ? Math.min(h, Math.round(ground + (h - ground) * 0.45)) : h, fadeL = Math.max(4, h * 0.06);
    for (let y = 0; y < h; y++) { const f = 1 - smooth(yEnd - fadeL, yEnd, y); if (f < 1) for (let x = 0; x < w; x++) trunkF[y * w + x] *= f; }
  }
  // 纹理：和小范围平均亮度的差（烧白时保留树皮、枝叶的层次）
  const texL = new Float32Array(N);
  for (let i = 0; i < N; i++) texL[i] = clamp((gray[i] - mL[i]) * 5, -1, 1);
  // —— 照片里有人：按真实的曝光过程来模拟直闪（见 composePersonFlash）——
  let person = null;
  if (src.person) {
    person = buildPersonLight(src, src.person, skyA);
    fx0 = person.fx0; fy0 = person.fy0; // 默认闪光点对准脸
  }
  let depthL = null;
  if (src.depth && person && p.light === 'depth') { depthL = buildDepthLight(src, src.depth, skyA, person); fx0 = depthL.fx0; fy0 = depthL.fy0; }
  return { skyA, lit, near, skyRGB, obj, lum, fx0, fy0, fg, sil, gW, gT, ground, trunk: trunkF, texL, T0, person, depthL };
}


// —— 人像直闪：模拟真实的曝光，而不是把人涂白 ——
// 1. 照片转成线性光，当作每样东西的反光率（皮肤亮、头发暗）
// 2. 人物蒙版按照片的边缘修细（引导滤波），再算出身体“鼓起来”的形状：中间正对闪光，边缘侧对
// 3. 每个像素收到的闪光 = 强度 × 距离衰减 × 表面朝向；人近、背景远
// 4. 结果 = (夜里的环境光 + 闪光) × 反光率，再用胶片曲线慢慢推到白：反光强的皮肤先过曝，头发、深色衣服留下纹理
const toLin = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; toLin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
const toSrgb = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) { const c = i / 4096; toSrgb[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }

function guidedFilter(I, P, w, h, r, eps) {
  const N = w * h, IP = new Float32Array(N), II = new Float32Array(N);
  for (let i = 0; i < N; i++) { IP[i] = I[i] * P[i]; II[i] = I[i] * I[i]; }
  const mI = boxBlur(I, w, h, r), mP = boxBlur(P, w, h, r), mIP = boxBlur(IP, w, h, r), mII = boxBlur(II, w, h, r);
  const A = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) { const v = mII[i] - mI[i] * mI[i], a = (mIP[i] - mI[i] * mP[i]) / (v + eps); A[i] = a; B[i] = mP[i] - a * mI[i]; }
  const mA = boxBlur(A, w, h, r), mB = boxBlur(B, w, h, r), q = new Float32Array(N);
  for (let i = 0; i < N; i++) q[i] = clamp(mA[i] * I[i] + mB[i]);
  return q;
}

function buildPersonLight(src, P, skyA) {
  const { w, h, data, gray } = src, N = w * h, mx = Math.max(w, h);
  const alb = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { alb[i * 3] = toLin[data[i * 4]]; alb[i * 3 + 1] = toLin[data[i * 4 + 1]]; alb[i * 3 + 2] = toLin[data[i * 4 + 2]]; }
  // 蒙版贴着照片里真实的边缘（头发丝、肩膀），不是 256 格放大后的锯齿
  const m = guidedFilter(gray, P, w, h, Math.max(2, mx / 160), 2e-3);
  // 身体的“厚度”：越靠近蒙版中心越厚 → 越正对闪光；边缘（耳朵、肩膀、手臂外侧）侧对，受光少
  const dome = boxBlur(boxBlur(m, w, h, mx / 22), w, h, mx / 22);
  const facing = new Float32Array(N);
  for (let i = 0; i < N; i++) facing[i] = Math.sqrt(clamp(dome[i] / 0.55));
  // 默认闪光点：头（人的最上面 20% 的中心）
  let top = h, bot = 0;
  for (let i = 0; i < N; i++) if (P[i] > 0.5) { const y = (i / w) | 0; if (y < top) top = y; if (y > bot) bot = y; }
  const headEnd = top + (bot - top) * 0.2;
  let sx = 0, sy = 0, sn = 0;
  for (let y = top; y < headEnd; y++) for (let x = 0; x < w; x++) if (P[y * w + x] > 0.5) { sx += x; sy += y; sn++; }
  // 人的大小（用来定闪光衰减的尺度：人越大越近）
  let area = 0; for (let i = 0; i < N; i++) area += m[i];
  return { alb, m, facing, sky: skyA, size: Math.sqrt(area / N), fx0: sn ? sx / sn / w : 0.5, fy0: sn ? sy / sn / h : 0.35 };
}


// —— 深度重打光：在镜头位置放一个虚拟闪光灯，对整张照片按真实光学来打光 ——
// 每个像素：离镜头多远（深度模型估出）、面朝哪里（从深度的起伏算出），收到的光 = 强度 × 朝向 ÷ 距离²
function buildDepthLight(src, D, skyA, person) {
  const { w, h, data } = src, N = w * h, mx = Math.max(w, h);
  const alb = person ? person.alb : new Float32Array(N * 3);
  if (!person) for (let i = 0; i < N; i++) { alb[i * 3] = toLin[data[i * 4]]; alb[i * 3 + 1] = toLin[data[i * 4 + 1]]; alb[i * 3 + 2] = toLin[data[i * 4 + 2]]; }
  const ds = boxBlur(D, w, h, Math.max(1, mx / 400));
  // 视差 → 距离：最近 = 1；天空（视差接近 0）当作无限远
  // 指数映射：相对视差差 0.5 ≈ 远 3.5 倍（真实场景里人 1 米、身后的墙 3~4 米）
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) dist[i] = ds[i] < 0.02 ? 1e3 : Math.exp(4 * (1 - ds[i]));
  // 表面朝向：深度的坡度越大，越侧对镜头
  const dn = boxBlur(ds, w, h, Math.max(2, mx / 160)), st = Math.max(1, Math.round(mx / 300)), K = mx * 2.2;
  const nx = new Float32Array(N), ny = new Float32Array(N), nz = new Float32Array(N);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const gx = (dn[y * w + Math.min(w - 1, x + st)] - dn[y * w + Math.max(0, x - st)]) / (2 * st) * K;
    const gy = (dn[Math.min(h - 1, y + st) * w + x] - dn[Math.max(0, y - st) * w + x]) / (2 * st) * K;
    const l = Math.hypot(gx, gy, 1); nx[i] = gx / l; ny[i] = gy / l; nz[i] = 1 / l;
  }
  // 默认闪光点：最近的那片（有人就对准脸）
  let fx0 = 0.5, fy0 = 0.5;
  if (person) { fx0 = person.fx0; fy0 = person.fy0; } else {
    let sx = 0, sy = 0, sn = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const v = ds[y * w + x]; if (v > 0.85) { sx += x; sy += y; sn++; } }
    if (sn) { fx0 = sx / sn / w; fy0 = sy / sn / h; }
  }
  return { alb, ds, dist, nx, ny, nz, sky: skyA, fx0, fy0, m: person ? person.m : null };
}


function depthLightX(src, DL, fxN, fyN, p, X, S, amb) {
  const { w, h } = src, mx = Math.max(w, h), f = mx * 0.95, cx = w / 2, cy = h / 2;
  const { alb, ds, dist, nx, ny, nz, sky } = DL;
  // 闪光灯在镜头上方一点点；“对准”的方向 = 手指指的地方（像一个很宽的聚光灯）
  const ai = Math.round(fyN * (h - 1)) * w + Math.round(fxN * (w - 1));
  const d0 = Math.min(dist[ai], 8), ax = (fxN * w - cx) / f, ay = (fyN * h - cy) / f, al = Math.hypot(ax, ay, 1);
  const Lx = 0, Ly = -0.06, Lz = 0;
  const sOn = p.shadow === '1', ox = Math.round(w * 0.004), oy = Math.round(-h * 0.012); // 闪光在镜头上方 → 影子落在物体下后方
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, D = dist[i];
      let E = 0;
      if (D < 500) {
        const rx = (x - cx) / f, ry = (y - cy) / f;
        const Px = rx * D, Py = ry * D, Pz = D;
        let lx = Lx - Px, ly = Ly - Py, lz = Lz - Pz; const ll = Math.hypot(lx, ly, lz); lx /= ll; ly /= ll; lz /= ll;
        // 法线朝镜头：nz 指向镜头（-z）
        const cos = Math.max(0, nx[i] * lx + ny[i] * ly - nz[i] * lz);
        const ca = (rx * ax + ry * ay + 1) / (Math.hypot(rx, ry, 1) * al), spot = Math.exp(-(1 - ca) * 40); // 聚光：对准的地方最亮
        let sh = 0;
        if (sOn) { const sx = x - ox, sy = y - oy; if (sx >= 0 && sx < w && sy >= 0 && sy < h) sh = smooth(0.04, 0.12, ds[sy * w + sx] - ds[i]); }
        E = S * (d0 * d0) / (ll * ll) * (0.15 + 0.85 * cos) * (0.12 + 0.88 * spot) * (1 - 0.92 * sh);
      }
      const ambK = amb * (1 - 0.5 * (sky ? sky[i] : 0));
      X[i * 3] = alb[i * 3] * (ambK * 0.8 + E * 1.05);
      X[i * 3 + 1] = alb[i * 3 + 1] * (ambK * 0.95 + E * 0.98);
      X[i * 3 + 2] = alb[i * 3 + 2] * (ambK * 1.3 + E * 0.86);
    }
  }
}

function composePersonFlash(src, F, fxN, fyN, p, out, burn) {
  const { w, h } = src, mx = Math.max(w, h), N = w * h;
  const DL = F.depthL, P = F.person || DL;
  const { alb, sky } = P, m = P.m, facing = F.person ? F.person.facing : null, size = F.person ? F.person.size : 0.5;
  const ex = p.exposure, soft = p.burn === 'soft';
  const S = (soft ? 10 : 30) * ex; // 闪光强度：剪影 = 狠狠过曝好几档，柔光 = 刚好过曝
  const Rf = mx * (0.16 + 0.26 * size);         // 闪光在画面上的衰减尺度
  const amb = 0.006;                            // 夜里的环境光：远处几乎全黑
  const fx = fxN * w, fy = fyN * h;
  const sOn = p.shadow === '1', ox = Math.round((0.5 - fxN) * w * 0.05 + w * 0.012), oy = Math.round(h * 0.012);
  // 1. 每个像素收到的光（线性光，可以超过 1）
  const X = P.X || (P.X = new Float32Array(N * 3));
  if (DL) depthLightX(src, DL, fxN, fyN, p, X, S, amb);
  else for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, mi = m[i];
      const dx = x - fx, dy = (y - fy) * 0.8, E = 1 / (1 + (dx * dx + dy * dy) / (Rf * Rf));
      let sh = 0;
      if (sOn && mi < 0.5) { const sx = x - ox, sy = y - oy; if (sx >= 0 && sx < w && sy >= 0 && sy < h) sh = m[sy * w + sx]; }
      const Ep = S * E * (0.25 + 0.75 * facing[i]) * smooth(0.25, 0.85, mi);
      const Eb = S * 0.002 * E * (1 - mi) * (1 - 0.9 * sh) * (1 - 0.9 * sky[i]);
      const Ef = Ep + Eb;
      // 闪光略偏暖（胶片），环境光略偏冷
      X[i * 3] = alb[i * 3] * (amb * 0.8 + Ef * 1.05);
      X[i * 3 + 1] = alb[i * 3 + 1] * (amb * 0.95 + Ef * 0.98);
      X[i * 3 + 2] = alb[i * 3 + 2] * (amb * 1.3 + Ef * 0.86);
    }
  }
  // 2. 光晕：把“太亮”的光（超过胶片能装下的部分）缩小后按三种半径散开，再加回去。
  //    小半径 = 镜头的柔光；中半径 = 胶片晕光（偏暖橙）；大半径 = 整个人罩在一团光里、溢到背景上（光包边）
  const d = 4, sw = Math.ceil(w / d), shh = Math.ceil(h / d), SN = sw * shh;
  const br = [new Float32Array(SN), new Float32Array(SN), new Float32Array(SN)];
  for (let y = 0; y < shh; y++) for (let x = 0; x < sw; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = y * d; yy < Math.min(h, y * d + d); yy += 2) for (let xx = x * d; xx < Math.min(w, x * d + d); xx += 2) {
      const i = (yy * w + xx) * 3; r += Math.max(0, X[i] - 0.5); g += Math.max(0, X[i + 1] - 0.5); b += Math.max(0, X[i + 2] - 0.5); n++;
    }
    const o = y * sw + x; br[0][o] = r / n; br[1][o] = g / n; br[2][o] = b / n;
  }
  const blur2 = (a, r) => boxBlur(boxBlur(a, sw, shh, r), sw, shh, r);
  const k = 0.2 + 0.7 * p.halo;
  const radii = [mx / d / 90, mx / d / 32, mx / d / 11], wts = [0.3, 0.3, 0.32];
  const G = [new Float32Array(SN), new Float32Array(SN), new Float32Array(SN)];
  const halC = [1.0, 0.5, 0.22]; // 胶片晕光：中半径那层偏暖橙
  radii.forEach((r, s) => {
    for (let c = 0; c < 3; c++) {
      const bl = blur2(br[c], Math.max(1, r)), wt = wts[s] * k;
      for (let o = 0; o < SN; o++) G[c][o] += bl[o] * wt * (s === 1 ? halC[c] * 1.4 : 1);
    }
  });
  // 3. 合成：光晕加回去 → 胶片曲线 → 高光褪色成白
  const u32 = new Uint32Array(out.data.buffer);
  for (let y = 0; y < h; y++) {
    const gy = Math.min(shh - 1, Math.max(0, (y + 0.5) / d - 0.5)), y0 = gy | 0, y1 = Math.min(shh - 1, y0 + 1), ty = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.min(sw - 1, Math.max(0, (x + 0.5) / d - 0.5)), x0 = gx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = gx - x0;
      const i = y * w + x, o00 = y0 * sw + x0, o01 = y0 * sw + x1, o10 = y1 * sw + x0, o11 = y1 * sw + x1;
      const t = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const g = c === 0 ? G[0] : c === 1 ? G[1] : G[2];
        const gl = (g[o00] * (1 - tx) + g[o01] * tx) * (1 - ty) + (g[o10] * (1 - tx) + g[o11] * tx) * ty;
        t[c] = 1 - Math.exp(-(X[i * 3 + c] + gl) * 1.5);
      }
      // 一个通道快满的时候，其它通道也被带上去：颜色慢慢褪成白（不会出现饱和的色块）
      const tm = Math.max(t[0], t[1], t[2]), sd = smooth(0.5, 0.97, tm) * 0.85;
      const r = t[0] + (tm - t[0]) * sd, g = t[1] + (tm - t[1]) * sd, b = t[2] + (tm - t[2]) * sd;
      u32[i] = 0xff000000 | (toSrgb[(b * 4096) | 0] << 16) | (toSrgb[(g * 4096) | 0] << 8) | toSrgb[(r * 4096) | 0];
      burn[i] = 0; // 光晕已经在上面算过了
    }
  }
}

function writeHalo(src, burn, halo) {
  const { w, h } = src;
  // 光晕的来源：被烧掉的部分（低分辨率）
  const hw = halo.width, hh = halo.height, sx = w / hw, sy2 = h / hh;
  const hc = halo.getContext('2d'), hid = hc.createImageData(hw, hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    let s2 = 0, n = 0;
    for (let yy = Math.floor(y * sy2); yy < Math.min(h, Math.floor((y + 1) * sy2)); yy += 2) for (let xx = Math.floor(x * sx); xx < Math.min(w, Math.floor((x + 1) * sx)); xx += 2) { s2 += burn[yy * w + xx]; n++; }
    const o = (y * hw + x) * 4;
    hid.data[o] = 255; hid.data[o + 1] = 238; hid.data[o + 2] = 242; hid.data[o + 3] = (s2 / (n || 1)) * 255;
  }
  hc.putImageData(hid, 0, 0);
}

function composeFlash(src, F, fxN, fyN, p, out, halo) {
  const { w, h } = src, N = w * h;
  const { skyA, lit, near, skyRGB, obj, sil, gW, gT, ground, trunk, texL, T0, lum } = F;
  const dim = null, pm = null;
  const fx = fxN * w, fy = fyN * h, R = 0.26 * Math.max(w, h) * Math.sqrt(p.exposure), inv = 1 / (R * R);
  const R2 = 0.15 * Math.max(w, h) * Math.sqrt(p.exposure), inv2 = 1 / (R2 * R2); // 照亮的范围：比烧白小，远处的地面留在夜色里
  const burn = F.burn || (F.burn = new Float32Array(N));
  const ex = p.exposure, soft = p.burn === 'soft';
  if (F.person || F.depthL) { composePersonFlash(src, F, fxN, fyN, p, out, burn); writeHalo(src, burn, halo); return; }
  for (let y = 0; y < h; y++) {
    const dy2 = (y - fy) * (y - fy) * 0.36;
    // 地平线一带的东西在远处（远处的树林、建筑）：留成黑色剪影，除非闪光点就对着它
    const far = ground < h ? smooth(ground - h * 0.22, ground - h * 0.03, y) * (1 - gW[y]) : 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, d2 = (x - fx) * (x - fx) + dy2, fall = 1 / (1 + d2 * inv), farK = 1 - 0.92 * far * (1 - 1 / (1 + d2 * inv2 * 5));
      const sc = obj[i] ? ex * (0.42 + 1.2 * fall) * (0.55 + 0.45 * smooth(0.08, 0.3, near[i])) * Math.max(trunk[i], smooth(0, 0.35, sil[i]) * (0.55 + 0.45 * sil[i]) * farK) : fall * ex * (0.2 + 0.6 * near[i]) * 0.6; // 有纹理的实体（枝干）更容易发光，平的大块（房子）不容易 // 只烧近处的实体，不烧本来就亮的背景
      burn[i] = (soft ? smooth(0.3, 1.0, sc) * 0.85 : smooth(0.38, 0.7, sc)) * (1 - skyA[i]); // 随距离慢慢衰减，不一刀切
      if (pm) burn[i] = pm[i] * smooth(soft ? 0.72 : 0.64, soft ? 1.1 : 0.92, fall * ex) * (soft ? 0.85 : 1); // 人：脸（闪光正对处）烧成一团纯白，往外慢慢恢复头发、衣服的纹理
    }
  }
  // 影子：闪光在左，影子往右（和闪光点相对画面中心的方向相反）
  const sOn = p.shadow === '1';
  const ox = Math.round(((0.5 - fxN) * w * 0.03 + w * 0.006) * (pm ? 2.5 : 1)), oy = Math.round(h * 0.005 * (pm ? 2 : 1)); // 贴着枝条的短影子；人的影子稍长
  const u32 = new Uint32Array(out.data.buffer);
  for (let y = 0; y < h; y++) {
    const dy2 = (y - fy) * (y - fy) * 0.36, sy = y - oy;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, bn = burn[i], sa = skyA[i];
      let sh = 0;
      if (sOn && bn < 0.99 && gW[y] < 0.5) { const sx = x - ox; if (sx >= 0 && sx < w && sy >= 0 && sy < h) { const j = sy * w + sx; sh = (pm ? Math.max(burn[j], pm[j] * (1 - pm[i])) : burn[j]) * (1 - 2 * gW[y]); } } // 影子只落在后面的东西上，不落在地面
      const fall = 1 / (1 + ((x - fx) * (x - fx) + dy2) * inv2);
      // 地面：按离镜头的远近照亮（底部最亮），中间比两侧亮一点；地平线一带留成黑色剪影
      const cx2 = (x / w - 0.5) * 2, gnd = gW[y] * 2.1 * ex * Math.pow(gT[y], 1.7) * (1 - 0.4 * cx2 * cx2);
      const gain = Math.max(gnd, 3.6 * ex * fall * fall) * (1 - 0.92 * sh * (1 - bn)) * (dim ? 1 - 0.8 * dim[i] : 1); // 有人时，背景退进夜里
      const gainP = pm ? Math.max(0.22 * ex * (1 - 0.92 * sh), pm[i] * ex * (1.2 + 3 * fall)) : gain; // 人被闪光打亮（越近越亮）；背景只剩一点夜里的环境光
      let r2 = 1 - Math.exp(-lit[i * 3] * gainP) + 0.006, g2 = 1 - Math.exp(-lit[i * 3 + 1] * gainP) + 0.01, b2 = 1 - Math.exp(-lit[i * 3 + 2] * gainP) + 0.02;
      // 被烧掉的主体：平的白，边缘带一点暖粉
      // 像曲线把高光顶到白：大部分接近白，但保留原本的明暗和纹理（树皮、枝叶的层次）
      const wv = clamp((soft ? 0.62 : 0.76) + (soft ? 0.38 : 0.24) * clamp(lum[i] / (0.8 * T0)) + (soft ? 0.14 : 0.09) * texL[i]);
      const wv2 = pm ? wv + (1 - wv) * pm[i] : wv; // 人脸烧成纯白
      r2 += (wv2 - r2) * bn; g2 += (wv2 * 0.985 - g2) * bn; b2 += (wv2 * 0.975 - b2) * bn;
      const k = sa * (1 - bn);
      const R2 = r2 * 255 * (1 - k) + skyRGB[i * 3] * k, G2 = g2 * 255 * (1 - k) + skyRGB[i * 3 + 1] * k, B2 = b2 * 255 * (1 - k) + skyRGB[i * 3 + 2] * k;
      u32[i] = 0xff000000 | (Math.min(255, B2) << 16) | (Math.min(255, G2) << 8) | Math.min(255, R2);
    }
  }
  // 倒影：被烧白、又站在地面上的东西，在它脚下的地面留一道淡淡的竖直倒影
  if (p.reflect === '1' && gW[h - 1] > 0.5) {
    const L = Math.round(h * 0.12);
    for (let x = 0; x < w; x++) {
      let yb = -1;
      for (let y = h - 2; y > 0; y--) if (burn[y * w + x] > 0.5 && gW[y] > 0.3) { yb = y; break; }
      if (yb < 0) continue;
      for (let y = yb + 1; y < Math.min(h, yb + L); y++) {
        const sy = 2 * yb - y; if (sy < 0) break;
        const a = burn[sy * w + x] * 0.32 * (1 - (y - yb) / L);
        if (a < 0.01) continue;
        const i = y * w + x, c = u32[i];
        const R0 = c & 255, G0 = (c >> 8) & 255, B0 = (c >> 16) & 255;
        u32[i] = 0xff000000 | ((B0 + (250 - B0) * a) << 16) | ((G0 + (250 - G0) * a) << 8) | (R0 + (252 - R0) * a);
      }
    }
  }
  writeHalo(src, burn, halo);
}

const flashlight = {
  id: 'flashlight',
  name: 'Flashlight',
  zh: '闪光灯',
  animated: true,
  interactive: true,
  hint: '移动手指对准闪光，点一下按快门 · 天空没认准就调「天空」',
  params: [
    { key: 'light', label: '光照', options: [['depth', '真实'], ['classic', '经典']], def: 'depth' },
    { key: 'time', label: '时刻', options: [['dusk', '暮色'], ['blue', '蓝调'], ['night', '夜云']], def: 'dusk' },
    { key: 'sky', label: '天空', min: 0, max: 1, step: 0.05, def: 0.5 },
    { key: 'burn', label: '主体', options: [['flat', '剪影'], ['soft', '柔光']], def: 'flat' },
    { key: 'fore', label: '前景', options: [['0', '无'], ['1', '有']], def: '0' },
    { key: 'exposure', label: '曝光', min: 0.5, max: 2, step: 0.05, def: 1 },
    { key: 'halo', label: '光晕', min: 0, max: 1, step: 0.05, def: 0.6 },
    { key: 'grass', label: '草色', options: [['cool', '冷'], ['warm', '暖']], def: 'cool' },
    { key: 'shadow', label: '影子', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'reflect', label: '倒影', options: [['0', '无'], ['1', '有']], def: '0' },
    { key: 'grain', label: '颗粒', min: 0, max: 1, step: 0.05, def: 0.5 },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    // 人像蒙版是异步的：第一次先按普通做法出图，蒙版好了再重建一次
    // 有人的照片才加载深度模型（约 40MB）；首页粒子树的滤镜格不加载任何模型
    if (!src.noML && src.person === undefined && !src.personP) requestPersonMask(src).then((m) => { src.person = m || false; });
    if (!src.noML && src.person && p.light === 'depth' && src.depth === undefined && !src.depthP) requestDepth(src).then((d) => { src.depth = d || false; });
    const bk = keyOf({ id: src.id, t: p.time, g: p.grass, f: p.fore, s: p.sky, pm: src.person ? 1 : 0, dp: src.depth && p.light === 'depth' ? 1 : 0 });
    if (state.bk !== bk) {
      state.bk = bk;
      state.F = buildFlash(src, p);
      state.img = ctx.createImageData(w, h);
      state.out = mkCanvas(w, h);
      state.halo = mkCanvas(Math.ceil(w / 8), Math.ceil(h / 8));
      state.haloB = mkCanvas(Math.ceil(w / 32), Math.ceil(h / 32));
      state.pos = state.pos || { x: state.F.fx0, y: state.F.fy0 };
      state.ck = null;
      if (state.burstAt == null) state.burstAt = performance.now(); // 打开时先闪一下
    }
    // 闪光点：跟随手指；手离开后停在原处
    const pt = state.pointer;
    if (pt) { state.pos.x += (pt.x - state.pos.x) * 0.18; state.pos.y += (pt.y - state.pos.y) * 0.18; }
    if (pt && pt.down && pt.down !== state.lastDown) { state.lastDown = pt.down; state.burstAt = pt.down; }
    const ck = keyOf({ bk, x: Math.round(state.pos.x * 400), y: Math.round(state.pos.y * 400), e: p.exposure, s: p.shadow, b: p.burn, r: p.reflect });
    if (state.ck !== ck) {
      state.ck = ck;
      composeFlash(src, state.F, Math.round(state.pos.x * 400) / 400, Math.round(state.pos.y * 400) / 400, p, state.img, state.halo);
      state.out.getContext('2d').putImageData(state.img, 0, 0);
      const bc = state.haloB.getContext('2d');
      bc.clearRect(0, 0, state.haloB.width, state.haloB.height);
      bc.imageSmoothingQuality = 'high';
      bc.drawImage(state.halo, 0, 0, state.haloB.width, state.haloB.height);
      if (state.F.fg) { bc.globalAlpha = 0.7; bc.drawImage(state.F.fg, 0, 0, state.haloB.width, state.haloB.height); bc.globalAlpha = 1; }
    }
    const b = Math.exp(-(performance.now() - state.burstAt) / 220);
    ctx.drawImage(state.out, 0, 0);
    if (state.F.fg) ctx.drawImage(state.F.fg, 0, 0);
    // 光晕：两层模糊，略往上飘
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingQuality = 'high';
    const breathe = 0.94 + 0.06 * Math.sin(t * 1.3);
    ctx.globalAlpha = Math.min(1, (p.halo * 0.9 + b) * breathe);
    ctx.drawImage(state.halo, 0, -h * 0.006, w, h);
    ctx.globalAlpha = Math.min(1, (p.halo * 0.8 + b) * breathe);
    ctx.drawImage(state.haloB, 0, -h * 0.015, w, h);
    ctx.restore();
    // 快门：先闪成全白，再退回
    if (b > 0.01) { ctx.fillStyle = `rgba(255,253,250,${b * 0.95})`; ctx.fillRect(0, 0, w, h); }
    drawGrain(ctx, w, h, 0.06 + 0.3 * p.grain, t);
  },
};

// ---------- Pink Phosphor · 粉色磷光 ----------
// 身体在移动，被粉紫色的光记录下来：
// 单一色系的光（黑 → 深紫 → 洋红 → 粉白）；慢门拖尾 + 一处清楚的锚点；错开的残影；
// 一两笔极细的光绘（椭圆光环 / 顺着枝条的弧线）；光晕、颗粒。
const PH_TONES = {
  magenta: [[0, [4, 0, 6]], [0.35, [46, 6, 56]], [0.66, [232, 40, 138]], [0.88, [255, 150, 200]], [1, [255, 236, 246]]],
  violet: [[0, [3, 2, 14]], [0.35, [34, 18, 90]], [0.66, [138, 70, 228]], [0.88, [218, 160, 255]], [1, [248, 238, 255]]],
  lavender: [[0, [112, 98, 186]], [0.4, [146, 126, 218]], [0.7, [214, 140, 222]], [0.9, [255, 188, 226]], [1, [255, 242, 250]]],
};

function buildPhosphor(src, p) {
  const { w, h, gray } = src;
  const r = seeded(Math.floor(src.id * 1e6) + 3);
  const S = Math.max(w, h) / 1080;
  const cs = Math.max(4, Math.round(Math.max(w, h) / 54));
  const { d, cols, rows } = densityMap(src, cs, cs);
  const dAt = (x, y) => d[clamp(Math.floor(y / cs), 0, rows - 1) * cols + clamp(Math.floor(x / cs), 0, cols - 1)];
  let mean = 0;
  for (let i = 0; i < w * h; i += 7) mean += gray[i];
  mean /= Math.ceil((w * h) / 7);
  const inv = mean > 0.5; // 亮底暗枝的照片：反过来，让枝条成为光
  const stops = PH_TONES[p.tone] || PH_TONES.magenta;
  const lifted = p.tone === 'lavender';
  const base = mkCanvas(w, h), emit = mkCanvas(w, h);
  const bc = base.getContext('2d'), ec = emit.getContext('2d');
  const bi = bc.createImageData(w, h), ei = ec.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let v = inv ? 1 - gray[i] : gray[i];
    const fx = clamp(x / cs - 0.5, 0, cols - 1), fy = clamp(y / cs - 0.5, 0, rows - 1), x0 = fx | 0, y0 = fy | 0, x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    const dd = (d[y0 * cols + x0] * (1 - tx) + d[y0 * cols + x1] * tx) * (1 - ty) + (d[y1 * cols + x0] * (1 - tx) + d[y1 * cols + x1] * tx) * ty; // 双线性：没有方格
    v = Math.pow(clamp(v * 0.8 + dd * 0.3), 1.35);
    const c = skyAt(stops, v), o = i * 4;
    bi.data[o] = c[0]; bi.data[o + 1] = c[1]; bi.data[o + 2] = c[2]; bi.data[o + 3] = 255;
    const e = smooth(lifted ? 0.5 : 0.3, 0.95, v);
    ei.data[o] = c[0] * e; ei.data[o + 1] = c[1] * e; ei.data[o + 2] = c[2] * e; ei.data[o + 3] = 255;
  }
  bc.putImageData(bi, 0, 0);
  ec.putImageData(ei, 0, 0);
  // 锚点：细节最集中的地方，保持清楚
  let ax = w / 2, ay = h / 2, best = -1;
  for (let cy = 1; cy < rows - 1; cy++) for (let cx = 1; cx < cols - 1; cx++) {
    let s2 = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) s2 += d[(cy + a) * cols + cx + b];
    s2 *= 1 - 0.5 * Math.abs(cx / cols - 0.5);
    if (s2 > best) { best = s2; ax = (cx + 0.5) * cs; ay = (cy + 0.5) * cs; }
  }
  const AR = Math.min(w, h) * 0.2;
  const anchor = mkCanvas(w, h), an = anchor.getContext('2d');
  an.drawImage(base, 0, 0);
  an.globalCompositeOperation = 'destination-in';
  const rg = an.createRadialGradient(ax, ay, 0, ax, ay, AR);
  rg.addColorStop(0, '#000'); rg.addColorStop(0.45, '#000'); rg.addColorStop(1, 'rgba(0,0,0,0)');
  an.fillStyle = rg; an.fillRect(0, 0, w, h);
  // 光绘 1：顺着枝条走的一笔
  const path = [];
  let px = ax + (r() - 0.5) * AR, py = ay + (r() - 0.5) * AR, ang = r() * Math.PI * 2;
  for (let s2 = 0; s2 < 14; s2++) {
    path.push([px, py]);
    let bx = px, by = py, bs = -1, ba = ang;
    for (let t = 0; t < 9; t++) {
      const a = ang + (t / 8 - 0.5) * 1.2, step = Math.min(w, h) * 0.045;
      const nx = px + Math.cos(a) * step, ny = py + Math.sin(a) * step;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const s3 = dAt(nx, ny) + r() * 0.15;
      if (s3 > bs) { bs = s3; bx = nx; by = ny; ba = a; }
    }
    if (bs < 0 || (s2 > 3 && bs < 0.3)) break; // 走出枝条就停笔
    px = bx; py = by; ang = ang * 0.5 + ba * 0.5;
  }
  // 光绘 2：围着锚点的椭圆光环
  const ring = { x: ax + (r() - 0.5) * AR * 0.4, y: ay - AR * (0.1 + r() * 0.3), rx: AR * (1 + r() * 0.5), ry: AR * (0.28 + r() * 0.15), rot: (r() - 0.5) * 0.6, on: r() < 0.65 };
  return { base, emit, soft: blurred(emit, 5), bloom: blurred(emit, 10), bloom2: blurred(emit, 28), anchor, ax, ay, AR, path, ring, S, bg: stops[0][1] };
}

function drawLightLine(ctx, S, draw, alpha) {
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = 'lighter';
  // 光晕用几层由宽到窄的半透明线代替 shadowBlur（shadowBlur 很慢）
  for (const [lw, a] of [[16, 0.06], [9, 0.12], [4.5, 0.3]]) {
    ctx.strokeStyle = `rgba(255,80,175,${a * alpha})`; ctx.lineWidth = lw * S;
    ctx.beginPath(); draw(); ctx.stroke();
  }
  ctx.strokeStyle = `rgba(255,246,252,${0.95 * alpha})`; ctx.lineWidth = Math.max(1, 1.3 * S);
  ctx.beginPath(); draw(); ctx.stroke();
  ctx.restore();
}

const phosphor = {
  id: 'phosphor',
  name: 'Pink Phosphor',
  zh: '粉色磷光',
  animated: true,
  interactive: true,
  hint: '在画面上拖动，甩出光的轨迹',
  params: [
    { key: 'tone', label: '色调', options: [['magenta', '洋红'], ['violet', '紫罗兰'], ['lavender', '薰衣草']], def: 'magenta' },
    { key: 'trail', label: '拖尾', min: 0, max: 1, step: 0.05, def: 0.55 },
    { key: 'mode', label: '方式', options: [['sweep', '横扫'], ['spin', '旋转']], def: 'sweep' },
    { key: 'ghost', label: '残影', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'paint', label: '光绘', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'glow', label: '光晕', min: 0, max: 1.5, step: 0.05, def: 0.7 },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    const k = keyOf({ id: src.id, tone: p.tone });
    if (state.key !== k) { state.key = k; state.P = buildPhosphor(src, p); state.kx = 0; state.ky = 0; }
    const P = state.P, S = P.S;
    // 拖动的速度 → 甩动的力度，放手后慢慢回到静止
    const pt = state.pointer;
    if (pt && state.lastPt && pt.time !== state.lastPt.time) {
      const dt = Math.max(8, pt.time - state.lastPt.time);
      state.kx += ((pt.x - state.lastPt.x) / dt) * 16 * 3;
      state.ky += ((pt.y - state.lastPt.y) / dt) * 16 * 3;
    }
    if (pt) state.lastPt = pt;
    state.kx = clamp(state.kx * 0.93, -1.5, 1.5); state.ky = clamp(state.ky * 0.93, -1.5, 1.5);
    const sway = Math.sin(t * 0.8) * 0.5 + Math.sin(t * 0.37 + 1) * 0.25;

    ctx.fillStyle = `rgb(${P.bg[0]},${P.bg[1]},${P.bg[2]})`;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 0.4;
    ctx.drawImage(P.base, 0, 0);
    ctx.globalAlpha = 1;
    // 慢门拖尾：一层层错开叠加，越远越淡
    const n = 10;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (p.mode === 'spin') {
      const th = (0.32 * sway + state.kx * 0.45) * p.trail, pvx = P.ax, pvy = h * 1.05;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        ctx.globalAlpha = Math.pow(1 - f, 1.3) * 0.36;
        ctx.save();
        ctx.translate(pvx, pvy); ctx.rotate(th * f); ctx.translate(-pvx, -pvy);
        ctx.drawImage(P.soft, 0, 0, w, h);
        ctx.restore();
      }
    } else {
      const dx = (0.24 * sway + state.kx * 0.4) * w * p.trail, dy = (0.03 * sway + state.ky * 0.4) * h * p.trail;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        ctx.globalAlpha = Math.pow(1 - f, 1.3) * 0.36;
        ctx.drawImage(P.soft, dx * f, dy * f, w, h);
      }
    }
    ctx.restore();
    // 残影：错开的双重曝光
    if (p.ghost === '1') {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.22;
      ctx.drawImage(P.emit, -w * 0.035 + Math.sin(t * 0.5) * w * 0.006, -h * 0.012);
      ctx.restore();
    }
    // 锚点：清楚的一瞬间
    ctx.drawImage(P.anchor, 0, 0);
    // 光晕
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = p.glow * 0.4; ctx.drawImage(P.bloom, 0, 0, w, h);
    ctx.globalAlpha = p.glow * 0.35; ctx.drawImage(P.bloom2, 0, 0, w, h);
    ctx.restore();
    // 光绘：一两笔，慢慢画出来，再停住
    if (p.paint === '1') {
      const prog = clamp(((t % 9) / 2.2), 0, 1), flick = 0.9 + 0.1 * Math.sin(t * 23) * Math.sin(t * 7.1);
      const pts = P.path, m = Math.max(2, Math.ceil(pts.length * prog));
      if (pts.length > 2) drawLightLine(ctx, S, () => {
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < m - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
        ctx.lineTo(pts[m - 1][0], pts[m - 1][1]);
      }, flick);
      if (P.ring.on) {
        const R = P.ring;
        drawLightLine(ctx, S, () => ctx.ellipse(R.x, R.y, R.rx, R.ry, R.rot, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * prog), flick);
      }
    }
    // 暗角 + 颗粒
    const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, p.tone === 'lavender' ? 'rgba(60,40,110,0.35)' : 'rgba(0,0,0,0.6)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    drawGrain(ctx, w, h, 0.16, t);
  },
};

const glitch = {
  id: 'glitch',
  name: 'Datamosh',
  zh: '数据侵蚀',
  animated: true,
  params: [
    { key: 'force', label: '力', options: [['strata', '地层'], ['memory', '记忆'], ['track', '追踪']], def: 'strata' },
    { key: 'seed', label: '构图', min: 1, max: 99999, step: 1, def: 2026, dice: true },
    { key: 'intensity', label: '侵蚀', min: 0.15, max: 1, step: 0.05, def: 0.6 },
    { key: 'mosaic', label: '马赛克', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'text', label: '信息碎片', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'motion', label: '画面', options: [['still', '静止'], ['jump', '跳动']], def: 'still' },
  ],
  render({ ctx, src, t, p, state }) {
    const frame = p.motion === 'jump' ? Math.floor(t * 4) : 0;
    const k = keyOf({ id: src.id, f0: p.force, s: p.seed, i: p.intensity, m: p.mosaic, x: p.text, f: frame });
    if (state.key !== k) {
      state.key = k;
      const sd = p.seed + frame * 7919;
      state.out = p.force === 'track'
        ? trackCompose(src, sd, p.intensity, p.mosaic === '1', p.text === '1')
        : p.force === 'memory'
          ? memoryCompose(src, sd, p.intensity, p.mosaic === '1', p.text === '1')
          : strataCompose(src, sd, p.intensity, p.mosaic === '1', p.text === '1');
    }
    ctx.drawImage(state.out, 0, 0);
  },
};


// ---------- Broken Video · 损坏影片 ----------
// 透过水晶 / 水面拍到的影像，又被信号干扰（参考：水花与杯子的那段动态）：
// · 光点是短短的光条（拉长的散景），一头偏蓝一头偏橙，朝同一个消失点汇聚、飞过；下半部的光条是横的（水面反光）
// · 中段一大片横向拖影 + 细扫描线，位置会游移
// · 上方一块柔和的长方形彩虹漏光 + 几条细 RGB 横线
// · 前后两个时刻叠在一起的残影；右侧一条竖切片上下错开；中间乳白光雾，四周偏暗、偏灰绿
function buildPrism(src) {
  const { w, h, data, gray } = src;
  const r = seeded(Math.floor(src.id * 1e6) + 11);
  const S = Math.max(w, h) / 1080;
  const base = mkCanvas(w, h), bc = base.getContext('2d'), bi = bc.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4, L = gray[i];
    const R = data[o] / 255, G = data[o + 1] / 255, B = data[o + 2] / 255;
    const mr = L + (R - L) * 0.4, mg = L + (G - L) * 0.4, mb = L + (B - L) * 0.4;
    const lift = (v) => 0.1 + 0.62 * Math.pow(clamp(v), 1.15);
    bi.data[o] = lift(mr * 0.92) * 255; bi.data[o + 1] = lift(mg * 1.0) * 255; bi.data[o + 2] = lift(mb * 0.96) * 255; bi.data[o + 3] = 255;
  }
  bc.putImageData(bi, 0, 0);
  const comp = mkCanvas(w, h), cc = comp.getContext('2d');
  cc.drawImage(base, 0, 0);
  cc.globalCompositeOperation = 'screen';
  cc.globalAlpha = 0.25; cc.drawImage(blurred(base, 10), 0, 0, w, h);
  cc.globalAlpha = 0.2; cc.drawImage(blurred(base, 30), 0, 0, w, h);
  // 中间的乳白光雾
  cc.globalAlpha = 1;
  const hz = cc.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w, h) * 0.6);
  hz.addColorStop(0, 'rgba(235,238,232,0.35)'); hz.addColorStop(1, 'rgba(235,238,232,0)');
  cc.fillStyle = hz; cc.fillRect(0, 0, w, h);
  cc.globalCompositeOperation = 'multiply';
  const vg = cc.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.3, w * 0.5, h * 0.45, Math.max(w, h) * 0.75);
  vg.addColorStop(0, '#fff'); vg.addColorStop(1, '#6f7a74');
  cc.fillStyle = vg; cc.fillRect(0, 0, w, h);
  cc.globalCompositeOperation = 'source-over';
  // 横向拖影：压扁再拉回 → 只在水平方向模糊
  const sq = mkCanvas(Math.max(8, Math.round(w / 40)), h);
  sq.getContext('2d').drawImage(comp, 0, 0, sq.width, h);
  const smear = mkCanvas(w, h), sc = smear.getContext('2d');
  sc.imageSmoothingQuality = 'high'; sc.drawImage(sq, 0, 0, w, h);
  sc.globalAlpha = 0.35; sc.drawImage(comp, 0, 0); sc.globalAlpha = 1;
  // 光点：落在轮廓上；上半部朝消失点，下半部是水面的横向反光
  const vx = w * (0.5 + r() * 0.2), vy = h * (0.08 + r() * 0.12), horizon = h * (0.58 + r() * 0.1);
  const sparks = [];
  for (let tries = 0; sparks.length < 460 && tries < 40000; tries++) {
    const x = 1 + Math.floor(r() * (w - 2)), y = 1 + Math.floor(r() * (h - 2)), i = y * w + x;
    const e = Math.abs(gray[i + 1] - gray[i - 1]) + Math.abs(gray[i + w] - gray[i - w]);
    if (e < 0.1 && r() > 0.01) continue;
    sparks.push({ x, y, s: (0.8 + r() * r() * 3) * S, ph: r() * 6.283, sp: 0.8 + r() * 2.4, fly: r() < 0.4, v: 0.05 + r() * 0.12, water: y > horizon });
  }
  // 彩虹漏光：一块柔和的长方形
  const rb = mkCanvas(160, 60), rg = rb.getContext('2d');
  const sp = rg.createLinearGradient(0, 0, 160, 0);
  ['#ff5a6e', '#ffc04d', '#f2ff5a', '#5affa8', '#5ad2ff', '#9a6bff'].forEach((c, k, a) => sp.addColorStop(k / (a.length - 1), c));
  rg.fillStyle = sp;
  for (let k = 0; k < 9; k++) { // 几条长短不一、错开的横条叠成一团
    rg.globalAlpha = 0.35 + r() * 0.5;
    rg.fillRect(10 + r() * 40, 8 + r() * 40, 60 + r() * 80, 3 + r() * 8);
  }
  return { comp, smear, sparks, S, vx, vy, horizon, rainbow: blurred(blurred(rb, 2), 3) };
}

function drawDash(ctx, x, y, ux, uy, len, wd, a) {
  // 拉长的散景：一头偏蓝一头偏橙，中间白
  const px = -uy, py = ux;
  const seg = (dx, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x - ux * len / 2 + px * dx, y - uy * len / 2 + py * dx); ctx.lineTo(x + ux * len / 2 + px * dx, y + uy * len / 2 + py * dx); ctx.stroke(); };
  seg(0, `rgba(235,242,255,${0.18 * a})`, wd * 3.2);           // 外圈柔光
  seg(-wd * 0.6, `rgba(110,160,255,${0.6 * a})`, wd * 1.1);    // 色散：一边蓝
  seg(wd * 0.6, `rgba(255,170,90,${0.6 * a})`, wd * 1.1);      // 一边橙
  seg(0, `rgba(255,255,250,${0.95 * a})`, wd);
}

const broken = {
  id: 'broken',
  name: 'Broken Video',
  zh: '损坏影片',
  animated: true,
  params: [
    { key: 'sparkle', label: '闪光', min: 0, max: 1, step: 0.05, def: 0.65 },
    { key: 'zoom', label: '飞驰', min: 0, max: 1, step: 0.05, def: 0.55 },
    { key: 'tear', label: '拖影', min: 0, max: 1, step: 0.05, def: 0.6 },
    { key: 'echo', label: '残影', options: [['1', '有'], ['0', '无']], def: '1' },
    { key: 'rainbow', label: '彩虹', options: [['1', '有'], ['0', '无']], def: '1' },
  ],
  render({ ctx, src, t, p, state }) {
    const { w, h } = src;
    if (state.key !== src.id) { state.key = src.id; state.B = buildPrism(src); }
    const B = state.B, S = B.S;
    ctx.drawImage(B.comp, 0, 0);
    // 残影：前后两个时刻叠在一起
    if (p.echo === '1') {
      ctx.save();
      ctx.globalAlpha = 0.28 + 0.1 * Math.sin(t * 0.9);
      ctx.drawImage(B.comp, w * 0.01 * Math.sin(t * 0.5), -h * (0.12 + 0.04 * Math.sin(t * 0.6)));
      ctx.restore();
    }
    // 横向拖影带：中段一大片，位置游移，边缘渐隐，上面有细扫描线
    if (p.tear > 0) {
      const cy = h * (0.5 + 0.12 * Math.sin(t * 0.45) + 0.05 * Math.sin(t * 1.7)), bh = h * (0.12 + 0.22 * p.tear);
      const st = Math.max(2, Math.round(2 * S));
      for (let y = Math.max(0, Math.floor(cy - bh / 2)); y < Math.min(h, cy + bh / 2); y += st) {
        const f = 1 - Math.abs(y - cy) / (bh / 2); // 中间最强
        const dx = Math.sin(y * 0.07 + t * 6) * w * 0.02 * p.tear;
        ctx.globalAlpha = clamp(f * 1.6);
        ctx.drawImage(B.smear, 0, y, w, st, dx, y, w, st);
        ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = clamp(f * 1.2) * 0.35 * p.tear;
        ctx.drawImage(B.smear, 0, y, w, st, dx * 2.5, y, w, st); // 拖影带本身偏亮
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let y = Math.floor(cy - bh * 0.7); y < cy + bh * 0.7; y += Math.max(3, Math.round(3 * S))) ctx.fillRect(0, y, w, Math.max(1, S));
      // 右侧一条竖切片上下错开（每秒换一次）
      const slot = Math.floor(t * 1.2), rr = seeded(slot * 97 + 5);
      const sx = Math.floor(w * (0.72 + rr() * 0.18)), sw = Math.floor(w * (0.04 + rr() * 0.1)), sdy = Math.round((rr() - 0.5) * h * 0.12 * p.tear);
      ctx.globalAlpha = 0.85; ctx.drawImage(B.comp, sx, 0, sw, h, sx, sdy, sw, h); ctx.globalAlpha = 1;
    }
    // 彩虹漏光
    if (p.rainbow === '1') {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.55 + 0.15 * Math.sin(t * 1.3);
      ctx.drawImage(B.rainbow, w * (0.42 + 0.04 * Math.sin(t * 0.4)), h * (0.08 + 0.02 * Math.sin(t * 0.7)), w * 0.5, h * 0.16);
      ctx.globalAlpha = 0.5;
      for (let k = 0; k < 4; k++) {
        const y = Math.floor(h * (0.08 + k * 0.055 + 0.01 * Math.sin(t + k))), x0 = w * (0.2 + 0.1 * k);
        [['255,80,110', -1], ['80,255,160', 0], ['90,150,255', 1]].forEach(([c, o]) => { ctx.fillStyle = `rgba(${c},0.6)`; ctx.fillRect(x0, y + o * Math.max(1, S), w * 0.35, Math.max(1, S)); });
      }
      // 竖着的一小段彩色条码
      const bx = w * 0.7, by = h * 0.86;
      for (let k = 0; k < 10; k++) { ctx.fillStyle = `hsla(${k * 36},90%,70%,0.55)`; ctx.fillRect(bx, by + k * 3 * S, w * 0.03, 1.5 * S); }
      ctx.restore();
    }
    // 光点：短光条，朝消失点飞，水面上是横向的
    if (p.sparkle > 0) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
      const nS = Math.floor(B.sparks.length * p.sparkle);
      for (let i = 0; i < nS; i++) {
        const sp = B.sparks[i];
        let x = sp.x, y = sp.y, ux, uy;
        if (sp.water) {
          ux = 1; uy = 0;
          if (sp.fly) x = ((sp.x + t * w * sp.v * 0.3) % w);
        } else {
          const dx = x - B.vx, dy = y - B.vy, d0 = Math.hypot(dx, dy) || 1;
          ux = dx / d0; uy = dy / d0;
          if (sp.fly) { const f = (t * sp.v + sp.ph / 6.283) % 1, dd = d0 * (0.4 + f * 1.4); x = B.vx + ux * dd; y = B.vy + uy * dd; }
        }
        if (x < 0 || y < 0 || x > w || y > h) continue;
        const tw = 0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(t * sp.sp + sp.ph)), 2);
        const a = sp.fly ? 0.8 : tw;
        const len = sp.s * (sp.water ? 3 + 3 * p.zoom : 2.5 + 6 * p.zoom * (sp.fly ? 1.5 : 1));
        // 柔光
        const gl = ctx.createRadialGradient(x, y, 0, x, y, len * 0.9);
        gl.addColorStop(0, `rgba(235,242,255,${0.25 * a})`); gl.addColorStop(1, 'rgba(235,242,255,0)');
        ctx.fillStyle = gl; ctx.fillRect(x - len, y - len, len * 2, len * 2);
        drawDash(ctx, x, y, ux, uy, len, Math.max(1.6, sp.s * 1.8), a);
      }
      ctx.restore();
    }
    drawGrain(ctx, w, h, 0.12, t);
  },
};

export const EFFECTS = [trace, glitch, broken, dither, phosphor, flashlight, edge];
export const defaultsOf = (fx) => Object.fromEntries(fx.params.map((q) => [q.key, q.def]));
