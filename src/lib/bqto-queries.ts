import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { PRODUCT_IDS } from "@/data/catalog";
import { contarDiasHabiles } from "@/lib/business-days";
import { fechaCorte } from "@/lib/rango";
import { getActivacionAjustada, type ActivacionAjustadaResult } from "@/lib/dienn-queries";
import { foldSegmento } from "@/lib/segmentos";
import { getUniverseLocations, getVolumenLocations, sectorGroup, vigentesAl, type Sector } from "@/lib/universe";
import { PROXY_VENTANA } from "@/lib/proxy-calc";
import { getCategoriasMapeadas } from "@/lib/proxy-queries";
import { getSellInFilas } from "@/lib/sell-in";
import {
  CIUDADES,
  DIAS_HABILES_MES,
  SIN_TIPO,
  type BqtoFila,
  type CiudadCompleta,
  type PerfilTipo,
  type ReferenciaActivacion,
} from "@/lib/bqto-completo";

// Lecturas del módulo "Ciudades completas" (ver src/lib/bqto-completo.ts).
// Nada de esto lo usa el Dashboard principal.

/** ¿La oficina de venta del reporte es de esta ciudad? ("BARQUISIMETO ESTE" → barquisimeto). */
const patronOficina = (ciudad: CiudadCompleta): string => `%${ciudad}%`;

/** Código de categoría SAP de Harina PAN, o null si no está puesto en Productos. */
const codigoHarinaPan = async (): Promise<string | null> =>
  (await getCategoriasMapeadas()).find((c) => c.productId === PRODUCT_IDS.HARINA_PAN)?.codigo ?? null;

/** Qué ciudades tienen Harina PAN en el proxy, sin leer todas sus filas. */
export async function getCiudadesConProxy(): Promise<Set<CiudadCompleta>> {
  const codigo = await codigoHarinaPan();
  if (!codigo) return new Set();
  const supabase = createSupabaseServiceClient();
  const hay = await Promise.all(
    CIUDADES.map(async (ciudad) => {
      const { data, error } = await supabase
        .from("proxy_ventas_mes")
        .select("id")
        .eq("categoria_sap", codigo)
        .ilike("oficina_venta", patronOficina(ciudad))
        .limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    })
  );
  return new Set(CIUDADES.filter((_, i) => hay[i]));
}

/** Harina PAN del año de referencia de TODOS los clientes de la ciudad, por mes. */
export async function getHarinaPanCiudad(ciudad: CiudadCompleta): Promise<BqtoFila[]> {
  const codigo = await codigoHarinaPan();
  if (!codigo) return [];
  const supabase = createSupabaseServiceClient();
  const [filas, locations] = await Promise.all([
    fetchAllRows<{ sap_code: string; tipo_cliente: string | null; kg: number; mes: string }>(() =>
      supabase
        .from("proxy_ventas_mes")
        .select("id, sap_code, tipo_cliente, kg, mes")
        .eq("categoria_sap", codigo)
        .ilike("oficina_venta", patronOficina(ciudad))
        .gte("mes", PROXY_VENTANA.desde)
        .lte("mes", PROXY_VENTANA.hasta)
    ),
    getVolumenLocations(),
  ]);
  // El proxy no guarda el nombre: se toma de la cartera cuando el cliente está en ella.
  const nombres = new Map(locations.map((l) => [(l.sap_code ?? "").trim(), l.name]));
  return filas.map((f) => ({
    ciudad,
    sap_code: f.sap_code,
    client_name: nombres.get(f.sap_code.trim()) ?? null,
    tipo_cliente: f.tipo_cliente,
    quantity_kg: Number(f.kg),
    mes: f.mes.slice(0, 10),
  }));
}

/** Referencias de activación: el piloto total y cada sector piloto. */
export type ReferenciasPiloto = Record<"total" | Sector, ReferenciaActivacion>;

export interface PerfilPiloto {
  referencias: ReferenciasPiloto;
  /**
   * La mayor compra de Harina PAN de un cliente de la cartera del piloto en un
   * mes (kg). Un cliente de la zona que compra más que esto al mes no tiene
   * equivalente en el piloto: es un "gigante" y se muestra aparte.
   */
  umbralGiganteMes: number;
}

