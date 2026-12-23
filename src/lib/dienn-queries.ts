import { cache } from "react";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { enRango, fechaCorte, inicioConteo } from "@/lib/rango";
import { getSellInFilas, getSellInFilasDe } from "@/lib/sell-in";
import { fetchAllRows, fetchAllRowsChunked } from "@/lib/supabase/fetch-all";
import { PRODUCT_IDS, VARIANT_IDS } from "@/data/catalog";
import { PVP_TARGETS, PVP_TOLERANCE } from "@/data/pvp-thresholds";
import {
  DIAS_HABILES_POR_SEMANA,
  contarDiasHabiles,
  siguienteDiaHabil,
} from "@/lib/business-days";
import { getBcvRateLookup, precioVisitaEnUsd } from "@/lib/bcv";
import {
  PILOT_SECTORS,
  SECTOR_LABELS,
  sectorGroup,
  getSellInTotalsByLocation,
  getUniverseLocations,
  getVolumenLocations,
  esFueraDeCartera,
  type Sector,
} from "@/lib/universe";
import {
  bucketEndDate,
  bucketKeyFor,
  bucketLabelFor,
  panBucketKeyFor,
  panBucketLabelFor,
  type PanComparisonGranularity,
  type TimeGranularity,
} from "@/lib/date-buckets";
import { estabaIncorporado, vigentesAl } from "@/lib/cohortes";
import {
  DISTRIBUIDORAS_INTERMEDIARIAS_SAP_CODES,
  FRANQUICIADAS_INDIRECTO_SAP_CODES,
} from "@/lib/sectors";
import { esSegmentoSinAlimentos, SEGMENTO_SIN_DATO } from "@/lib/segmentos";
import type { Location, LocationType } from "@/types";

export type { PanComparisonGranularity, TimeGranularity };

// ────────────────────────────────────────────────────────────────
// Perfil DIENN — Dashboard estratégico reconstruido desde 0 (ver
// "Cambios en app Panquecitas - Versión Ale (1)" y
// docs/decisiones-implementacion.md). Único perfil con acceso a
// cifras de Sell-in y al ratio Panquecitas/HMP.
// ────────────────────────────────────────────────────────────────

// ── Lecturas compartidas ───────────────────────────────────────────
// Una sola lectura por request para los tres cortes (Total y cada ciudad), ya
// recortada al rango de fechas elegido en el dashboard. Ver src/lib/rango.ts.

interface VisitaMercaderista {
  id: string;
  location_id: string;
  created_at: string;
  deposit_access: boolean;
  total_units_anaquel: number | null;
  product_location: string[] | null;
  product_location_other: string | null;
  pop_price_tag: boolean | null;
  price_400: number | null;
  price_400_na: boolean | null;
  price_800: number | null;
  price_800_na: boolean | null;
}

/** Visitas de mercaderistas del rango, de la más reciente a la más vieja. */
const leerVisitas = cache(async (): Promise<readonly VisitaMercaderista[]> => {
  const supabase = createSupabaseServiceClient();
  const filas = await fetchAllRows<VisitaMercaderista>(() =>
    supabase
      .from("mercaderista_visits")
      .select(
        "id, location_id, created_at, deposit_access, total_units_anaquel, product_location, product_location_other, pop_price_tag, price_400, price_400_na, price_800, price_800_na"
      )
  );
  return filas
    .filter((v) => enRango(v.created_at))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
});

interface FilaPedidoFacturado {
  location_id: string;
  fecha: string;
  cantidad_pedido_kg: number;
  cantidad_facturada_kg: number;
}

/** Pedidos y Facturado de Panquecitas del rango. */
const leerPedidosFacturados = cache(async (): Promise<readonly FilaPedidoFacturado[]> => {
  const supabase = createSupabaseServiceClient();
  const filas = await fetchAllRows<FilaPedidoFacturado>(() =>
    supabase
      .from("sap_pedidos_facturados")
      .select("location_id, fecha, cantidad_pedido_kg, cantidad_facturada_kg")
      .eq("product_id", PRODUCT_IDS.PANQUECITAS)
  );
  return filas
    .filter((f) => enRango(f.fecha))
    .map((f) => ({
      ...f,
      cantidad_pedido_kg: Number(f.cantidad_pedido_kg),
      cantidad_facturada_kg: Number(f.cantidad_facturada_kg),
    }));
});

// ── Filtro reactivo de segmento (Tabs TOTAL / sector) ──────────────
// Todas las queries de abajo aceptan un `sector` opcional: sin filtro
// (TOTAL) o acotado a un sector (Barquisimeto Este / Cumaná). Ver
// "2. FILTROS REACTIVOS DE SEGMENTO" en el documento DIENN.

async function getUniverseLocationIds(sector?: Sector): Promise<Set<string>> {
  const universo = await getUniverseLocations();
  const filtered = sector ? universo.filter((l) => sectorGroup(l.oficina_venta) === sector) : universo;
  // Scope de "ahora mismo": los clientes de una tanda con fecha de
  // incorporación futura todavía no son cartera. Ver src/lib/cohortes.ts.
  return new Set(vigentesAl(filtered, fechaCorte()).map((l) => l.id));
}

/**
 * Igual que getUniverseLocationIds pero SIN excluir a las distribuidoras
 * intermediarias (ver isExcludedDistribuidor en sectors.ts). Las
 * distribuidoras no son clientes reales — no cuentan para mercaderistas,
 * promotoras ni el universo de penetración — pero sí facturan volumen real
 * que ayuda a llegar a los PDV vía Radar, así que las métricas de VOLUMEN
 * de Pedidos y Facturado (facturado, pedido, Mix de Producto, Facturado vs
 * Radar, Demanda Insatisfecha) sí deben sumar lo que ellas facturan. Ver
 * decisión con Alejandro (08-08-2026).
 */
async function getPedidosFacturadosLocationIds(sector?: Sector): Promise<Set<string>> {
  const supabase = createSupabaseServiceClient();
  // Paginado: `locations` pasó las 1000 filas con la cartera ampliada y
  // PostgREST corta ahí en silencio (ver fetch-all.ts).
  const data = await fetchAllRows<{ id: string; oficina_venta: string | null }>(() =>
    supabase.from("locations").select("id, oficina_venta")
  );
  const filtered = data.filter((l) =>
    sector ? sectorGroup(l.oficina_venta) === sector : sectorGroup(l.oficina_venta) !== null
  );
  return new Set(filtered.map((l) => l.id));
}

/**
 * Clientes con VENTAS EN SAP = location_id con Radar de Panquecitas > 0
 * (sap_sell_in_records). Misma definición de "comprador" que el Stock Out y el
 * perfil Administrador. Se usa para acotar los indicadores de ejecución
 * (Material POP, Cobertura) a clientes reales que venden.
 */
async function getCompradorLocationIds(): Promise<Set<string>> {
  const data = await getSellInFilas(PRODUCT_IDS.PANQUECITAS).then((f) => f.filter((r) => r.quantity_kg > 0));
  return new Set(((data ?? []) as { location_id: string }[]).map((r) => r.location_id));
}

/**
 * "Volumen facturado" — suma de la columna Cantidad Facturada del reporte
 * Pedidos y Facturado (Panquecitas). Es "la cantidad total vendida/facturada".
 * En TOTAL suma TODO lo guardado (la tabla ya solo tiene clientes de la cartera
 * + distribuidoras — ver handleFacturacionUpload); NO se vuelve a filtrar por
 * sector piloto, porque eso dejaba fuera a distribuidoras con oficina de venta
 * distinta y subcontaba. Por ciudad sí se acota a los PDV de ese sector.
 */
export async function getTotalFacturadoToneladas(sector?: Sector): Promise<number> {
  const data = [...(await leerPedidosFacturados())];
  const rows = (data ?? []) as { cantidad_facturada_kg: number; location_id: string }[];

  const ids = sector ? await getPedidosFacturadosLocationIds(sector) : null;
  let facturadaKgTotal = 0;
  for (const r of rows) {
    if (ids && !ids.has(r.location_id)) continue; // por ciudad: solo ese sector
    facturadaKgTotal += r.cantidad_facturada_kg;
  }
  return Math.round((facturadaKgTotal / 1000) * 100) / 100;
}

// El Radar de Harina PAN (HPM) del perfil DIENN solo cuenta a partir de esta
// fecha (decisión con Alejandro): las cargas de HPM anteriores no se toman en
// cuenta, ni en el volumen acumulado ni en los gráficos. NO aplica a
// Panquecitas, que se cuenta completo. `date_of_sale` viene como ISO
// (YYYY-MM-DD…), así que la comparación de strings es correcta.
const HPM_RADAR_DESDE = "2026-08-03";

function esHpmVigente(productId: string, dateOfSale: string): boolean {
  return productId !== PRODUCT_IDS.HARINA_PAN || dateOfSale >= HPM_RADAR_DESDE;
}

// "Volumen de venta acumulada en radar" = lo despachado/facturado real que
// trae "Carga Radar" (sap_sell_in_records) — el número real de toneladas
// vendidas y despachadas. Separado por producto porque cada uno alimenta la
// tarjeta de KPI correspondiente.
//
// Esta es LA ÚNICA métrica que suma clientes fuera de la cartera: PDV que los
// vendedores del modelo indirecto atendieron por fuera de la lista y que
// venden de verdad (Alejandro, 22-08-2026). Sus toneladas quedan
// documentadas, pero no cuentan como clientes en ninguna tasa — para eso
// están getUniverseLocations() y el resto de los denominadores. Por eso este
// total puede quedar por encima de la suma de los gráficos por segmento. Ver
// COHORTE_FUERA_DE_CARTERA en cohortes.ts.
export interface VolumenRadarAcumulado {
  panquecitasTon: number;
  harinaPanTon: number;
}

/**
 * Scope de VOLUMEN: los PDV cuyos kg suman en el dashboard.
 *
 * Devuelve los dos conjuntos por separado a propósito. El volumen los suma a
 * los dos —el kilo de un PDV fuera de cartera es un kilo vendido igual— pero
 * cualquier CONTEO de clientes (activación, penetración, recompra, cobertura)
 * solo puede usar `cartera`. Mezclarlos ahí es justo lo que castigaría los
 * indicadores con PDV que nadie se propuso atender.
 *
 * Los "fuera de cartera" no tienen fecha de incorporación, así que
 * vigentesAl() los deja pasar siempre: no pertenecen a ninguna tanda.
 */
async function getScopeVolumen(
  sector?: Sector
): Promise<{ cartera: Map<string, string | null>; fuera: Set<string> }> {
  const locations = await getVolumenLocations();
  const delSector = sector ? locations.filter((l) => sectorGroup(l.oficina_venta) === sector) : locations;
  const vigentes = vigentesAl(delSector, fechaCorte());
  return {
    // Map y no Set: se necesita la fecha de incorporación para descartar las
    // ventas anteriores a ella, igual que hacen las series.
    cartera: new Map(
      vigentes.filter((l) => !esFueraDeCartera(l.cohorte)).map((l) => [l.id, l.fecha_incorporacion ?? null])
    ),
    fuera: new Set(vigentes.filter((l) => esFueraDeCartera(l.cohorte)).map((l) => l.id)),
  };
}

