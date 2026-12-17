// Картинки упражнений: общее для клиента и сервера.
//
// Фото сжимаются в JPEG и лежат в библиотеке целиком, data-URL. Гифки так
// хранить нельзя: они весят мегабайты, а библиотека едет одним ответом
// (лимит Vercel 4,5 МБ) и кэшируется в localStorage рядом с запасной копией
// тренировки. Поэтому файл гифки лежит отдельно (таблица ExerciseMedia), а в
// библиотеке — короткая ссылка на него.

export const EXERCISE_MEDIA_PATH = '/api/fitness/exercise-media/';

/** Тело запроса у Vercel — до 4,5 МБ; берём с запасом. */
export const MAX_ANIMATION_BYTES = 4 * 1024 * 1024;

export const isMediaLink = (url: unknown): boolean =>
  typeof url === 'string' && url.startsWith(EXERCISE_MEDIA_PATH);

/** Картинка, которая живёт в библиотеке: в программе и днях это лишь копия. */
export const isLibraryImage = (url: unknown): boolean =>
  isMediaLink(url) || (typeof url === 'string' && url.startsWith('data:'));

/**
 * Тип анимации по первым байтам файла, null — обычная картинка.
 *
 * Расширению и заявленному типу не верим: «гифки» с сайтов часто приходят
 * анимированным WebP, а сервер по ним решает, что отдавать браузеру.
 */
export function animationMime(head: Uint8Array): 'image/gif' | 'image/webp' | null {
  const text = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  if (text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a') return 'image/gif';
  // У анимированного WebP расширенный заголовок VP8X с поднятым битом ANIM.
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' && text(12, 16) === 'VP8X' && (head[20] & 0x02)) return 'image/webp';
  return null;
}

export async function isAnimatedFile(file: File): Promise<boolean> {
  return animationMime(new Uint8Array(await file.slice(0, 32).arrayBuffer())) !== null;
}

/** Фото — в JPEG до 1200 px по длинной стороне. */
export function compressExerciseImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1200 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = img.width * k;
      canvas.height = img.height * k;
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(src);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('image decode failed')); };
    img.src = src;
  });
}

/** Гифку отправляем файлом как есть: перерисовка оставила бы один кадр. */
export async function uploadExerciseAnimation(name: string, file: File): Promise<string> {
  const r = await fetch(`${EXERCISE_MEDIA_PATH.slice(0, -1)}?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
  });
  if (!r.ok) throw new Error(`upload failed: ${r.status}`);
  return (await r.json()).url as string;
}
