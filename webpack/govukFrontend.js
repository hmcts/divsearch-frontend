const path = require('path');

const CopyWebpackPlugin = require('copy-webpack-plugin');

const root = path.dirname(require.resolve('govuk-frontend'));
const assets = path.join(root, 'assets');

const copyGovukAssets = new CopyWebpackPlugin({
  patterns: [{ from: assets, to: 'assets' }],
});

module.exports = {
  plugins: [copyGovukAssets],
};
