// Draws the question images: the doubtful word boxed on its line, cropped so it is readable on a phone.
//
// The line image has no word positions, so the box is estimated: the word's share of the line's characters gives a
// first guess, and each edge then moves to the nearest blank column (the gap between words) if one is close.

import sharp from 'sharp';

export interface Ink {
  width: number;
  height: number;
  left: number;            // first and last columns with ink: the text's extent, without the crop's margins
  right: number;
  gaps: number[];          // centres of runs of blank columns inside the text, left to right
  blobs: { x0: number; x1: number }[];  // runs of ink columns between blank runs, right to left (reading order)
}

const INK_THRESHOLD = 140;   // grey level below which a pixel is ink (0 black, 255 white)
const MIN_GAP_PX = 3;        // narrower blank runs are inside a word or noise

export async function measureInk(jpeg: Buffer): Promise<Ink> {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const ink = new Array<number>(width).fill(0);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[y * width + x] < INK_THRESHOLD) ink[x]++;
  // A column counts as blank when almost no pixel is ink: specks and the tails of letters from the line above
  // should not hide a gap.
  const blank = ink.map(n => n <= Math.max(1, Math.floor(height * 0.03)));
  let left = blank.indexOf(false), right = blank.lastIndexOf(false);
  if (left < 0) { left = 0; right = width - 1; }
  const gaps: number[] = [];
  const blobs: { x0: number; x1: number }[] = [];
  for (let x = left; x <= right;) {
    let e = x;
    if (!blank[x]) {
      while (e <= right && !blank[e]) e++;
      // A speck one or two columns wide with little ink is dust, not a letter.
      const mass = ink.slice(x, e).reduce((a, b) => a + b, 0);
      if (e - x > 2 || mass > height * 0.3) blobs.unshift({ x0: x, x1: e - 1 });
    } else {
      while (e <= right && blank[e]) e++;
      if (e - x >= MIN_GAP_PX) gaps.push((x + e - 1) / 2);
    }
    x = e;
  }
  return { width, height, left, right, gaps, blobs };
}

const BOX_COLOUR = '#d6336c';
const OUT_HEIGHT_MIN = 110;   // px; old print at 40 px is unreadable on a phone

