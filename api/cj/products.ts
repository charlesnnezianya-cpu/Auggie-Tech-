import type { Request, Response } from 'express';
import { cjClient } from '../../server/cjClient.js';
import { verifyAdminToken } from '../../server/auth.js';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized. Admin sign-in required.' });
  }

  try {
    if (!cjClient.hasApiKey()) {
      return res.status(200).json({
        configured: false,
        message: 'CJ_API_KEY environment variable is not set on server.',
        list: [],
      });
    }

    const keyword = (req.query.keyword as string) || 'wireless charger';
    const page = Number(req.query.page) || 1;
    const size = Number(req.query.size) || 10;
    const result = await cjClient.searchProducts(keyword, page, size);
    return res.status(200).json({
      configured: true,
      data: result,
    });
  } catch (err: any) {
    return res.status(500).json({
      configured: cjClient.hasApiKey(),
      error: err.message || 'Failed to retrieve products from CJdropshipping',
    });
  }
}
