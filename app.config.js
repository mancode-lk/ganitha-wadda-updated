module.exports = ({ config }) => ({
  ...config,
  plugins: [...(config.plugins || []), ["./plugins/withDevNetwork", { enabled: process.env.APP_VARIANT === "development" }]],
});
