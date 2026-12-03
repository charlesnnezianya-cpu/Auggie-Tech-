import type { Request, Response } from 'express';
import { createApiApp } from '../server/createApiApp.js';

let app: ReturnType<typeof createApiApp> | null = null;

export default function handler(req: Request, res: Response) {
  try {
    if (!app) {
      app = createApiApp();
    }
    return app(req, res);
  } catch (err: any) {
    console.error('[Vercel API Handler Error]:', err);
    if (!res.headersSent) {
      return res.status(500).json({
        error: err?.message || 'Internal server error initializing API handler.',
      });
    }
  }
}
