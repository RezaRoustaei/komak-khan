// The hero: one real line of Sur-e Esrafil, read the way Komak-khan reads it. Machines read the line and box each
// word; the word they disagree on is lit; its readings come out as buttons; a person taps the right one; then the
// ink of the scan falls as 0s and 1s and is typed where it lands; the pink box stays round the word people settled. It loops every 14 s,
// runs only while on screen, and holds still on the last frame for people who ask for less motion.
//
// The scan is the real line from the page, its paper turned a little yellow; the typed line is on clean white paper. The
// line image is served from /media/ (scans stay out of the repository); the typed face is Amiri, close to the print.

(() => {
  const LINE = {
    src: '/media/line-p24-050.jpg',
    text: 'آمد باهم چای خوردیم وبیست عدد پنجهزاری طلا داد',
    box: [0.1806, 0.3452],                        // where the doubtful word stands, as a share of the line's width
    right: 'پنجهزاری',
    wrong: ['جهزاری', 'بخیهزاری', 'مچمهزاری'],      // what the other machines read there
  };
  const STEPS = ['خواندن', 'شک', 'خوانش‌ها', 'انتخاب', 'متن'];
  const PERIOD = 14, STILL_AT = 11.8;
  const AGED = '#f2e3bf';                         // the scan's paper, a little yellowed
  const FACE = 'Amiri', UI = 'Vazirmatn';
  const C = { paper: '#efe7d8', ink: '#241f21', muted: '#8a7f78', pink: '#d6336c' };

  const cv = document.getElementById('story');
  if (!cv || !cv.getContext) return;
  const g = cv.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const eo = t => 1 - Math.pow(1 - clamp(t), 3);
  const eio = t => { t = clamp(t); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  const eback = t => { t = clamp(t); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const faNum = n => Number(n).toLocaleString('fa-IR');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ---- layout: everything follows the width the page gives the canvas ----
  let W, H, LX, LW, LH, SA, SB, PX, PY, dpr;
  let img, scanC, lineC, typedC, typedSize, segs, target, pts, bd, st;

  function layout() {
    W = Math.round(clamp(cv.clientWidth || cv.parentElement.clientWidth, 320, 680));
    LX = W < 480 ? 10 : 20; LW = W - 2 * LX;
    LH = Math.round(LW * img.naturalHeight / img.naturalWidth);
    PX = W < 480 ? 6 : 12; PY = W < 480 ? 5 : 9;    // the paper's margin round the line
    SA = 28 + PY;
    SB = SA + LH + 92;
    H = SB + LH + 22;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.aspectRatio = `${W} / ${H}`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    prepare();
    bd = backdrop();
    st = {};
  }

  // The scan as transparent ink, the words found in it, and the typed reading.
  function prepare() {
    lineC = mk(LW, LH);
    const lg = lineC.getContext('2d', { willReadFrequently: true });
    lg.drawImage(img, 0, 0, LW, LH);
    const d = lg.getImageData(0, 0, LW, LH), ink = new Float32Array(LW * LH);
    for (let i = 0; i < LW * LH; i++) {
      const lum = .299 * d.data[i * 4] + .587 * d.data[i * 4 + 1] + .114 * d.data[i * 4 + 2], a = clamp((228 - lum) / 150);
      ink[i] = a; d.data[i * 4] = 36; d.data[i * 4 + 1] = 31; d.data[i * 4 + 2] = 33; d.data[i * 4 + 3] = a * 255;
    }
    lg.putImageData(d, 0, 0);

    scanC = mk(LW, LH);
    const sg = scanC.getContext('2d', { willReadFrequently: true });
    sg.drawImage(img, 0, 0, LW, LH);
    const sd = sg.getImageData(0, 0, LW, LH), lums = [];
    for (let i = 0; i < LW * LH; i += 7) lums.push(.299 * sd.data[i * 4] + .587 * sd.data[i * 4 + 1] + .114 * sd.data[i * 4 + 2]);
    lums.sort((a, b) => a - b);
    const white = Math.max(1, lums[Math.floor(lums.length * .8)]);
    for (let i = 0; i < sd.data.length; i += 4) for (let k = 0; k < 3; k++) sd.data[i + k] = Math.min(255, sd.data[i + k] * 255 / white);
    sg.putImageData(sd, 0, 0);

    typedC = mk(LW, LH);
    const t = typedC.getContext('2d');
    t.font = `700 40px ${FACE}`;
    typedSize = Math.min(LH * .6, 40 * LW * .97 / t.measureText(LINE.text).width);
    t.font = `700 ${typedSize}px ${FACE}`; t.direction = 'rtl'; t.textAlign = 'right'; t.textBaseline = 'middle';
    t.fillStyle = C.ink; t.fillText(LINE.text, LW - 4, LH / 2 + 3);

    // words: runs of inked columns with gaps between them
    const col = new Float32Array(LW), gapMin = Math.max(4, Math.round(LW / 80));
    for (let x = 0; x < LW; x++) { let s = 0; for (let y = 0; y < LH; y++) s += ink[y * LW + x] > .45 ? 1 : 0; col[x] = s; }
    segs = []; let start = -1, gap = 0;
    for (let x = 0; x < LW; x++) {
      if (col[x] > 0) { if (start < 0) start = x; gap = 0; }
      else if (start >= 0 && ++gap >= gapMin) { segs.push([start, x - gap + 1]); start = -1; gap = 0; }
    }
    if (start >= 0) segs.push([start, LW - 1]);
    segs = segs.filter(s => s[1] - s[0] > 4).map(([a, b]) => {
      let top = LH, bot = 0;
      for (let y = 0; y < LH; y++) for (let x = a; x <= b; x++) if (ink[y * LW + x] > .45) { top = Math.min(top, y); bot = Math.max(bot, y); }
      return { x: LX + a - 3, w: b - a + 6, y: SA + top - 3, h: bot - top + 6 };
    });
    target = { x: LX + LW * LINE.box[0], w: LW * (LINE.box[1] - LINE.box[0]) };
    pts = [];
    for (let y = 0; y < LH; y += 2) for (let x = 0; x < LW; x += 2) if (ink[y * LW + x] > .45) pts.push({ x: LX + x, y: SA + y });
  }

  // The desk: the yellowed paper under the scan, the white sheet under the typed line.
  function backdrop() {
    const c = mk(W * dpr, H * dpr), b = c.getContext('2d'); b.scale(dpr, dpr);
    b.save(); b.shadowColor = 'rgba(70,50,20,.14)'; b.shadowBlur = 3; b.shadowOffsetY = 1;
    b.fillStyle = AGED; b.fillRect(LX - PX, SA - PY, LW + 2 * PX, LH + 2 * PY); b.restore();
    // the slip inside the card: flat pieces on one sheet, edged with a hairline rather than lifted by shadows
    b.strokeStyle = 'rgba(120,90,40,.18)'; b.lineWidth = 1; b.strokeRect(LX - PX + .5, SA - PY + .5, LW + 2 * PX - 1, LH + 2 * PY - 1);
    const w0 = LX / 2, w1 = W - LX / 2, s0 = SB - 12, s1 = SB + LH + 10;
    b.save(); b.shadowColor = 'rgba(60,45,25,.12)'; b.shadowBlur = 3; b.shadowOffsetY = 1;
    b.fillStyle = '#fffefb'; b.fillRect(w0, s0, w1 - w0, s1 - s0); b.restore();
    b.strokeStyle = 'rgba(36,31,33,.12)'; b.lineWidth = 1; b.strokeRect(w0 + .5, s0 + .5, w1 - w0 - 1, s1 - s0 - 1);
    return c;
  }

  // ---- drawing helpers ----
  const desk = () => { g.clearRect(0, 0, W, H); g.drawImage(bd, 0, 0, W, H); };
  // the real scan, multiplied onto the yellow paper: its white takes the paper's colour, its ink stays as printed
  const line = (y, a = 1) => { g.save(); g.globalAlpha = a; g.globalCompositeOperation = 'multiply'; g.drawImage(scanC, LX, y); g.restore(); };
  const typed = a => {
    g.save(); g.globalAlpha = a; g.font = `700 ${typedSize}px ${FACE}`; g.direction = 'rtl'; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillStyle = C.ink; g.fillText(LINE.text, LX + LW - 4, SB + LH / 2 + 3); g.restore();
  };
  function rrect(x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function box(b, prog, lw, pad) {
    if (prog <= 0) return;
    const x = b.x - pad, y = b.y - pad, w = b.w + 2 * pad, h = b.h + 2 * pad, per = 2 * (w + h);
    g.save(); g.strokeStyle = C.pink; g.lineWidth = lw; g.lineJoin = 'round';
    g.setLineDash([per * clamp(prog), per]); rrect(x, y, w, h, 7); g.stroke(); g.restore();
  }
  function label(s, x, y, { size = 13, col = C.ink, weight = 600, align = 'center' } = {}) {
    g.font = `${weight} ${size}px ${UI}`; g.fillStyle = col; g.textAlign = align; g.textBaseline = 'middle'; g.direction = 'rtl'; g.fillText(s, x, y);
  }
  function chip(s, cx, cy, picked, a) {
    g.save(); g.globalAlpha = a; g.font = `700 14px ${UI}`; const w = g.measureText(s).width + 26;
    rrect(cx - w / 2, cy - 14, w, 28, 6);
    g.fillStyle = picked ? C.pink : 'rgba(255,255,255,.55)'; g.fill(); g.lineWidth = 1.4; g.strokeStyle = picked ? C.pink : C.ink; g.stroke();
    label(s, cx, cy + 1, { size: 14, col: picked ? '#fff' : C.ink, weight: 700 }); g.restore();
  }

  // ---- one frame at time t (seconds into the loop) ----
  function draw(t) {
    const B = { x: target.x, y: SA + 1, w: target.w, h: LH - 2 }, bc = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
    desk();

    // where we are: the five steps, right to left
    const cur = t < 2.8 ? 0 : t < 3.6 ? 1 : t < 5.2 ? 2 : t < 7 ? 3 : 4;
    g.font = `600 ${W < 480 ? 11 : 12}px ${UI}`; g.textBaseline = 'middle'; g.direction = 'rtl'; g.textAlign = 'right';
    let sx = LX + LW;
    STEPS.forEach((n, i) => {
      const s = `${faNum(i + 1)} ${n}`;
      g.fillStyle = i === cur ? C.pink : i < cur ? C.ink : C.muted; g.fillText(s, sx, 13);
      sx -= g.measureText(s).width + (W < 480 ? 10 : 16);
    });

    // the scan; while the word is in doubt the rest of the line steps back
    const hi = clamp((t - 2.9) / .4) * (1 - clamp((t - 6.7) / .4));
    if (hi > 0) {
      line(SA, 1 - .65 * hi);
      g.fillStyle = `rgba(214,51,108,${.13 * hi})`; rrect(B.x - 3, B.y - 3, B.w + 6, B.h + 6, 7); g.fill();
      g.save(); g.beginPath(); g.rect(B.x - 3, SA - 4, B.w + 6, LH + 8); g.clip(); line(SA, .65 * hi); g.restore();
    } else line(SA);

    // 1 read: three reading lines sweep right to left; word boxes and confidence appear behind the light
    const fadeRead = 1 - clamp((t - 2.9) / .5);
    const rp = eio(clamp((t - .3) / 2.4)), cx = LX + LW + 4 - (LW + 8) * rp;
    if (fadeRead > 0) {
      const cols = [C.ink, '#7c6550', '#a89070'], reads = [LINE.right, LINE.wrong[0], LINE.wrong[1]];
      g.globalAlpha = fadeRead;
      for (let i = 0; i < 3; i++) {
        const p = eio(clamp((t - .3 - i * .12) / 2.4)), y0 = SA + LH + 12 + i * 7, xEnd = LX + LW - LW * p, bx0 = B.x + B.w, bx1 = B.x;
        g.strokeStyle = cols[i]; g.lineWidth = 2; g.beginPath(); g.moveTo(LX + LW, y0);
        if (xEnd < bx0) {
          const o = (i - 1) * 8 * eo(Math.min(bx0 - xEnd, 20) / 20);
          g.lineTo(bx0, y0); g.lineTo(bx0 - 8, y0 + o); g.lineTo(Math.max(xEnd, bx1 + 8), y0 + o);
          if (xEnd < bx1) { g.lineTo(bx1, y0); g.lineTo(xEnd, y0); }
        } else g.lineTo(xEnd, y0);
        g.stroke();
        if (xEnd < bx1) label(reads[i], bc.x, y0 + (i - 1) * 8 + 26 + i * 12, { size: 11, col: cols[i], weight: 700 });
      }
      for (const sg of segs) {
        const mid = sg.x + sg.w / 2, isT = Math.abs(mid - bc.x) < B.w / 2;
        const a = eo((mid - cx) / 40); if (a <= 0) continue;
        g.globalAlpha = a * fadeRead; g.strokeStyle = isT ? C.pink : 'rgba(36,31,33,.45)'; g.lineWidth = isT ? 1.8 : 1;
        g.strokeRect(sg.x, sg.y, sg.w, sg.h);
      }
      g.globalAlpha = 1;
    }

    // each word's confidence, written as the machines read it; it stays until the line turns into text
    const numA = 1 - clamp((t - 6.9) / .4);
    if (numA > 0) {
      const r = rng(3);
      for (const sg of segs) {
        const mid = sg.x + sg.w / 2, isT = Math.abs(mid - bc.x) < B.w / 2, conf = isT ? 41 : 87 + Math.floor(r() * 12);
        const a = eo((mid - cx) / 40); if (a <= 0) continue;
        g.globalAlpha = a * numA * (isT ? 1 : 1 - .45 * hi);
        label('٪' + faNum(conf), mid, sg.y - 9, { size: W < 480 ? 10 : 12, col: isT ? C.pink : C.ink, weight: isT ? 800 : 600 });
      }
      g.globalAlpha = 1;
    }

    // 2 doubt: the pink box
    const boxA = 1;
    if (t > 2.9 && boxA > 0) {
      g.globalAlpha = boxA; box(B, (t - 2.9) / .5, 3, 3);
      const flash = clamp(1 - Math.abs(t - 7.0) / .35);
      if (flash > 0) { g.fillStyle = `rgba(214,51,108,${.3 * flash})`; rrect(B.x - 3, B.y - 3, B.w + 6, B.h + 6, 7); g.fill(); }
      g.globalAlpha = 1;
    }

    // 3 readings: they fly out of the box into a row of buttons
    if (!st.order) { const o = LINE.wrong.slice(0, 3); o.splice(1, 0, LINE.right); st.order = o; }
    g.font = `700 14px ${UI}`;
    let ws = st.order.map(s => g.measureText(s).width + 26);
    const gap = 10, fit = Math.min(1, (W - 40) / (ws.reduce((a, b) => a + b, 0) + gap * (ws.length - 1)));
    ws = ws.map(w => w * fit);
    const total = ws.reduce((a, b) => a + b, 0) + gap * fit * (ws.length - 1), rowY = SA + LH + 52;
    let rx = W / 2 + total / 2; const slots = ws.map(w => { const c = rx - w / 2; rx -= w + gap * fit; return c; });
    const ri = st.order.indexOf(LINE.right);
    const pointT = eio((t - 5.2) / .7), tapped = t > 5.95, pickOut = clamp((t - 6.05) / .35);
    if (t > 3.6 && t < 7.2) {
      st.order.forEach((s, i) => {
        const k = clamp((t - 3.7 - i * .18) / .55); if (k <= 0) return;
        const e = eback(k), isR = i === ri;
        let x = lerp(bc.x, slots[i], e), y = lerp(bc.y, rowY, eo(k)), sc = lerp(.4, 1, e) * fit, a = clamp(k * 2.5);
        if (!isR) { a *= 1 - pickOut; y += 8 * pickOut; }
        else { const fly = eio((t - 6.35) / .55); x = lerp(x, bc.x, fly); y = lerp(y, bc.y, fly); sc *= lerp(1, .6, fly); a *= 1 - clamp((t - 6.75) / .2); }
        if (a <= 0) return;
        g.save(); g.globalAlpha = .35 * a * (1 - clamp((t - 6) / .3)); g.strokeStyle = C.ink; g.setLineDash([2, 3]); g.lineWidth = 1;
        g.beginPath(); g.moveTo(bc.x, B.y + B.h + 4); g.lineTo(x, y - 15 * sc); g.stroke(); g.restore();
        g.save(); g.translate(x, y); g.scale(sc, sc); chip(s, 0, 0, isR && tapped, a); g.restore();
      });
      // 4 choose: a fingertip comes in and taps the right one
      if (t > 5.1 && t < 6.5) {
        const px = lerp(W - 40, slots[ri], pointT), py = lerp(H - 10, rowY + 4, pointT), fa = clamp((t - 5.1) / .2) * (1 - clamp((t - 6.15) / .3));
        g.globalAlpha = fa; g.fillStyle = 'rgba(36,31,33,.85)'; g.beginPath(); g.arc(px, py, 7, 0, 7); g.fill();
        if (tapped) { const rr = eo((t - 5.95) / .4); g.strokeStyle = `rgba(214,51,108,${1 - rr})`; g.lineWidth = 2; g.beginPath(); g.arc(px, py, 8 + 22 * rr, 0, 7); g.stroke(); }
        g.globalAlpha = 1;
      }
      if (tapped && t < 6.6) {
        if (!st.sp) { const r = rng(4); st.sp = Array.from({ length: 22 }, () => ({ a: r() * 6.28, d: 10 + r() * 22, s: .6 + r() * 1.5 })); }
        const k = eo((t - 5.95) / .3), a = 1 - clamp((t - 6.1) / .5); g.fillStyle = `rgba(214,51,108,${.7 * a})`;
        for (const p of st.sp) { g.beginPath(); g.arc(slots[ri] + Math.cos(p.a) * (ws[ri] / 2 + p.d * k), rowY + Math.sin(p.a) * (14 + p.d * k * .5), p.s, 0, 7); g.fill(); }
      }
    }

    // 5 text: the ink of the scan falls as 0s and 1s; where they land, the line is typed at once
    const step = W < 480 ? 3 : 4, fall = 1.3, spread = 2.1;
    if (!st.p) {
      const d = typedC.getContext('2d').getImageData(0, 0, LW, LH).data, tp = [];
      for (let y = 0; y < LH; y += step) for (let x = 0; x < LW; x += step) if (d[(y * LW + x) * 4 + 3] > 110) tp.push({ x: LX + x, y: SB + y });
      const sp = pts.slice(); tp.sort((a, b) => b.x - a.x); sp.sort((a, b) => b.x - a.x);
      const r = rng(13);
      st.p = tp.map((q, i) => { const s = sp[Math.floor(i * sp.length / tp.length)]; return { sx: s.x, sy: s.y, tx: q.x, ty: q.y, d: (LX + LW - q.x) / LW * spread + r() * .45, sp: r(), bit: r() < .5 ? '0' : '1' }; });
    }
    if (t > 7) {
      // typed from the right up to where the digits have come down
      const done = clamp((t - 7.1 - fall - .2) / spread, 0, 1.2), xf = LX + LW - LW * done;
      if (done > 0) { g.save(); g.beginPath(); g.rect(xf, SB - 6, LX + LW - xf + 6, LH + 12); g.clip(); typed(1); g.restore(); }
      g.font = `700 ${step * 2.2}px ${UI}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'ltr';
      for (const p of st.p) {
        const k = eio((t - 7.1 - p.d) / fall); if (k <= 0 || k >= 1) continue;
        const x = lerp(p.sx, p.tx, k), y = lerp(p.sy, p.ty, k) + Math.sin(k * Math.PI) * (8 + p.sp * 16);
        const flip = Math.max(.15, Math.abs(Math.cos(k * Math.PI * (1 + Math.round(p.sp * 2)))));
        g.fillStyle = C.ink;
        g.setTransform(dpr, 0, 0, dpr * flip, dpr * x, dpr * y); g.fillText(p.bit, 0, 0);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // and back to the start
    const end = clamp((t - 13.2) / .7);
    if (end > 0) { g.save(); g.globalAlpha = end; g.beginPath(); g.rect(0, 24, W, H); g.clip(); g.drawImage(bd, 0, 0, W, H); g.restore(); }
  }

  // ---- running it ----
  const load = src => { const i = new Image(); i.src = src; return i.decode().then(() => i); };
  let start = 0, visible = false, raf = 0;
  const frame = now => { raf = 0; if (!visible) return; draw(((now - start) / 1000) % PERIOD); raf = requestAnimationFrame(frame); };
  const go = () => { if (still) { draw(STILL_AT); return; } if (!raf) raf = requestAnimationFrame(frame); };

  Promise.all([
    load(LINE.src),
    document.fonts.load(`700 32px ${FACE}`, 'پنجهزاری'), document.fonts.load(`700 14px ${UI}`, 'خواندن'), document.fonts.load(`600 12px ${UI}`, 'خواندن'),
  ]).then(([a]) => {
    img = a; layout();
    cv.closest('.story')?.classList.add('ready');
    draw(still ? STILL_AT : 0);
    new IntersectionObserver(es => {
      const was = visible; visible = es.some(e => e.isIntersecting);
      if (visible && !was) { start = performance.now(); go(); }
    }, { threshold: .35 }).observe(cv);
    let rt = 0;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => {
      if (Math.round(clamp(cv.clientWidth || cv.parentElement.clientWidth, 320, 680)) === W) return;
      layout(); draw(still ? STILL_AT : ((performance.now() - start) / 1000) % PERIOD);
    }, 120); }).observe(cv.parentElement);
  }).catch(err => console.error('story', err));
})();
