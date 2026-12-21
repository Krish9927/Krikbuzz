import { createApp } from './app.js';

const port = Number(process.env.PORT) || 4000;

createApp().listen(port, () => {
  console.log(`Krikbuzz server listening on http://localhost:${port}`);
});
