import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, ArrowDownToLine, Video, RotateCcw, Square, Shuffle, ArrowRight, X } from 'lucide-react';
import { EFFECTS, defaultsOf, makeSource } from './effects';
import { sampleBranch } from './sampleBranch';
import ParticleTree from './ParticleTree';

const RECORD_SECONDS = 6;

function pickMime() {
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- 第一屏：粒子树 ---------- */
function Hero() {
  return (
    <section className="relative z-10 h-[100dvh] snap-start pointer-events-none">
      <div className="h-full max-w-7xl mx-auto px-6 sm:px-10 pb-6 lg:pb-10 flex flex-col justify-end">
        <h1 className="font-mono text-[10px] tracking-[0.4em] text-[#7fb0ff]/80 fade-up">DEAD BRANCHES · LIVING DATA</h1>
        <p className="mt-3 font-mono text-[10px] tracking-[0.35em] text-paper/40 flex items-center gap-2 animate-pulse">
          <span className="inline-block w-px h-4 bg-paper/30" /> SCROLL · 向下滑动，转动这棵树
        </p>
      </div>
    </section>
  );
}

/* ---------- 滤镜：每一屏对应树的一次旋转 ---------- */
const FX_NOTES = {
  trace: '把树扫描成点云，许多次“观看”被细线连回枝干',
  glitch: '数据侵蚀：地层、记忆、追踪，三种破坏的力',
  broken: '透过水晶看到的影像：飞过的光点、横向拖影、彩虹漏光',
  dither: '抖动的网点被抬进三维，悬在一个线框盒子里',
  phosphor: '在移动中被粉紫色的光记录下来',
  flashlight: '夜里直打闪光灯，最近的枝条被烧成白光',
  edge: '照片完整不动，边缘碎成像素与光尘，枝条长出画框',
};

function FxStop({ fx, i, n, onUse }) {
  return (
    <section className="relative z-10 h-[100dvh] snap-start pointer-events-none">
      <div className="absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-night via-night/80 to-transparent" />
      <div className="relative h-full max-w-7xl mx-auto px-6 sm:px-10 pb-8 lg:pb-12 flex flex-col justify-end">
        <p className="font-mono text-[10px] tracking-[0.4em] text-glow/80">
          {String(i + 1).padStart(2, '0')} <span className="text-paper/30">/ {String(n).padStart(2, '0')}</span>
        </p>
        <h2 className="mt-3 text-2xl sm:text-3xl font-light tracking-wide text-paper/90">
          {fx.name} <span className="text-base sm:text-lg text-paper/45 ml-1">{fx.zh}</span>
        </h2>
        <p className="mt-2 text-xs sm:text-sm text-paper/50 tracking-wide">{FX_NOTES[fx.id]}</p>
        <button
          onClick={() => onUse(fx.id)}
          className="pointer-events-auto mt-5 self-start h-10 px-5 border border-glow/50 bg-night/40 backdrop-blur-sm text-glow-soft text-xs tracking-[0.25em] flex items-center gap-2 hover:bg-glow/[0.15] hover:shadow-[0_0_24px_-6px_rgba(127,176,255,0.8)] transition-all"
        >
          用这个效果 <ArrowRight size={13} strokeWidth={1.5} />
        </button>
      </div>
    </section>
  );
}

/* ---------- 照片输入窗口（加工区里，还没有照片时） ---------- */
function DropZone({ onFile, onSample, error }) {
  const camRef = useRef(null);
  const libRef = useRef(null);
  const [over, setOver] = useState(false);
  const corner = 'absolute w-4 h-4 border-[#7fb0ff]/70';
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files?.[0]); }}
      className={`relative w-full max-w-xl min-h-[60vh] lg:min-h-0 lg:aspect-[4/3] border flex flex-col items-center justify-center text-center px-8 py-12 transition-colors ${over ? 'border-[#7fb0ff]/70 bg-[#7fb0ff]/[0.06]' : 'border-paper/10 bg-paper/[0.015]'}`}
    >
      <span className={`${corner} -top-px -left-px border-t border-l`} />
      <span className={`${corner} -top-px -right-px border-t border-r`} />
      <span className={`${corner} -bottom-px -left-px border-b border-l`} />
      <span className={`${corner} -bottom-px -right-px border-b border-r`} />
      <p className="font-mono text-[10px] tracking-[0.4em] text-[#7fb0ff]/80">INPUT · 01</p>
      <p className="font-display italic text-2xl sm:text-3xl text-paper/85 mt-5 leading-snug">
        Photograph a bare branch.
        <br />
        Let it erode into art.
      </p>
      <p className="mt-4 text-sm text-paper/45">拍下冬天的枯枝，或把照片拖进这个窗口</p>
      <div className="mt-8 flex gap-3">
        <button onClick={() => camRef.current.click()} className="h-12 px-6 bg-paper text-ink text-sm tracking-[0.2em] flex items-center gap-2 hover:bg-[#cfe0ff] transition-colors">
          <Camera size={16} strokeWidth={1.75} /> 拍一张
        </button>
        <button onClick={() => libRef.current.click()} className="h-12 px-6 border border-paper/25 text-sm tracking-[0.2em] flex items-center gap-2 hover:border-[#7fb0ff] hover:text-[#cfe0ff] transition-colors">
          <ImagePlus size={16} strokeWidth={1.75} /> 相册
        </button>
      </div>
      <button onClick={onSample} className="mt-5 text-xs text-paper/40 hover:text-[#cfe0ff] underline underline-offset-4 decoration-paper/15">
        没有树枝？先用示例试试
      </button>
      {error && <p role="alert" className="mt-6 text-sm text-[#ff9aa8]">{error}</p>}
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={libRef} type="file" accept="image/*" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}

