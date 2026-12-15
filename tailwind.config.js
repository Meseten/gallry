import animate from 'tailwindcss-animate';

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        accent: 'var(--accent-primary)',
        bgBase: 'var(--bg-base)',
        bgCard: 'var(--bg-card)',
        textMain: 'var(--text-main)',
        textMuted: 'var(--text-muted)',
        borderSubtle: 'var(--border-subtle)',
      }
    },
  },
  plugins: [animate],
}
