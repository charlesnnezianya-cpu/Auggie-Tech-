import type { Request, Response } from 'express';
import { cjClient } from '../../server/cjClient.js';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const status = await cjClient.checkStatus();
    return res.status(200).json(status);
  } catch (err: any) {
    return res.status(500).json({
      configured: cjClient.hasApiKey(),
      authenticated: false,
      error: err.message || 'Internal server error checking CJ status',
    });
  }
}