export async function getVolumenRadarAcumulado(sector?: Sector): Promise<VolumenRadarAcumulado> {
  const { cartera: idsCartera, fuera: idsFuera } = await getScopeVolumen(sector);

  const data = await getSellInFilasDe([PRODUCT_IDS.PANQUECITAS, PRODUCT_IDS.HARINA_PAN]);

  let panquecitasKg = 0;
  let harinaPanKg = 0;

  for (const r of (data ?? []) as readonly {
    quantity_kg: number;
    location_id: string;
    product_id: string;
    date_of_sale: string;
  }[]) {
    const esFuera = idsFuera.has(r.location_id);
    if (!esFuera && !idsCartera.has(r.location_id)) continue;
    const esPanquecitas = r.product_id === PRODUCT_IDS.PANQUECITAS;
    // Panquecitas: TODO el Radar, también lo vendido antes de la incorporación
    // del cliente. El volumen de la tarjeta tiene que dar el total del reporte
    // (DIENN, 15-09-2026: 12.432 kg); la fecha de incorporación solo acota
    // poblaciones y tasas, no kilos. Las barras de venta acumulada del gráfico
    // combinado siguen el mismo criterio para seguir calzando con esta tarjeta.
    // Harina PAN conserva el filtro: no se pidió cambiarla.
    if (!esPanquecitas && !esFuera && !estabaIncorporado(idsCartera.get(r.location_id), r.date_of_sale.slice(0, 10)))
      continue;

    if (esPanquecitas) panquecitasKg += r.quantity_kg;
    // HPM: solo cargas a partir de HPM_RADAR_DESDE (ver nota arriba).
    else if (r.product_id === PRODUCT_IDS.HARINA_PAN && esHpmVigente(r.product_id, r.date_of_sale))
      harinaPanKg += r.quantity_kg;
  }

  return {
    panquecitasTon: Math.round((panquecitasKg / 1000) * 100) / 100,
    harinaPanTon: Math.round((harinaPanKg / 1000) * 100) / 100,
  };
}

// ── 2. Running de Ventas ──────────────────────────────────────────
// Kg_Semanal_Promedio = Total_Kg_Vendidos / Numero_Semanas_Evaluadas,
// calculado sobre una VENTANA MÓVIL de los últimos 2 meses de Radar (no
// sobre todo el histórico). Días de inventario = inventario actual en
// depósito (última visita por PDV) / ritmo diario de venta, expresado en
// DÍAS HÁBILES (kg por semana / 5, ver business-days.ts). Proyección: a 2
// meses del ritmo semanal actual (ver docs/decisiones-implementacion.md).

export interface RunningVentasResult {
  kgPerWeek: number;
  diasInventario: number;
  proyeccionToneladas: number;
  proyeccionMeses: number;
}

async function getInventarioDepositoKg(sector?: Sector): Promise<number> {
  const supabase = createSupabaseServiceClient();
  const ids = await getUniverseLocationIds(sector);

  // Última visita (con acceso a depósito) por PDV.
  const visitsData = [...(await leerVisitas())];

  const lastVisitByLocation = new Map<string, string>();
  for (const v of (visitsData ?? []) as { id: string; location_id: string; deposit_access: boolean }[]) {
    if (!lastVisitByLocation.has(v.location_id) && v.deposit_access && ids.has(v.location_id)) {
      lastVisitByLocation.set(v.location_id, v.id);
    }
  }
  const visitIds = Array.from(lastVisitByLocation.values());
  if (visitIds.length === 0) return 0;

  const auditsData = await fetchAllRowsChunked<unknown>(
    (lote) =>
    supabase
      .from("inventory_audits")
      .select("visit_id, variant_id, quantity, zone")
      .eq("zone", "BODEGA")
        .in("visit_id", lote)
      ,
    visitIds
  );

  const { data: variantsData } = await supabase.from("variants").select("id, presentation_kg, units_per_bulk");
  const kgPerUnit = new Map(
    ((variantsData ?? []) as { id: string; presentation_kg: number; units_per_bulk: number }[]).map((v) => [
      v.id,
      v.presentation_kg * v.units_per_bulk,
    ])
  );

  let totalKg = 0;
  for (const a of (auditsData ?? []) as { variant_id: string; quantity: number }[]) {
    totalKg += a.quantity * (kgPerUnit.get(a.variant_id) ?? 0);
  }
  return totalKg;
}

const PROYECCION_MESES = 2;
/** Ventana móvil del promedio Running: solo los últimos N meses de Radar. */
const RUNNING_VENTANA_MESES = 2;
/** Semanas promedio por mes (calendario) — para proyectar el ritmo semanal. */
const SEMANAS_POR_MES = 4.345;

export async function getRunningVentas(sector?: Sector): Promise<RunningVentasResult> {
  const ids = await getUniverseLocationIds(sector);
  const data = await getSellInFilas(PRODUCT_IDS.PANQUECITAS);

  const rowsAll = ((data ?? []) as readonly { quantity_kg: number; date_of_sale: string; location_id: string }[]).filter((r) =>
    ids.has(r.location_id)
  );

  // Ventana móvil: solo los últimos RUNNING_VENTANA_MESES desde la última
  // fecha con Radar (promedio estricto de 2 meses, no de todo el histórico).
  let rows = rowsAll;
  if (rowsAll.length > 0) {
    const lastIso = rowsAll[rowsAll.length - 1].date_of_sale.slice(0, 10);
    const cutoff = new Date(`${lastIso}T00:00:00Z`);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - RUNNING_VENTANA_MESES);
    const cutoffIso = cutoff.toISOString().slice(0, 10);
    rows = rowsAll.filter((r) => r.date_of_sale.slice(0, 10) >= cutoffIso);
  }

  const totalKg = rows.reduce((s, r) => s + r.quantity_kg, 0);

  let numSemanas = 1;
  if (rows.length > 0) {
    const first = new Date(rows[0].date_of_sale).getTime();
    const last = new Date(rows[rows.length - 1].date_of_sale).getTime();
    numSemanas = Math.max(1, Math.round((last - first) / (7 * 86400000)));
  }

  const kgPerWeek = totalKg / numSemanas;
  const inventarioKg = await getInventarioDepositoKg(sector);
  // Ritmo diario en DÍAS HÁBILES (L–V): el producto se vende de lunes a
  // viernes, así que se divide por 5, no por 7. Ver business-days.ts.
  const kgPerDay = kgPerWeek / DIAS_HABILES_POR_SEMANA;
  const diasInventario = kgPerDay > 0 ? Math.round(inventarioKg / kgPerDay) : 0;

  const proyeccionKg = kgPerWeek * SEMANAS_POR_MES * PROYECCION_MESES;

  return {
    kgPerWeek: Math.round(kgPerWeek * 10) / 10,
    diasInventario,
    proyeccionToneladas: Math.round((proyeccionKg / 1000) * 100) / 100,
    proyeccionMeses: PROYECCION_MESES,
  };
}

// ── 2b. Recompra de franquiciados (Pedidos y Facturado) ─────────────
// Las franquiciadas del modelo indirecto (Cumaná) y las que abastecen a
// Cabudare no son población del piloto, pero sí le compran a DIENN: su
// recompra se mide con lo FACTURADO, no con Radar. Misma definición que la
// recompra del gráfico combinado — clientes con ≥2 fechas distintas de
// facturación ÷ clientes con al menos una —, aplicada a la lista fija de
// códigos SAP de sectors.ts. `cantidad_facturada_kg > 0`: una nota de
// crédito no es una compra.

export interface RecompraFranquiciadosResult {
  /** Franquiciadas del sector (cargadas en `locations`). */
  total: number;
  /** Con al menos una fecha de facturación. */
  compradoras: number;
  /** Con ≥2 fechas distintas de facturación. */
  conRecompra: number;
  /** conRecompra ÷ compradoras, en %. */
  recompraPct: number;
}

const FRANQUICIADAS_SAP_CODES: string[] = [
  ...FRANQUICIADAS_INDIRECTO_SAP_CODES,
  ...DISTRIBUIDORAS_INTERMEDIARIAS_SAP_CODES,
];

export async function getRecompraFranquiciados(sector?: Sector): Promise<RecompraFranquiciadosResult> {
  const supabase = createSupabaseServiceClient();
  const { data: locs } = await supabase
    .from("locations")
    .select("id, oficina_venta")
    .in("sap_code", FRANQUICIADAS_SAP_CODES);
  const ids = new Set(
    ((locs ?? []) as { id: string; oficina_venta: string | null }[])
      .filter((l) => (sector ? sectorGroup(l.oficina_venta) === sector : true))
      .map((l) => l.id)
  );
  if (ids.size === 0) return { total: 0, compradoras: 0, conRecompra: 0, recompraPct: 0 };

  const data = (await leerPedidosFacturados()).filter((r) => r.cantidad_facturada_kg > 0 && ids.has(r.location_id));

  const fechasByLoc = new Map<string, Set<string>>();
  for (const r of (data ?? []) as { location_id: string; fecha: string }[]) {
    if (!fechasByLoc.has(r.location_id)) fechasByLoc.set(r.location_id, new Set());
    fechasByLoc.get(r.location_id)!.add(r.fecha.slice(0, 10));
  }
  const compradoras = fechasByLoc.size;
  const conRecompra = [...fechasByLoc.values()].filter((s) => s.size >= 2).length;

  return {
    total: ids.size,
    compradoras,
    conRecompra,
    recompraPct: compradoras > 0 ? Math.round((conRecompra / compradoras) * 1000) / 10 : 0,
  };
}

// ── 3. Mix de Producto (Radar por presentación) ────────────────────
// Toneladas reales en anaquel 400g vs 800g desde sap_sell_in_records
// (Carga Radar), separadas por variant_id (llenado al cargar el reporte
// N7_V_SD83_WEB_001 — ver migración 008 y SAP_MATERIAL_VARIANT_MAP).
//
// CAMBIO (decisión con Alejandro, 08-08-2026): el Mix ahora se guía
// EXCLUSIVAMENTE por el dato de Radar, no por Pedidos y Facturado, porque
// representa lo realmente disponible/vendido en el local. El % de cada
// presentación es sobre el total Radar combinado (400g+800g), así que las
// dos presentaciones suman 100%.

export type PresentacionMix = "400g" | "800g";

export interface MixProductoTonPoint {
  variant: PresentacionMix;
  toneladas: number;
  /** % que representa esta presentación sobre el total Radar combinado (400g+800g). */
  pctSobreTotal: number;
}

const VARIANT_TO_PRESENTACION: Record<string, PresentacionMix> = {
  [VARIANT_IDS.PANQ_04KG_UNIDAD]: "400g",
  [VARIANT_IDS.PANQ_04KG_BULTO]: "400g",
  [VARIANT_IDS.PANQ_08KG_UNIDAD]: "800g",
  [VARIANT_IDS.PANQ_08KG_BULTO]: "800g",
};

/** Kg de Radar (Carga Radar) por presentación 400g/800g — la fuente real del anaquel. */
async function getRadarKgByPresentacion(sector?: Sector): Promise<Record<PresentacionMix, number>> {
  const ids = await getUniverseLocationIds(sector);

  const data = await getSellInFilas(PRODUCT_IDS.PANQUECITAS).then((f) => f.filter((r) => r.variant_id !== null));

  const byVariant: Record<PresentacionMix, number> = { "400g": 0, "800g": 0 };
  for (const r of (data ?? []) as { quantity_kg: number; location_id: string; variant_id: string }[]) {
    if (!ids.has(r.location_id)) continue;
    const presentacion = VARIANT_TO_PRESENTACION[r.variant_id];
    if (!presentacion) continue;
    byVariant[presentacion] += r.quantity_kg;
  }
  return byVariant;
}

export async function getMixProducto(sector?: Sector): Promise<MixProductoTonPoint[]> {
  const radarKgByVariant = await getRadarKgByPresentacion(sector);
  const radarKgTotal = radarKgByVariant["400g"] + radarKgByVariant["800g"];

  return (["400g", "800g"] as PresentacionMix[]).map((variant) => ({
    variant,
    toneladas: Math.round((radarKgByVariant[variant] / 1000) * 100) / 100,
    pctSobreTotal:
      radarKgTotal > 0 ? Math.round((radarKgByVariant[variant] / radarKgTotal) * 1000) / 10 : 0,
  }));
}

