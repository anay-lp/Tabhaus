/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './panel.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        panel: 'var(--panel)',
        raise: 'var(--raise)',
        line: 'var(--line)',
        ink: 'var(--ink)',
        mute: 'var(--mute)',
        accent: 'var(--accent)',
        ember: 'var(--ember)',
        'accent-ink': 'var(--accent-ink)',
        'accent-soft': 'var(--accent-soft)',
        ok: 'var(--ok)',
        warn: 'var(--warn)',
        'warn-soft': 'var(--warn-soft)',
        bad: 'var(--bad)',

        obsidian: {
          950: '#09090b',
          900: '#0f1014',
          850: '#14151b',
          800: '#1a1c24',
          700: '#272935',
        },
      },
    },
  },
  plugins: [],
};
