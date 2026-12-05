import { useEffect, useRef } from 'react';
import { EFFECTS, defaultsOf, makeSource } from './effects';

// 首页的粒子树（3D）：几千个粒子组成一棵冬天的枯树；树根发出蓝色微光，
// 几粒蓝光沿着枝干往上流，流到枝尖熄灭。鼠标 / 手指靠近时粒子轻轻散开。
// 页面往下滑时：每滑一屏，树绕树干转一格（一圈 7 格 = 7 个滤镜）。
// 停在某一格时，把这棵树此刻的样子拍成一张“照片”（深色枝干衬着天空），
// 用真正的滤镜引擎渲染，淡入覆盖在粒子树上——看到的就是这个滤镜作用在这棵树上的样子。

const BLUE = [127, 176, 255];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function buildTree(seed) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const segs = []; // 3D 线段 {x1,y1,z1,x2,y2,z2,w,parent,kids}
  const UP = -Math.PI / 2;
  // a：在“竖直平面”里的角度（UP = 正上方）；az：这个平面绕树干的方位角
  const grow = (x, y, z, len, a, az, w, depth, parent) => {
    if (depth === 0 || w < 0.0006) return;
    let cx = x, cy = y, cz = z, prev = parent;
    const n = 4;
    for (let i = 0; i < n; i++) {
      a += (rnd() - 0.5) * 0.28 + (UP - a) * 0.05;
      const step = len / n, hor = Math.cos(a) * step;
      const nx = cx + hor * Math.cos(az), nz = cz + hor * Math.sin(az), ny = cy + Math.sin(a) * step;
      const id = segs.length;
      segs.push({ x1: cx, y1: cy, z1: cz, x2: nx, y2: ny, z2: nz, w: w * (1 - i * 0.06), parent: prev, kids: [] });
      if (prev >= 0) segs[prev].kids.push(id);
      prev = id; cx = nx; cy = ny; cz = nz;
    }
    const kids = depth > 6 ? 2 : 2 + (rnd() < 0.45 ? 1 : 0);
    for (let i = 0; i < kids; i++) {
      const spread = (i - (kids - 1) / 2) * (0.55 + rnd() * 0.3) + (rnd() - 0.5) * 0.3;
      grow(cx, cy, cz, len * (0.68 + rnd() * 0.12), a + spread, az + (rnd() - 0.5) * 2.0, w * 0.66, depth - 1, prev);
    }
  };
  // 坐标：x、z 以树高为单位（树干在 x=0.5, z=0），y：1 = 地面
  grow(0.5, 1.0, 0, 0.24, UP + (rnd() - 0.5) * 0.08, rnd() * Math.PI * 2, 0.022, 10, -1);
  // 树根：往四周浅浅地扎几条
  const roots = [];
  for (let i = 0; i < 9; i++) {
    const az = (i / 9) * Math.PI * 2 + rnd() * 0.5;
    let r = 0.004, y = 1.0;
    const pts = [[0.5 + Math.cos(az) * r, y, Math.sin(az) * r]];
    for (let j = 0; j < 6; j++) { r += 0.012 + rnd() * 0.008; y += 0.003 + rnd() * 0.004; pts.push([0.5 + Math.cos(az) * r, y, Math.sin(az) * r]); }
    roots.push(pts);
  }
  return { segs, roots, rnd };
}