// ── 3c. Panquecitas vs Harina PAN (por tiempo) ─────────────────────
// Compara lo despachado/confirmado por Carga Radar de Panquecitas vs
// Harina PAN — día/semana/mes/trimestre. Las DOS presentaciones vienen de
// la MISMA fuente (sap_sell_in_records / Radar) a propósito — no se puede
// comparar un producto con Pedidos y Facturado y el otro con Radar porque
// dejan de ser comparables (ver decisión con Alejandro, 08-08-2026). Dos
// poblaciones:
//   - "clientes": solo PDV que sí tienen Radar > 0 de Panquecitas.
//   - "universo": la cartera del piloto vigente en cada fecha (incluye 0
//     Panquecitas). La cartera creció en agosto — ver src/lib/cohortes.ts.

// El denominador del piloto era una constante fija (358) porque la cartera se
// asumía inmutable. Ya no lo es: se amplió el 14-08-2026 (indirecto Cumaná) y
// el 24-08-2026 (resto de la cartera consolidada). Ahora sale de contar los
// clientes VIGENTES a la fecha de corte — fechaCorte() para las tarjetas, el
// cierre del bucket para cada punto de una serie. Ver src/lib/cohortes.ts y
// migration 020_fecha_incorporacion.sql.

export type PanComparisonPoblacion = "clientes" | "universo";

export interface PanVsHarinaPanPoint {
  bucket: string;
  label: string;
  panquecitasKg: number;
  harinaPanKg: number;
}

/**
 * location_id → fecha_incorporacion de la población elegida. Devuelve el mapa
 * y no un Set porque el filtrado no es solo "¿pertenece?" sino "¿pertenecía YA
 * en la fecha de esta venta?" — un cliente incorporado el 24-08 tiene
 * histórico de Harina PAN de antes, y contarlo en los buckets previos infla
 * la línea de HPM de semanas en las que ese cliente no era del piloto.
 */
async function getPanVsHarinaPanUniverse(
  sector: Sector | undefined,
  poblacion: PanComparisonPoblacion
): Promise<Map<string, string | null>> {
  const universo = await getUniverseLocations();
  // Solo segmentos foco (DIENN, 07-12-2026): el ratio de Panquecitas vs HPM
  // descarta los segmentos que no venden alimentos (mascotas, licorerías…).
  // Los "Sin segmento" quedan dentro, mismo criterio que el resto del dashboard.
  const universoFiltrado = universo
    .filter((l) => !sector || sectorGroup(l.oficina_venta) === sector)
    .filter((l) => !esSegmentoSinAlimentos(l.segmento_cliente));
  const porId = new Map(universoFiltrado.map((l) => [l.id, l.fecha_incorporacion ?? null]));
  if (poblacion === "universo" || porId.size === 0) return porId;

  const data = await getSellInFilas(PRODUCT_IDS.PANQUECITAS).then((f) => f.filter((r) => r.quantity_kg > 0));

  const compradorIds = new Set(data.map((r) => r.location_id));
  return new Map([...porId].filter(([id]) => compradorIds.has(id)));
}

function computePanVsHarinaPanPoints(
  rows: { product_id: string; date: string; kg: number }[],
  granularity: PanComparisonGranularity
): PanVsHarinaPanPoint[] {
  const byBucket = new Map<string, { panquecitas: number; harinaPan: number }>();
  function ensure(bucket: string) {
    if (!byBucket.has(bucket)) byBucket.set(bucket, { panquecitas: 0, harinaPan: 0 });
    return byBucket.get(bucket)!;
  }
  for (const r of rows) {
    const acc = ensure(panBucketKeyFor(r.date, granularity));
    if (r.product_id === PRODUCT_IDS.PANQUECITAS) acc.panquecitas += r.kg;
    else if (r.product_id === PRODUCT_IDS.HARINA_PAN) acc.harinaPan += r.kg;
  }

  return Array.from(byBucket.keys())
    .sort()
    .map((bucket) => {
      const cell = byBucket.get(bucket)!;
      return {
        bucket,
        label: panBucketLabelFor(bucket, granularity),
        panquecitasKg: Math.round(cell.panquecitas * 10) / 10,
        harinaPanKg: Math.round(cell.harinaPan * 10) / 10,
      };
    });
}

export async function getPanVsHarinaPan(
  sector: Sector | undefined,
  poblacion: PanComparisonPoblacion
): Promise<Record<PanComparisonGranularity, PanVsHarinaPanPoint[]>> {
  const empty = { day: [], week: [], month: [], quarter: [] };
  const incorporacionPorId = await getPanVsHarinaPanUniverse(sector, poblacion);
  if (incorporacionPorId.size === 0) return empty;

  const data = await getSellInFilasDe([PRODUCT_IDS.PANQUECITAS, PRODUCT_IDS.HARINA_PAN]);

  const rows = ((data ?? []) as readonly { location_id: string; product_id: string; quantity_kg: number; date_of_sale: string }[])
    .filter((r) => incorporacionPorId.has(r.location_id))
    // Solo las ventas posteriores a la incorporación del cliente al piloto.
    .filter((r) => estabaIncorporado(incorporacionPorId.get(r.location_id), r.date_of_sale.slice(0, 10)))
    // HPM solo cuenta desde HPM_RADAR_DESDE; Panquecitas, completo.
    .filter((r) => esHpmVigente(r.product_id, r.date_of_sale))
    .map((r) => ({ product_id: r.product_id, date: r.date_of_sale, kg: r.quantity_kg }));

  if (rows.length === 0) return empty;

  return {
    day: computePanVsHarinaPanPoints(rows, "day"),
    week: computePanVsHarinaPanPoints(rows, "week"),
    month: computePanVsHarinaPanPoints(rows, "month"),
    quarter: computePanVsHarinaPanPoints(rows, "quarter"),
  };
}

// ── 4b. Comparativa de Penetración: Radar Panquecitas vs. HPM ──────
// Contrasta, sobre la MISMA lista objetivo de clientes (el universo del
// piloto vigente HOY, o el del sector con filtro), cuántos
// tienen Radar de Panquecitas > 0 contra cuántos tienen Radar de Harina
// PAN (HPM) > 0. Ambas penetraciones usan el MISMO denominador (la lista
// completa), de modo que el denominador de HPM incluye a los clientes que
// compran HPM pero NO panquecitas — así se ve el techo real de penetración
// que HPM ya alcanza y que Panquecitas todavía puede capturar. Todo desde
// Carga Radar (sap_sell_in_records), la única fuente del anaquel real.
// Ver pedido de Alejandro (08-08-2026).

export interface PenetracionRadarVsHpm {
  /** % de la lista objetivo con Radar de Panquecitas > 0. */
  radarPanquecitasPct: number;
  /** % de la lista objetivo con Radar de HPM (Harina PAN) > 0 — denominador = lista completa. */
  hpmPct: number;
  clientesPanquecitas: number;
  clientesHpm: number;
  /** Tamaño del denominador: clientes de la lista objetivo incorporados a la fecha. */
  universo: number;
}

export async function getPenetracionRadarVsHpm(sector?: Sector): Promise<PenetracionRadarVsHpm> {
  const universoTotal = await getUniverseLocations();
  const delSector = sector ? universoTotal.filter((l) => sectorGroup(l.oficina_venta) === sector) : universoTotal;
  // Tarjeta de "ahora mismo": la lista objetivo son los clientes ya
  // incorporados hoy. Una tanda con fecha futura (la Ampliación arranca el
  // 24-08-2026) no entra al denominador hasta que llega su fecha, así que la
  // penetración no se diluye antes de que esos clientes puedan comprar.
  const universo = vigentesAl(delSector, fechaCorte());
  const ids = new Set(universo.map((l) => l.id));
  const denom = universo.length;

  const [panqTotals, hmpTotals] = await Promise.all([
    getSellInTotalsByLocation(PRODUCT_IDS.PANQUECITAS),
    getSellInTotalsByLocation(PRODUCT_IDS.HARINA_PAN),
  ]);

  const clientesPanquecitas = [...ids].filter((id) => (panqTotals.get(id) ?? 0) > 0).length;
  const clientesHpm = [...ids].filter((id) => (hmpTotals.get(id) ?? 0) > 0).length;

  return {
    radarPanquecitasPct: denom > 0 ? Math.round((clientesPanquecitas / denom) * 1000) / 10 : 0,
    hpmPct: denom > 0 ? Math.round((clientesHpm / denom) * 1000) / 10 : 0,
    clientesPanquecitas,
    clientesHpm,
    universo: denom,
  };
}

// ── 4b-bis. Inactivos por segmento y activación AJUSTADA ───────────
// (pedido de DIENN, 03-09-2026)
//
// Responde tres preguntas sobre los clientes INACTIVOS —los de la cartera sin
// Radar de Panquecitas—:
//
//   1. ¿A qué segmentos pertenecen y cuántos son de cada uno?
//   2. ¿Cuántos de ellos venden Harina PAN? (en número y en %)
//   3. ¿Cuánto sube la activación si se sacan del denominador los que no es
//      realista alcanzar?
//
// La tercera es la que importa para reportar: la activación se castiga con
// PDV donde el producto nunca va a entrar (licorerías, petshops, farmacias…).
// El descarte son DOS condiciones — inactivo y de un segmento de
// SEGMENTOS_SIN_ALIMENTOS. Que compre Harina PAN o no NO influye: eso se
// muestra (pregunta 2) pero es informativo. Un cliente ACTIVO no se descarta
// nunca, así que el ajuste solo achica el denominador.
//
// Se devuelven TODOS los segmentos, no solo los excluibles, y con el detalle
// de por qué cada uno descarta o no: el criterio tiene que poder auditarse
// sin abrir el código.

export interface InactivosSegmentoRow {
  segmento: string;
  /** PDV del segmento en la cartera del corte (activos + inactivos). */
  enCartera: number;
  /** PDV del segmento SIN Radar de Panquecitas. */
  inactivos: number;
  /** De los inactivos, cuántos SÍ tienen Radar de Harina PAN. */
  inactivosConPan: number;
  /** inactivosConPan ÷ inactivos × 100. */
  inactivosConPanPct: number;
  /** De los inactivos, cuántos NO tienen Radar de Harina PAN. */
  inactivosSinPan: number;
  /** ¿El segmento está en SEGMENTOS_SIN_ALIMENTOS? */
  sinAlimentos: boolean;
  /** Descartados de este segmento = inactivos, sin PAN y sinAlimentos. */
  descartados: number;
}

export interface ActivacionAjustadaResult {
  /** Cartera vigente hoy en el corte. */
  universo: number;
  /** PDV con Radar de Panquecitas > 0. */
  activos: number;
  inactivos: number;
  /** activos ÷ universo × 100 — la activación que ya reporta la tarjeta. */
  activacionPct: number;
  /** Inactivos descartados: los de segmentos no vendibles (2 condiciones). */
  descartados: number;
  /** universo − descartados. */
  universoAjustado: number;
  /** activos ÷ universoAjustado × 100. */
  activacionAjustadaPct: number;
  /** De TODOS los inactivos, cuántos venden Harina PAN (número y %). */
  inactivosConPan: number;
  inactivosConPanPct: number;
  // ── Penetración de Harina PAN en los tres cortes ────────────────
  // Cuántos PDV compran Harina PAN sobre la cartera completa, sobre los
  // activos y sobre los inactivos. Los porcentajes son cada uno sobre SU
  // propio denominador (no sobre la cartera), que es lo que permite
  // compararlos entre sí: si los activos venden PAN mucho más que los
  // inactivos, PAN es un buen predictor de dónde entra Panquecitas.
  conPan: number;
  conPanPct: number;
  activosConPan: number;
  activosConPanPct: number;
  /** Una fila por segmento, ordenadas por inactivos desc. */
  porSegmento: InactivosSegmentoRow[];
}

