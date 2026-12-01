module.exports = async () => {
  await globalThis.__MONGO__?.stop();
};