function makeParticles({ segs, roots, rnd }) {
  const ps = [];
  const add = (x, y, z, a, r, root) => {
    // 消散方向：大致从树心往外，带一点随机
    const vx = x - 0.5 + (rnd() - 0.5) * 0.6, vy = (y - 0.6) * 0.6 + (rnd() - 0.6) * 0.8, vz = z + (rnd() - 0.5) * 0.6;
    const vl = Math.hypot(vx, vy, vz) || 1;
    const sp = 0.3 + rnd() * 0.9;
    ps.push({ x, y, z, a, r, root, ph: rnd() * Math.PI * 2, vx: (vx / vl) * sp, vy: (vy / vl) * sp, vz: (vz / vl) * sp, dx: 0, dy: 0 });
  };
  for (const sg of segs) {
    const len = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1, sg.z2 - sg.z1);
    const n = Math.max(2, Math.round(len * 2600 * (0.35 + sg.w * 40)));
    for (let i = 0; i < n; i++) {
      const t = rnd(), spread = sg.w * (rnd() < 0.85 ? 1 : 2.4);
      add(
        sg.x1 + (sg.x2 - sg.x1) * t + (rnd() - 0.5) * spread,
        sg.y1 + (sg.y2 - sg.y1) * t + (rnd() - 0.5) * spread * 0.5,
        sg.z1 + (sg.z2 - sg.z1) * t + (rnd() - 0.5) * spread,
        0.25 + 0.6 * Math.min(1, sg.w * 60) * rnd() + 0.1,
        rnd() < 0.08 ? 1.6 : 1,
        0,
      );
    }
  }
  for (const pts of roots) {
    for (let j = 0; j < pts.length - 1; j++) {
      for (let i = 0; i < 22; i++) {
        const t = rnd(), a = pts[j], b = pts[j + 1];
        add(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 0.5 + rnd() * 0.5, 1, 1 - j / pts.length);
      }
    }
  }
  return ps;
}