const ACTIVACION_AJUSTADA_VACIA: ActivacionAjustadaResult = {
  universo: 0,
  activos: 0,
  inactivos: 0,
  activacionPct: 0,
  descartados: 0,
  universoAjustado: 0,
  activacionAjustadaPct: 0,
  inactivosConPan: 0,
  inactivosConPanPct: 0,
  conPan: 0,
  conPanPct: 0,
  activosConPan: 0,
  activosConPanPct: 0,
  porSegmento: [],
};

export async function getActivacionAjustada(sector?: Sector): Promise<ActivacionAjustadaResult> {
  const universoTotal = await getUniverseLocations();
  const delSector = sector ? universoTotal.filter((l) => sectorGroup(l.oficina_venta) === sector) : universoTotal;
  // Mismo denominador que getPenetracionRadarVsHpm: la cartera vigente HOY.
  // Una tanda con fecha futura no entra hasta que llega su fecha.
  const universo = vigentesAl(delSector, fechaCorte());
  if (universo.length === 0) return ACTIVACION_AJUSTADA_VACIA;

  // "Activo" con el mismo criterio que la tarjeta de activación y que el
  // filtro "PAN Cliente": Radar de Panquecitas acumulado > 0.
  const [panqTotals, panTotals] = await Promise.all([
    getSellInTotalsByLocation(PRODUCT_IDS.PANQUECITAS),
    getSellInTotalsByLocation(PRODUCT_IDS.HARINA_PAN),
  ]);

  const porSegmento = new Map<string, InactivosSegmentoRow>();
  let activos = 0;
  let inactivos = 0;
  let inactivosConPan = 0;
  let descartados = 0;
  let conPan = 0;
  let activosConPan = 0;

  for (const l of universo) {
    const segmento = l.segmento_cliente?.trim() || SEGMENTO_SIN_DATO;
    let fila = porSegmento.get(segmento);
    if (!fila) {
      fila = {
        segmento,
        enCartera: 0,
        inactivos: 0,
        inactivosConPan: 0,
        inactivosConPanPct: 0,
        inactivosSinPan: 0,
        sinAlimentos: esSegmentoSinAlimentos(segmento),
        descartados: 0,
      };
      porSegmento.set(segmento, fila);
    }
    fila.enCartera += 1;

    // Harina PAN se evalúa para TODOS, activos incluidos: la penetración de
    // PAN se reporta en los tres cortes (cartera, activos, inactivos).
    const vendePan = (panTotals.get(l.id) ?? 0) > 0;
    if (vendePan) conPan += 1;

    if ((panqTotals.get(l.id) ?? 0) > 0) {
      activos += 1;
      if (vendePan) activosConPan += 1;
      continue;
    }

    inactivos += 1;
    fila.inactivos += 1;

    // El descarte NO mira Harina PAN (DIENN, 03-09-2026): basta con estar
    // inactivo y pertenecer a un segmento de la lista. El conteo de PAN se
    // sigue llevando porque la tarjeta de inactivos lo muestra, pero es
    // informativo y no entra en el criterio.
    if (fila.sinAlimentos) {
      descartados += 1;
      fila.descartados += 1;
    }

    if (vendePan) {
      inactivosConPan += 1;
      fila.inactivosConPan += 1;
    } else {
      fila.inactivosSinPan += 1;
    }
  }

  const pct = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : 0);
  const universoAjustado = universo.length - descartados;

  return {
    universo: universo.length,
    activos,
    inactivos,
    activacionPct: pct(activos, universo.length),
    descartados,
    universoAjustado,
    activacionAjustadaPct: pct(activos, universoAjustado),
    inactivosConPan,
    inactivosConPanPct: pct(inactivosConPan, inactivos),
    conPan,
    conPanPct: pct(conPan, universo.length),
    activosConPan,
    activosConPanPct: pct(activosConPan, activos),
    porSegmento: [...porSegmento.values()]
      .map((f) => ({ ...f, inactivosConPanPct: pct(f.inactivosConPan, f.inactivos) }))
      .sort((a, b) => b.inactivos - a.inactivos || a.segmento.localeCompare(b.segmento)),
  };
}

// ── 4c. Recompra foco ──────────────────────────────────────────────
// Clientes de segmentos foco con 2 o más días distintos de compra ÷ clientes
// de segmentos foco con al menos uno, dentro del rango de fechas elegido. Los
// "Sin segmento" cuentan como foco, igual que en el resto del dashboard.

export interface RecompraFocoResult {
  pct: number;
  /** Compraron en 2 o más días distintos. */
  conRecompra: number;
  /** Compraron al menos una vez. */
  compradores: number;
}

/** Días con venta de Panquecitas por cliente dentro del rango (radar_ventas_fechas). */
const leerFechasRadar = cache(async (): Promise<readonly { location_id: string; fecha: string }[]> => {
  const supabase = createSupabaseServiceClient();
  const filas = await fetchAllRows<{ location_id: string; fecha: string }>(() =>
    supabase.from("radar_ventas_fechas").select("location_id, fecha").eq("product_id", PRODUCT_IDS.PANQUECITAS)
  );
  return filas.map((f) => ({ ...f, fecha: f.fecha.slice(0, 10) })).filter((f) => enRango(f.fecha));
});

export async function getRecompraFoco(sector?: Sector): Promise<RecompraFocoResult> {
  const universo = await getUniverseLocations();
  const foco = new Map(
    universo
      .filter((l) => (!sector || sectorGroup(l.oficina_venta) === sector) && !esSegmentoSinAlimentos(l.segmento_cliente))
      .map((l) => [l.id, l.fecha_incorporacion ?? null])
  );
  const dias = new Map<string, Set<string>>();
  for (const f of await leerFechasRadar()) {
    if (!foco.has(f.location_id) || !estabaIncorporado(foco.get(f.location_id), f.fecha)) continue;
    if (!dias.has(f.location_id)) dias.set(f.location_id, new Set());
    dias.get(f.location_id)!.add(f.fecha);
  }
  const compradores = dias.size;
  const conRecompra = [...dias.values()].filter((d) => d.size >= 2).length;
  return {
    pct: compradores > 0 ? Math.round((conRecompra / compradores) * 1000) / 10 : 0,
    conRecompra,
    compradores,
  };
}

// ── 6. Detalle de Clientes por Segmento ────────────────────────────
// Segmento = tipo_cliente (decisión #5). %HPM TOTAL / %HPM vs Base:
// ver decisión #12.

/** Cantidad Pedido (kg) por PDV, cruda de Pedidos y Facturado (no de Carga Radar). */
async function getCantidadPedidoTotalsByLocation(productId: string): Promise<Map<string, number>> {
  const data = [...(await leerPedidosFacturados())];

  const totals = new Map<string, number>();
  for (const row of (data ?? []) as { location_id: string; cantidad_pedido_kg: number }[]) {
    totals.set(row.location_id, (totals.get(row.location_id) ?? 0) + row.cantidad_pedido_kg);
  }
  return totals;
}

export interface DetalleSegmentoRow {
  segmento: string;
  penetracionPct: number;
  recompraPct: number;
  hpmVsBasePct: number;
  hpmTotalPct: number;
  /** Volumen de Panquecitas del segmento (Carga Radar), en toneladas. */
  panquecitasTon: number;
}

// ── 6b. Ranking de Volumen por Segmento (punto 2, 18-08-2026) ──────
// Agrupa por "Segmento de Clientes 2" de la Cartera Consolidada
// (locations.segmento_cliente, migration 016) — NO por tipo_cliente, que es el
// giro del negocio y ya alimenta la tabla Detalle de Clientes.
//
// Métrica principal (ranking, de mayor a menor): volumen total de Panquecitas
// del segmento según Carga Radar.
// Métrica secundaria: promedio de ventas diarias por cliente del segmento =
// volumen total ÷ clientes CON VENTA del segmento ÷ días del período con Radar.
// Se divide entre los clientes con venta (no la cartera completa del segmento)
// para que el promedio describa a quien efectivamente compra; los días son los
// del rango cubierto por el Radar cargado, de la primera a la última fecha.

export interface RankingSegmentoRow {
  segmento: string;
  volumenKg: number;
  volumenTon: number;
  /** Clientes del segmento con Radar > 0. */
  clientesConVenta: number;
  /** Clientes del segmento en la cartera (con o sin venta). */
  clientesCartera: number;
  /** Volumen ÷ clientes con venta ÷ días del período (kg/día/cliente). */
  promedioDiarioPorCliente: number;
}

export async function getRankingVolumenPorSegmento(sector?: Sector): Promise<RankingSegmentoRow[]> {
  const universoTotal = await getUniverseLocations();
  const delSector = sector ? universoTotal.filter((l) => sectorGroup(l.oficina_venta) === sector) : universoTotal;
  const universo = vigentesAl(delSector, fechaCorte());
  if (universo.length === 0) return [];

  const panqRadarTotals = await getSellInTotalsByLocation(PRODUCT_IDS.PANQUECITAS);

  // Días del período: DÍAS HÁBILES desde el 03-08-2026 (mismo arranque que el
  // gráfico de rendimiento diario) hasta la última fecha con Radar de
  // Panquecitas. Hábiles porque el producto se despacha de lunes a viernes.
  const fechasData = await getSellInFilas(PRODUCT_IDS.PANQUECITAS).then((f) => f.filter((r) => r.quantity_kg > 0 && r.date_of_sale >= inicioConteo()));

  const fechas = ((fechasData ?? []) as { date_of_sale: string }[]).map((r) => r.date_of_sale.slice(0, 10));
  // Si el reporte cierra en sábado o domingo, esa venta se imputa al lunes
  // siguiente (ver siguienteDiaHabil), así que el período llega hasta ese lunes.
  const diasPeriodo =
    fechas.length > 0
      ? contarDiasHabiles(inicioConteo(), siguienteDiaHabil(fechas[fechas.length - 1]))
      : 1;

  const bySegmento = new Map<string, Location[]>();
  for (const l of universo) {
    const seg = l.segmento_cliente?.trim() || "Sin segmento";
    if (!bySegmento.has(seg)) bySegmento.set(seg, []);
    bySegmento.get(seg)!.push(l);
  }

  const rows: RankingSegmentoRow[] = [];
  for (const [segmento, locs] of bySegmento.entries()) {
    const volumenKg = locs.reduce((s, l) => s + (panqRadarTotals.get(l.id) ?? 0), 0);
    const conVenta = locs.filter((l) => (panqRadarTotals.get(l.id) ?? 0) > 0).length;

    rows.push({
      segmento,
      volumenKg: Math.round(volumenKg * 10) / 10,
      volumenTon: Math.round((volumenKg / 1000) * 100) / 100,
      clientesConVenta: conVenta,
      clientesCartera: locs.length,
      promedioDiarioPorCliente:
        conVenta > 0 ? Math.round((volumenKg / conVenta / diasPeriodo) * 100) / 100 : 0,
    });
  }

  return rows.sort((a, b) => b.volumenKg - a.volumenKg);
}