/**
 * El perfil de hoy del piloto completo, de Cabudare y de Cumaná: activación y
 * volumen de Panquecitas por cliente activo, en total y POR TIPO DE CLIENTE.
 *
 * La proyección de una zona usa el perfil por tipo (DIENN, 27-09-2026): cada
 * tipo de cliente de la zona se activa y compra como ese mismo tipo en el
 * piloto. Un promedio único trataba a un hipermercado como a una bodega.
 *
 * La activación general sale de getActivacionAjustada, la misma función de la
 * tarjeta de activación del dashboard, para que los porcentajes sean
 * idénticos. La de cada tipo usa la misma definición de activo (Radar de
 * Panquecitas acumulado > 0) sobre la cartera vigente de ese tipo.
 *
 * Los kg por cliente activo al mes cuentan a cada cliente desde SU primera
 * compra hasta el último día con Radar: dividir entre los meses del piloto
 * completo castigaría a los clientes activados tarde, que todavía no tuvieron
 * tiempo de vender.
 */
export async function getPerfilPiloto(): Promise<PerfilPiloto> {
  const [actTotal, actCabudare, actCumana, universo, radar, harinaPan] = await Promise.all([
    getActivacionAjustada(),
    getActivacionAjustada("barquisimeto"),
    getActivacionAjustada("cumana"),
    getUniverseLocations(),
    getSellInFilas(PRODUCT_IDS.PANQUECITAS),
    getSellInFilas(PRODUCT_IDS.HARINA_PAN),
  ]);

  let corte: string | null = null;
  const porCliente = new Map<string, { kg: number; primera: string | null }>();
  for (const r of radar) {
    const kg = Number(r.quantity_kg) || 0;
    const dia = r.date_of_sale.slice(0, 10);
    if (!corte || dia > corte) corte = dia;
    let c = porCliente.get(r.location_id);
    if (!c) {
      c = { kg: 0, primera: null };
      porCliente.set(r.location_id, c);
    }
    c.kg += kg;
    if (kg > 0 && (!c.primera || dia < c.primera)) c.primera = dia;
  }

  const hoy = fechaCorte();

  // Umbral de gigante: la mayor Harina PAN de un cliente de la cartera en un mes.
  const idsCartera = new Set(vigentesAl(universo, hoy).map((l) => l.id));
  const panPorClienteMes = new Map<string, number>();
  for (const r of harinaPan) {
    if (!idsCartera.has(r.location_id)) continue;
    const llave = `${r.location_id}|${r.date_of_sale.slice(0, 7)}`;
    panPorClienteMes.set(llave, (panPorClienteMes.get(llave) ?? 0) + (Number(r.quantity_kg) || 0));
  }
  const umbralGiganteMes = Math.max(0, ...panPorClienteMes.values());

  function armar(etiqueta: string, act: ActivacionAjustadaResult, sector?: Sector): ReferenciaActivacion {
    const delSector = sector ? universo.filter((l) => sectorGroup(l.oficina_venta) === sector) : universo;
    let kgActivos = 0;
    let diasCliente = 0;
    const porTipo: Record<string, PerfilTipo> = {};
    for (const l of vigentesAl(delSector, hoy)) {
      const tipo = foldSegmento(l.tipo_cliente) || foldSegmento(SIN_TIPO);
      if (!porTipo[tipo]) porTipo[tipo] = { cartera: 0, activos: 0, kgActivos: 0, mesesCliente: 0 };
      const perfil = porTipo[tipo];
      perfil.cartera += 1;
      const c = porCliente.get(l.id);
      // "Activo" igual que la tarjeta: Radar de Panquecitas acumulado > 0.
      if (!c || c.kg <= 0 || !c.primera || !corte) continue;
      const dias = contarDiasHabiles(c.primera, corte);
      kgActivos += c.kg;
      diasCliente += dias;
      perfil.activos += 1;
      perfil.kgActivos += c.kg;
      perfil.mesesCliente += dias / DIAS_HABILES_MES;
    }
    const mesesCliente = diasCliente / DIAS_HABILES_MES;
    return {
      etiqueta,
      cartera: act.universo,
      activos: act.activos,
      activacionPct: act.activacionPct,
      carteraFoco: act.universoAjustado,
      activacionFocoPct: act.activacionAjustadaPct,
      kgActivos,
      mesesCliente,
      kgPorActivoMes: mesesCliente > 0 ? kgActivos / mesesCliente : 0,
      corte,
      porTipo,
    };
  }

  return {
    referencias: {
      total: armar("Cumaná + Barquisimeto", actTotal),
      barquisimeto: armar("Barquisimeto", actCabudare, "barquisimeto"),
      cumana: armar("Cumaná", actCumana, "cumana"),
    },
    umbralGiganteMes,
  };
}
