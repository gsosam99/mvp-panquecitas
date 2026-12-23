import { PRODUCT_IDS } from "@/data/catalog";
import { contarDiasHabiles, DIAS_HABILES_3M, siguienteDiaHabil } from "@/lib/business-days";
import { META_RATIO_PCT, proxyEstandar } from "@/lib/proxy-calc";
import { getCategoriasMapeadas, getProxyCartera } from "@/lib/proxy-queries";
import { fechaCorte, inicioConteo } from "@/lib/rango";
import { getSellInFilas, getUltimoDiaRadar } from "@/lib/sell-in";
import { getUniverseLocations, sectorGroup, vigentesAl, SECTOR_LABELS, type Sector } from "@/lib/universe";
import { estabaIncorporado } from "@/lib/cohortes";

// Comparativas de Panquecitas contra Margarina, Mayonesa y Harina PAN por
// ciudad y por segmento, y el Potencial 3M. Hasta diciembre de 2026 salían de
// los reportes de Radar 3 Meses y de las cargas de Margarina y Mayonesa; ahora
// todas salen del proxy (proxy_ventas_mes), el mismo que usa el gráfico de
// ratio.
//
// El proxy es un ritmo (kg por día hábil), así que "3 meses" es ese ritmo por
// DIAS_HABILES_3M. El proxy de un grupo se calcula sobre la suma de sus
// clientes, no sumando proxies: por el recorte del mes más alto y el más bajo,
// la suma de las ciudades puede no dar exactamente el total.

type Corte = "TOTAL" | Sector;

export interface PortafolioProducto {
  nombre: string;
  volumenKg: number;
}

export interface PortafolioPorCiudadRow {
  sector: Sector;
  label: string;
  productos: PortafolioProducto[];
}

export type Ventas3MesesRow = PortafolioPorCiudadRow;

/** kg por día hábil de cada categoría en un segmento. */
export interface VentaPorSegmentoRow {
  segmento: string;
  sector: Corte;
  clientes: number;
  margarinaKgDia: number;
  mayonesaKgDia: number;
  harinaPanKgDia: number;
  panquecitasKgDia: number;
}

export interface PotencialPoblacion {
  clientes: number;
  /** Meta de Panquecitas (4 % de la Harina PAN del proxy) en 3 meses. */
  kg3Meses: number;
}

export interface Potencial3M {
  conPanquecitas: PotencialPoblacion;
  sinPanquecitas: PotencialPoblacion;
  total: PotencialPoblacion;
  /** Panquecitas de la cartera dentro del rango elegido. */
  vendidoKg: number;
}

export interface ComparativasProxy {
  /** Panquecitas del rango y cada categoría a su ritmo de proxy, en los mismos días hábiles. */
  portafolioPorCiudad: PortafolioPorCiudadRow[];
  ventas3MesesPorCiudad: Ventas3MesesRow[];
  ventaPorSegmento: VentaPorSegmentoRow[];
  /** null = sin Harina PAN en el proxy. */
  potencial3M: Record<Corte, Potencial3M | null>;
  /** false = falta poner los códigos de categoría o subir el CSV. */
  hayProxy: boolean;
}

const SECTORES: readonly Sector[] = ["cumana", "barquisimeto"];
const CORTES: readonly Corte[] = ["TOTAL", ...SECTORES];