export async function getDetalleClientesPorSegmento(sector?: Sector): Promise<DetalleSegmentoRow[]> {
  const universoTotal = await getUniverseLocations();
  const delSector = sector ? universoTotal.filter((l) => sectorGroup(l.oficina_venta) === sector) : universoTotal;
  // Tabla de "ahora mismo": solo los clientes ya incorporados a la fecha.
  const universo = vigentesAl(delSector, fechaCorte());
  if (universo.length === 0) return [];

  // Penetración: clientes con Radar > 0 (Carga Radar — no Pedidos y
  // Facturado). Volumen HPM vs Base: Cantidad Pedido de Panquecitas,
  // cruda de Pedidos y Facturado.
  const panqRadarTotals = await getSellInTotalsByLocation(PRODUCT_IDS.PANQUECITAS);
  const panqPedidoTotals = await getCantidadPedidoTotalsByLocation(PRODUCT_IDS.PANQUECITAS);
  const hmpTotals = await getSellInTotalsByLocation(PRODUCT_IDS.HARINA_PAN);
  const denomPenetracion = universo.length;

  const data = [...(await leerFechasRadar())];

  const fechasRows = (data ?? []) as { location_id: string; fecha: string }[];
  // Recompra de esta tabla (Detalle por segmento) = clientes con Radar en ≥2
  // FECHAS distintas ÷ clientes con ≥1 compra (DIENN, 22-09-2026: antes eran
  // meses distintos y dos pedidos en el mismo mes no contaban como recompra).
  // Cuenta todo el histórico del cliente, también lo anterior a su incorporación.
  const fechasByLocation = new Map<string, Set<string>>();
  for (const r of fechasRows) {
    if (!fechasByLocation.has(r.location_id)) fechasByLocation.set(r.location_id, new Set());
    fechasByLocation.get(r.location_id)!.add(r.fecha.slice(0, 10));
  }

  const universoTotalHmpKg = universo.reduce((s, l) => s + (hmpTotals.get(l.id) ?? 0), 0);

  const bySegmento = new Map<string, Location[]>();
  for (const l of universo) {
    const seg = l.tipo_cliente?.trim() || "Sin clasificar";
    if (!bySegmento.has(seg)) bySegmento.set(seg, []);
    bySegmento.get(seg)!.push(l);
  }

  const rows: DetalleSegmentoRow[] = [];
  for (const [segmento, locs] of bySegmento.entries()) {
    const facturados = locs.filter((l) => (panqRadarTotals.get(l.id) ?? 0) > 0);
    const conRecompra = facturados.filter((l) => (fechasByLocation.get(l.id)?.size ?? 0) >= 2);

    const segHmpKg = locs.reduce((s, l) => s + (hmpTotals.get(l.id) ?? 0), 0);
    const segPanqKg = locs.reduce((s, l) => s + (panqPedidoTotals.get(l.id) ?? 0), 0);
    // Volumen de Panquecitas del segmento por Carga Radar — la métrica de volumen
    // de DIENN (lo confirmado en anaquel), no la Cantidad Pedido que usa hpmVsBasePct.
    const segPanqRadarKg = locs.reduce((s, l) => s + (panqRadarTotals.get(l.id) ?? 0), 0);

    rows.push({
      segmento,
      // % Penetración = clientes con Radar > 0 del segmento / universo vigente
      penetracionPct:
        denomPenetracion > 0 ? Math.round((facturados.length / denomPenetracion) * 1000) / 10 : 0,
      // Tasa de Recompra = repetidores / clientes con ≥1 compra confirmada por Radar
      recompraPct: facturados.length > 0 ? Math.round((conRecompra.length / facturados.length) * 1000) / 10 : 0,
      hpmVsBasePct: segHmpKg > 0 ? Math.round((segPanqKg / segHmpKg) * 1000) / 10 : 0,
      hpmTotalPct: universoTotalHmpKg > 0 ? Math.round((segHmpKg / universoTotalHmpKg) * 1000) / 10 : 0,
      panquecitasTon: Math.round((segPanqRadarKg / 1000) * 100) / 100,
    });
  }

  // Ordenado por volumen de Panquecitas: el segmento que más vende queda arriba.
  return rows.sort((a, b) => b.panquecitasTon - a.panquecitasTon);
}

// ── 7. Tasa de conversión en degustaciones (sistema de tickets) ───
// Ver migración 004: samples_given/conversions_tracked se renombraron a
// tickets_entregados/tickets_recibidos (sistema de tickets físicos).

/** Una degustación (cierre de jornada de una promotora en un PDV), para el Excel. */
export interface DegustacionDetalle {
  fecha: string;
  promotora: string;
  cedula: string;
  sapCode: string | null;
  cliente: string;
  ciudad: string;
  /** Esquema de atención tal como viene de SAP (Directo / Mixto / Indirecto). */
  esquemaAtencion: string;
  /** Directo / Indirecto, con Mixto como Directo (mismo criterio que el resto del dashboard). */
  modelo: "Directo" | "Indirecto" | "Sin dato";
  entregados: number;
  recibidos: number;
  intactos: number;
}

export interface ConversionDegustaciones {
  samples: number;
  conversions: number;
  rate: number;
  /** Las mismas degustaciones que suman arriba, una por fila, más recientes primero. */
  detalle: DegustacionDetalle[];
}

export async function getConversionDegustaciones(sector?: Sector): Promise<ConversionDegustaciones> {
  const supabase = createSupabaseServiceClient();

  // Paginado: una fila por promotora y día, crece con la campaña (ver fetch-all.ts).
  let rows = await fetchAllRows<{
    location_id: string;
    report_date: string;
    worker_first_name: string | null;
    worker_last_name: string | null;
    worker_cedula: string | null;
    tickets_entregados: number;
    tickets_recibidos: number;
    tickets_intactos: number;
  }>(() =>
    supabase
      .from("promotion_activities")
      .select(
        "location_id, report_date, worker_first_name, worker_last_name, worker_cedula, tickets_entregados, tickets_recibidos, tickets_intactos"
      )
  );
  rows = rows.filter((r) => enRango(r.report_date));
  // Por ciudad: solo las degustaciones de PDV del universo de ese sector.
  if (sector) {
    const ids = await getUniverseLocationIds(sector);
    rows = rows.filter((r) => ids.has(r.location_id));
  }
  const samples = rows.reduce((sum, r) => sum + r.tickets_entregados, 0);
  const conversions = rows.reduce((sum, r) => sum + r.tickets_recibidos, 0);

  // Datos del PDV para el detalle. Se buscan por id (no desde el universo) para
  // que en el total no queden sin nombre las degustaciones de PDV fuera de cartera.
  const locIds = Array.from(new Set(rows.map((r) => r.location_id)));
  const locs = await fetchAllRowsChunked<{
    id: string;
    sap_code: string | null;
    name: string;
    oficina_venta: string | null;
    esquema_atencion: string | null;
  }>(
    (lote) => supabase.from("locations").select("id, sap_code, name, oficina_venta, esquema_atencion").in("id", lote),
    locIds
  );
  const locById = new Map(locs.map((l) => [l.id, l]));

  const detalle: DegustacionDetalle[] = rows
    .map((r) => {
      const loc = locById.get(r.location_id);
      const ciudad = sectorGroup(loc?.oficina_venta);
      return {
        fecha: r.report_date,
        promotora: [r.worker_first_name, r.worker_last_name].filter(Boolean).join(" "),
        cedula: r.worker_cedula ?? "",
        sapCode: loc?.sap_code ?? null,
        cliente: loc?.name ?? "PDV no encontrado",
        ciudad: ciudad ? SECTOR_LABELS[ciudad] : loc?.oficina_venta ?? "",
        esquemaAtencion: loc?.esquema_atencion ?? "",
        modelo: !loc?.esquema_atencion ? "Sin dato" : esModeloIndirecto(loc) ? "Indirecto" : "Directo",
        entregados: r.tickets_entregados,
        recibidos: r.tickets_recibidos,
        intactos: r.tickets_intactos,
      } satisfies DegustacionDetalle;
    })
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.cliente.localeCompare(b.cliente));

  return {
    samples,
    conversions,
    rate: samples > 0 ? Math.round((conversions / samples) * 100 * 10) / 10 : 0,
    detalle,
  };
}

// ── 9. Stock Out (DIENN) ────────────────────────────────────────────
// Clientes CON VENTA (Radar de Panquecitas > 0) cuya cantidad de producto en
// tienda queda en/bajo el umbral de stock out. "En tienda" = anaquel +
// depósito. Se usa la última visita por PDV. La lista incluye la ubicación
// (anaquel) donde se encontró/debe ir el producto.
//
// SOLO LA CARTERA DEL PLAN PILOTO (17-09-2026): los mercaderistas visitan
// únicamente la tanda "Piloto original" (los 358 del arranque, ver
// cohortes.ts), así que las tandas posteriores no pueden tener visita y solo
// inflaban el denominador. El universo es esa tanda, con Radar > 0.
//
// SOLO CLIENTES VERIFICABLES (17-09-2026): si en la última visita el
// mercaderista NO tuvo acceso al depósito, no se puede afirmar que falte
// producto en la tienda, así que ese PDV queda fuera del conteo Y del universo.
// Antes se evaluaba con el anaquel solo y contaba como stock out aunque el
// depósito pudiera estar lleno.
//
// El umbral depende del modelo de atención (esquema_atencion de SAP): modelo
// DIRECTO (y Mixto/otros) → ≤ 3 unidades; modelo INDIRECTO → ≤ 2 unidades
// (decisión con Alejandro, 11-08-2026).

export const STOCK_OUT_UMBRAL_DIENN = 3;
export const STOCK_OUT_UMBRAL_INDIRECTO = 2;

/** true si el PDV es de modelo Indirecto según su esquema de atención de SAP. */
function esModeloIndirecto(loc: { esquema_atencion?: string | null } | undefined): boolean {
  return stripAccents((loc?.esquema_atencion ?? "").toLowerCase()).includes("indirecto");
}

export interface StockOutClientePoint {
  locationId: string;
  sapCode: string | null;
  name: string;
  unidadesTienda: number;
  ubicacion: string;
}

export interface StockOutResult {
  enStockOut: number;
  /**
   * Compradores verificables: los del plan piloto con Radar > 0 que tienen
   * visita y en ella hubo acceso al depósito (denominador de contexto).
   */
  universo: number;
  clientes: StockOutClientePoint[];
}

function formatUbicacionProducto(loc: string[] | null, other: string | null): string {
  if (!loc || loc.length === 0) return "Sin ubicación registrada";
  return loc
    .map((o) => (o === "HARINA_TRIGO" ? "Junto a harina de trigo" : `Junto a otra categoría${other ? ` (${other})` : ""}`))
    .join(" · ");
}

export async function getStockOut(sector?: Sector): Promise<StockOutResult> {
  const empty: StockOutResult = { enStockOut: 0, universo: 0, clientes: [] };
  const universo = await getUniverseLocations();
  const delSector = sector ? universo.filter((l) => sectorGroup(l.oficina_venta) === sector) : universo;
  // Toda la cartera vigente (MVP de enero 2027): ya no hay "piloto original".
  // Los PDV sin visita de mercaderista se descartan más abajo.
  const universoFiltrado = vigentesAl(delSector, fechaCorte());
  const ids = new Set(universoFiltrado.map((l) => l.id));
  if (ids.size === 0) return empty;

  const supabase = createSupabaseServiceClient();

  // Compradores = Radar de Panquecitas > 0 dentro del universo del corte.
  const sellInData = await getSellInFilas(PRODUCT_IDS.PANQUECITAS).then((f) => f.filter((r) => r.quantity_kg > 0));
  const compradorIds = new Set(
    ((sellInData ?? []) as { location_id: string }[]).map((r) => r.location_id).filter((id) => ids.has(id))
  );
  if (compradorIds.size === 0) return empty;

  // Última visita por PDV comprador. Si en ella no hubo acceso al depósito el
  // PDV no es verificable y se descarta (no entra ni al conteo ni al universo).
  const visitsData = [...(await leerVisitas())];

  type Visita = {
    id: string;
    location_id: string;
    deposit_access: boolean;
    total_units_anaquel: number | null;
    product_location: string[] | null;
    product_location_other: string | null;
  };
  const ultimaVisitaPorPdv = new Map<string, Visita>();
  for (const v of (visitsData ?? []) as Visita[]) {
    if (!compradorIds.has(v.location_id)) continue;
    if (!ultimaVisitaPorPdv.has(v.location_id)) ultimaVisitaPorPdv.set(v.location_id, v);
  }
  const lastVisit = new Map<string, Visita>();
  for (const [locId, v] of ultimaVisitaPorPdv) {
    if (v.deposit_access) lastVisit.set(locId, v);
  }
  if (lastVisit.size === 0) return empty;

  // Unidades en depósito (BODEGA) de esas últimas visitas — bultos→unidades.
  const visitIds = Array.from(lastVisit.values()).map((v) => v.id);
  const unidadesDepositoByVisit = new Map<string, number>();
  if (visitIds.length > 0) {
    const { data: variantsData } = await supabase.from("variants").select("id, units_per_bulk");
    const unitsPerBulk = new Map(
      ((variantsData ?? []) as { id: string; units_per_bulk: number }[]).map((v) => [v.id, v.units_per_bulk])
    );
    const auditsData = await fetchAllRowsChunked<unknown>(
      (lote) =>
      supabase
        .from("inventory_audits")
        .select("visit_id, variant_id, quantity")
        .eq("zone", "BODEGA")
          .in("visit_id", lote)
        ,
      visitIds
    );
    for (const a of (auditsData ?? []) as { visit_id: string; variant_id: string; quantity: number }[]) {
      const unidades = a.quantity * (unitsPerBulk.get(a.variant_id) ?? 1);
      unidadesDepositoByVisit.set(a.visit_id, (unidadesDepositoByVisit.get(a.visit_id) ?? 0) + unidades);
    }
  }

  const locById = new Map(universoFiltrado.map((l) => [l.id, l]));
  const clientes: StockOutClientePoint[] = [];
  for (const [locId, v] of lastVisit) {
    const loc = locById.get(locId);
    const anaquel = v.total_units_anaquel ?? 0;
    const deposito = unidadesDepositoByVisit.get(v.id) ?? 0;
    const unidadesTienda = anaquel + deposito;
    const umbral = esModeloIndirecto(loc) ? STOCK_OUT_UMBRAL_INDIRECTO : STOCK_OUT_UMBRAL_DIENN;
    if (unidadesTienda <= umbral) {
      clientes.push({
        locationId: locId,
        sapCode: loc?.sap_code ?? null,
        name: loc?.name ?? "",
        unidadesTienda,
        ubicacion: formatUbicacionProducto(v.product_location, v.product_location_other),
      });
    }
  }
  clientes.sort((a, b) => a.unidadesTienda - b.unidadesTienda);

  return { enStockOut: clientes.length, universo: lastVisit.size, clientes };
}

