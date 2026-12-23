import { cache } from "react";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { PRODUCT_IDS } from "@/data/catalog";
import { enRango, rangoActual } from "@/lib/rango";

/** Una fila de la Carga Radar (sap_sell_in_records) con las columnas que leen los dashboards. */
export interface FilaSellIn {
  readonly location_id: string;
  readonly product_id: string;
  readonly variant_id: string | null;
  readonly quantity_kg: number;
  readonly date_of_sale: string;
}

/**
 * Todas las filas de la Carga Radar de un producto, UNA vez por request.
 *
 * El dashboard de DIENN arma tres cortes (Global y cada ciudad) y cada uno
 * llama a una docena de funciones que leían la tabla completa por su cuenta:
 * decenas de lecturas paginadas de las mismas filas en cada carga de la
 * página. Con `cache` de React la primera llamada del request hace la lectura
 * y las demás reciben la misma promesa. Fuera de un render de React (Route
 * Handlers) `cache` no memoiza y simplemente lee, como antes.
 *
 * Las filas vienen ordenadas por fecha (y por id dentro de la misma fecha,
 * que es el orden en que las trae fetchAllRows), igual que las consultas que
 * pedían `.order("date_of_sale")`. Son de solo lectura porque se comparten
 * entre funciones: quien necesite reordenar debe copiar primero.
 */
const leerSellIn = cache(async (productId: string): Promise<readonly FilaSellIn[]> => {
  const supabase = createSupabaseServiceClient();
  const filas = await fetchAllRows<FilaSellIn>(() =>
    supabase
      .from("sap_sell_in_records")
      .select("location_id, product_id, variant_id, quantity_kg, date_of_sale")
      .eq("product_id", productId)
  );
  const normalizadas = filas.map((f) => ({ ...f, quantity_kg: Number(f.quantity_kg) }));
  // sort es estable: dentro de una misma fecha se conserva el orden por id.
  normalizadas.sort((a, b) => (a.date_of_sale < b.date_of_sale ? -1 : a.date_of_sale > b.date_of_sale ? 1 : 0));
  return Object.freeze(normalizadas);
});

/** Las filas del producto dentro del rango de fechas elegido en el dashboard. */
export async function getSellInFilas(productId: string): Promise<readonly FilaSellIn[]> {
  const filas = await leerSellIn(productId);
  return rangoActual() ? filas.filter((f) => enRango(f.date_of_sale)) : filas;
}

/** Las filas de varios productos juntas (p. ej. Panquecitas + Harina PAN). */
export async function getSellInFilasDe(productIds: readonly string[]): Promise<readonly FilaSellIn[]> {
  const porProducto = await Promise.all(productIds.map((id) => getSellInFilas(id)));
  return porProducto.flat();
}

/** Último día con venta de cualquier producto dentro del rango elegido. null = sin datos. */
export async function getUltimoDiaRadar(): Promise<string | null> {
  const filas = await getSellInFilasDe([PRODUCT_IDS.PANQUECITAS, PRODUCT_IDS.HARINA_PAN]);
  let ultimo: string | null = null;
  for (const f of filas) {
    const dia = f.date_of_sale.slice(0, 10);
    if (ultimo === null || dia > ultimo) ultimo = dia;
  }
  return ultimo;
}
