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
