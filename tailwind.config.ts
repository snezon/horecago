import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Monaco", "Consolas", "monospace"],
      },
      colors: {
        // Чистая светлая data-first база
        ink: {
          50: "#F6F7F6",
          100: "#ECEFED",
          200: "#DDE2DF",
          300: "#C5CEC9",
          400: "#8F9B95",
          500: "#616E68",
          600: "#47524D",
          700: "#303834",
          800: "#1F2522",
          900: "#131715",
          950: "#0A0D0C",
        },
        // Главный брендовый акцент Horeca.tech — глубокий Transformative Teal
        accent: {
          50: "#EEF8F9",
          100: "#D5EEF0",
          200: "#AEDDE1",
          300: "#78C4CC",
          400: "#3CA3AE",
          500: "#0E6B75",
          600: "#0B555E",
          700: "#084249",
        },
        // Акцент экономии, роста и подтверждённых проверок
        mint: {
          50: "#ECFDF5",
          100: "#D1FAE5",
          200: "#A7F3D0",
          300: "#6EE7B7",
          500: "#10B981",
          700: "#047857",
          900: "#064E3B",
        },
        // Сигнал аномалий / экстрастаффа / рисков СБ
        signal: {
          50: "#FFF1F2",
          100: "#FFE4E6",
          200: "#FECDD3",
          500: "#E5484D",
          600: "#DC2626",
          700: "#B91C1C",
        },
      },
      boxShadow: {
        pill: "0 8px 30px -8px rgb(19 23 21 / 0.10), 0 1px 2px 0 rgb(19 23 21 / 0.05)",
        card: "0 1px 2px 0 rgb(19 23 21 / 0.03), 0 4px 16px -6px rgb(19 23 21 / 0.05)",
        "card-hover": "0 10px 28px -8px rgb(19 23 21 / 0.10), 0 2px 6px -1px rgb(19 23 21 / 0.04)",
      },
    },
  },
  plugins: [],
};
export default config;
