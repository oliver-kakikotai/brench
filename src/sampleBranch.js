// 没有照片时，用程序画一棵冬天的枯树当示例
export function sampleBranch(seed = Math.floor(Math.random() * 1e6)) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const w = 900, h = 1125;
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = c.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#c9d3dc');
  sky.addColorStop(1, '#eef0ee');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#2a2420';
  const branch = (x, y, len, ang, width, depth) => {
    if (depth === 0 || width < 0.6) return;
    const segs = 5;
    let cx = x, cy = y, a = ang;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let i = 0; i < segs; i++) {
      a += (rnd() - 0.5) * 0.35;
      cx += Math.cos(a) * (len / segs);
      cy += Math.sin(a) * (len / segs);
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    const n = depth > 6 ? 2 : 2 + (rnd() < 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      branch(cx, cy, len * (0.62 + rnd() * 0.2), a + (rnd() - 0.5) * 1.3, width * 0.66, depth - 1);
    }
  };
  branch(w * 0.5, h + 10, h * 0.3, -Math.PI / 2 + (rnd() - 0.5) * 0.2, 34, 9);
  return c;
}
