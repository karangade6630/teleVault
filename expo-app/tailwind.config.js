/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./index.js', './src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // Google Drive (Material 3) neutrals and blue. Re-mapping slate/sky restyles every screen consistently.
        slate: {
          50: '#F8FAFD',
          100: '#F0F4F9',
          200: '#E1E5EA',
          300: '#C4C7C5',
          400: '#8E918F',
          500: '#747775',
          600: '#444746',
          700: '#303134',
          800: '#2D2F31',
          900: '#1E1F20',
          950: '#131314',
        },
        sky: {
          50: '#EEF4FE',
          100: '#D3E3FD',
          200: '#C2E7FF',
          300: '#A8C7FA',
          400: '#7CACF8',
          500: '#4C8DF6',
          600: '#0B57D0',
          700: '#0842A0',
          800: '#062E6F',
          900: '#041E49',
          950: '#001D35',
        },
        telegram: {
          50: '#F0F9FF',
          400: '#38BDF8',
          500: '#2AABEE',
          600: '#0284C7',
          700: '#0369A1',
        },
        vault: {
          bgLight: '#F8FAFC',
          surfaceLight: '#FFFFFF',
          bgDark: '#090D16',
          surfaceDark: '#111827',
          elevatedDark: '#1E293B',
        },
      },
    },
  },
  plugins: [],
};
