export interface Product {
  id: string;
  name: string;
  description: string;
  basePrice: number;
  specs: { label: string; value: string }[];
  compatibility: { category: string; items: string[] }[];
}
