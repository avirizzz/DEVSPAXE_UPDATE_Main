// Theme colours are hex CSS variables (they swap per light/dark theme), and
// Tailwind can't apply an opacity modifier to a bare `var(--x)` — classes
// like `bg-primary/10` or `border-primary/30` were silently generated as
// nothing at all. color-mix() with the <alpha-value> placeholder makes every
// opacity modifier work against any variable, in both themes.
const themed = (name) => `color-mix(in srgb, var(--${name}) calc(<alpha-value> * 100%), transparent)`;

export default {
  darkMode: ['class', '[data-theme="dark"]'],
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: themed('paper'),
        surface: themed('surface'),
        'surface-sunk': themed('surface-sunk'),
        ink: themed('ink'),
        'ink-soft': themed('ink-soft'),
        'ink-muted': themed('ink-muted'),
        divider: themed('divider'),
        'divider-strong': themed('divider-strong'),
        accent: themed('accent'),
        'accent-ink': themed('accent-ink'),
        'accent-wash': themed('accent-wash'),
        danger: themed('danger'),
        'danger-wash': themed('danger-wash'),
        rail: themed('rail'),
        'rail-ink': themed('rail-ink'),
        'rail-ink-dim': themed('rail-ink-dim'),

        /* Legacy aliases so untouched components keep rendering while the
           overhaul rolls through them surface by surface. */
        'app-bg': themed('paper'),
        'sidebar-bg': themed('surface'),
        'surface-bg': themed('surface'),
        'surface-hover': themed('surface-sunk'),
        'primary-text': themed('ink'),
        'app-border': themed('divider'),
        'app-border-strong': themed('divider-strong'),
        primary: themed('accent'),
        secondary: themed('accent'),
      },
      fontFamily: {
        sans: ['Recursive', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        code: ['Recursive', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        label: ['11px', { lineHeight: '1.4', letterSpacing: '0.14em' }],
      },
      borderRadius: {
        none: '0',
        DEFAULT: '2px',
        sm: '2px',
      },
      transitionTimingFunction: {
        axis: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    },
  },
  plugins: [],
}
