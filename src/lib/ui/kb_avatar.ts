/**
 * Knowledge-base avatar upload helper: center-crop to a 64×64 JPEG data URL
 * small enough to live inside the free-form KB settings JSON.
 */

const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_DATA_URL_LENGTH = 6000;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片读取失败，请换一张'));
    image.src = src;
  });
}

export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error('仅支持 PNG、JPG、WEBP 图片');
  }
  if (file.size > MAX_AVATAR_FILE_BYTES) {
    throw new Error('图片不能超过 2MB');
  }
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('图片读取失败，请换一张'));
    reader.readAsDataURL(file);
  });
  const image = await loadImage(raw);
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持头像裁剪');
  const side = Math.min(image.width, image.height) || 64;
  const sx = (image.width - side) / 2;
  const sy = (image.height - side) / 2;
  ctx.drawImage(image, sx, sy, side, side, 0, 0, 64, 64);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  if (dataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
    throw new Error('头像图片过大，请换一张');
  }
  return dataUrl;
}

export function avatarFromSettings(settings: Record<string, unknown> | null | undefined): string {
  const raw = settings?.avatar;
  return typeof raw === 'string' && raw.startsWith('data:image/') ? raw : '';
}
