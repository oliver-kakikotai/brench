// 人物蒙版：MediaPipe 人像分割（视频会议换背景用的那种），全部在浏览器里跑，照片不上传。
// 运行库和模型都放在 public/ 里，第一次用到闪光灯时才加载。
let segP = null, detP = null;

function getSegmenter() {
  if (!segP) {
    segP = (async () => {
      const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const base = import.meta.env.BASE_URL || '/';
      const fs = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: `${base}models/selfie_segmenter.tflite`, delegate },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
      try { return await ImageSegmenter.createFromOptions(fs, opts('GPU')); }
      catch { return await ImageSegmenter.createFromOptions(fs, opts('CPU')); }
    })().catch((e) => { console.warn('[personMask] 加载失败，闪光灯退回普通做法', e); return null; });
  }
  return segP;
}

// 物体检测：先确认照片里真的有人（人像分割模型在风景照里也会“找”出一个假人）
function getDetector() {
  if (!detP) {
    detP = (async () => {
      const { FilesetResolver, ObjectDetector } = await import('@mediapipe/tasks-vision');
      const base = import.meta.env.BASE_URL || '/';
      const fs = await FilesetResolver.forVisionTasks(`${base}mediapipe/wasm`);
      return ObjectDetector.createFromOptions(fs, {
        baseOptions: { modelAssetPath: `${base}models/efficientdet_lite0.tflite` },
        runningMode: 'IMAGE', scoreThreshold: 0.35, categoryAllowlist: ['person'], maxResults: 5,
      });
    })().catch((e) => { console.warn('[personMask] 检测器加载失败', e); return null; });
  }
  return detP;
}

// 返回和照片同尺寸的 Float32Array（0 = 背景，1 = 人），没有人或失败时返回 null。结果缓存在 src 上。
export function requestPersonMask(src) {
  if (src.personP) return src.personP;
  src.personP = (async () => {
    const [det, seg] = await Promise.all([getDetector(), getSegmenter()]);
    if (!det || !seg) return null;
    const boxes = det.detect(src.canvas).detections.map((d) => d.boundingBox).filter((b) => b && b.width * b.height > src.w * src.h * 0.02);
    if (!boxes.length) return null; // 没有人
    const inBox = (x, y) => boxes.some((b) => { const px = b.width * 0.08, py = b.height * 0.08; return x >= b.originX - px && x <= b.originX + b.width + px && y >= b.originY - py && y <= b.originY + b.height + py; });
    const res = seg.segment(src.canvas);
    const cm = res.confidenceMasks && res.confidenceMasks[0];
    if (!cm) { res.close?.(); return null; }
    const mw = cm.width, mh = cm.height, m = cm.getAsFloat32Array().slice();
    res.close?.();
    // selfie_segmenter 的唯一输出是“人”的置信度
    const { w, h } = src, out = new Float32Array(w * h);
    let area = 0;
    for (let y = 0; y < h; y++) {
      const fy = Math.min(mh - 1, ((y + 0.5) / h) * mh - 0.5), y0 = Math.max(0, fy | 0), y1 = Math.min(mh - 1, y0 + 1), ty = Math.max(0, fy - y0);
      for (let x = 0; x < w; x++) {
        const fx = Math.min(mw - 1, ((x + 0.5) / w) * mw - 0.5), x0 = Math.max(0, fx | 0), x1 = Math.min(mw - 1, x0 + 1), tx = Math.max(0, fx - x0);
        const v = (m[y0 * mw + x0] * (1 - tx) + m[y0 * mw + x1] * tx) * (1 - ty) + (m[y1 * mw + x0] * (1 - tx) + m[y1 * mw + x1] * tx) * ty;
        out[y * w + x] = inBox(x, y) ? v : 0; // 只要检测框里的人
        area += v > 0.5;
      }
    }
    // 人太小（误检）就当没有人
    return area > w * h * 0.04 ? out : null;
  })().catch((e) => { console.warn('[personMask]', e); return null; });
  return src.personP;
}
