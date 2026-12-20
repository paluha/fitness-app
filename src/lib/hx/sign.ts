import crypto from 'crypto';

/**
 * Короткоживущие подписанные ссылки на файлы и отчёты раздела «Здоровье».
 *
 * Зачем: приложение на iPhone открывает файлы в Safari (window.open), а
 * там нет сессии приложения. Ссылка несёт userId, срок и подпись секретом
 * сервера — подделать её или продлить нельзя, через 10 минут она мёртвая.
 */

const secret = () => process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || '';

const canonical = (p: Record<string, string>) =>
  Object.keys(p).filter(k => k !== 'sig').sort().map(k => `${k}=${p[k]}`).join('&');

const mac = (s: string) => crypto.createHmac('sha256', secret()).update(s).digest('base64url');

/** Параметры + срок + подпись → строка запроса. */
export function signParams(params: Record<string, string>, ttlSec = 600): string {
  if (!secret()) throw new Error('NEXTAUTH_SECRET не задан');
  const p = { ...params, exp: String(Math.floor(Date.now() / 1000) + ttlSec) };
  return new URLSearchParams({ ...p, sig: mac(canonical(p)) }).toString();
}

/** userId из подписанной ссылки или null, если подписи нет, она чужая или срок вышел. */
export function verifiedUser(search: URLSearchParams): string | null {
  const sig = search.get('sig');
  const u = search.get('u');
  const exp = Number(search.get('exp'));
  if (!sig || !u || !Number.isFinite(exp) || !secret()) return null;
  if (exp < Date.now() / 1000) return null;
  const p: Record<string, string> = {};
  search.forEach((v, k) => { p[k] = v; });
  const want = Buffer.from(mac(canonical(p)));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? u : null;
}