// ── 10. Material POP con Preciador (DIENN) ──────────────────────────
// Ratio = clientes con preciador (pop_price_tag) / clientes VISITADOS con
// VENTAS EN SAP (Radar > 0), de la última visita del mercaderista. Decisión
// con Alejandro (11-08-2026): la población pasa a ser el cliente real (el que
// compra), sin exigir presencia del producto.

export interface MaterialPopPreciadorResult {
  ratio: number;
  conPreciador: number;
  /** Denominador: clientes visitados con ventas en SAP (Radar > 0). */
  poblacion: number;
}

export async function getMaterialPopPreciador(sector?: Sector): Promise<MaterialPopPreciadorResult> {
  const empty: MaterialPopPreciadorResult = { ratio: 0, conPreciador: 0, poblacion: 0 };
  const ids = await getUniverseLocationIds(sector);
  if (ids.size === 0) return empty;
  const compradorIds = await getCompradorLocationIds();

  const visitsData = [...(await leerVisitas())];

  type Visita = { location_id: string; pop_price_tag: boolean | null };
  const lastVisit = new Map<string, Visita>();
  for (const v of (visitsData ?? []) as Visita[]) {
    // Solo clientes del universo del corte que además tienen ventas en SAP.
    if (!ids.has(v.location_id) || !compradorIds.has(v.location_id)) continue;
    if (!lastVisit.has(v.location_id)) lastVisit.set(v.location_id, v);
  }

  let poblacion = 0;
  let conPreciador = 0;
  for (const v of lastVisit.values()) {
    poblacion++;
    if (v.pop_price_tag === true) conPreciador++;
  }

  return {
    conPreciador,
    poblacion,
    ratio: poblacion > 0 ? Math.round((conPreciador / poblacion) * 1000) / 10 : 0,
  };
}

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

// ── 12. Cartera por ciudad × modelo (volumen Radar + efectividad) ───
// Para los gráficos de "cartera de clientes actuales por Radar, separada por
// modelo y ciudad". Ciudad = sector piloto (Cumaná / Cabudare = Barquisimeto
// Este). Modelo = esquema_atencion (Directo / Indirecto). Por cada bucket de
// tiempo (día/semana/mes):
//   - radarKg  → volumen Radar de Panquecitas REGISTRADO en ese bucket
//     (date_of_sale), por segmento.
//   - activos / facturados → clientes ACUMULADOS hasta ese bucket con Radar >
//     0 (activos) o con facturado > 0 (facturados). La efectividad es
//     activos/cartera y facturados/cartera (un cliente activado lo sigue
//     estando, por eso es acumulado).
//   - cartera → total de clientes del segmento (estático).

const CIUDAD_POR_SECTOR: Record<Sector, string> = {
  cumana: "Cumaná",
  barquisimeto: "Cabudare",
};

// ── 12. Precio Correcto (PVP capturado en campo vs. objetivo por ciudad) ──
// Compara el precio de anaquel de la última visita (mercaderista_visits, en USD)
// contra el PVP objetivo de la ciudad (PVP_TARGETS). Cada fila es una
// presentación evaluable (400g/800g) de un PDV, con su dirección de desviación.
export type EstadoPrecio = "SUBPRECIO" | "CORRECTO" | "SOBREPRECIO";

export interface PrecioCorrectoRow {
  locationId: string;
  cliente: string;
  ciudad: string;
  presentacion: "400g" | "800g";
  precio: number; // USD reportado en campo
  target: number; // USD objetivo de la ciudad
  estado: EstadoPrecio;
}

function clasificarPrecio(observado: number, target: number): EstadoPrecio {
  if (Math.abs(observado - target) <= PVP_TOLERANCE) return "CORRECTO";
  return observado > target ? "SOBREPRECIO" : "SUBPRECIO";
}

export async function getPrecioCorrecto(): Promise<PrecioCorrectoRow[]> {
  const universo = vigentesAl(await getUniverseLocations(), fechaCorte());
  if (universo.length === 0) return [];

  const visitsData = [...(await leerVisitas())];

  type Visita = {
    location_id: string;
    created_at: string;
    price_400: number | null;
    price_400_na: boolean | null;
    price_800: number | null;
    price_800_na: boolean | null;
  };
  // Última visita por PDV (orden desc → la primera que se ve es la más reciente).
  const lastVisit = new Map<string, Visita>();
  for (const v of (visitsData ?? []) as Visita[]) {
    if (!lastVisit.has(v.location_id)) lastVisit.set(v.location_id, v);
  }

  // Precio capturado en Bs por error (> 100) → USD con la tasa del día de la
  // visita (ver src/lib/bcv.ts), para no clasificarlo como sobreprecio.
  const rateAt = await getBcvRateLookup();

  const rows: PrecioCorrectoRow[] = [];
  for (const l of universo) {
    const sector = sectorGroup(l.oficina_venta);
    if (!sector) continue; // fuera de las ciudades piloto → sin objetivo, no evaluable
    const ciudad = CIUDAD_POR_SECTOR[sector];
    const target = PVP_TARGETS[sector];
    const v = lastVisit.get(l.id);
    if (!v) continue;

    const precio400 = precioVisitaEnUsd(v.price_400, v.created_at, rateAt);
    const precio800 = precioVisitaEnUsd(v.price_800, v.created_at, rateAt);

    if (!v.price_400_na && precio400 != null) {
      rows.push({
        locationId: l.id,
        cliente: l.name,
        ciudad,
        presentacion: "400g",
        precio: precio400,
        target: target.p400,
        estado: clasificarPrecio(precio400, target.p400),
      });
    }
    if (!v.price_800_na && precio800 != null) {
      rows.push({
        locationId: l.id,
        cliente: l.name,
        ciudad,
        presentacion: "800g",
        precio: precio800,
        target: target.p800,
        estado: clasificarPrecio(precio800, target.p800),
      });
    }
  }
  return rows;
}

/** "YYYY-MM-DD" → día ISO de la semana (1=Lunes … 7=Domingo), en UTC (determinista). */
function isoWeekday(dateStr: string): number {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Dom … 6=Sáb
  return wd === 0 ? 7 : wd;
}

/** "1,3,5" → Set{1,3,5} (días ISO del plan de visita). */
function planSet(dias: string | null): Set<number> {
  const s = new Set<number>();
  if (!dias) return s;
  for (const p of dias.split(",")) {
    const n = Number(p.trim());
    if (n >= 1 && n <= 7) s.add(n);
  }
  return s;
}

const TODOS_LOS_DIAS = new Set([1, 2, 3, 4, 5, 6, 7]);

export interface CarteraSegmentoPunto {
  segmento: string; // "Cumaná Directo"
  ciudad: string;
  modelo: string; // Directo / Indirecto / Mixto (columna "Directo o Indirecto" de la cartera)
  radarKg: number;
  cartera: number; // clientes del segmento incorporados al cierre del bucket
  programados: number; // clientes incorporados que tocaba visitar en el bucket (denominador)
  activos: number;
  facturados: number;
  pedidos: number;
  efectividadActivos: number; // activos / programados (%)
  efectividadFacturados: number; // facturados / programados (%)
  efectividadPedidos: number; // pedidos / programados (%)
}

export interface CarteraSegmentoBucket {
  bucket: string;
  label: string;
  puntos: CarteraSegmentoPunto[];
}

export interface CarteraTotalDiaPunto {
  dia: string; // "YYYY-MM-DD" (día) o clave del bucket (semana/mes)
  label: string;
  radarKgDia: number; // volumen Radar del período (kg del bucket, NO acumulado)
  // Incluye los PDV fuera de cartera, que no tienen modelo: Directo +
  // Indirecto puede quedar por debajo de radarKgDia.
  radarKgDiaDirecto: number; // parte del volumen del período del modelo Directo
  radarKgDiaIndirecto: number; // parte del volumen del período del modelo Indirecto
  programados: number; // clientes que tocaba visitar ese período (denominador)
  activos: number;
  facturados: number;
  pedidos: number;
  efectividadActivos: number;
  efectividadFacturados: number;
  efectividadPedidos: number;
  // Activación acumulada por Radar, separada por modelo (series opcionales del gráfico).
  efectividadDirecto: number; // activos Radar Directo / a visitar Directo (%)
  efectividadIndirecto: number; // activos Radar Indirecto / a visitar Indirecto (%)
  // Modo "acumulado": clientes activos acumulados / cartera total del scope
  // (como la tarjeta de activación de cliente). Denominador = cartera total.
  efectividadActivosAcum: number;
  efectividadFacturadosAcum: number;
  efectividadPedidosAcum: number;
  efectividadDirectoAcum: number;
  efectividadIndirectoAcum: number;
  /**
   * Activación acumulada contra la cartera VENDIBLE de ese bucket: la cartera
   * vigente a esa fecha menos los PDV de segmentos no vendibles que a esa
   * fecha todavía no habían comprado. Mismo numerador que
   * `efectividadActivosAcum`; solo cambia el denominador.
   *
   * Se calcula por bucket y NO con un factor global sobre el valor de hoy:
   * la cartera crece por tandas, así que un factor de hoy aplicado a agosto
   * inflaba la línea por encima del 100%.
   */
  efectividadActivosAcumVendible: number;
  /** Denominador de la anterior, para poder auditarla. */
  carteraVendible: number;
  /** PDV descartados vigentes a esa fecha (cartera − carteraVendible). */
  descartadosVigentes: number;
  /**
   * Activación "aterrizada": el MISMO numerador que `efectividadActivosAcum`
   * (activos por Radar acumulados), pero contra la cartera de HOY completa en
   * todos los buckets, como si esa cartera existiera desde el día 1. Termina en
   * el mismo acumulado de hoy, sin los saltos por ampliación de cartera
   * (DIENN, 15-09-2026).
   */
  efectividadActivosAcumAterrizada: number;
  /**
   * La aterrizada "a escala": mismo numerador, contra la cartera de hoy SIN los
   * PDV de segmentos no vendibles que hoy siguen sin comprar. Fija en todos los
   * buckets; termina en la `efectividadActivosAcumVendible` de hoy.
   */
  efectividadActivosAcumAterrizadaVendible: number;
  /** Aterrizada por modelo: activos acumulados del modelo ÷ la cartera de hoy de ese modelo. */
  efectividadDirectoAcumAterrizada: number;
  efectividadIndirectoAcumAterrizada: number;
  /** Lo mismo "a escala": la cartera de hoy del modelo sin los inactivos de segmentos no vendibles. */
  efectividadDirectoAcumAterrizadaVendible: number;
  efectividadIndirectoAcumAterrizadaVendible: number;
}

