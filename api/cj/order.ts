import type { Request, Response } from 'express';
import { cjClient } from '../../server/cjClient.js';
import { verifyAdminToken } from '../../server/auth.js';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') {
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
        success: false,
        cjConfigured: false,
        message: 'CJ_API_KEY environment variable is not configured on server.',
      });
    }

    const orderData = req.body || {};
    const vid = orderData.vid ? String(orderData.vid).trim() : '';
    if (!vid) {
      return res.status(400).json({
        success: false,
        error: 'A valid CJ variant ID (vid) is required for order creation.',
      });
    }

    const cjResult = await cjClient.createOrder({
      orderNumber: orderData.orderNumber || orderData.orderRef,
      shippingCustomerName: orderData.shippingCustomerName || orderData.receiverName || orderData.customerName,
      receiverName: orderData.receiverName || orderData.customerName,
      shippingPhone: orderData.shippingPhone || orderData.phone,
      shippingAddress: orderData.shippingAddress || orderData.address,
      shippingCity: orderData.shippingCity || orderData.city,
      shippingProvince: orderData.shippingProvince || orderData.state,
      shippingCountryCode: orderData.shippingCountryCode || orderData.countryCode || 'US',
      shippingCountry: orderData.shippingCountry || orderData.country || 'United States',
      fromCountryCode: orderData.fromCountryCode || 'CN',
      logisticName: orderData.logisticName || 'CJ Packet Ordinary',
      shippingZip: orderData.shippingZip || orderData.postalCode,
      email: orderData.email,
      productName: orderData.productName,
      quantity: Number(orderData.quantity) || 1,
      unitPrice: Number(orderData.unitPrice) || 0,
      vid,
      sku: orderData.sku,
    });

    if (!cjResult.success) {
      return res.status(400).json({
        success: false,
        cjConfigured: true,
        error: cjResult.message || 'CJdropshipping rejected order creation',
        data: cjResult,
      });
    }

    return res.status(200).json({
      success: true,
      cjConfigured: true,
      data: cjResult,
    });
  } catch (err: any) {
    console.error('[CJ Order Vercel API Error]:', err);
    return res.status(500).json({
      success: false,
      cjConfigured: cjClient.hasApiKey(),
      error: err.message || 'Failed to submit order to CJdropshipping',
    });
  }
}
