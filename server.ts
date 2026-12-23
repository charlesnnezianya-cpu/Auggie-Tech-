import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createApiApp } from './server/createApiApp.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = createApiApp();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Auggie Tech Server] Running on http://localhost:${PORT}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.warn('[Auggie Tech Server] Handled unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Auggie Tech Server] Handled uncaught exception:', err);
});

startServer().catch((err) => {
  console.error('[Auggie Tech Server] Failed to start:', err);
});