/* ---------- 参数控件 ---------- */
const LABEL = 'w-16 shrink-0 text-[11px] tracking-[0.15em] text-paper/45';

function Param({ q, value, onChange }) {
  if (q.dice) {
    return (
      <div className="flex items-center gap-3">
        <span className={LABEL}>{q.label}</span>
        <button
          onClick={() => onChange(1 + Math.floor(Math.random() * q.max))}
          className="group flex-1 h-9 border border-glow/30 text-glow-soft text-xs tracking-[0.2em] flex items-center justify-center gap-2 hover:border-glow/70 hover:bg-glow/[0.08] hover:shadow-[0_0_18px_-4px_rgba(127,176,255,0.6)] transition-all"
        >
          <Shuffle size={13} strokeWidth={1.5} className="text-glow transition-transform group-active:rotate-180" /> 换一种构图
        </button>
        <span className="w-14 text-right font-mono text-[10px] text-glow/60">#{String(value).padStart(5, '0')}</span>
      </div>
    );
  }
  if (q.options) {
    return (
      <div className="flex items-center gap-3">
        <span className={LABEL}>{q.label}</span>
        <div className="flex flex-wrap border border-paper/10 p-[3px] gap-[3px]">
          {q.options.map(([v, l]) => (
            <button
              key={v}
              onClick={() => onChange(v)}
              className={`px-3 h-7 text-xs transition-all ${value === v ? 'bg-glow/[0.14] text-glow-soft shadow-[inset_0_0_0_1px_rgba(127,176,255,0.55),0_0_14px_-4px_rgba(127,176,255,0.6)]' : 'text-paper/50 hover:text-paper/85'}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    );
  }
  const v = (value - q.min) / (q.max - q.min);
  return (
    <label className="flex items-center gap-3">
      <span className={LABEL}>{q.label}</span>
      <input type="range" min={q.min} max={q.max} step={q.step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} className="range-glow flex-1" style={{ '--v': v }} />
      <span className="w-10 text-right font-mono text-[10px] text-paper/40">{q.step >= 1 ? value : value.toFixed(2)}</span>
    </label>
  );
}

/* ---------- 工作室 ---------- */
function Studio({ source, onFile, onSample, onClear, error, fxId, setFxId, sheet, onClose }) {
  const canvasRef = useRef(null);
  const stateRef = useRef({});
  const fx = EFFECTS.find((f) => f.id === fxId);
  const [params, setParams] = useState(() => Object.fromEntries(EFFECTS.map((f) => [f.id, defaultsOf(f)])));
  const p = params[fxId];
  const [recording, setRecording] = useState(0);
  const [toast, setToast] = useState('');

  // 换效果或换照片时，清掉上一个效果的缓存
  useEffect(() => { stateRef.current = {}; }, [fxId, source]);

  // 渲染循环
  useEffect(() => {
    if (!source) return undefined;
    const cv = canvasRef.current;
    if (cv.width !== source.w || cv.height !== source.h) { cv.width = source.w; cv.height = source.h; }
    const ctx = cv.getContext('2d');
    let raf;
    const start = performance.now();
    const frame = () => {
      const t = (performance.now() - start) / 1000;
      ctx.save();
      fx.render({ ctx, src: source, t, p, state: stateRef.current });
      ctx.restore();
      if (fx.animated) raf = requestAnimationFrame(frame);
    };
    frame();
    return () => cancelAnimationFrame(raf);
  }, [fx, p, source]);

  const setParam = (k, v) => setParams((all) => ({ ...all, [fxId]: { ...all[fxId], [k]: v } }));

  const onPointer = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const prev = stateRef.current.pointer;
    stateRef.current.pointer = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, time: performance.now(), down: e.type === 'pointerdown' ? performance.now() : prev?.down };
  };

  const flash = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2600); };

  const savePng = () => {
    canvasRef.current.toBlob((blob) => { download(blob, `sakura-dreams-${fx.id}-${Date.now()}.png`); flash('图片已保存'); }, 'image/png');
  };

  const recordVideo = useCallback(() => {
    const mime = pickMime();
    if (!mime || !canvasRef.current.captureStream) { flash('这个浏览器暂时不支持录制视频'); return; }
    const rec = new MediaRecorder(canvasRef.current.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      download(new Blob(chunks, { type: mime }), `sakura-dreams-${fx.id}-${Date.now()}.${mime.includes('mp4') ? 'mp4' : 'webm'}`);
      setRecording(0);
      flash(`${RECORD_SECONDS} 秒视频已保存`);
    };
    rec.start();
    let left = RECORD_SECONDS;
    setRecording(left);
    const iv = setInterval(() => {
      left -= 1;
      setRecording(left);
      if (left <= 0) { clearInterval(iv); rec.stop(); }
    }, 1000);
  }, [fx]);

  return (
    <section
      id="studio"
      className={sheet
        // 从某一格点「用这个效果」：加工区直接在当前位置浮出来，关掉就回到那棵树
        ? 'fixed inset-0 z-30 h-[100dvh] overflow-y-auto lg:overflow-hidden flex flex-col pt-16 bg-night/95 backdrop-blur-md fade-up'
        : 'relative z-10 min-h-[100dvh] lg:h-[100dvh] snap-start flex flex-col pt-16 bg-night'}
    >
      {sheet && (
        <div className="absolute top-0 inset-x-0 h-16 px-6 sm:px-10 flex items-center justify-between">
          <span className="font-mono text-[10px] tracking-[0.35em] text-glow/70">STUDIO · {fx.name.toUpperCase()}</span>
          <button onClick={onClose} aria-label="关闭，回到粒子树" className="flex items-center gap-2 text-xs tracking-[0.2em] text-paper/60 hover:text-glow-soft transition-colors">
            回到树 <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      )}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row border-t border-paper/10">
        {/* 画布 / 照片输入窗口 */}
        <div className="flex-1 lg:min-h-0 flex items-center justify-center p-4 sm:p-8 relative">
          {!source && <DropZone onFile={onFile} onSample={onSample} error={error} />}
          {source && (
            <div className="absolute top-3 inset-x-4 sm:inset-x-8 flex items-center justify-between z-10">
              <button onClick={onClear} className="flex items-center gap-2 text-xs tracking-[0.15em] text-paper/55 hover:text-glow-soft transition-colors">
                <RotateCcw size={13} strokeWidth={1.75} /> 换一张
              </button>
              <span className="text-[10px] font-mono tracking-[0.2em] text-glow/50">{source.w}×{source.h}</span>
            </div>
          )}
          {source && (
          <canvas
            ref={canvasRef}
            onPointerMove={onPointer}
            onPointerDown={onPointer}
            className={`max-w-full max-h-[62vh] lg:max-h-full object-contain mt-6 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] ${fx.interactive ? 'cursor-crosshair touch-none' : ''}`}
          />
          )}
          {source && fx.interactive && <p className="absolute bottom-1 text-[11px] text-glow-soft/50 tracking-[0.1em]">{fx.hint}</p>}
          {recording > 0 && (
            <div className="absolute top-6 left-1/2 -translate-x-1/2 bg-night/80 border border-[#ff6b7d]/60 text-[#ffb3bd] text-xs px-3 py-1.5 flex items-center gap-2 font-mono tracking-[0.2em] backdrop-blur-sm">
              <Square size={9} fill="currentColor" /> REC {recording}s
            </div>
          )}
          {toast && <div className="absolute bottom-10 bg-night/85 border border-glow/50 text-glow-soft text-xs tracking-[0.2em] px-4 py-2 fade-up backdrop-blur-sm shadow-[0_0_24px_-8px_rgba(127,176,255,0.7)]">{toast}</div>}
        </div>

        {/* 控制面板 */}
        <aside className="lg:w-[360px] shrink-0 border-t lg:border-t-0 lg:border-l border-paper/10 flex flex-col">
          <div className="p-5 pb-3">
            <p className="font-mono text-[10px] tracking-[0.4em] text-glow/70 mb-3">EFFECT · 02</p>
            <div className="grid grid-cols-4 lg:grid-cols-2 gap-1.5">
              {EFFECTS.map((f, i) => (
                <button
                  key={f.id}
                  onClick={() => setFxId(f.id)}
                  className={`relative text-left px-2.5 lg:px-3 py-2 border transition-all ${f.id === fxId ? 'border-glow/50 bg-glow/[0.07] shadow-[0_0_20px_-8px_rgba(127,176,255,0.6)]' : 'border-paper/[0.08] hover:border-paper/25'}`}
                >
                  <span className={`block font-mono text-[9px] ${f.id === fxId ? 'text-glow' : 'text-paper/30'}`}>0{i + 1}</span>
                  <span className={`block text-[12px] lg:text-[13px] leading-tight mt-0.5 ${f.id === fxId ? 'text-glow-soft' : 'text-paper/75'}`}>{f.zh}</span>
                  <span className={`hidden lg:block text-[10px] tracking-wide mt-0.5 truncate ${f.id === fxId ? 'text-glow-soft/55' : 'text-paper/30'}`}>{f.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="px-5 py-3 space-y-2 border-t border-paper/10 lg:flex-1 lg:overflow-y-auto">
            <p className="font-mono text-[10px] tracking-[0.4em] text-glow/70 mb-2">PARAMETERS · 03</p>
            {fx.params.map((q) => <Param key={q.key} q={q} value={p[q.key]} onChange={(v) => setParam(q.key, v)} />)}
            <button onClick={() => setParams((all) => ({ ...all, [fxId]: defaultsOf(fx) }))} className="font-mono text-[10px] tracking-[0.2em] text-paper/35 hover:text-glow-soft pt-2">
              恢复默认
            </button>
          </div>

          <div className="p-5 border-t border-paper/10 flex gap-2 sticky bottom-0 bg-night">
            <button onClick={savePng} disabled={!source} className="disabled:opacity-30 disabled:pointer-events-none flex-1 h-12 border border-glow/60 bg-glow/[0.12] text-glow-soft text-sm tracking-[0.25em] flex items-center justify-center gap-2 shadow-[0_0_24px_-8px_rgba(127,176,255,0.7)] hover:bg-glow/[0.22] hover:shadow-[0_0_30px_-6px_rgba(127,176,255,0.9)] transition-all">
              <ArrowDownToLine size={16} strokeWidth={1.75} /> 存图片
            </button>
            {fx.animated && (
              <button onClick={recordVideo} disabled={!source || recording > 0} className="disabled:opacity-30 flex-1 h-12 border border-paper/15 text-paper/75 text-sm tracking-[0.25em] flex items-center justify-center gap-2 hover:border-glow/50 hover:text-glow-soft transition-all">
                <Video size={16} strokeWidth={1.75} /> {recording > 0 ? '录制中' : `录 ${RECORD_SECONDS} 秒`}
              </button>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

/* ---------- 入口：同一页——粒子树 → 往下滑，树每转一格是一个滤镜 → 加工区 ---------- */
export default function App() {
  const [source, setSource] = useState(null);
  const [fxId, setFxId] = useState(EFFECTS[0].id);
  const [sheet, setSheet] = useState(false);
  const useFx = (id) => { setFxId(id); setSheet(true); };
  // 浮层打开时，背后的页面不滚动；Esc 关闭
  useEffect(() => {
    if (!sheet) return undefined;
    const html = document.documentElement, prev = html.style.overflow;
    html.style.overflow = 'hidden';
    const onKey = (e) => e.key === 'Escape' && setSheet(false);
    window.addEventListener('keydown', onKey);
    return () => { html.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [sheet]);
  const [error, setError] = useState('');

  const loadFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('请选择一张图片（JPG / PNG / HEIC）'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { setSource(makeSource(img)); URL.revokeObjectURL(url); setError(''); };
    img.onerror = () => setError('这张图片读不出来，换一张试试（部分 HEIC 需要先转成 JPG）');
    img.src = url;
  };

  return (
    <div className="bg-night text-paper font-sans">
      {/* 粒子树固定在背景，随滑动一格格旋转，每一格显示一个滤镜 */}
      <div className="fixed inset-0">
        <ParticleTree onStop={setFxId} />
      </div>
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-t from-night/40 via-transparent to-transparent" />
      <header className="fixed top-0 inset-x-0 z-20 pointer-events-none bg-gradient-to-b from-night via-night/85 to-transparent">
        <div className="px-6 sm:px-10 h-16 flex items-center justify-between">
          <span className="font-display text-lg tracking-wide text-paper/80">Sakura Dreams</span>
          <span className="font-mono text-[10px] tracking-[0.35em] text-paper/35">N° 001</span>
        </div>
      </header>

      <Hero />
      {EFFECTS.map((f, i) => <FxStop key={f.id} fx={f} i={i} n={EFFECTS.length} onUse={useFx} />)}
      {sheet && <div className="h-[100dvh]" aria-hidden="true" /> /* 占位：页面长度不变，关掉浮层后位置不跳 */}
      <Studio
        sheet={sheet}
        onClose={() => setSheet(false)}
        fxId={fxId}
        setFxId={setFxId}
        source={source}
        error={error}
        onFile={loadFile}
        onSample={() => { setError(''); setSource(makeSource(sampleBranch())); }}
        onClear={() => setSource(null)}
      />
    </div>
  );
}
