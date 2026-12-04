/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        washi: '#F5EFE6', // 和纸底色
        night: '#0E0C0B', // 暗房
        paper: '#FBF8F3', // 卡片
        ink: '#211C19', // 墨
        'ink-soft': '#6B625B',
        line: '#E3D9CC',
        sakura: '#E9A3B5', // 樱花粉
        'sakura-soft': '#F6DDE3',
        enji: '#A8344A', // 胭脂
        glow: '#7fb0ff', // 首页粒子树根部的蓝光
        'glow-soft': '#cfe0ff',
      },
      fontFamily: {
        serif: ['"Noto Serif SC"', '"Songti SC"', 'serif'],
        display: ['"Cormorant Garamond"', '"Noto Serif SC"', 'serif'],
        sans: ['-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Hiragino Sans GB"', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
