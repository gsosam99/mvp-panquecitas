// Cálculo del proxy de categorías y del ratio diario de Panquecitas contra él
// (DIENN, 17-12-2026). Es puro, sin servidor, para que el dashboard recalcule al
// cambiar los filtros sin volver a pedir datos.
//
// Proxy estándar, sobre el TOTAL del universo filtrado:
//   1. Cada mes de la ventana (dic-25 a dic-26) se pasa a kg por día hábil
//      (kg del mes ÷ días hábiles L–V del mes, sin feriados).
//   2. Roll-over: cada mes vale el promedio de él mismo y los 2 anteriores
//      (dic = oct + nov + dic). Los dos primeros meses de la ventana no tienen
//      valor propio porque les faltan meses anteriores: con 13 meses salen 11
//      valores (feb-26 a dic-26).
//   3. Se descartan el valor más alto y el más bajo, y se promedia el resto.
//      El resultado es una línea diaria fija.
// Proxy manual: kg de los meses elegidos ÷ días hábiles de esos meses, sin
// roll-over ni recorte.
// Harina PAN simultánea: en vez del año de referencia, la Harina PAN que la
// Carga Radar trae para los mismos clientes y las mismas fechas.

import { contarDiasHabiles } from "@/lib/business-days";

/** Ventana del año de referencia del proxy, en meses "YYYY-MM-01" (ambos incluidos). */
export const PROXY_VENTANA = { desde: "2025-12-01", hasta: "2026-12-01" } as const;

/** Meta de Panquecitas: 4 % del proxy de la categoría. */
export const META_RATIO_PCT = 4;