interface Cliente {
  id: string;
  sector: Sector;
  segmento: string;
  panquecitasKg: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export async function getComparativasProxy(): Promise<ComparativasProxy> {
  const [universo, categorias, proxy, panquecitas, ultimoDia] = await Promise.all([
    getUniverseLocations(),
    getCategoriasMapeadas(),
    getProxyCartera(),
    getSellInFilas(PRODUCT_IDS.PANQUECITAS),
    getUltimoDiaRadar(),
  ]);
  const desde = inicioConteo();
  // Lo vendido en fin de semana se lee en el lunes siguiente (siguienteDiaHabil).
  const diasRango = ultimoDia && ultimoDia >= desde ? contarDiasHabiles(desde, siguienteDiaHabil(ultimoDia)) : 0;

  const vigentes = vigentesAl(universo, fechaCorte());
  const alta = new Map(vigentes.map((l) => [l.id, l.fecha_incorporacion ?? null]));
  const panqPorCliente = new Map<string, number>();
  for (const f of panquecitas) {
    const dia = f.date_of_sale.slice(0, 10);
    if (dia < desde || !alta.has(f.location_id) || !estabaIncorporado(alta.get(f.location_id), dia)) continue;
    panqPorCliente.set(f.location_id, (panqPorCliente.get(f.location_id) ?? 0) + f.quantity_kg);
  }

  const clientes: Cliente[] = [];
  for (const l of vigentes) {
    const sector = sectorGroup(l.oficina_venta);
    if (!sector) continue;
    clientes.push({
      id: l.id,
      sector,
      segmento: l.segmento_cliente?.trim() || "Sin segmento",
      panquecitasKg: panqPorCliente.get(l.id) ?? 0,
    });
  }

  const codigoDe = (productId: string) => categorias.find((c) => c.productId === productId)?.codigo ?? null;
  const codigos = {
    margarina: codigoDe(PRODUCT_IDS.MARGARINA),
    mayonesa: codigoDe(PRODUCT_IDS.MAYONESA),
    harinaPan: codigoDe(PRODUCT_IDS.HARINA_PAN),
  };

  /** Proxy (kg por día hábil) de una categoría para un grupo de clientes. */
  const kgDia = (grupo: readonly Cliente[], codigo: string | null): number => {
    if (!codigo) return 0;
    const porMes = new Map<string, number>();
    for (const c of grupo) {
      for (const [mes, kg] of proxy.porCliente.get(c.id)?.get(codigo) ?? []) {
        porMes.set(mes, (porMes.get(mes) ?? 0) + kg);
      }
    }
    return porMes.size > 0 ? proxyEstandar(porMes).kgDia : 0;
  };
  const panqKg = (grupo: readonly Cliente[]) => grupo.reduce((s, c) => s + c.panquecitasKg, 0);
  const delCorte = (corte: Corte) => (corte === "TOTAL" ? clientes : clientes.filter((c) => c.sector === corte));

  const porCiudad = SECTORES.map((sector) => {
    const grupo = delCorte(sector);
    return {
      sector,
      label: SECTOR_LABELS[sector],
      panquecitasKg: panqKg(grupo),
      ritmos: [
        { nombre: "Margarina", kgDia: kgDia(grupo, codigos.margarina) },
        { nombre: "Mayonesa", kgDia: kgDia(grupo, codigos.mayonesa) },
        { nombre: "Harina PAN", kgDia: kgDia(grupo, codigos.harinaPan) },
      ],
    };
  });

  const ventaPorSegmento: VentaPorSegmentoRow[] = [];
  for (const corte of CORTES) {
    const porSegmento = new Map<string, Cliente[]>();
    for (const c of delCorte(corte)) {
      if (!porSegmento.has(c.segmento)) porSegmento.set(c.segmento, []);
      porSegmento.get(c.segmento)!.push(c);
    }
    for (const [segmento, grupo] of porSegmento) {
      ventaPorSegmento.push({
        segmento,
        sector: corte,
        clientes: grupo.length,
        margarinaKgDia: kgDia(grupo, codigos.margarina),
        mayonesaKgDia: kgDia(grupo, codigos.mayonesa),
        harinaPanKgDia: kgDia(grupo, codigos.harinaPan),
        panquecitasKgDia: diasRango > 0 ? panqKg(grupo) / diasRango : 0,
      });
    }
  }

  const potencial = (corte: Corte): Potencial3M | null => {
    const grupo = delCorte(corte);
    const con = grupo.filter((c) => c.panquecitasKg > 0);
    const meta = (ritmo: number) => (ritmo * DIAS_HABILES_3M * META_RATIO_PCT) / 100;
    const totalKg = meta(kgDia(grupo, codigos.harinaPan));
    if (totalKg <= 0) return null;
    const conKg = Math.min(totalKg, meta(kgDia(con, codigos.harinaPan)));
    return {
      conPanquecitas: { clientes: con.length, kg3Meses: conKg },
      sinPanquecitas: { clientes: grupo.length - con.length, kg3Meses: totalKg - conKg },
      total: { clientes: grupo.length, kg3Meses: totalKg },
      vendidoKg: panqKg(grupo),
    };
  };

  return {
    portafolioPorCiudad: porCiudad.map((c) => ({
      sector: c.sector,
      label: c.label,
      productos: [
        { nombre: "Panquecitas", volumenKg: r1(c.panquecitasKg) },
        ...c.ritmos.map((r) => ({ nombre: r.nombre, volumenKg: r1(r.kgDia * diasRango) })),
      ],
    })),
    ventas3MesesPorCiudad: porCiudad.map((c) => ({
      sector: c.sector,
      label: c.label,
      productos: c.ritmos.map((r) => ({ nombre: r.nombre, volumenKg: r1(r.kgDia * DIAS_HABILES_3M) })),
    })),
    ventaPorSegmento,
    potencial3M: {
      TOTAL: potencial("TOTAL"),
      cumana: potencial("cumana"),
      barquisimeto: potencial("barquisimeto"),
    },
    hayProxy: porCiudad.some((c) => c.ritmos.some((r) => r.kgDia > 0)),
  };
}
