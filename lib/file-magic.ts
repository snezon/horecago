/**
 * Проверка magic bytes (сигнатур) загружаемых файлов, чтобы не доверять
 * исключительно расширению и заголовку Content-Type от клиента.
 */
export function matchesFileMagic(buf: Buffer, ext: string): boolean {
  if (buf.length < 4) return false;
  const e = ext.toLowerCase();

  if (e === ".pdf") {
    return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46; // %PDF
  }
  if (e === ".jpg" || e === ".jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (e === ".png") {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (e === ".webp") {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (e === ".heic" || e === ".heif") {
    return buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp";
  }
  if (e === ".docx" || e === ".xlsx") {
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05); // PK..
  }
  if (e === ".doc") {
    return (
      buf.length >= 8 &&
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0
    );
  }
  return false;
}

/** Проверяет, что буфер является валидным JPEG, PNG, WEBP, HEIC или PDF (для OCR). */
export function isValidScanBuffer(buf: Buffer): boolean {
  return (
    matchesFileMagic(buf, ".jpg") ||
    matchesFileMagic(buf, ".png") ||
    matchesFileMagic(buf, ".webp") ||
    matchesFileMagic(buf, ".heic") ||
    matchesFileMagic(buf, ".pdf")
  );
}