/** The boxed word with some of the line on either side, enlarged. */
export async function wordImage(jpeg: Buffer, ink: Ink, box: { x0: number; x1: number }): Promise<Buffer> {
  const h = ink.height;
  const boxW = box.x1 - box.x0;
  // About five line-heights wide, or the word plus a line-height either side if the word is longer.
  const winW = Math.min(ink.width, Math.max(Math.round(5 * h), boxW + 2 * h));
  let left = Math.round((box.x0 + box.x1) / 2 - winW / 2);
  left = Math.max(0, Math.min(ink.width - winW, left));
  const scale = Math.max(2, OUT_HEIGHT_MIN / h);
  const W = Math.round(winW * scale), H = Math.round(h * scale);
  const stroke = Math.max(3, Math.round(H * 0.035));
  const bx = (box.x0 - left) * scale, bw = boxW * scale;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect x="${bx + stroke / 2}" y="${stroke / 2}" width="${bw - stroke}" height="${H - stroke}" rx="${stroke * 2}"
      fill="none" stroke="${BOX_COLOUR}" stroke-width="${stroke}"/></svg>`;
  return sharp(jpeg)
    .extract({ left, top: 0, width: winW, height: h })
    .resize(W, H, { kernel: 'lanczos3' })
    .composite([{ input: Buffer.from(svg) }])
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 88 })
    .toBuffer();
}

/**
 * The whole line, enlarged. A long line is cut at a word gap near its middle and the halves stacked, right half on
 * top, because a 20:1 strip is unreadable in Telegram (and over 20:1 Telegram refuses it as a photo).
 */
export async function lineImage(jpeg: Buffer, ink: Ink, box?: { x0: number; x1: number }, wordGaps?: number[]): Promise<Buffer> {
  const h = ink.height;
  const scale = Math.max(1.6, OUT_HEIGHT_MIN / h);
  const textW = ink.right - ink.left + 1;
  const left = Math.max(0, ink.left - 4), right = Math.min(ink.width - 1, ink.right + 4);
  // The doubtful words' box, drawn on the whole line so the sentence around it is there to read (owner, 2026-12-07:
  // a crop of a few words was often impossible to guess from).
  const frame = (W: number, H: number, x: number, y: number, w: number) => {
    const stroke = Math.max(3, Math.round(H * 0.035));
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="${x + stroke / 2}"
      y="${y + stroke / 2}" width="${w - stroke}" height="${h * scale - stroke}" rx="${stroke * 2}" fill="none"
      stroke="${BOX_COLOUR}" stroke-width="${stroke}"/></svg>`);
  };
  if (textW <= 9 * h) {
    const W = Math.round((right - left + 1) * scale), H = Math.round(h * scale);
    let img = sharp(jpeg).extract({ left, top: 0, width: right - left + 1, height: h }).resize(W, H, { kernel: 'lanczos3' });
    if (box) img = sharp(await img.png().toBuffer()).composite([{ input: frame(W, H, (box.x0 - left) * scale, 0, (box.x1 - box.x0) * scale) }]);
    return img.flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
  }
  // Cut at the widest blank in the middle third: that is a gap between words, not one inside a word.
  const third = (ink.right - ink.left) / 3;
  let cut = Math.round((ink.left + ink.right) / 2), widest = 0;
  // Never through the box: if no gap in the middle third is outside it, the gap outside it nearest the middle.
  const outside = (c: number) => !box || c < box.x0 - 2 || c > box.x1 + 2;
  let nearest = Infinity, fallback = cut;
  // Gaps between words where Tesseract found them (import/locate.ts): in old print a gap inside a word can be as
  // wide as one between words, so ink gaps alone may cut a word in two.
  const gaps = wordGaps?.length ? wordGaps.map(c => [c - 4, c + 4]) :
    ink.blobs.slice(0, -1).map((b, i) => [ink.blobs[i + 1].x1 + 1, b.x0 - 1]);   // blobs run right to left
  for (const [g0, g1] of gaps) {
    const c = (g0 + g1) / 2;
    if (!outside(c)) continue;
    if (c > ink.left + third && c < ink.right - third && g1 - g0 > widest) { widest = g1 - g0; cut = Math.round(c); }
    const d = Math.abs(c - (ink.left + ink.right) / 2);
    if (g1 - g0 >= MIN_GAP_PX && d < nearest) { nearest = d; fallback = Math.round(c); }
  }
  if (widest === 0 && box) cut = nearest < Infinity ? fallback : (box.x0 - ink.left > ink.right - box.x1 ? box.x0 - 2 : box.x1 + 2);
  const rightHalf = { left: cut, width: right - cut + 1 };
  const leftHalf = { left, width: cut - left + 1 };
  const W = Math.max(rightHalf.width, leftHalf.width);
  const gap = Math.round(h * 0.3);
  const part = (p: { left: number; width: number }) =>
    sharp(jpeg).extract({ left: p.left, top: 0, width: p.width, height: h }).toBuffer();
  // Both halves are right-aligned, as Persian lines are.
  const canvas = sharp({ create: { width: W, height: 2 * h + gap, channels: 3, background: '#ffffff' } })
    .composite([
      { input: await part(rightHalf), left: W - rightHalf.width, top: 0 },
      { input: await part(leftHalf), left: W - leftHalf.width, top: h + gap },
    ]);
  const stacked = await canvas.png().toBuffer();
  const OW = Math.round(W * scale), OH = Math.round((2 * h + gap) * scale);
  const out = sharp(stacked).resize(OW, OH, { kernel: 'lanczos3' });
  if (!box) return out.jpeg({ quality: 88 }).toBuffer();
  // Where the box lands once the halves are stacked (a box across the cut, where no other gap was found, is
  // clipped to the half holding most of it).
  const onRight = (Math.min(box.x1, right) - Math.max(box.x0, cut)) >= (Math.min(box.x1, cut) - Math.max(box.x0, left));
  const half = onRight ? rightHalf : leftHalf;
  const bx0 = Math.max(box.x0, half.left), bx1 = Math.min(box.x1, half.left + half.width - 1);
  const x = (W - half.width + bx0 - half.left) * scale, y = onRight ? 0 : (h + gap) * scale;
  return sharp(await out.png().toBuffer()).composite([{ input: frame(OW, OH, x, y, (bx1 - bx0) * scale) }])
    .flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer();
}

/**
 * Where each word of the line sits, in pixels (x0 left, x1 right), by matching words to clusters of ink.
 *
 * The line's ink falls into clusters separated by blank columns. Words are matched to runs of clusters in reading
 * order so that each word's width is close to its share of the characters, preferring wide gaps as word
 * boundaries. A word may share a cluster with a neighbour (print often runs words together), and a cluster or two
 * at either end may be left over as decoration (ornaments, rules, brackets of the page design).
 */
