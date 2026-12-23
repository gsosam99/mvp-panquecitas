// Lecturas del servidor para el ratio de Panquecitas contra el proxy de
// categorías. El cálculo (roll-over, recorte, ratio diario) vive en
// src/lib/proxy-calc.ts y corre en el cliente. Acá solo se agrupan los
// clientes y se suman sus kg, para mandar pocos datos.

import { cache } from "react";
import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { fetchAllRowsChunked } from "@/lib/supabase/fetch-all";
import { getSellInFilas, getUltimoDiaRadar } from "@/lib/sell-in";
import { getVolumenLocations } from "@/lib/universe";
import { esFueraDeCartera } from "@/lib/cohortes";
import { inicioConteo } from "@/lib/rango";
import { sectorGroup } from "@/lib/sectors";
import { esSegmentoSinAlimentos } from "@/lib/segmentos";
import { PRODUCT_IDS } from "@/data/catalog";
import { PROXY_VENTANA, type GrupoProxy } from "@/lib/proxy-calc";

export interface CategoriaProxy {
  /** Código de categoría SAP del reporte (p. ej. AL04). */
  codigo: string;
  /** Nombre del producto del catálogo al que corresponde. */
  nombre: string;
  productId: string;
  /** Meses con venta cargada, "YYYY-MM-01". */
  meses: string[];
}

export interface ProxyDashboardData {
  categorias: CategoriaProxy[];
  grupos: GrupoProxy[];
  /** Desde cuándo se mide Panquecitas: el inicio del rango elegido. */
  desde: string;
  /** Último día con venta en la Carga Radar dentro del rango. null = sin datos. */
  hasta: string | null;
  /** Clientes de la cartera que no tienen ninguna venta en el proxy (para avisarlo en pantalla). */
  clientesSinProxy: number;
}

interface FilaProxyDb {
  sap_code: string;
  categoria_sap: string;
  mes: string;
  kg: number;
}

/** Productos del catálogo con código de categoría SAP. */
export const getCategoriasMapeadas = cache(async function getCategoriasMapeadas(): Promise<
  { codigo: string; nombre: string; productId: string }[]
> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase.from("products").select("id, name, categoria_sap");
  // Sin la columna (migration 028 sin correr) no hay categorías: el gráfico
  // muestra el aviso de carga pendiente en vez de romper el dashboard.
  if (error) return [];
  return ((data ?? []) as { id: string; name: string; categoria_sap: string | null }[])
    .filter((p) => (p.categoria_sap ?? "").trim() !== "")
    .map((p) => ({ codigo: p.categoria_sap!.trim().toUpperCase(), nombre: p.name, productId: p.id }));
});

export interface ProxyCartera {
  /** location_id → categoria_sap → mes → kg. */
  porCliente: Map<string, Map<string, Map<string, number>>>;
  /** categoria_sap → meses con venta cargada. */
  mesesPorCategoria: Map<string, Set<string>>;
}

/** Clientes de la cartera (sin los "Fuera de cartera", que solo suman volumen). */
const getCartera = cache(async function getCartera() {
  return (await getVolumenLocations()).filter((l) => !esFueraDeCartera(l.cohorte));
});

/**
 * Ventas mensuales del año de referencia de los clientes de la cartera. Una
 * sola lectura por request: la usan el gráfico de ratio y las comparativas por
 * ciudad y por segmento.
 */
export const getProxyCartera = cache(async function getProxyCartera(): Promise<ProxyCartera> {
  const codigos = (await getCategoriasMapeadas()).map((c) => c.codigo);
  const out: ProxyCartera = { porCliente: new Map(), mesesPorCategoria: new Map() };
  if (codigos.length === 0) return out;

  const porSap = new Map((await getCartera()).map((l) => [(l.sap_code ?? "").trim(), l.id]));
  const supabase = createSupabaseServiceClient();
  // El CSV puede traer el país entero: se leen solo los clientes de la cartera,
  // en lotes de códigos (un .in() con miles de códigos no cabe en la URL).
  const filas = await fetchAllRowsChunked<FilaProxyDb>(
    (lote) =>
      supabase
        .from("proxy_ventas_mes")
        .select("id, sap_code, categoria_sap, mes, kg")
        .in("sap_code", lote)
        .in("categoria_sap", codigos)
        .gte("mes", PROXY_VENTANA.desde)
        .lte("mes", PROXY_VENTANA.hasta),
    [...porSap.keys()].filter(Boolean)
  );

  for (const f of filas) {
    const id = porSap.get(f.sap_code.trim());
    const mes = f.mes.slice(0, 10);
    if (!out.mesesPorCategoria.has(f.categoria_sap)) out.mesesPorCategoria.set(f.categoria_sap, new Set());
    out.mesesPorCategoria.get(f.categoria_sap)!.add(mes);
    if (!id) continue;
    if (!out.porCliente.has(id)) out.porCliente.set(id, new Map());
    const porCat = out.porCliente.get(id)!;
    if (!porCat.has(f.categoria_sap)) porCat.set(f.categoria_sap, new Map());
    const porMes = porCat.get(f.categoria_sap)!;
    porMes.set(mes, (porMes.get(mes) ?? 0) + Number(f.kg));
  }
  return out;
});

