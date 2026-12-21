import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { getConfig } from './config.js';
import { connectDb } from './db.js';
import { seedAdmin } from './seed.js';

// Load the repo-root .env when present (Node 20.12+ built-in, no dotenv needed).
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on the real environment.
}

const config = getConfig();
await connectDb(config.mongodbUri);

if (await seedAdmin({ email: config.adminEmail, password: config.adminPassword })) {
  console.log(`Seeded admin ${config.adminEmail}`);
}

createApp().listen(config.port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${config.port}`);
});
