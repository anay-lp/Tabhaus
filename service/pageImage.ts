import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

/**
 * A screenshot: the few image operations the agent needs (size, crop, resize, JPEG, PNG data URL, raw
 * pixels), in plain JavaScript so the service needs no browser engine of its own. Pixels are RGBA.
 */
export class PageImage {
  private constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly rgba: Buffer
  ) {}

  public static fromPng(png: Buffer): PageImage {
    const img = PNG.sync.read(png);
    return new PageImage(img.width, img.height, img.data);
  }

  public static fromJpeg(data: Buffer): PageImage {
    const img = jpeg.decode(data, { useTArray: false, formatAsRGBA: true });
    return new PageImage(img.width, img.height, img.data as Buffer);
  }

  public static empty(): PageImage {
    return new PageImage(0, 0, Buffer.alloc(0));
  }

  public isEmpty(): boolean {
    return this.width === 0 || this.height === 0;
  }

  public getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  public crop(r: { x: number; y: number; width: number; height: number }): PageImage {
    const x = Math.max(0, Math.min(Math.round(r.x), this.width));
    const y = Math.max(0, Math.min(Math.round(r.y), this.height));
    const w = Math.max(0, Math.min(Math.round(r.width), this.width - x));
    const h = Math.max(0, Math.min(Math.round(r.height), this.height - y));
    const out = Buffer.alloc(w * h * 4);
    for (let row = 0; row < h; row++) {
      const from = ((y + row) * this.width + x) * 4;
      this.rgba.copy(out, row * w * 4, from, from + w * 4);
    }
    return new PageImage(w, h, out);
  }

  /** Box-filtered when shrinking (sharp text), bilinear when growing. One side alone keeps the aspect ratio. */
  public resize(o: { width?: number; height?: number; quality?: string }): PageImage {
    if (this.isEmpty()) return this;
    const w = Math.max(1, Math.round(o.width ?? ((o.height ?? this.height) * this.width) / this.height));
    const h = Math.max(1, Math.round(o.height ?? (w * this.height) / this.width));
    if (w === this.width && h === this.height) return this;
    const out = Buffer.alloc(w * h * 4);
    const sx = this.width / w;
    const sy = this.height / h;
    const src = this.rgba;
    for (let y = 0; y < h; y++) {
      const y0 = y * sy;
      const y1 = Math.min(this.height, y0 + Math.max(sy, 1));
      for (let x = 0; x < w; x++) {
        const x0 = x * sx;
        const x1 = Math.min(this.width, x0 + Math.max(sx, 1));
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        let n = 0;
        // Shrinking averages every source pixel under the target pixel; growing samples the nearest few.
        for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
          for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
            const i = (Math.min(yy, this.height - 1) * this.width + Math.min(xx, this.width - 1)) * 4;
            r += src[i];
            g += src[i + 1];
            b += src[i + 2];
            a += src[i + 3];
            n++;
          }
        }
        const o4 = (y * w + x) * 4;
        out[o4] = r / n;
        out[o4 + 1] = g / n;
        out[o4 + 2] = b / n;
        out[o4 + 3] = a / n;
      }
    }
    return new PageImage(w, h, out);
  }

  public toJPEG(quality: number): Buffer {
    if (this.isEmpty()) return Buffer.alloc(0);
    return jpeg.encode({ data: this.rgba, width: this.width, height: this.height }, quality).data;
  }

  public toPNG(): Buffer {
    const png = new PNG({ width: this.width, height: this.height });
    this.rgba.copy(png.data);
    return PNG.sync.write(png);
  }

  public toDataURL(): string {
    return `data:image/png;base64,${this.toPNG().toString('base64')}`;
  }

  /** Raw RGBA pixels, row by row. */
  public toBitmap(): Buffer {
    return this.rgba;
  }
}
