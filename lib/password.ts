import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { promisify } from "util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

export const MIN_PASSWORD_LENGTH = 8;

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

/**
 * Встроенный scrypt вместо bcrypt: тот тянет нативную сборку, а прод — VPS на
 * 2 ГБ, где каждая пересборка при деплое стоит времени и памяти.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

/**
 * Сравнение только timingSafeEqual: обычное сравнение строк выходит из цикла
 * на первом несовпадении и тем самым выдаёт длину совпавшего префикса.
 */
export async function verifyPassword(
  password: string,
  stored: string | null,
): Promise<boolean> {
  if (!stored) return false;

  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length !== KEY_LENGTH) return false;

  const salt = Buffer.from(saltHex, "hex");
  if (salt.length !== SALT_BYTES) return false;

  const actual = await scryptAsync(password, salt, KEY_LENGTH);
  return timingSafeEqual(actual, expected);
}
