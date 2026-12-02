import { Product } from '../types';

export const auggieProduct: Product = {
  id: 'auggie-3in1-station',
  name: '3-in-1 Magnetic Wireless Charging Station',
  description: 'Charge your smartphone, smartwatch, and wireless earbuds simultaneously with precision magnetic alignment and intelligent power distribution.',
  basePrice: 79.99,
  specs: [
    { label: 'Input Power', value: '9V/2A, 12V/2.5A (USB-C Power Delivery)' },
    { label: 'Smartphone Output', value: '15W / 10W / 7.5W / 5W Max' },
    { label: 'Smartwatch Output', value: '3W Max' },
    { label: 'Wireless Earbuds Output', value: '5W Max' },
    { label: 'Foldable Dimensions', value: '150 x 70 x 22 mm' },
    { label: 'Net Weight', value: '215g' },
    { label: 'Materials', value: 'Aerospace-Grade Aluminum Alloy & Fireproof ABS' },
  ],
  compatibility: [
    {
      category: 'Smartphones',
      items: [
        'iPhone 16, 15, 14, 13, 12 Series (MagSafe & Qi2)',
        'Samsung Galaxy S25 / S24 / S23 / S22 Series',
        'All Qi-Enabled Wireless Smartphones'
      ]
    },
    {
      category: 'Smartwatches',
      items: [
        'Apple Watch Ultra 2 / Ultra',
        'Apple Watch Series 10 / 9 / 8 / 7 / SE',
        'Compatible Magnetic Watch Charging Modules'
      ]
    },
    {
      category: 'Wireless Earbuds',
      items: [
        'AirPods Pro (1st & 2nd Gen, MagSafe)',
        'AirPods 3 / AirPods 4 with ANC',
        'Galaxy Buds 3 Pro / Buds 2 Pro',
        'All Qi-Compatible Earbud Cases'
      ]
    }
  ]
};
