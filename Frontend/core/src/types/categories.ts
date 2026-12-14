// =================================================================
// ARCHIVO 1: /src/types/categories.ts (NUEVO ARCHIVO)
// =================================================================
export interface Category {
  id: string;
  name: string;
  station_id?: string;
  station_name?: string;
  tracks_stock: boolean;
  image_url?: string;
}