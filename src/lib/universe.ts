import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { cache } from "react";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { getSellInFilas } from "@/lib/sell-in";
import { LOCATION_COLUMNS, LOCATION_COLUMNS_COMPLETO } from "@/lib/location-columns";
import type { Location } from "@/types";

// Sectores de venta piloto evaluados por DIENN para el modelo de escalamiento
// (ver "Cambios en app Panquecitas - Versión Ale" — antes se clasificaba por
// centro poblado (Cumaná/Marigüitar/Güirintal vs Cabudare); ahora se clasifica
// por Oficina de Venta, para que Cumaná, Marigüitar y Güirintal (todos
// atendidos por la oficina "CUMANA") queden en un solo sector, y todo lo
// atendido por la oficina "BARQUISIMETO ESTE" quede en el otro. El universo
// de PDVs es dinámico: toda location cuya oficina_venta caiga en uno de estos
// sectores, no un conteo fijo.
//
// Las constantes puras (sin dependencia de Supabase) viven en src/lib/sectors.ts
// para poder importarse también desde Client Components.
export {
  CUMANA_SECTOR,
  BARQUISIMETO_SECTOR,
  PILOT_SECTORS,
  SECTOR_LABELS,
  sectorGroup,
  isExcludedDistribuidor,
  type Sector,
} from "@/lib/sectors";

import { sectorGroup as _sectorGroup, isExcludedDistribuidor as _isExcludedDistribuidor } from "@/lib/sectors";

// El universo tiene además dimensión de TIEMPO: cada cliente cuenta desde su
// fecha_incorporacion (alta) y hasta su fecha_baja, ambas fijadas por la carga
// de la cartera. Para cualquier cálculo por período hay que recortar con
// vigentesAl(universo, cierreDelBucket). Ver src/lib/cohortes.ts.
export {
  COHORTE_FUERA_DE_CARTERA,
  MVP_INICIO,
  cohorteDeAlta,
  esFueraDeCartera,
  estabaIncorporado,
  vigentesAl,
} from "@/lib/cohortes";

import { esFueraDeCartera as _esFueraDeCartera } from "@/lib/cohortes";
import { fechaCorte } from "@/lib/rango";

/**
 * PDVs de los sectores piloto, SIN el filtro de cartera: incluye los marcados
 * como "Fuera de cartera" (ver COHORTE_FUERA_DE_CARTERA en cohortes.ts).
 *
 * Solo lo usan las métricas de VOLUMEN. Para población, tasas y cualquier
 * denominador va getUniverseLocations(), que sí los excluye.
 */
// Memoizada por request con `cache` de React: el dashboard de DIENN la llamaba
// decenas de veces por carga (cada función de cada corte de ciudad), y cada
// llamada eran 3 páginas de `locations`. Fuera de un render de React (Route
// Handlers) no memoiza. Quien la usa filtra o mapea la lista, nunca la muta.
export const getVolumenLocations = cache(async function getVolumenLocations(): Promise<Location[]> {
  const supabase = createSupabaseServiceClient();

  // segmento_cliente (migration 016) y fecha_incorporacion/cohorte (020) son
  // columnas nuevas. Si alguna todavía no se corrió, la query falla completa y
  // el dashboard se queda sin datos, así que se reintenta con la lista base en
  // vez de devolver vacío. Sin fecha_incorporacion todos quedan vigentes desde
  // siempre, o sea el comportamiento anterior al migration 020.
  //
  // El acumulador va como unknown[] a propósito: supabase-js deriva el tipo de
  // la fila del string del .select(), así que los dos intentos devuelven formas
  // distintas (una con segmento_cliente y otra sin) y no son asignables entre
  // sí. El cast a Location[] de abajo es el mismo que ya se hacía.
  //
  // Paginado obligatorio: `locations` superó las 1000 filas al ampliarse la
  // cartera (1112 en agosto 2026) y PostgREST corta ahí sin avisar. Sin
  // paginar, el dashboard calculaba sobre 1000 de 1112 clientes y el volumen
  // de los 112 restantes desaparecía de TODAS las métricas — el total de
  // Radar bajaba cada vez que la cartera crecía. Ver fetch-all.ts.
  let rows: unknown[] | null = null;

  try {
    rows = await fetchAllRows<unknown>(() => supabase.from("locations").select(LOCATION_COLUMNS_COMPLETO));
  } catch {
    rows = await fetchAllRows<unknown>(() => supabase.from("locations").select(LOCATION_COLUMNS));
  }

  // Filtrado en JS (no en la query) porque oficina_venta puede venir en
  // distinta capitalización según la carga — ver sectorGroup(). Además se
  // excluyen las distribuidoras intermediarias conocidas (ver
  // isExcludedDistribuidor) aunque su oficina_venta caiga en un sector piloto.
  return ((rows ?? []) as Location[]).filter(
    (l) => _sectorGroup(l.oficina_venta) !== null && !_isExcludedDistribuidor(l.sap_code)
  );
});