export default function ParticleTree({ className = '', onStop }) {
  const ref = useRef(null);
  const fxRef = useRef(null);
  const onStopRef = useRef(onStop);
  useEffect(() => { onStopRef.current = onStop; }, [onStop]);

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv.getContext('2d');
    const tree = buildTree(20261203);
    const ps = makeParticles(tree);
    const { segs } = tree;
    const trunk = segs.findIndex((s) => s.parent === -1);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pointer = { x: -9999, y: -9999 };
    let W = 0, H = 0, dpr = 1, raf = 0, scale = 1, cxS = 0, cyS = 0, boxX = 0, boxW = 0;
    let prog = 0, progTarget = 0;

    // 外框：高度用 y，宽度用离树干的最大水平距离（旋转后也不会出框）
    let minY = 1, maxY = 0, maxR = 0;
    for (const p of ps) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); maxR = Math.max(maxR, Math.hypot(p.x - 0.5, p.z)); }
    const CY = (minY + maxY) / 2; // 树的垂直中心

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      const narrow = W < 640;
      // 地平线（树根，y = 1）固定在画面高度 84% 处，树往上长
      const ground = H * 0.84, top = H * (narrow ? 0.1 : 0.07);
      scale = Math.min((ground - top) / (1 - minY), (W * 0.94) / (maxR * 2));
      cxS = W / 2;
      cyS = ground - (1 - CY) * scale;
      boxW = W; boxX = 0; // 滤镜画面铺满整屏，整棵树都在里面
      if (fxRef.current) Object.assign(fxRef.current.style, { left: `${boxX}px`, width: `${boxW}px` });
    };
    resize();

    const N = EFFECTS.length, STEP = (Math.PI * 2) / N;
    // prog：以“屏”为单位的滑动位置。0 = 首页，1..N = 第 i 个滤镜（最后一格就是页面底部）
    const readScroll = () => { progTarget = clamp(window.scrollY / window.innerHeight, 0, N); };
    readScroll();
    prog = progTarget;

    // 3D → 屏幕。滑动分两段：
    // 0 → 1：树一边转一边靠近镜头，镜头推到树冠前停住；
    // 1 → N：镜头固定在树冠，每滑一屏树冠转一格（一格 = 一个滤镜）。
    const D0 = 2.4, CLOSE = 1.05;
    let crownY = 0, crownN = 0;
    for (const q of ps) if (q.y < minY + (1 - minY) * 0.45) { crownY += q.y; crownN++; }
    crownY = crownN ? crownY / crownN : CY - 0.15;
    const crownLow = minY + (1 - minY) * 0.5;
    const fogAt = (k) => clamp((k - 1.15) / 1.3, 0.06, 1); // k 越大越近
    const camAt = (pr) => {
      const e = smooth(0, 1, clamp(pr, 0, 1));
      return {
        theta: e * 0.9 + clamp(pr - 1, 0, N - 1) * STEP,
        camD: D0 + (CLOSE - 0.05 - D0) * e, // 镜头快要贴到倒过来的树冠上
        focusY: CY + (crownY - CY) * e,
        focusS: cyS + (H * 0.5 - cyS) * e,
        // 推近时镜头升高、低头看：俯视 0° → 30°，之后保持；途中画面带一点倾斜，到树冠回正
        // 树倒下来：树冠朝左下、朝镜头扑过来，树干朝右后方远去
        pitch: e * Math.PI * 0.56, // 约 100°：过了正对镜头，再往下一点
        swing: e * 0.5,           // 约 29°：树冠偏向左边，树根偏向右边
        // 镜头升到树冠高度：树往画面下方沉，树干慢慢滑出画面（窄屏更高，要放得更大才出得去）
        // 放大提前发生：前半段就推近，树根、地平线被甩出画面
        zoom: 1 + smooth(0, 0.6, clamp(pr, 0, 1)) * (W < 640 ? 0.75 : 0.45),
        e,
        roll: Math.sin(Math.PI * e) * 0.22 * (pr < 1 ? 1 : 0),
      };
    };
    let cosT = 1, sinT = 0, camD = D0, focusY = CY, focusS = 0, disp = 0, cosP = 1, sinP = 0, cosS = 1, sinS = 0, cosR = 1, sinR = 0, zoom = 1, ce = 0;
    const setCamera = (t) => {
      const c = camAt(prog);
      // 首页时轻轻摆动；推近之后角度严格对应格子（和拍下的“照片”对齐）
      const idle = reduce ? 0 : Math.sin(t * 0.12) * 0.35 * (1 - smooth(0, 0.6, prog));
      cosT = Math.cos(c.theta + idle); sinT = Math.sin(c.theta + idle);
      camD = c.camD; focusY = c.focusY; focusS = c.focusS; disp = 0;
      cosP = Math.cos(c.pitch); sinP = Math.sin(c.pitch); cosS = Math.cos(c.swing); sinS = Math.sin(c.swing); cosR = Math.cos(c.roll); sinR = Math.sin(c.roll); zoom = c.zoom; ce = c.e;
    };
    const project = (x, y, z, vx = 0, vy = 0, vz = 0) => {
      const dx = x - 0.5;
      let xr = dx * cosT - z * sinT, zr = dx * sinT + z * cosT, yr = y - focusY;
      xr += vx * disp; yr += vy * disp; zr += vz * disp;
      // 俯视：绕经过焦点的水平轴转（高处离镜头更近，近处的东西落到画面下方）
      const yp = yr * cosP + zr * sinP, zp0 = zr * cosP - yr * sinP;
      // 再绕竖直轴偏一点：靠近镜头的树冠往左，远处的树根往右
      const xs = xr * cosS - zp0 * sinS, zp = zp0 * cosS + xr * sinS;
      const depth = camD - zp;
      if (depth < 0.06) return null;
      const k = D0 / depth, sx = xs * scale * zoom * k, sy = yp * scale * zoom * k;
      return [cxS + sx * cosR - sy * sinR, focusS + sx * sinR + sy * cosR, k];
    };

    // —— 把树在第 i 格的样子拍成“照片”：天空 + 深色枝干 ——
    const snapshot = (i) => {
      const cam = camAt(i), c = Math.cos(cam.theta), sn = Math.sin(cam.theta), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), cS = Math.cos(cam.swing), sS = Math.sin(cam.swing);
      const k0 = Math.min(1, 900 / Math.max(boxW, H));
      const w = Math.round(boxW * k0), h = Math.round(H * k0);
      const cvs = document.createElement('canvas'); cvs.width = w; cvs.height = h;
      const g = cvs.getContext('2d');
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#b9c6d3'); sky.addColorStop(1, '#e3e8ec');
      g.fillStyle = sky; g.fillRect(0, 0, w, h);
      const pj = (x, y, z) => {
        const dx = x - 0.5, xr = dx * c - z * sn, zr0 = dx * sn + z * c, yr = y - cam.focusY;
        const yp = yr * cp + zr0 * sp, zr1 = zr0 * cp - yr * sp, xs = xr * cS - zr1 * sS, zr = zr1 * cS + xr * sS, dep = cam.camD - zr;
        if (dep < 0.06) return null;
        const kk = D0 / dep;
        return [(cxS - boxX + xs * scale * cam.zoom * kk) * k0, (cam.focusS + yp * scale * cam.zoom * kk) * k0, kk];
      };
      g.lineCap = 'round'; g.strokeStyle = '#1e1c1b';
      for (const sg of segs) {
        const a = pj(sg.x1, sg.y1, sg.z1), b = pj(sg.x2, sg.y2, sg.z2);
        if (!a || !b) continue;
        const ga = (1 - cam.e + cam.e * fogAt(a[2])) * (1 - 0.85 * smooth(0.15, 0.75, cam.e) * smooth(crownLow, 1, Math.min(sg.y1, sg.y2))); // 树干藏在树冠后面
        if (ga < 0.03) continue;
        g.globalAlpha = ga;
        g.lineWidth = Math.max(0.6, sg.w * scale * k0 * a[2] * 1.1);
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(30,28,27,0.55)';
      for (let j = 0; j < ps.length; j += 3) { if (cam.e > 0.5 && ps[j].root > 0) continue; const q = pj(ps[j].x, ps[j].y, ps[j].z); if (q && (cam.e < 0.5 || fogAt(q[2]) > ((j * 0.618) % 1))) g.fillRect(q[0], q[1], 1.2 * Math.min(2, q[2] / 2), 1.2 * Math.min(2, q[2] / 2)); }
      return cvs;
    };
    const fxCv = fxRef.current, fxCtx = fxCv.getContext('2d');
    const cache = new Map();
    let fxStop = 0, fxA = 0, lastStop = -1, fxT0 = 0;
    const updateFx = (t) => {
      const s = Math.round(prog), settled = Math.abs(prog - s) < 0.03 && Math.abs(progTarget - s) < 0.03;
      const want = s >= 1 && s <= N && settled ? s : 0;
      if (settled && s >= 1 && s <= N && s !== lastStop && !(window.__fxLockUntil > performance.now())) { lastStop = s; onStopRef.current?.(EFFECTS[s - 1].id); }
      if (want && want !== fxStop) {
        if (fxA > 0.02) { fxA += (0 - fxA) * 0.25; } // 先淡出上一格
        else {
          fxStop = want; fxT0 = t;
          if (!cache.has(want)) {
            const fx = EFFECTS[want - 1];
            const src = makeSource(snapshot(want), 900);
            src.noML = true; // 首页不加载识别模型
            cache.set(want, { fx, src, p: defaultsOf(fx), state: {} });
          }
          const e = cache.get(want);
          if (fxCv.width !== e.src.w || fxCv.height !== e.src.h) { fxCv.width = e.src.w; fxCv.height = e.src.h; }
        }
      }
      const target = want && want === fxStop ? 1 : 0;
      fxA += (target - fxA) * (target ? 0.08 : 0.2);
      if (fxStop && fxA > 0.01) {
        const e = cache.get(fxStop);
        fxCtx.save();
        e.fx.render({ ctx: fxCtx, src: e.src, t: t - fxT0, p: e.p, state: e.state });
        fxCtx.restore();
      }
      fxCv.style.opacity = String(fxA * alive0());
    };
    const alive0 = () => 1 - smooth(N + 0.05, N + 0.75, prog);

    const sparks = [];
    const spawn = () => sparks.push({ seg: trunk, u: 0, speed: 0.6 + Math.random() * 0.8, trail: [] });

    const onMove = (e) => {
      const r = cv.getBoundingClientRect();
      pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top;
    };
    const onLeave = () => { pointer.x = -9999; pointer.y = -9999; };

    let last = performance.now();
    const frame = (now) => {
      const t = now / 1000, dt = Math.min(0.05, (now - last) / 1000); last = now;
      prog += (progTarget - prog) * (reduce ? 1 : 0.1); // 惯性
      setCamera(t);
      const alive = 1 - smooth(N + 0.05, N + 0.75, prog); // 到加工区时淡出
      updateFx(t);
      const treeA = 1 - 0.97 * fxA;                     // 滤镜画面出现时，粒子树退到后面
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (alive <= 0.01) { if (!reduce) raf = requestAnimationFrame(frame); return; }

      // 树根的蓝色微光（呼吸）
      const root = project(0.5, 1.0, 0);
      const breath = 0.75 + 0.25 * Math.sin(t * 0.8);
      const glowA = alive * treeA * (1 - smooth(0.05, 0.4, ce));
      if (root && glowA > 0.01) {
        const [rx, ry, rk] = root;
        const R = scale * 0.32 * Math.min(3, rk);
        const gl = ctx.createRadialGradient(rx, ry, 0, rx, ry, R);
        gl.addColorStop(0, `rgba(${BLUE},${0.32 * breath * glowA})`);
        gl.addColorStop(0.35, `rgba(${BLUE},${0.1 * breath * glowA})`);
        gl.addColorStop(1, 'rgba(127,176,255,0)');
        ctx.fillStyle = gl;
        ctx.fillRect(rx - R, ry - R, R * 2, R * 2);
        const hw = scale * 0.6;
        const hl = ctx.createLinearGradient(rx - hw, 0, rx + hw, 0);
        hl.addColorStop(0, 'rgba(245,239,230,0)');
        hl.addColorStop(0.5, `rgba(${BLUE},${0.45 * breath * glowA})`);
        hl.addColorStop(1, 'rgba(245,239,230,0)');
        ctx.fillStyle = hl;
        ctx.fillRect(rx - hw, ry, hw * 2, 1);
      }

      // 粒子
      for (const p of ps) {
        const h = 1 - p.y;
        const sway = reduce ? 0 : Math.sin(t * 0.5 + p.y * 2.2) * h * h * 0.012 + Math.sin(t * 1.3 + p.ph) * 0.0009;
        const pr = project(p.x + sway, p.y + (reduce ? 0 : Math.cos(t * 0.9 + p.ph) * 0.0007), p.z, p.vx, p.vy, p.vz);
        if (!pr) continue;
        let sx = pr[0], sy = pr[1];
        const k = pr[2];
        if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
        const ddx = sx - pointer.x, ddy = sy - pointer.y, dd = ddx * ddx + ddy * ddy;
        const near = dd < 9000 ? 1 - dd / 9000 : 0;
        p.dx += ((near ? (ddx / Math.sqrt(dd + 1)) * near * 18 : 0) - p.dx) * 0.08;
        p.dy += ((near ? (ddy / Math.sqrt(dd + 1)) * near * 18 : 0) - p.dy) * 0.08;
        sx += p.dx; sy += p.dy;
        const tw = reduce ? 1 : 0.75 + 0.25 * Math.sin(t * 1.7 + p.ph * 3);
        // 消散时粒子带上一点蓝色，像光尘
        const glow = Math.max(p.root * (1 - ce), Math.min(1, Math.hypot(p.dx, p.dy) / 10)); // 树根的蓝色只在站立时有
        const cr = Math.round(232 + (BLUE[0] - 232) * glow), cg = Math.round(228 + (BLUE[1] - 228) * glow), cb = Math.round(220 + (BLUE[2] - 220) * glow);
        const size = p.r * clamp(Math.pow(k, 1 + 0.5 * ce), 0.5, 4.2);
        // 远处的粒子更淡，有景深；树倒下后加一层夜雾：远处的树干、树根沉进暗处，近处的树冠最亮
        const depthFade = clamp(k / 1.2, 0.35, 1) * (1 - ce + ce * fogAt(k));
        const outB = (p.root > 0 ? 1 - smooth(0.2, 0.6, ce) : 1) * (1 - 0.85 * smooth(0.15, 0.75, ce) * smooth(crownLow, 1, p.y)); // 树倒下后，树干往右后方远去、树根消失
        if (outB < 0.02) continue;
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${p.a * tw * alive * depthFade * treeA * outB})`;
        ctx.fillRect(sx, sy, size, size);
      }

      // 蓝光沿枝干上行，到枝尖熄灭（开始消散后不再产生新的）
      if (!reduce) {
        if (sparks.length < 14 && Math.random() < dt * 2.2) spawn();
        ctx.globalCompositeOperation = 'lighter';
        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i];
          const sg = segs[sp.seg];
          const len = Math.hypot(sg.x2 - sg.x1, sg.y2 - sg.y1, sg.z2 - sg.z1) || 0.001;
          sp.u += (sp.speed * dt * 0.06) / len;
          while (sp.u >= 1) {
            const kids = segs[sp.seg].kids;
            if (!kids.length) { sp.dead = true; break; }
            sp.u -= 1; sp.seg = kids[Math.floor(Math.random() * kids.length)];
          }
          const cur = segs[sp.seg], u = Math.min(1, sp.u);
          const px = cur.x1 + (cur.x2 - cur.x1) * u, py = cur.y1 + (cur.y2 - cur.y1) * u, pz = cur.z1 + (cur.z2 - cur.z1) * u;
          const hh = 1 - py;
          const pr = project(px + Math.sin(t * 0.5 + py * 2.2) * hh * hh * 0.012, py, pz);
          const fade = (sp.dead ? 0 : Math.min(1, cur.w * 90 + 0.15)) * alive * treeA * (1 - ce * smooth(crownLow, 1, py));
          if (pr) {
            const sx = pr[0], sy = pr[1];
            sp.trail.push([sx, sy]);
            if (sp.trail.length > 16) sp.trail.shift();
            sp.trail.forEach(([x, y], j) => {
              ctx.fillStyle = `rgba(${BLUE},${(j / sp.trail.length) * 0.5 * fade})`;
              ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5);
            });
            const g2 = ctx.createRadialGradient(sx, sy, 0, sx, sy, 7);
            g2.addColorStop(0, `rgba(190,215,255,${0.9 * fade})`);
            g2.addColorStop(1, 'rgba(127,176,255,0)');
            ctx.fillStyle = g2;
            ctx.fillRect(sx - 7, sy - 7, 14, 14);
          }
          if (sp.dead || fade < 0.12) sparks.splice(i, 1);
        }
        ctx.globalCompositeOperation = 'source-over';
      }
      if (!reduce) raf = requestAnimationFrame(frame);
    };

    const onScroll = () => { readScroll(); if (reduce) frame(performance.now()); };
    const onResize = () => { resize(); cache.clear(); fxStop = 0; fxA = 0; if (reduce) frame(performance.now()); };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div className={`relative w-full h-full ${className}`}>
      <canvas ref={ref} aria-hidden="true" className="block w-full h-full" />
      {/* 滤镜作用在这棵树上的样子：边缘羽化，融进夜色 */}
      <canvas
        ref={fxRef}
        aria-hidden="true"
        className="absolute top-0 h-full pointer-events-none"
        style={{ opacity: 0, WebkitMaskImage: 'radial-gradient(ellipse 72% 72% at 50% 50%, #000 62%, transparent 100%)', maskImage: 'radial-gradient(ellipse 72% 72% at 50% 50%, #000 62%, transparent 100%)' }}
      />
    </div>
  );
}
