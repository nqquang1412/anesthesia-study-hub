// ds-metrics đối chiếu từng cảnh báo với nợ đã có, kể cả trong src/features.
export default {
  plugins: ['stylelint-declaration-strict-value'],
  rules: {
    'scale-unlimited/declaration-strict-value': [
      ['/^(?:[a-z-]+-)?color$/', 'z-index', '/^border(?:-[a-z-]+)?-radius$/', 'font-size'],
      { ignoreFunctions: false, ignoreValues: ['inherit', 'currentColor', 'transparent', '0'] },
    ],
  },
};
