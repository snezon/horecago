/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(self)",
          },
          {
            // Защита от XSS/clickjacking с разрешением Telegram/MAX Mini Apps и Яндекс.Метрики (вкл. Вебвизор и карту кликов)
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' https://telegram.org https://st.max.ru https://mc.yandex.ru https://mc.yandex.com https://yastatic.net",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              "connect-src 'self' https://mc.yandex.ru https://mc.yandex.com wss://mc.yandex.ru wss://mc.yandex.com",
              "child-src 'self' blob: https://mc.yandex.ru https://mc.yandex.com",
              "frame-src 'self' blob: https://mc.yandex.ru https://mc.yandex.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org https://max.ru https://*.max.ru https://metrika.yandex.ru https://metrika.yandex.by https://metrica.yandex.com https://metrica.yandex.com.tr https://webvisor.com https://*.webvisor.com",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
