const app = require('./app');

const port = process.env.PORT || 3000;
const server = app.listen(port, (err) => {
  if (err) throw err;
  console.log(`Shopping site listening on port ${port}`);
});

// Finish in-flight requests when the instance is scaled in or restarted.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
