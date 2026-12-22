// Reusable 1:1 WebP menu image normalization pipeline (requires sharp).
// Converts source dish photos to exact 800x800 main WebP (q=84) and
// 400x400 thumbnail WebP (q=82) without stretching, preserving important
// bowl/plate edges via explicit crop offsets or soft blurred padding.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MAIN_SIDE = 800;
export const THUMB_SIDE = 400;
export const MAIN_QUALITY = 84;
export const THUMB_QUALITY = 82;

export async function normalizeDishImageToSquareWebp(sharp, srcPath, rule = {}) {
  let buf = readFileSync(srcPath);
  if (rule.trimRightRatio) {
    const meta = await sharp(buf).rotate().metadata();
    const keepWidth = Math.round(meta.width * (1 - rule.trimRightRatio));
    buf = await sharp(buf)
      .rotate()
      .extract({ left: 0, top: 0, width: keepWidth, height: meta.height })
      .toBuffer();
  }

  const meta = await sharp(buf).rotate().metadata();
  const width = meta.width;
  const height = meta.height;

  let mainBuf;
  if (rule.mode === "softpad") {
    const bg = await sharp(buf)
      .rotate()
      .resize(MAIN_SIDE, MAIN_SIDE, { fit: "cover", position: "centre" })
      .blur(26)
      .modulate({ brightness: 0.78, saturation: 0.92 })
      .toBuffer();
    const fg = await sharp(buf)
      .rotate()
      .resize(MAIN_SIDE, MAIN_SIDE, {
        fit: "contain",
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .toBuffer();
    mainBuf = await sharp(bg)
      .composite([{ input: fg, gravity: "centre" }])
      .webp({ quality: MAIN_QUALITY, effort: 5 })
      .toBuffer();
  } else if (rule.mode === "crop" && width !== height) {
    const side = Math.min(width, height);
    const left =
      width > height ? Math.round((width - side) * (rule.leftFrac ?? 0.5)) : 0;
    const top =
      height > width ? Math.round((height - side) * (rule.topFrac ?? 0.5)) : 0;
    mainBuf = await sharp(buf)
      .rotate()
      .extract({
        left: Math.max(0, Math.min(width - side, left)),
        top: Math.max(0, Math.min(height - side, top)),
        width: side,
        height: side,
      })
      .resize(MAIN_SIDE, MAIN_SIDE, {
        fit: "fill",
        kernel: sharp.kernel.lanczos3,
      })
      .webp({ quality: MAIN_QUALITY, effort: 5 })
      .toBuffer();
  } else {
    mainBuf = await sharp(buf)
      .rotate()
      .resize(MAIN_SIDE, MAIN_SIDE, {
        fit: "cover",
        position: rule.position ?? "centre",
        kernel: sharp.kernel.lanczos3,
      })
      .webp({ quality: MAIN_QUALITY, effort: 5 })
      .toBuffer();
  }

  const thumbBuf = await sharp(mainBuf)
    .resize(THUMB_SIDE, THUMB_SIDE, { kernel: sharp.kernel.lanczos3 })
    .webp({ quality: THUMB_QUALITY, effort: 5 })
    .toBuffer();

  return { mainBuf, thumbBuf };
}

export async function writeNormalizedPair(sharp, srcPath, outDir, rule = {}) {
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const { mainBuf, thumbBuf } = await normalizeDishImageToSquareWebp(
    sharp,
    srcPath,
    rule,
  );
  const id = randomUUID();
  const mainFile = `${id}.webp`;
  const thumbFile = `${id}-thumb.webp`;
  writeFileSync(join(outDir, mainFile), mainBuf);
  writeFileSync(join(outDir, thumbFile), thumbBuf);
  return {
    mainFile,
    thumbFile,
    url: `/api/uploads/${mainFile}`,
    mainBytes: mainBuf.length,
    thumbBytes: thumbBuf.length,
  };
}
