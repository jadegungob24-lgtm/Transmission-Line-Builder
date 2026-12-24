import { Art, trace } from '../../core/trace';

/** Longest logo text a saved project keeps (see readSheetInfo). */
const MAX_LOGO = 400_000;
export const LOGO_TYPES = 'image/png,image/jpeg';
export const LOGO_ERROR = 'That picture could not be read. Use a PNG or JPG file.';

async function load(url: string) {
  const img = new Image();
  await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = url; });
  return img;
}

/** The picture as a small PNG, at most 400 px wide. */
export async function smallLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await load(url);
    const canvas = document.createElement('canvas');
    for (let k = Math.min(1, 400 / img.naturalWidth, 400 / img.naturalHeight); ; k *= 0.75) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.length < MAX_LOGO) return png;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The logo as shapes, for a DWG. */
export async function logoArt(url: string): Promise<Art | null> {
  const img = await load(url);
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  // enlarged first: the soft edges of a small picture then give smooth outlines
  for (let size = 800; size >= 50; size /= 2) {
    const k = size / Math.max(img.naturalWidth, img.naturalHeight);
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    const art = trace(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (art) return art;
  }
  return null;
}
