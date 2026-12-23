import { VARIANT_IDS } from "@/data/catalog";

export type Presentacion = "400g" | "800g";

/** Presentación de Panquecitas de una variante, o null si es de otro producto. */
export function presentacionFromVariant(variantId: string | null): Presentacion | null {
  if (variantId === VARIANT_IDS.PANQ_04KG_BULTO || variantId === VARIANT_IDS.PANQ_04KG_UNIDAD) return "400g";
  if (variantId === VARIANT_IDS.PANQ_08KG_BULTO || variantId === VARIANT_IDS.PANQ_08KG_UNIDAD) return "800g";
  return null;
}