/** kg por cliente y día, solo de los clientes indicados. */
function porClienteYDia(
  filas: readonly { location_id: string; date_of_sale: string; quantity_kg: number }[],
  ids: ReadonlySet<string>,
  desde: string
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const f of filas) {
    const dia = f.date_of_sale.slice(0, 10);
    if (dia < desde || !ids.has(f.location_id)) continue;
    if (!out.has(f.location_id)) out.set(f.location_id, new Map());
    const m = out.get(f.location_id)!;
    m.set(dia, (m.get(dia) ?? 0) + f.quantity_kg);
  }
  return out;
}

export async function getProxyDashboard(): Promise<ProxyDashboardData> {
  const desde = inicioConteo();
  const [categoriasMapeadas, cartera, proxy, panqFilas, hpmFilas, hasta] = await Promise.all([
    getCategoriasMapeadas(),
    getCartera(),
    getProxyCartera(),
    getSellInFilas(PRODUCT_IDS.PANQUECITAS),
    getSellInFilas(PRODUCT_IDS.HARINA_PAN),
    getUltimoDiaRadar(),
  ]);

  const ids = new Set(cartera.map((l) => l.id));
  const panqPorCliente = porClienteYDia(panqFilas, ids, desde);
  const hpmPorCliente = porClienteYDia(hpmFilas, ids, desde);

  const grupos = new Map<string, GrupoProxy>();
  let clientesSinProxy = 0;
  for (const l of cartera) {
    const sector = sectorGroup(l.oficina_venta);
    if (!sector) continue;
    const foco = !esSegmentoSinAlimentos(l.segmento_cliente);
    const panq = panqPorCliente.get(l.id);
    // Recompra: 2 o más días distintos con compra dentro del rango elegido.
    const recompra = (panq?.size ?? 0) >= 2;
    const alta = l.fecha_incorporacion ? l.fecha_incorporacion.slice(0, 10) : null;
    const baja = l.fecha_baja ? l.fecha_baja.slice(0, 10) : null;
    const clave = `${sector}|${foco}|${recompra}|${alta}|${baja}`;

    let g = grupos.get(clave);
    if (!g) {
      g = {
        sector,
        foco,
        recompraPanquecitas: recompra,
        alta,
        baja,
        clientes: 0,
        proxyKg: {},
        panquecitasKg: {},
        hpmKg: {},
      };
      grupos.set(clave, g);
    }
    g.clientes += 1;

    const delCliente = proxy.porCliente.get(l.id);
    if (!delCliente) clientesSinProxy += 1;
    for (const [cat, porMes] of delCliente ?? []) {
      const destino = (g.proxyKg[cat] ??= {});
      for (const [mes, kg] of porMes) destino[mes] = (destino[mes] ?? 0) + kg;
    }
    for (const [dia, kg] of panq ?? []) g.panquecitasKg[dia] = (g.panquecitasKg[dia] ?? 0) + kg;
    for (const [dia, kg] of hpmPorCliente.get(l.id) ?? []) g.hpmKg[dia] = (g.hpmKg[dia] ?? 0) + kg;
  }

  return {
    categorias: categoriasMapeadas.map((c) => ({
      codigo: c.codigo,
      nombre: c.nombre,
      productId: c.productId,
      meses: [...(proxy.mesesPorCategoria.get(c.codigo) ?? [])].sort(),
    })),
    grupos: [...grupos.values()],
    desde,
    hasta,
    clientesSinProxy,
  };
}