/** Último día del mes de "YYYY-MM-01". */
export function finDeMes(mes: string): string {
  const [y, m] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${mes.slice(0, 8)}${String(ultimo).padStart(2, "0")}`;
}

/** Días hábiles (L–V) del mes de "YYYY-MM-01". */
export function diasHabilesMes(mes: string): number {
  return contarDiasHabiles(mes, finDeMes(mes));
}

/** Meses "YYYY-MM-01" de `desde` a `hasta`, ambos incluidos. */
export function mesesEntre(desde: string, hasta: string): string[] {
  const out: string[] = [];
  let [y, m] = desde.split("-").map(Number);
  const [yh, mh] = hasta.split("-").map(Number);
  while (y < yh || (y === yh && m <= mh)) {
    out.push(`${y}-${String(m).padStart(2, "0")}-01`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

export interface MesProxy {
  mes: string;
  kg: number;
  diasHabiles: number;
  /** kg ÷ días hábiles del mes. */
  kgDia: number;
  /** Promedio del kgDia del mes y los 2 anteriores. null en los 2 primeros meses de la ventana. */
  rollOver: number | null;
  /** Si el roll-over de este mes se descartó por ser el más alto o el más bajo. */
  descartado: "max" | "min" | null;
}

export interface ProxyResultado {
  /** kg por día hábil contra los que se compara Panquecitas. */
  kgDia: number;
  meses: MesProxy[];
  modo: "estandar" | "manual";
}

/**
 * Proxy estándar. `kgPorMes` trae los kg de cada mes; los meses de la ventana
 * sin venta cuentan como 0.
 */
export function proxyEstandar(
  kgPorMes: ReadonlyMap<string, number>,
  ventana: { desde: string; hasta: string } = PROXY_VENTANA
): ProxyResultado {
  const meses: MesProxy[] = mesesEntre(ventana.desde, ventana.hasta).map((mes) => {
    const kg = kgPorMes.get(mes) ?? 0;
    const diasHabiles = diasHabilesMes(mes);
    return { mes, kg, diasHabiles, kgDia: kg / diasHabiles, rollOver: null, descartado: null };
  });

  for (let i = 2; i < meses.length; i++) {
    meses[i].rollOver = (meses[i].kgDia + meses[i - 1].kgDia + meses[i - 2].kgDia) / 3;
  }

  const conValor = meses.filter((m) => m.rollOver !== null);
  if (conValor.length >= 3) {
    // Un solo máximo y un solo mínimo, aunque haya empates.
    const max = conValor.reduce((a, b) => ((b.rollOver ?? 0) > (a.rollOver ?? 0) ? b : a));
    const min = conValor.reduce((a, b) => ((b.rollOver ?? 0) < (a.rollOver ?? 0) ? b : a));
    max.descartado = "max";
    if (min !== max) min.descartado = "min";
  }

  const usados = conValor.filter((m) => m.descartado === null);
  const kgDia = usados.length > 0 ? usados.reduce((s, m) => s + (m.rollOver ?? 0), 0) / usados.length : 0;
  return { kgDia, meses, modo: "estandar" };
}

/** Proxy manual: kg de los meses elegidos ÷ días hábiles de esos meses. */
export function proxyManual(kgPorMes: ReadonlyMap<string, number>, mesesElegidos: readonly string[]): ProxyResultado {
  const meses: MesProxy[] = [...mesesElegidos].sort().map((mes) => {
    const kg = kgPorMes.get(mes) ?? 0;
    const diasHabiles = diasHabilesMes(mes);
    return { mes, kg, diasHabiles, kgDia: kg / diasHabiles, rollOver: null, descartado: null };
  });
  const kg = meses.reduce((s, m) => s + m.kg, 0);
  const dias = meses.reduce((s, m) => s + m.diasHabiles, 0);
  return { kgDia: dias > 0 ? kg / dias : 0, meses, modo: "manual" };
}

// ── Ratio diario contra el proxy ────────────────────────────────────

/**
 * Un grupo de clientes con la misma ciudad, segmento, recompra y fechas de
 * alta/baja. El servidor agrega por grupo para no mandar cliente por cliente.
 */
export interface GrupoProxy {
  sector: string;
  foco: boolean;
  recompraPanquecitas: boolean;
  /** Fecha de alta en la cartera ("YYYY-MM-DD"); null = desde siempre. */
  alta: string | null;
  /** Fecha de baja; null = sigue en cartera. */
  baja: string | null;
  clientes: number;
  /** categoria_sap → mes → kg del proxy. */
  proxyKg: Record<string, Record<string, number>>;
  /** Día → kg de Panquecitas de la Carga Radar, dentro del rango elegido. */
  panquecitasKg: Record<string, number>;
  /** Día → kg de Harina PAN de la Carga Radar, dentro del rango elegido. */
  hpmKg: Record<string, number>;
}

export interface FiltroRatio {
  /** null = todas las ciudades. */
  sector: string | null;
  soloFoco: boolean;
  soloRecompraPanquecitas: boolean;
  categoria: string;
  /** null = proxy estándar; si no, los meses elegidos para el proxy manual. */
  mesesManual: readonly string[] | null;
  /** true = el proxy es la Harina PAN de la Carga Radar de las mismas fechas. */
  hpmSimultaneo?: boolean;
}

export interface PuntoRatio {
  dia: string;
  esHabil: boolean;
  panquecitasKg: number;
  /**
   * Proxy del día. El de referencia es 0 en fines de semana porque solo corre en
   * días hábiles; la Harina PAN simultánea es la venta real de ese día.
   */
  proxyKg: number;
  clientes: number;
  /** Panquecitas del día ÷ proxy diario, en %. null en fines de semana. */
  ratioDiaPct: number | null;
  /** Σ Panquecitas ÷ Σ proxy desde el arranque, en %. */
  ratioAcumPct: number | null;
}

export interface SerieRatio {
  puntos: PuntoRatio[];
  /** Proxy vigente al último día (el de la cartera de hoy). */
  proxyHoy: ProxyResultado | null;
  /** kg de proxy por día hábil: el vigente, o el promedio del rango con Harina PAN simultánea. */
  proxyKgDia: number;
  ratioAcumPct: number | null;
  panquecitasKgTotal: number;
  proxyKgTotal: number;
}

function vigente(g: GrupoProxy, dia: string): boolean {
  if (g.baja && g.baja <= dia) return false;
  return !g.alta || g.alta <= dia;
}

function esDiaHabil(dia: string): boolean {
  const dow = new Date(`${dia}T00:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6;
}

