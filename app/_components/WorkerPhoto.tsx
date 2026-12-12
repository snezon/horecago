"use client";
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";

/**
 * Фото работника. Размеры — явными классами, а не `w-${size}`: Tailwind
 * собирает классы по исходному тексту и собранную строку не видит, поэтому
 * такой размер молча не применился бы вовсе.
 *
 * Не `next/image`: файлы лежат в своём каталоге и отдаются нашим же
 * маршрутом, оптимизатору тут нечего делать.
 */
const SIZES = {
  sm: "w-9 h-9 text-sm",
  md: "w-10 h-10",
  lg: "w-20 h-20 text-2xl",
} as const;

export function WorkerPhoto({
  url,
  name,
  size = "md",
}: {
  url: string | null | undefined;
  name: string | null | undefined;
  size?: keyof typeof SIZES;
}) {
  const [failed, setFailed] = useState(false);
  const box = SIZES[size];

  if (!url || failed) {
    return (
      <div
        className={`${box} rounded-full bg-ink-900 text-accent-400 font-semibold inline-flex items-center justify-center shrink-0`}
      >
        {(name ?? "?").charAt(0).toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={url}
      alt={name ?? "Фото"}
      onError={() => setFailed(true)}
      className={`${box} rounded-full object-cover shrink-0 bg-ink-100`}
    />
  );
}