export interface CarteraSegmentoResult {
  segmentos: Record<TimeGranularity, CarteraSegmentoBucket[]>;
  totalPorDia: Record<TimeGranularity, CarteraTotalDiaPunto[]>;
  // Mismo total acumulado pero acotado a cada sector (Cumaná / Cabudare), para
  // comparar ciudad contra ciudad con las mismas funcionalidades.
  totalPorSector: Record<Sector, Record<TimeGranularity, CarteraTotalDiaPunto[]>>;
}

// Claves de Sector (no las etiquetas de PILOT_SECTORS: "Cumaná" / "Barquisimeto Este").
// segKey y totalPorSector usan "cumana" | "barquisimeto".
const SECTOR_KEYS: Sector[] = ["cumana", "barquisimeto"];

export async function getCarteraPorSegmento(): Promise<CarteraSegmentoResult> {
  const emptyGran = (): Record<TimeGranularity, CarteraTotalDiaPunto[]> => ({ day: [], week: [], month: [] });
  const empty: CarteraSegmentoResult = {
    segmentos: { day: [], week: [], month: [] },
    totalPorDia: emptyGran(),
    totalPorSector: SECTOR_KEYS.reduce(
      (acc, s) => ({ ...acc, [s]: emptyGran() }),
      {} as Record<Sector, Record<TimeGranularity, CarteraTotalDiaPunto[]>>
    ),
  };
  const universo = await getUniverseLocations();
  if (universo.length === 0) return empty;

  // fecha_incorporacion viaja con cada cliente: es lo que permite responder
  // "¿este cliente ya era cartera en este bucket?" tanto para el denominador
  // (a visitar / cartera total) como para el numerador (activos, facturados,
  // pedidos). Ver src/lib/cohortes.ts.
  // `noVendible` viaja con el cliente para poder descontarlo del denominador
  // BUCKET A BUCKET. Un factor global no sirve: la cartera de cada fecha es
  // distinta y los segmentos no vendibles no entraron todos en la misma tanda.
  type Cli = {
    locId: string;
    segKey: string;
    plan: Set<number>;
    fecha_incorporacion: string | null;
    noVendible: boolean;
  };
  const clientes: Cli[] = [];
  const segMeta = new Map<string, { ciudad: string; modelo: string }>();
  const carteraCount = new Map<string, number>();
  const clientesBySeg = new Map<string, Cli[]>();
  for (const l of universo) {
    const sector = sectorGroup(l.oficina_venta);
    if (!sector) continue;
    // Modelo de la cartera (columna "Directo o Indirecto"). Los Mixto cuentan
    // como Directo (decisión con Alejandro): solo Indirecto vs Directo.
    const modelo = esModeloIndirecto(l) ? "Indirecto" : "Directo";
    const segKey = `${sector}|${modelo}`;
    const cli: Cli = {
      locId: l.id,
      segKey,
      plan: planSet(l.dias_visita),
      fecha_incorporacion: l.fecha_incorporacion ?? null,
      noVendible: esSegmentoSinAlimentos(l.segmento_cliente),
    };
    clientes.push(cli);
    segMeta.set(segKey, { ciudad: CIUDAD_POR_SECTOR[sector], modelo });
    carteraCount.set(segKey, (carteraCount.get(segKey) ?? 0) + 1);
    if (!clientesBySeg.has(segKey)) clientesBySeg.set(segKey, []);
    clientesBySeg.get(segKey)!.push(cli);
  }
  if (clientes.length === 0) return empty;

  const segByLoc = new Map(clientes.map((c) => [c.locId, c.segKey]));
  const locSet = new Set(clientes.map((c) => c.locId));
  const incorporacionPorLoc = new Map(clientes.map((c) => [c.locId, c.fecha_incorporacion]));

  const radarData = await getSellInFilas(PRODUCT_IDS.PANQUECITAS);
  const pedidosFacturados = await leerPedidosFacturados();
  const factData = pedidosFacturados.filter((r) => r.cantidad_facturada_kg > 0);
  const pedidoData = pedidosFacturados.filter((r) => r.cantidad_pedido_kg > 0);

  // Además de pertenecer a la cartera, la venta tiene que ser POSTERIOR a la
  // incorporación del cliente: si no, un cliente de una tanda nueva con
  // histórico previo aparecería activo en buckets donde no está en el
  // denominador, y la efectividad podría pasar del 100%.
  const yaEraCartera = (locId: string, fecha: string) =>
    locSet.has(locId) && estabaIncorporado(incorporacionPorLoc.get(locId), fecha.slice(0, 10));

  const radar = ((radarData ?? []) as readonly { location_id: string; quantity_kg: number; date_of_sale: string }[]).filter(
    (r) => yaEraCartera(r.location_id, r.date_of_sale)
  );

  // PDV fuera de cartera: su volumen suma en el TOTAL del gráfico —para que
  // cuadre con la tarjeta y con el resto del dashboard— pero NO se desglosa
  // por segmento, porque no pertenecen a ninguno, ni entra en ningún conteo
  // de clientes. Van aparte por eso: `radar` sigue siendo solo cartera y
  // alimenta segmentos, activación y split Directo/Indirecto sin ensuciarse.
  const fueraLocations = (await getVolumenLocations()).filter(
    (l) => esFueraDeCartera(l.cohorte) && sectorGroup(l.oficina_venta) !== null
  );
  const sectorFuera = new Map(fueraLocations.map((l) => [l.id, sectorGroup(l.oficina_venta)]));
  const radarFuera = (
    (radarData ?? []) as readonly { location_id: string; quantity_kg: number; date_of_sale: string }[]
  ).filter((r) => sectorFuera.has(r.location_id));
  const fact = ((factData ?? []) as { location_id: string; fecha: string }[]).filter((r) =>
    yaEraCartera(r.location_id, r.fecha)
  );
  const pedido = ((pedidoData ?? []) as { location_id: string; fecha: string }[]).filter((r) =>
    yaEraCartera(r.location_id, r.fecha)
  );

  // Segmentos ordenados: por ciudad y luego Directo antes que Indirecto.
  const segKeys = [...carteraCount.keys()].sort((a, b) => {
    const sa = segMeta.get(a)!;
    const sb = segMeta.get(b)!;
    return sa.ciudad === sb.ciudad ? sa.modelo.localeCompare(sb.modelo) : sa.ciudad.localeCompare(sb.ciudad);
  });

  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
  // "A visitar" en un bucket = clientes con día de visita programado dentro
  // del período Y ya incorporados a la cartera al cierre de ese período. Sin
  // la segunda condición, los clientes de las tandas nuevas contarían como
  // "tocaba visitarlos y no se visitaron" en semanas en las que ni siquiera
  // eran clientes, hundiendo la efectividad histórica.
  const programadosEn = (clis: Cli[], covered: Set<number>, cierre: string) =>
    clis.filter(
      (c) => [...c.plan].some((w) => covered.has(w)) && estabaIncorporado(c.fecha_incorporacion, cierre)
    );

  // En la vista por día, lo de sábado o domingo (Radar, facturas y pedidos) se
  // suma al lunes siguiente, igual que las series de rendimiento (ver
  // siguienteDiaHabil). Antes un pedido de fin de semana sin Radar creaba un
  // día propio con la barra en 0: un hueco en el gráfico (26-27 sep).
  // Semana y mes agrupan por la fecha real.
  const bucketDe = (fecha: string, granularity: TimeGranularity) =>
    bucketKeyFor(granularity === "day" ? siguienteDiaHabil(fecha) : fecha.slice(0, 10), granularity);

  // ── Gráficos por segmento (barras Radar del bucket; efectividad acumulada) ──
  function buildSegmentos(granularity: TimeGranularity): CarteraSegmentoBucket[] {
    const radarByBucket = new Map<string, { locId: string; kg: number }[]>();
    for (const r of radar) {
      const b = bucketDe(r.date_of_sale, granularity);
      if (!radarByBucket.has(b)) radarByBucket.set(b, []);
      radarByBucket.get(b)!.push({ locId: r.location_id, kg: Math.max(0, r.quantity_kg) });
    }
    const factByBucket = new Map<string, string[]>();
    for (const r of fact) {
      const b = bucketDe(r.fecha, granularity);
      if (!factByBucket.has(b)) factByBucket.set(b, []);
      factByBucket.get(b)!.push(r.location_id);
    }
    const pedidoByBucket = new Map<string, string[]>();
    for (const r of pedido) {
      const b = bucketDe(r.fecha, granularity);
      if (!pedidoByBucket.has(b)) pedidoByBucket.set(b, []);
      pedidoByBucket.get(b)!.push(r.location_id);
    }
    const buckets = Array.from(
      new Set([...radarByBucket.keys(), ...factByBucket.keys(), ...pedidoByBucket.keys()])
    ).sort();
    if (buckets.length === 0) return [];

    const radarCum = new Set<string>();
    const factCum = new Set<string>();
    const pedidoCum = new Set<string>();
    const out: CarteraSegmentoBucket[] = [];
    for (const b of buckets) {
      const radarKgSeg = new Map<string, number>();
      for (const r of radarByBucket.get(b) ?? []) {
        radarKgSeg.set(segByLoc.get(r.locId)!, (radarKgSeg.get(segByLoc.get(r.locId)!) ?? 0) + r.kg);
        // Una devolucion resta kg pero no activa: solo cuenta como activo un
        // movimiento positivo.
        if (r.kg > 0) radarCum.add(r.locId);
      }
      for (const locId of factByBucket.get(b) ?? []) factCum.add(locId);
      for (const locId of pedidoByBucket.get(b) ?? []) pedidoCum.add(locId);
      // día → solo ese día de la semana; semana/mes → cualquier día programado.
      const covered = granularity === "day" ? new Set([isoWeekday(b)]) : TODOS_LOS_DIAS;
      const cierre = bucketEndDate(b);
      const puntos: CarteraSegmentoPunto[] = segKeys.map((key) => {
        const meta = segMeta.get(key)!;
        const prog = programadosEn(clientesBySeg.get(key) ?? [], covered, cierre);
        const activos = prog.filter((c) => radarCum.has(c.locId)).length;
        const facturados = prog.filter((c) => factCum.has(c.locId)).length;
        const pedidos = prog.filter((c) => pedidoCum.has(c.locId)).length;
        return {
          segmento: `${meta.ciudad} ${meta.modelo}`,
          ciudad: meta.ciudad,
          modelo: meta.modelo,
          radarKg: Math.round((radarKgSeg.get(key) ?? 0) * 10) / 10,
          // Cartera del segmento vigente al cierre del bucket, no el total de
          // hoy: si no, un bucket de agosto mostraría la cartera ampliada.
          cartera: vigentesAl(clientesBySeg.get(key) ?? [], cierre).length,
          programados: prog.length,
          activos,
          facturados,
          pedidos,
          efectividadActivos: pct(activos, prog.length),
          efectividadFacturados: pct(facturados, prog.length),
          efectividadPedidos: pct(pedidos, prog.length),
        };
      });
      out.push({ bucket: b, label: bucketLabelFor(b, granularity), puntos });
    }
    return out;
  }

  // ── Total acumulado (ambas ciudades y modelos): kg acumulado + efectividad ──
  // Un punto por bucket de la granularidad elegida (día/semana/mes). Las
  // efectividades son acumuladas hasta el bucket; las series por modelo usan
  // activación por Radar (activos) separada Directo / Indirecto.
  function buildTotalAcumulado(granularity: TimeGranularity, sector?: Sector): CarteraTotalDiaPunto[] {
    // Acota a un sector (o al universo completo si no se pasa sector).
    const clientesScope = sector ? clientes.filter((c) => c.segKey.startsWith(`${sector}|`)) : clientes;
    const locScope = new Set(clientesScope.map((c) => c.locId));
    const radarScope = sector ? radar.filter((r) => locScope.has(r.location_id)) : radar;
    const factScope = sector ? fact.filter((r) => locScope.has(r.location_id)) : fact;
    const pedidoScope = sector ? pedido.filter((r) => locScope.has(r.location_id)) : pedido;
    // Activación aterrizada: la cartera vigente HOY es el denominador fijo de
    // todos los buckets; el numerador es el mismo de la acumulada normal.
    const carteraHoy = vigentesAl(clientesScope, fechaCorte());
    // Aterrizada "a escala": la misma cartera de hoy sin los PDV de segmentos no
    // vendibles que, con todo el Radar cargado, siguen sin comprar.
    const activosAlFinal = new Set(radarScope.filter((r) => r.quantity_kg > 0).map((r) => r.location_id));
    const carteraHoyVendible = carteraHoy.filter((c) => !c.noVendible || activosAlFinal.has(c.locId)).length;

    // Devoluciones (kg negativos) cuentan como 0 en las barras: no restan
    // volumen del período (DIENN, 18-09-2026 — Cabudare salía en negativo).
    const radarByBucket = new Map<string, { locId: string; kg: number }[]>();
    for (const r of radarScope) {
      const b = bucketDe(r.date_of_sale, granularity);
      if (!radarByBucket.has(b)) radarByBucket.set(b, []);
      radarByBucket.get(b)!.push({ locId: r.location_id, kg: Math.max(0, r.quantity_kg) });
    }
    const factByBucket = new Map<string, string[]>();
    for (const r of factScope) {
      const b = bucketDe(r.fecha, granularity);
      if (!factByBucket.has(b)) factByBucket.set(b, []);
      factByBucket.get(b)!.push(r.location_id);
    }
    const pedidoByBucket = new Map<string, string[]>();
    for (const r of pedidoScope) {
      const b = bucketDe(r.fecha, granularity);
      if (!pedidoByBucket.has(b)) pedidoByBucket.set(b, []);
      pedidoByBucket.get(b)!.push(r.location_id);
    }
    // Volumen de los PDV fuera de cartera, por bucket. Solo suma al kg del
    // total; no toca segmentos, conteos ni el split Directo/Indirecto.
    const radarFueraScope = sector
      ? radarFuera.filter((r) => sectorFuera.get(r.location_id) === sector)
      : radarFuera;
    const fueraByBucket = new Map<string, number>();
    for (const r of radarFueraScope) {
      const b = bucketDe(r.date_of_sale, granularity);
      fueraByBucket.set(b, (fueraByBucket.get(b) ?? 0) + Math.max(0, r.quantity_kg));
    }

    const buckets = Array.from(
      new Set([
        ...radarByBucket.keys(),
        ...factByBucket.keys(),
        ...pedidoByBucket.keys(),
        ...fueraByBucket.keys(),
      ])
    ).sort();
    // Cartera del scope (denominador del modo "acumulado": clientes activos
    // acumulados ÷ cartera, IGUAL que la tarjeta de activación de cliente).
    // Ya no es un número fijo: se evalúa al cierre de cada bucket, porque la
    // cartera creció el 14-08 y el 24-08-2026. Así la línea acumulada sigue
    // aterrizando en el % de la tarjeta, pero sin reescribir hacia atrás los
    // puntos de las semanas en que la cartera era más chica.
    const clientesScopeDir = clientesScope.filter((c) => c.segKey.endsWith("|Directo"));
    const clientesScopeInd = clientesScope.filter((c) => c.segKey.endsWith("|Indirecto"));
    // Aterrizada por modelo: la cartera de hoy de cada modelo como denominador
    // fijo, completa o "a escala" (sin los inactivos de segmentos no vendibles).
    const carteraHoyDir = carteraHoy.filter((c) => c.segKey.endsWith("|Directo"));
    const carteraHoyInd = carteraHoy.filter((c) => c.segKey.endsWith("|Indirecto"));
    const vendibleHoy = (clis: Cli[]) => clis.filter((c) => !c.noVendible || activosAlFinal.has(c.locId)).length;
    const carteraHoyDirVendible = vendibleHoy(carteraHoyDir);
    const carteraHoyIndVendible = vendibleHoy(carteraHoyInd);
    // Modelo por cliente del scope, para separar el volumen Radar del período.
    const esDirectoLoc = new Map(clientesScope.map((c) => [c.locId, c.segKey.endsWith("|Directo")]));
    const radarCum = new Set<string>();
    const factCum = new Set<string>();
    const pedidoCum = new Set<string>();
    return buckets.map((b) => {
      // Volumen Radar del período (kg del bucket, NO acumulado). El set radarCum
      // sí se acumula porque alimenta la efectividad/activación acumulada.
      let kgBucket = 0;
      let kgBucketDir = 0;
      let kgBucketInd = 0;
      for (const r of radarByBucket.get(b) ?? []) {
        kgBucket += r.kg;
        if (esDirectoLoc.get(r.locId)) kgBucketDir += r.kg;
        else if (esDirectoLoc.has(r.locId)) kgBucketInd += r.kg;
        if (r.kg > 0) radarCum.add(r.locId);
      }
      // Fuera de cartera: suma al total y a nada más. No tiene modelo, así
      // que la suma de Directo + Indirecto puede quedar por debajo del total.
      const kgBucketFuera = fueraByBucket.get(b) ?? 0;
      kgBucket += kgBucketFuera;
      for (const locId of factByBucket.get(b) ?? []) factCum.add(locId);
      for (const locId of pedidoByBucket.get(b) ?? []) pedidoCum.add(locId);
      // día → solo ese día de la semana; semana/mes → cualquier día programado.
      const covered = granularity === "day" ? new Set([isoWeekday(b)]) : TODOS_LOS_DIAS;
      const cierre = bucketEndDate(b);
      const prog = programadosEn(clientesScope, covered, cierre);
      const activos = prog.filter((c) => radarCum.has(c.locId)).length;
      const facturados = prog.filter((c) => factCum.has(c.locId)).length;
      const pedidos = prog.filter((c) => pedidoCum.has(c.locId)).length;
      // Activación por Radar separada por modelo (segKey = `${sector}|${modelo}`).
      const progDir = prog.filter((c) => c.segKey.endsWith("|Directo"));
      const progInd = prog.filter((c) => c.segKey.endsWith("|Indirecto"));
      const activosDir = progDir.filter((c) => radarCum.has(c.locId)).length;
      const activosInd = progInd.filter((c) => radarCum.has(c.locId)).length;
      // Modo "acumulado": clientes activos acumulados ÷ cartera del scope
      // (todos los clientes, no solo los programados). Numerador y denominador
      // se recortan a los clientes ya incorporados al cierre del bucket.
      const scopeVigente = vigentesAl(clientesScope, cierre);
      const carteraTotal = scopeVigente.length;
      // Cartera VENDIBLE de esta fecha: la de esta fecha menos los PDV de
      // segmentos no vendibles que a esta fecha todavía no habían comprado.
      // Se evalúa por bucket, no con un factor global, porque la cartera crece
      // por tandas y los segmentos no vendibles no entraron todos a la vez.
      //
      // Los descartados son siempre inactivos A ESA FECHA, así que el
      // denominador nunca baja del numerador y el % no puede pasar de 100.
      const descartadosVigentes = scopeVigente.filter(
        (c) => c.noVendible && !radarCum.has(c.locId)
      ).length;
      const carteraVendible = carteraTotal - descartadosVigentes;
      const carteraDir = vigentesAl(clientesScopeDir, cierre).length;
      const carteraInd = vigentesAl(clientesScopeInd, cierre).length;
      const activosAcum = scopeVigente.filter((c) => radarCum.has(c.locId)).length;
      const facturadosAcum = scopeVigente.filter((c) => factCum.has(c.locId)).length;
      const pedidosAcum = scopeVigente.filter((c) => pedidoCum.has(c.locId)).length;
      const activosDirAcum = vigentesAl(clientesScopeDir, cierre).filter((c) => radarCum.has(c.locId)).length;
      const activosIndAcum = vigentesAl(clientesScopeInd, cierre).filter((c) => radarCum.has(c.locId)).length;
      return {
        dia: b,
        label: bucketLabelFor(b, granularity),
        radarKgDia: Math.round(kgBucket * 10) / 10,
        radarKgDiaDirecto: Math.round(kgBucketDir * 10) / 10,
        radarKgDiaIndirecto: Math.round(kgBucketInd * 10) / 10,
        programados: prog.length,
        activos,
        facturados,
        pedidos,
        efectividadActivos: pct(activos, prog.length),
        efectividadFacturados: pct(facturados, prog.length),
        efectividadPedidos: pct(pedidos, prog.length),
        efectividadDirecto: pct(activosDir, progDir.length),
        efectividadIndirecto: pct(activosInd, progInd.length),
        // Modo acumulado (activos acumulados ÷ cartera total del scope).
        efectividadActivosAcum: pct(activosAcum, carteraTotal),
        efectividadFacturadosAcum: pct(facturadosAcum, carteraTotal),
        efectividadPedidosAcum: pct(pedidosAcum, carteraTotal),
        efectividadDirectoAcum: pct(activosDirAcum, carteraDir),
        efectividadIndirectoAcum: pct(activosIndAcum, carteraInd),
        // Misma activación acumulada, pero contra la cartera VENDIBLE de esta
        // fecha. Mismo numerador: solo se achica el denominador.
        efectividadActivosAcumVendible: pct(activosAcum, carteraVendible),
        carteraVendible,
        descartadosVigentes,
        // Aterrizada: mismo numerador, contra la cartera de hoy completa en todos los buckets.
        efectividadActivosAcumAterrizada: pct(activosAcum, carteraHoy.length),
        efectividadActivosAcumAterrizadaVendible: pct(activosAcum, carteraHoyVendible),
        // Aterrizada por modelo: mismos activos acumulados del modelo, contra su cartera de hoy.
        efectividadDirectoAcumAterrizada: pct(activosDirAcum, carteraHoyDir.length),
        efectividadIndirectoAcumAterrizada: pct(activosIndAcum, carteraHoyInd.length),
        efectividadDirectoAcumAterrizadaVendible: pct(activosDirAcum, carteraHoyDirVendible),
        efectividadIndirectoAcumAterrizadaVendible: pct(activosIndAcum, carteraHoyIndVendible),
      };
    });
  }

  const totalPorSector = SECTOR_KEYS.reduce(
    (acc, s) => ({
      ...acc,
      [s]: {
        day: buildTotalAcumulado("day", s),
        week: buildTotalAcumulado("week", s),
        month: buildTotalAcumulado("month", s),
      },
    }),
    {} as Record<Sector, Record<TimeGranularity, CarteraTotalDiaPunto[]>>
  );

  return {
    segmentos: { day: buildSegmentos("day"), week: buildSegmentos("week"), month: buildSegmentos("month") },
    totalPorDia: {
      day: buildTotalAcumulado("day"),
      week: buildTotalAcumulado("week"),
      month: buildTotalAcumulado("month"),
    },
    totalPorSector,
  };
}

export { PILOT_SECTORS, SECTOR_LABELS };
export type { LocationType };