/** Días de `desde` a `hasta`, ambos incluidos. */
function diasEntre(desde: string, hasta: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${desde}T00:00:00Z`); t <= Date.parse(`${hasta}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Serie diaria de Panquecitas contra el proxy, desde `desde` hasta `hasta`.
 *
 * Cada día cuenta solo a los grupos que eran cartera ese día, tanto en
 * Panquecitas como en el proxy: cuando entra una ciudad, el proxy sube desde
 * su fecha de alta y no antes. El proxy se recalcula solo cuando cambia el
 * conjunto de grupos vigentes.
 */
export function serieRatio(
  grupos: readonly GrupoProxy[],
  filtro: FiltroRatio,
  desde: string,
  hasta: string
): SerieRatio {
  const elegidos = grupos.filter(
    (g) =>
      (filtro.sector === null || g.sector === filtro.sector) &&
      (!filtro.soloFoco || g.foco) &&
      (!filtro.soloRecompraPanquecitas || g.recompraPanquecitas)
  );

  const cacheProxy = new Map<string, ProxyResultado>();
  const proxyDe = (vigentes: GrupoProxy[]): ProxyResultado => {
    const clave = vigentes.map((g) => elegidos.indexOf(g)).join(",");
    const previo = cacheProxy.get(clave);
    if (previo) return previo;
    const kgPorMes = new Map<string, number>();
    for (const g of vigentes) {
      for (const [mes, kg] of Object.entries(g.proxyKg[filtro.categoria] ?? {})) {
        kgPorMes.set(mes, (kgPorMes.get(mes) ?? 0) + kg);
      }
    }
    const r = filtro.mesesManual ? proxyManual(kgPorMes, filtro.mesesManual) : proxyEstandar(kgPorMes);
    cacheProxy.set(clave, r);
    return r;
  };

  const puntos: PuntoRatio[] = [];
  let sumaPanq = 0;
  let sumaProxy = 0;
  let proxyHoy: ProxyResultado | null = null;
  let diasHabiles = 0;

  if (desde <= hasta) {
    for (const dia of diasEntre(desde, hasta)) {
      const vigentes = elegidos.filter((g) => vigente(g, dia));
      const habil = esDiaHabil(dia);
      if (habil) diasHabiles += 1;
      const proxy = !filtro.hpmSimultaneo && vigentes.length > 0 ? proxyDe(vigentes) : null;
      if (proxy) proxyHoy = proxy;
      const proxyKg = filtro.hpmSimultaneo
        ? vigentes.reduce((s, g) => s + (g.hpmKg[dia] ?? 0), 0)
        : habil && proxy
          ? proxy.kgDia
          : 0;
      const panq = vigentes.reduce((s, g) => s + (g.panquecitasKg[dia] ?? 0), 0);
      sumaPanq += panq;
      sumaProxy += proxyKg;
      // Los fines de semana se muestran solo si hubo venta de Panquecitas; lo
      // vendido en ellos suma igual al acumulado.
      if (!habil && panq === 0) continue;
      puntos.push({
        dia,
        esHabil: habil,
        panquecitasKg: panq,
        proxyKg,
        clientes: vigentes.reduce((s, g) => s + g.clientes, 0),
        ratioDiaPct: proxyKg > 0 ? (panq / proxyKg) * 100 : null,
        ratioAcumPct: sumaProxy > 0 ? (sumaPanq / sumaProxy) * 100 : null,
      });
    }
  }

  return {
    puntos,
    proxyHoy,
    proxyKgDia: filtro.hpmSimultaneo
      ? diasHabiles > 0
        ? sumaProxy / diasHabiles
        : 0
      : (proxyHoy?.kgDia ?? 0),
    ratioAcumPct: sumaProxy > 0 ? (sumaPanq / sumaProxy) * 100 : null,
    panquecitasKgTotal: sumaPanq,
    proxyKgTotal: sumaProxy,
  };
}