/**
 * Universo total seleccionado de PDVs (k): la CARTERA del piloto en los
 * sectores piloto.
 *
 * Es la cartera completa, sin recortar por fecha — el consumidor decide a qué
 * corte la acota con vigentesAl(). Para las tarjetas de "ahora mismo" el corte
 * es hoy, así que la lista completa ya es la correcta; para las series
 * temporales hay que recortar bucket por bucket.
 *
 * Deja fuera a los clientes marcados "Fuera de cartera": venden y su volumen
 * se documenta (ver getVolumenLocations), pero no son población y no pueden
 * entrar en ningún denominador.
 */
export async function getUniverseLocations(): Promise<Location[]> {
  const locations = await getVolumenLocations();
  // Los dados de baja hasta el cierre del rango elegido (hoy, si no hay rango)
  // tampoco son población. Se sacan aquí y no con vigentesAl en cada consumidor
  // porque muchas tarjetas leen la cartera sin recortar por fecha. Con el
  // cierre del rango, al consultar agosto-septiembre después del arranque del
  // MVP siguen contando los clientes que eran cartera entonces.
  const corte = fechaCorte();
  return locations.filter(
    (l) => !_esFueraDeCartera(l.cohorte) && !(l.fecha_baja && l.fecha_baja.slice(0, 10) <= corte)
  );
}

interface SellInFilter {
  from?: string;
  to?: string;
}

/** Suma de sell-in (kg) por PDV para un producto dado, en el rango dado. */
export async function getSellInTotalsByLocation(
  productId: string,
  filter?: SellInFilter
): Promise<Map<string, number>> {
  const supabase = createSupabaseServiceClient();

  // Paginado: PostgREST corta las respuestas (1000 filas por defecto en
  // Supabase) y sap_sell_in_records supera ese tope con pocos meses de carga
  // (una fila por cliente + presentación + mes). Sin paginar, los totales
  // salían incompletos en silencio.
  //
  // Vía fetchAllRows y NO con un paginado a mano: antes se ordenaba por
  // `location_id`, que en esta tabla NO es único (hay muchas filas por
  // cliente). Con una clave de orden no única PostgREST no garantiza el mismo
  // orden entre una página y la siguiente, así que el paginado podía saltarse
  // o duplicar filas — y el total de un cliente salía distinto entre recargas.
  // fetchAllRows ordena por `id`, único y estable.
  // Sin rango de fechas, de la lectura cacheada por request (ver sell-in.ts).
  const rows: readonly { location_id: string; quantity_kg: number }[] =
    !filter?.from && !filter?.to
      ? await getSellInFilas(productId)
      : await fetchAllRows<{ location_id: string; quantity_kg: number }>(() => {
    let query = supabase.from("sap_sell_in_records").select("location_id, quantity_kg").eq("product_id", productId);
    if (filter?.from) query = query.gte("date_of_sale", filter.from);
    if (filter?.to) query = query.lte("date_of_sale", filter.to);
    return query;
  });

  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.location_id, (totals.get(row.location_id) ?? 0) + row.quantity_kg);
  }

  return totals;
}