export function wordBoxes(ink: Ink, wordLens: number[]): { x0: number; x1: number }[] {
  const B = ink.blobs, N = wordLens.length;
  if (N === 0) return [];
  const h = ink.height;
  let best: { cost: number; boxes: { x0: number; x1: number }[] } | null = null;
  const maxSkip = Math.min(2, Math.max(0, B.length - 1));
  for (let skipR = 0; skipR <= maxSkip; skipR++) {
    for (let skipL = 0; skipL + skipR <= Math.min(maxSkip, B.length - 1); skipL++) {
      const blobs = B.slice(skipR, B.length - skipL);
      if (blobs.length === 0) continue;
      const r = matchWords(blobs, wordLens, h);
      // Leaving ink out must pay for itself; ornaments usually are much wider than the fit error they remove.
      const cost = r.cost + 0.8 * (skipR + skipL);
      if (!best || cost < best.cost) best = { cost, boxes: r.boxes };
    }
  }
  return best!.boxes;
}

function matchWords(blobs: { x0: number; x1: number }[], lens: number[], h: number) {
  const N = lens.length, K = blobs.length;
  const total = lens.reduce((a, b) => a + b, 0);
  const textW = blobs[0].x1 - blobs[K - 1].x0 + 1;
  // Pixels per character, leaving room for the gaps between words.
  const gapGuess = 0.25 * h;
  const lambda = Math.max(1, (textW - gapGuess * (N - 1)) / total);
  const MAX_WORDS = 3, MAX_BLOBS = 14;
  const INF = Infinity;
  const dp: number[][] = Array.from({ length: N + 1 }, () => new Array(K + 1).fill(INF));
  const back: [number, number][][] = Array.from({ length: N + 1 }, () => new Array(K + 1));
  dp[0][0] = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < K; j++) {
      if (dp[i][j] === INF) continue;
      for (let m = 1; m <= MAX_WORDS && i + m <= N; m++) {
        const L = lens.slice(i, i + m).reduce((a, b) => a + b, 0);
        const expected = lambda * L + gapGuess * (m - 1);
        for (let k = 1; k <= MAX_BLOBS && j + k <= K; k++) {
          const width = blobs[j].x1 - blobs[j + k - 1].x0 + 1;
          const err = (width - expected) / (lambda * (L + 2));
          // The gap after this group, if it is a word boundary: wide gaps are likely word gaps.
          const gapW = j + k < K ? blobs[j + k - 1].x0 - blobs[j + k].x1 - 1 : h;
          const boundary = 0.6 * Math.exp(-gapW / (0.12 * h));
          const c = dp[i][j] + err * err + boundary + 0.5 * (m - 1);
          if (c < dp[i + m][j + k]) { dp[i + m][j + k] = c; back[i + m][j + k] = [i, j]; }
        }
      }
    }
  }
  if (dp[N][K] === INF) {
    // More words than the clusters can hold: spread them by character share over the whole text.
    return { cost: 50, boxes: proportional(blobs[0].x1, blobs[K - 1].x0, lens) };
  }
  const boxes: { x0: number; x1: number }[] = [];
  for (let i = N, j = K; i > 0;) {
    const [pi, pj] = back[i][j];
    const right = blobs[pj].x1, left = blobs[j - 1].x0;
    boxes.unshift(...proportional(right, left, lens.slice(pi, i)));
    i = pi; j = pj;
  }
  return { cost: dp[N][K], boxes };
}

/** Splits [left, right] among words by their character counts, right to left. */
function proportional(right: number, left: number, lens: number[]): { x0: number; x1: number }[] {
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const w = right - left + 1;
  const out: { x0: number; x1: number }[] = [];
  let x = right;
  for (const l of lens) {
    const ww = (w * l) / total;
    out.push({ x0: Math.round(x - ww + 1), x1: Math.round(x) });
    x -= ww;
  }
  return out;
}

/** The padded box around words [from, to) of the line. */
export function spanBox(ink: Ink, boxes: { x0: number; x1: number }[], from: number, to: number): { x0: number; x1: number } {
  const x1 = Math.max(...boxes.slice(from, to).map(b => b.x1));
  const x0 = Math.min(...boxes.slice(from, to).map(b => b.x0));
  const pad = Math.max(3, Math.round(ink.height * 0.08));
  return { x0: Math.max(0, x0 - pad), x1: Math.min(ink.width - 1, x1 + pad) };
}
