// 深度图：Depth Anything V2（小模型），在浏览器里估出每个像素离镜头多远。照片不上传。
// 模型和运行库都放在 public/ 里，第一次用到闪光灯时才加载。
let pipeP = null;

function getPipe() {
  if (!pipeP) {
    pipeP = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      const base = import.meta.env.BASE_URL || '/';
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = `${base}models/`;
      env.backends.onnx.wasm.wasmPaths = new URL(`${base}ort/`, location.href).href; // 完整网址：避免开发服务器把它当成源码模块
      let hasGPU = false;
      try { hasGPU = !!(navigator.gpu && (await navigator.gpu.requestAdapter())); } catch { hasGPU = false; }
      try {
        return await pipeline('depth-estimation', 'depth-anything-v2-small', { dtype: 'q8', device: hasGPU ? 'webgpu' : 'wasm' });
      } catch {
        return await pipeline('depth-estimation', 'depth-anything-v2-small', { dtype: 'q8', device: 'wasm' });
      }
    })().catch((e) => { console.warn('[depth] 加载失败', e); return null; });
  }
  return pipeP;
}

// 返回和照片同尺寸的 Float32Array：0 = 最远，1 = 最近（相对视差）。失败时 null。结果缓存在 src 上。
export function requestDepth(src) {
  if (src.depthP) return src.depthP;
  src.depthP = (async () => {
    const pipe = await getPipe();
    if (!pipe) return null;
    const { RawImage } = await import('@huggingface/transformers');
    const { w, h, data } = src;
    const img = new RawImage(new Uint8ClampedArray(data), w, h, 4);
    const res = await pipe(img);
    const t = res.predicted_depth; // [H, W] 视差，数值越大越近
    const [dh, dw] = t.dims.slice(-2), d = t.data;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < d.length; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
    const span = hi - lo || 1, out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(dh - 1, Math.max(0, ((y + 0.5) / h) * dh - 0.5)), y0 = fy | 0, y1 = Math.min(dh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        const fx = Math.min(dw - 1, Math.max(0, ((x + 0.5) / w) * dw - 0.5)), x0 = fx | 0, x1 = Math.min(dw - 1, x0 + 1), tx = fx - x0;
        const v = (d[y0 * dw + x0] * (1 - tx) + d[y0 * dw + x1] * tx) * (1 - ty) + (d[y1 * dw + x0] * (1 - tx) + d[y1 * dw + x1] * tx) * ty;
        out[y * w + x] = (v - lo) / span;
      }
    }
    return out;
  })().catch((e) => { console.warn('[depth]', e); return null; });
  return src.depthP;
}
