// Zakrywanie danych na zdjęciu po stronie SERWERA – zawsze na oryginale w pełnej rozdzielczości.
// Przeglądarka (często telefon) wysyła tylko prostokąty; dzięki temu jakość nie zależy od urządzenia.
import sharp from 'sharp';

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

// boxes: [{ x, y, w, h, style: 'black' | 'pixelate' }] – ułamki 0–1 względem obrazu w orientacji takiej, jak widzi go przeglądarka.
export async function renderRedaction(origPath, boxes) {
  const base = await sharp(origPath).rotate().toBuffer(); // obrót wg EXIF, tak jak wyświetla przeglądarka
  const { width: W, height: H } = await sharp(base).metadata();
  const layers = [];
  for (const b of boxes || []) {
    const x0 = clamp01(b.x), y0 = clamp01(b.y);
    const left = Math.min(W - 1, Math.round(x0 * W));
    const top = Math.min(H - 1, Math.round(y0 * H));
    const width = Math.max(1, Math.min(W - left, Math.round(clamp01(b.w) * W)));
    const height = Math.max(1, Math.min(H - top, Math.round(clamp01(b.h) * H)));
    if (b.style === 'pixelate') {
      const block = Math.max(10, Math.round(Math.max(width, height) / 8));
      const small = await sharp(base).extract({ left, top, width, height })
        .resize(Math.max(1, Math.ceil(width / block)), Math.max(1, Math.ceil(height / block)), { fit: 'fill' }).toBuffer();
      const input = await sharp(small).resize(width, height, { fit: 'fill', kernel: 'nearest' }).toBuffer();
      layers.push({ input, left, top });
    } else {
      layers.push({ input: { create: { width, height, channels: 3, background: '#000' } }, left, top });
    }
  }
  return sharp(base).composite(layers).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
}
