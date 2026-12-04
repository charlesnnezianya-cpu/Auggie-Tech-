import type { Request, Response } from 'express';
import handler from '../index.js';

export default function cjProductsHandler(req: Request, res: Response) {
  return handler(req, res);
}
