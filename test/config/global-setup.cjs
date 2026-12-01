const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

/** One throwaway replica set per run: transactions need it, and no real database is touched. */
module.exports = async () => {
  const server = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  globalThis.__MONGO__ = server;
  process.env.TEST_MONGO_BASE = server.getUri();
};
