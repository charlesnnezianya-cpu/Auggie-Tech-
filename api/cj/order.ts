import type { Request, Response } from 'express';
import handler from '../index.js';

export default function cjOrderHandler(req: Request, res: Response) {
  return handler(req, res);
}
