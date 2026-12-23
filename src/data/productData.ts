import type { SyntheticEvent } from 'react';
import { Product } from '../types';

export const auggieProduct: Product = {
  id: 'auggie-laser-battle-set',
  name: "Children's Laser Battle Gun & Projection Toy Set",
  description:
    'Interactive infrared laser battle blaster and projection arcade set designed for ages 7–14. Includes two RX-05 blasters in Red & Blue and a rotating projection unit with interchangeable target slides.',
  specs: [
    { label: 'Model / SKU', value: 'RX-05 Dual Blaster & Projection Set' },
    { label: 'Age Group', value: '7–14 Years' },
    { label: 'Special Features', value: 'Infrared Sensing & Target Projection Function' },
    { label: 'Game Modes', value: '4 Ways to Play (Solo Projection, Head-to-Head & Co-Op)' },
    { label: 'Target Slides', value: '4 Interchangeable Slides (Shark, Dinosaur, Astronaut Duck, Robot)' },
    { label: 'Blaster Capacity', value: '6-Shot Simulated Infrared Blaster with LED & Sound Effects' },
    { label: 'Materials', value: 'Plastic & Electronic Components' },
    { label: 'Box Dimensions', value: '180 × 180 × 235 mm (Color Box)' },
    { label: 'Packaged Weight', value: '1,000g net / 1,020g gross' },
    { label: 'Power Requirement', value: 'Blasters & Projector require AA/AAA batteries (not included)' },
  ],
  compatibility: [
    {
      category: 'Interactive Projection Arcade',
      items: [
        '4 interchangeable image slides for varied targets and sound effects',
        'Rotatable front lens to sharpen wall or surface projections',
        'Built-in digital LED scoring display on base unit',
      ],
    },
    {
      category: '2-Player Laser Battle System',
      items: [
        'Includes Red & Blue RX-05 infrared blasters for team or solo play',
        'Safe infrared sensing technology with no visible laser beams',
        'Multi-mode selector and 6-shot capacity with realistic sound FX',
      ],
    },
    {
      category: 'Skill Building & Box Contents',
      items: [
        'Exercises hand-eye coordination, visual perception & logical thinking',
        'Engineered for kids and teens aged 7–14 years',
        'Includes 1× Projection Base, 2× Blasters (Red & Blue) & Target Slides',
      ],
    },
  ],
};

/**
 * Real, verified supplier HTTPS product images (HTTP 200 confirmed on CJdropshipping CDN)
 * paired with matching local copies in public/images/ served at /images/* as resilient fallbacks.
 */
export const VERIFIED_PRODUCT_IMAGES = {
  main: 'https://cf.cjdropshipping.com/quick/product/026a3ae8-fa2c-442e-a2b3-f5adb655df81.jpg',
  arcade: 'https://cf.cjdropshipping.com/quick/product/0523ab4a-fb23-4de6-9207-97886be3fefa.jpg',
  blasters: 'https://oss-cf.cjdropshipping.com/product/2026/12/08/10/f742a4bf-ce1d-4b76-afb6-2a685e846a6e.jpg',
  colors: 'https://oss-cf.cjdropshipping.com/product/2026/12/08/07/23b0c2d9-9bc0-4407-b486-7be5eb66aeab_trans.jpeg',
  kit: 'https://cf.cjdropshipping.com/quick/product/9460a61f-a499-42cf-b74a-2eaeb7aa379a.jpg',
  detail: 'https://cf.cjdropshipping.com/quick/product/1d9eca52-9543-454e-9780-1cb7a9ee12b1.jpg',
} as const;

export const VERIFIED_LOCAL_FALLBACKS = {
  main: '/images/cjyd_main.jpg',
  arcade: '/images/cjyd_arcade.jpg',
  blasters: '/images/cjyd_blasters.jpg',
  colors: '/images/cjyd_colors.jpeg',
  kit: '/images/cjyd_kit.jpg',
  detail: '/images/cjyd_detail.jpg',
} as const;

const REMOTE_TO_LOCAL_FALLBACK: Record<string, string> = {
  [VERIFIED_PRODUCT_IMAGES.main]: VERIFIED_LOCAL_FALLBACKS.main,
  [VERIFIED_PRODUCT_IMAGES.arcade]: VERIFIED_LOCAL_FALLBACKS.arcade,
  [VERIFIED_PRODUCT_IMAGES.blasters]: VERIFIED_LOCAL_FALLBACKS.blasters,
  [VERIFIED_PRODUCT_IMAGES.colors]: VERIFIED_LOCAL_FALLBACKS.colors,
  [VERIFIED_PRODUCT_IMAGES.kit]: VERIFIED_LOCAL_FALLBACKS.kit,
  [VERIFIED_PRODUCT_IMAGES.detail]: VERIFIED_LOCAL_FALLBACKS.detail,
};

export const VERIFIED_GALLERY_IMAGES: readonly string[] = [
  VERIFIED_PRODUCT_IMAGES.main,
  VERIFIED_PRODUCT_IMAGES.arcade,
  VERIFIED_PRODUCT_IMAGES.kit,
  VERIFIED_PRODUCT_IMAGES.colors,
  VERIFIED_PRODUCT_IMAGES.blasters,
  VERIFIED_PRODUCT_IMAGES.detail,
];

export function isValidImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https:\/\//i.test(trimmed) || /^\/images\//i.test(trimmed);
}

/**
 * Resilient image error handler:
 * 1. Tries the exact matching local verified copy in /images/* (or preferredFallback).
 * 2. Falls back once to /images/cjyd_main.jpg if still failing.
 * 3. Guards via dataset.fallbackStep so it can never loop infinitely.
 */
export function handleProductImageError(
  event: SyntheticEvent<HTMLImageElement>,
  preferredFallback?: string,
  onFinalFailure?: (img: HTMLImageElement) => void
): void {
  const img = event.currentTarget;
  const currentSrc = img.getAttribute('src') || '';
  const step = Number(img.dataset.fallbackStep || '0');

  if (step === 0) {
    const mappedLocal = REMOTE_TO_LOCAL_FALLBACK[currentSrc];
    const nextSrc = preferredFallback || mappedLocal || VERIFIED_LOCAL_FALLBACKS.main;
    if (nextSrc && nextSrc !== currentSrc) {
      img.dataset.fallbackStep = '1';
      img.src = nextSrc;
      return;
    }
  }

  if (step <= 1 && currentSrc !== VERIFIED_LOCAL_FALLBACKS.main) {
    img.dataset.fallbackStep = '2';
    img.src = VERIFIED_LOCAL_FALLBACKS.main;
    return;
  }

  img.dataset.fallbackStep = '3';
  if (onFinalFailure) {
    onFinalFailure(img);
  }
}

