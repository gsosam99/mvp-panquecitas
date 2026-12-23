"use client";

import { useMemo, useState } from "react";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { ExportExcelButton, ExportExcelMultiButton } from "@/components/dashboard/ExportExcelButton";
import type { ExcelColumn, ExcelChartConfig, ExcelSheetSpec } from "@/lib/export-excel";
import { ReportPrintButton } from "@/components/dashboard/ReportPrintButton";
import { ReportPrintHeader } from "@/components/dashboard/ReportPrintHeader";
import { CarteraTotalDiaChart, type CarteraTotalDiaChartPoint } from "@/components/dashboard/CarteraTotalDiaChart";
import {
  PanVsHarinaPanChart,
  type PanVsHarinaPanChartPoint,
} from "@/components/dashboard/PanVsHarinaPanChart";
import { PrecioCorrectoChart } from "@/components/dashboard/PrecioCorrectoChart";
import { RankingSegmentoChart } from "@/components/dashboard/RankingSegmentoChart";
import { Ventas3MesesPorCiudadChart } from "@/components/dashboard/Ventas3MesesPorCiudadChart";
import {
  VentaDiariaPorSegmentoChart,
  type VentaSegmentoPunto,
} from "@/components/dashboard/VentaDiariaPorSegmentoChart";
import { FiltroFechas } from "@/components/dashboard/FiltroFechas";
import { serieRatio } from "@/lib/proxy-calc";
import { PortafolioPorCiudadChart } from "@/components/dashboard/PortafolioPorCiudadChart";
import { PRODUCT_IDS } from "@/data/catalog";
import { Boton, RatioProxyChart, type RatioElegido } from "@/components/dashboard/RatioProxyChart";
import type { Rango } from "@/lib/rango";
import type { ProxyDashboardData } from "@/lib/proxy-queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  DetalleSegmentoRow,
  MixProductoTonPoint,
  PanComparisonGranularity,
  PanComparisonPoblacion,
  PanVsHarinaPanPoint,
  PenetracionRadarVsHpm,
  CarteraSegmentoResult,
  CarteraTotalDiaPunto,
  PrecioCorrectoRow,
  RankingSegmentoRow,
  MaterialPopPreciadorResult,
  RunningVentasResult,
  RecompraFocoResult,
  RecompraFranquiciadosResult,
  StockOutClientePoint,
  StockOutResult,
  TimeGranularity,
  VolumenRadarAcumulado,
  ConversionDegustaciones,
  DegustacionDetalle,
} from "@/lib/dienn-queries";
import type { Sector } from "@/lib/sectors";
import type { ComparativasProxy } from "@/lib/comparativas-proxy";

export interface SectorBundle {
  /** Volumen FACTURADO total (Cantidad Facturada cruda, sin filtrar por presentación). */
  totalFacturadoToneladas: number;
  /** Toneladas reales despachadas/confirmadas según "Carga Radar", por producto. No se mezcla con las dos anteriores. */
  volumenRadarAcumulado: VolumenRadarAcumulado;
  /** Toneladas facturadas SAP por presentación (400g / 800g), desde Pedidos y Facturado. */
  mixProducto: MixProductoTonPoint[];
  /** Panquecitas vs Harina PAN, AMBOS desde Carga Radar (misma fuente para que sean comparables). */
  panVsHarinaPan: Record<PanComparisonPoblacion, Record<PanComparisonGranularity, PanVsHarinaPanPoint[]>>;
  runningVentas: RunningVentasResult;
  /** Recompra de las franquiciadas (≥2 fechas de facturación), desde Pedidos y Facturado. */
  recompraFranquiciados: RecompraFranquiciadosResult;
  /** Clientes de segmentos foco con 2 o más días de compra ÷ los que compraron al menos una vez. */
  recompraFoco: RecompraFocoResult;
  /** Comparativa de penetración Radar Panquecitas vs. HPM sobre la lista objetivo. */
  penetracionRadarVsHpm: PenetracionRadarVsHpm;
  /** Clientes con venta y pocas unidades en tienda (≤3 directo / ≤2 indirecto), con su ubicación. */
  stockOut: StockOutResult;
  /** Ratio de preciador sobre clientes visitados con ventas en SAP (Radar > 0). */
  materialPopPreciador: MaterialPopPreciadorResult;
  detalleSegmentos: DetalleSegmentoRow[];
  /** Ranking de volumen de Panquecitas por "Segmento de Clientes 2" de la cartera. */
  rankingSegmentos: RankingSegmentoRow[];
  /** Conversión de degustaciones (tickets recibidos ÷ entregados) de la ciudad/sector. */
  conversionDegustaciones: ConversionDegustaciones;
}

interface DegustacionesResumenFila {
  modelo: string;
  degustaciones: number;
  entregados: number;
  recibidos: number;
}

/**
 * Excel de la tarjeta de degustaciones: una hoja con la conversión por modelo
 * (Directo / Indirecto, Mixto cuenta como Directo) y otra con el detalle.
 */
function degustacionesSheets(detalle: DegustacionDetalle[]): ExcelSheetSpec<unknown>[] {
  const resumen = (["Directo", "Indirecto", "Sin dato"] as const)
    .map((modelo): DegustacionesResumenFila => {
      const filas = detalle.filter((d) => d.modelo === modelo);
      return {
        modelo,
        degustaciones: filas.length,
        entregados: filas.reduce((s, d) => s + d.entregados, 0),
        recibidos: filas.reduce((s, d) => s + d.recibidos, 0),
      };
    })
    .filter((r) => r.modelo !== "Sin dato" || r.degustaciones > 0);
  resumen.push({
    modelo: "Total",
    degustaciones: detalle.length,
    entregados: detalle.reduce((s, d) => s + d.entregados, 0),
    recibidos: detalle.reduce((s, d) => s + d.recibidos, 0),
  });
  const conversion = (recibidos: number, entregados: number) =>
    entregados > 0 ? Math.round((recibidos / entregados) * 1000) / 10 : 0;

  const resumenSheet: ExcelSheetSpec<DegustacionesResumenFila> = {
    sheetName: "Por modelo",
    rows: resumen,
    columns: [
      { header: "Modelo", value: (r) => r.modelo, width: 14 },
      { header: "Degustaciones", value: (r) => r.degustaciones, width: 16 },
      { header: "Tickets entregados", value: (r) => r.entregados, width: 18 },
      { header: "Tickets recibidos", value: (r) => r.recibidos, width: 18 },
      { header: "Conversión (%)", value: (r) => conversion(r.recibidos, r.entregados), width: 16 },
    ],
  };
  const detalleSheet: ExcelSheetSpec<DegustacionDetalle> = {
    sheetName: "Detalle",
    rows: detalle,
    columns: [
      { header: "Fecha", value: (r) => r.fecha, width: 12 },
      { header: "Promotora", value: (r) => r.promotora, width: 26 },
      { header: "Cédula", value: (r) => r.cedula, width: 14 },
      { header: "Código SAP", value: (r) => r.sapCode ?? "", width: 14 },
      { header: "Cliente", value: (r) => r.cliente, width: 34 },
      { header: "Ciudad", value: (r) => r.ciudad, width: 20 },
      { header: "Modelo", value: (r) => r.modelo, width: 12 },
      { header: "Esquema de atención (SAP)", value: (r) => r.esquemaAtencion, width: 24 },
      { header: "Tickets entregados", value: (r) => r.entregados, width: 18 },
      { header: "Tickets recibidos", value: (r) => r.recibidos, width: 18 },
      { header: "Tickets intactos", value: (r) => r.intactos, width: 16 },
      { header: "Conversión (%)", value: (r) => conversion(r.recibidos, r.entregados), width: 16 },
    ],
  };
  return [resumenSheet, detalleSheet] as unknown as ExcelSheetSpec<unknown>[];
}

const PAN_POBLACION_OPTIONS: { key: PanComparisonPoblacion; label: string }[] = [
  { key: "clientes", label: "PAN Clientes" },
  { key: "universo", label: "PAN Universo" },
];

const PAN_GRANULARITY_OPTIONS: { key: PanComparisonGranularity; label: string }[] = [
  { key: "day", label: "Día" },
  { key: "week", label: "Semana" },
  { key: "month", label: "Mes" },
  { key: "quarter", label: "3 Meses" },
];

type FilterKey = "TOTAL" | Sector;

const GRANULARITY_OPTIONS: { key: TimeGranularity; label: string }[] = [
  { key: "day", label: "Día" },
  { key: "week", label: "Semana" },
  { key: "month", label: "Mes" },
];

// ── Export a Excel de los gráficos de efectividad (columnas + gráfico nativo) ──
// Fuente única, usada por los 3 botones individuales y por el botón combinado.
// El gráfico global lleva columnas de conteo (Activos/Facturados/Pedidos) que
// los de sector omiten, por eso los índices de series difieren.
const TOTAL_ACUM_COLUMNS: ExcelColumn<CarteraTotalDiaPunto>[] = [
  { header: "Período", value: (r) => r.dia, width: 16 },
  { header: "Radar por período (kg)", value: (r) => r.radarKgDia, width: 20 },
  { header: "A visitar", value: (r) => r.programados, width: 12 },
  { header: "Activos", value: (r) => r.activos, width: 12 },
  { header: "% Efect. activos", value: (r) => r.efectividadActivos, width: 16 },
  { header: "Facturados", value: (r) => r.facturados, width: 12 },
  { header: "% Efect. facturados", value: (r) => r.efectividadFacturados, width: 18 },
  { header: "Pedidos", value: (r) => r.pedidos, width: 12 },
  { header: "% Efect. pedidos", value: (r) => r.efectividadPedidos, width: 16 },
  { header: "% Activación Directo", value: (r) => r.efectividadDirecto, width: 18 },
  { header: "% Activación Indirecto", value: (r) => r.efectividadIndirecto, width: 20 },
  { header: "% Acum. activos", value: (r) => r.efectividadActivosAcum, width: 16 },
  { header: "% Acum. facturados", value: (r) => r.efectividadFacturadosAcum, width: 18 },
  { header: "% Acum. pedidos", value: (r) => r.efectividadPedidosAcum, width: 16 },
  { header: "% Acum. Directo", value: (r) => r.efectividadDirectoAcum, width: 16 },
  { header: "% Acum. Indirecto", value: (r) => r.efectividadIndirectoAcum, width: 18 },
  { header: "Radar Directo (kg)", value: (r) => r.radarKgDiaDirecto, width: 18 },
  { header: "Radar Indirecto (kg)", value: (r) => r.radarKgDiaIndirecto, width: 20 },
  { header: "% Acum. aterrizado (cartera de hoy)", value: (r) => r.efectividadActivosAcumAterrizada, width: 30 },
  { header: "% Acum. aterrizado a escala (sin no vendibles)", value: (r) => r.efectividadActivosAcumAterrizadaVendible, width: 34 },
  { header: "% Acum. Directo aterrizado", value: (r) => r.efectividadDirectoAcumAterrizada, width: 24 },
  { header: "% Acum. Indirecto aterrizado", value: (r) => r.efectividadIndirectoAcumAterrizada, width: 26 },
  { header: "% Acum. Directo aterrizado a escala", value: (r) => r.efectividadDirectoAcumAterrizadaVendible, width: 32 },
  { header: "% Acum. Indirecto aterrizado a escala", value: (r) => r.efectividadIndirectoAcumAterrizadaVendible, width: 34 },
];
const TOTAL_ACUM_CHART: ExcelChartConfig = {
  categoryCol: 0,
  title: "Total acumulado — Radar (kg) y efectividad (%)",
  series: [
    { col: 1, type: "bar" },
    { col: 4, type: "line" },
    { col: 9, type: "line" },
    { col: 10, type: "line" },
  ],
};
const SECTOR_ACUM_COLUMNS: ExcelColumn<CarteraTotalDiaPunto>[] = [
  { header: "Período", value: (r) => r.dia, width: 16 },
  { header: "Radar por período (kg)", value: (r) => r.radarKgDia, width: 20 },
  { header: "A visitar", value: (r) => r.programados, width: 12 },
  { header: "% Efect. activos", value: (r) => r.efectividadActivos, width: 16 },
  { header: "% Efect. facturados", value: (r) => r.efectividadFacturados, width: 18 },
  { header: "% Efect. pedidos", value: (r) => r.efectividadPedidos, width: 16 },
  { header: "% Activación Directo", value: (r) => r.efectividadDirecto, width: 18 },
  { header: "% Activación Indirecto", value: (r) => r.efectividadIndirecto, width: 20 },
  { header: "% Acum. activos", value: (r) => r.efectividadActivosAcum, width: 16 },
  { header: "% Acum. facturados", value: (r) => r.efectividadFacturadosAcum, width: 18 },
  { header: "% Acum. pedidos", value: (r) => r.efectividadPedidosAcum, width: 16 },
  { header: "% Acum. Directo", value: (r) => r.efectividadDirectoAcum, width: 16 },
  { header: "% Acum. Indirecto", value: (r) => r.efectividadIndirectoAcum, width: 18 },
  { header: "Radar Directo (kg)", value: (r) => r.radarKgDiaDirecto, width: 18 },
  { header: "Radar Indirecto (kg)", value: (r) => r.radarKgDiaIndirecto, width: 20 },
];

const sectorAcumChart = (label: string): ExcelChartConfig => ({
  categoryCol: 0,
  title: `Total acumulado ${label} — Radar (kg) y efectividad (%)`,
  series: [
    { col: 1, type: "bar" },
    { col: 3, type: "line" },
    { col: 6, type: "line" },
    { col: 7, type: "line" },
  ],
});

// Espejo del umbral de backend (getStockOut) — dienn-queries es server-only y no
// puede importarse como valor en este Client Component; solo para mostrar el texto.
const STOCK_OUT_UMBRAL_DIENN = 3;
const STOCK_OUT_UMBRAL_INDIRECTO = 2;

interface Props {
  bundles: Record<FilterKey, SectorBundle>;
  sectorLabels: Record<Sector, string>;
  pilotSectors: readonly Sector[];
  /** Cartera por ciudad × modelo (volumen Radar + efectividad por plan de visita), por segmento y total por día. Global. */
  carteraPorSegmento: CarteraSegmentoResult;
  /** Precio correcto: PVP capturado en campo vs objetivo por ciudad (una fila por PDV×presentación evaluable). Global. */
  precioCorrecto: PrecioCorrectoRow[];
  /** Comparativas por ciudad y segmento y Potencial 3M, calculados desde el proxy. Global. */
  comparativas: ComparativasProxy;
  /** Días de inventario en calle (Σ inventario ÷ Σ ritmo entre visitas) por corte. */
  inventarioCalle: Record<FilterKey, { coberturaDias: number | null; pdvValidos: number }>;
  /** Proxy de categorías y Panquecitas por grupo de clientes, para el ratio (17-12-2026). Global. */
  proxy: ProxyDashboardData;
  /** Rango de fechas que se está viendo y el que se usa por defecto. */
  rango: Rango;
  rangoBase: Rango;
}

export function DiennDashboardClient({
  bundles,
  sectorLabels,
  pilotSectors,
  carteraPorSegmento,
  precioCorrecto,
  comparativas,
  inventarioCalle,
  proxy,
  rango,
  rangoBase,
}: Props) {
  const [filter, setFilter] = useState<FilterKey>("TOTAL");
  const [stockOutOpen, setStockOutOpen] = useState(false);
  // Total acumulado: métrica de efectividad + granularidad + series opcionales por modelo.
  const [carteraMetrica, setCarteraMetrica] = useState<"activos" | "facturados" | "pedidos">("activos");
  const [totalGranularity, setTotalGranularity] = useState<TimeGranularity>("day");
  const [showDirectoTotal, setShowDirectoTotal] = useState(false);
  const [showIndirectoTotal, setShowIndirectoTotal] = useState(false);
  // Vista de las líneas: por período ("día") o acumulada (activos ÷ cartera total).
  // Dos toggles separados: uno para la línea principal, otro para los modelos.
  const [efectividadAcum, setEfectividadAcum] = useState(false);
  const [modeloAcum, setModeloAcum] = useState(false);
  // Barras de volumen Radar del período por modelo: dos toggles independientes.
  // Con ambos apagados se ve el total; al prender uno/ambos, esas barras.
  const [ventasDirecto, setVentasDirecto] = useState(false);
  const [ventasIndirecto, setVentasIndirecto] = useState(false);
  // Mismos toggles pero por CIUDAD (Cumaná / Barquisimeto): las barras llevan los kg
  // y se distinguen por color (sin texto de ciudad). Independientes de los de modelo.
  const [ventasCumana, setVentasCumana] = useState(false);
  const [ventasCabudare, setVentasCabudare] = useState(false);
  // La línea de efectividad total (Radar / Facturado / Pedidos) se puede apagar
  // para dejar solo las barras y/o las capas por modelo y ciudad.
  const [showEfectividadTotal, setShowEfectividadTotal] = useState(true);
  // Capas de efectividad por ciudad (superpuestas a la total, independientes):
  // una acumulada y otra diaria — se pueden prender ambas, una, o ninguna.
  const [ciudadAcum, setCiudadAcum] = useState(false);
  const [ciudadDia, setCiudadDia] = useState(false);
  // Cuál ciudad se superpone: ambas, solo Cumaná o solo Barquisimeto.
  const [ciudadSel, setCiudadSel] = useState<"ambas" | "cumana" | "barquisimeto">("ambas");
  // Activación "a escala": la acumulada de la ciudad contra la cartera SIN los
  // inactivos de segmentos no vendibles (ver SEGMENTOS_SIN_ALIMENTOS).
  const [escalaCumanaOn, setEscalaCumanaOn] = useState(false);
  const [escalaCabudareOn, setEscalaCabudareOn] = useState(false);
  // Lo mismo para el TOTAL del piloto: activación acumulada contra la cartera
  // de segmentos foco (DIENN, 14-09-2026).
  const [escalaTotalOn, setEscalaTotalOn] = useState(false);
  // Activación "aterrizada": la acumulada de siempre contra la cartera de hoy
  // completa desde el día 1 (sin saltos por ampliación de cartera). Total y por ciudad.
  const [aterrizadaTotalOn, setAterrizadaTotalOn] = useState(false);
  const [aterrizadaCumanaOn, setAterrizadaCumanaOn] = useState(false);
  const [aterrizadaCabudareOn, setAterrizadaCabudareOn] = useState(false);
  // Las aterrizadas con todos los segmentos o "a escala" (sin los inactivos de
  // segmentos no vendibles, como las líneas "a escala").
  const [aterrizadaEscala, setAterrizadaEscala] = useState(false);
  // Aterrizada por modelo (Directo / Indirecto), con el mismo botón de escala.
  const [aterrizadaDirectoOn, setAterrizadaDirectoOn] = useState(false);
  const [aterrizadaIndirectoOn, setAterrizadaIndirectoOn] = useState(false);

  // Precio Correcto: filtro por ciudad + toggle Vista A (dirección) / B (detalle).
  const [precioVista, setPrecioVista] = useState<"A" | "B">("A");
  const [precioCiudad, setPrecioCiudad] = useState<string>("TODAS");
  const [panPoblacion, setPanPoblacion] = useState<PanComparisonPoblacion>("clientes");
  // Ratio ACUMULADO por ciudad, superpuesto en el gráfico vs Harina PAN.
  const [ratioPorCiudadPan, setRatioPorCiudadPan] = useState(false);
  // Ratio que está mostrando el gráfico de proxy: es el que repite la tarjeta.
  const [ratioElegido, setRatioElegido] = useState<RatioElegido | null>(null);
  // Comparativa de portafolio: participación en % y si entra Harina PAN.
  const [portafolioComoPct, setPortafolioComoPct] = useState(false);
  const [portafolioConPan, setPortafolioConPan] = useState(false);
  // Barras de Margarina/Mayonesa/Harina PAN en 3 meses, según el proxy.
  const [ventas3MesesComoPct, setVentas3MesesComoPct] = useState(false);
  // Línea opcional sobre esas barras: Cumaná = 100% y Barquisimeto como % de Cumaná.
  const [ventas3MesesIndiceCumana, setVentas3MesesIndiceCumana] = useState(false);
  // Promedio de venta diaria por segmento: ciudad, métrica y qué se muestra.
  const [segCiudad, setSegCiudad] = useState<"TOTAL" | Sector>("TOTAL");
  const [segPorPdv, setSegPorPdv] = useState(false);
  const [segTodos, setSegTodos] = useState(false);
  const [segPanquecitas, setSegPanquecitas] = useState(false);
  // Ranking por segmento: volumen en kg o como % del total.
  const [rankingComoPct, setRankingComoPct] = useState(false);
  const [panGranularity, setPanGranularity] = useState<PanComparisonGranularity>("month");
  const bundle = bundles[filter];

  // Total acumulado: un punto por bucket de la granularidad elegida. La línea
  // de efectividad usa la métrica seleccionada (Radar / Facturado / Pedidos);
  // el mismo mapeo alimenta el gráfico global y los dos por sector (comparativo).
  // Efectividad de la métrica activa (Radar / Facturado / Pedidos), en su forma
  // diaria y acumulada — se reutiliza para la línea total y las de ciudad.
  const metricDia = (p: CarteraTotalDiaPunto) =>
    carteraMetrica === "activos"
      ? p.efectividadActivos
      : carteraMetrica === "facturados"
      ? p.efectividadFacturados
      : p.efectividadPedidos;
  const metricAcum = (p: CarteraTotalDiaPunto) =>
    carteraMetrica === "activos"
      ? p.efectividadActivosAcum
      : carteraMetrica === "facturados"
      ? p.efectividadFacturadosAcum
      : p.efectividadPedidosAcum;
  const mapTotalPoint = (p: CarteraTotalDiaPunto): CarteraTotalDiaChartPoint => ({
    label: p.label,
    radarKgDia: p.radarKgDia,
    radarKgDiaDirecto: p.radarKgDiaDirecto,
    radarKgDiaIndirecto: p.radarKgDiaIndirecto,
    programados: p.programados,
    // Línea principal: por período (día) o acumulada (activos ÷ cartera total).
    efectividad: efectividadAcum ? metricAcum(p) : metricDia(p),
    // Líneas por modelo: mismo toggle, independiente del de la línea principal.
    efectividadDirecto: modeloAcum ? p.efectividadDirectoAcum : p.efectividadDirecto,
    efectividadIndirecto: modeloAcum ? p.efectividadIndirectoAcum : p.efectividadIndirecto,
  });
  // Color de la línea de efectividad según la métrica: Radar rojo, Facturado
  // azul marino, Pedidos naranja.
  const efectividadColor =
    carteraMetrica === "activos" ? "#dc2626" : carteraMetrica === "facturados" ? "#1e3a8a" : "#ea580c";
  // Gráfico global: además de la línea total, se superponen (opcional) las
  // efectividades por ciudad — acumulada y/o diaria — mergeadas por bucket.
  const carteraTotalDiaData = useMemo(() => {
    const base = carteraPorSegmento.totalPorDia[totalGranularity];
    const cIdx = new Map(carteraPorSegmento.totalPorSector.cumana[totalGranularity].map((p) => [p.dia, p]));
    const bIdx = new Map(
      carteraPorSegmento.totalPorSector.barquisimeto[totalGranularity].map((p) => [p.dia, p])
    );
    // La ACUMULADA arrastra el último valor conocido (un acumulado no baja a
    // hueco): así la línea es continua y visible en toda la escala aunque la
    // ciudad no tenga movimiento ese bucket. La DIARIA sí deja hueco (null).
    let cAcum: number | null = null;
    let bAcum: number | null = null;
    let cEscala: number | null = null;
    let bEscala: number | null = null;
    let cAterrizada: number | null = null;
    let bAterrizada: number | null = null;
    return base.map((p) => {
      const c = cIdx.get(p.dia);
      const b = bIdx.get(p.dia);
      if (c) cAcum = metricAcum(c);
      if (b) bAcum = metricAcum(b);
      if (c) cEscala = c.efectividadActivosAcumVendible;
      if (b) bEscala = b.efectividadActivosAcumVendible;
      if (c)
        cAterrizada = aterrizadaEscala
          ? c.efectividadActivosAcumAterrizadaVendible
          : c.efectividadActivosAcumAterrizada;
      if (b)
        bAterrizada = aterrizadaEscala
          ? b.efectividadActivosAcumAterrizadaVendible
          : b.efectividadActivosAcumAterrizada;
      return {
        ...mapTotalPoint(p),
        // Volumen Radar del bucket partido por ciudad (para las barras por ciudad).
        radarKgDiaCumana: c?.radarKgDia ?? 0,
        radarKgDiaCabudare: b?.radarKgDia ?? 0,
        efectCumanaAcum: cAcum,
        efectCabudareAcum: bAcum,
        efectCumanaDia: c ? metricDia(c) : null,
        efectCabudareDia: b ? metricDia(b) : null,
        // "A escala": activación acumulada contra la cartera VENDIBLE de esa
        // misma fecha, calculada en el servidor bucket a bucket. Se arrastra
        // el último valor conocido igual que la acumulada normal, porque un
        // acumulado no baja a hueco.
        efectCumanaEscala: cEscala,
        efectCabudareEscala: bEscala,
        // Total a escala: sale directo del punto del total (`p`), que el
        // servidor ya calcula contra la cartera vendible del piloto completo
        // en cada bucket. No hace falta arrastrar valor: la serie del total
        // tiene todos los buckets.
        efectTotalEscala: p.efectividadActivosAcumVendible,
        // Total aterrizado: la cartera de hoy como denominador fijo desde el día 1.
        efectTotalAterrizada: aterrizadaEscala
          ? p.efectividadActivosAcumAterrizadaVendible
          : p.efectividadActivosAcumAterrizada,
        // Aterrizada por ciudad: se arrastra el último valor, igual que la "a escala".
        efectCumanaAterrizada: cAterrizada,
        efectCabudareAterrizada: bAterrizada,
        // Aterrizada por modelo: sale directo del punto del total, con el mismo botón de escala.
        efectDirectoAterrizada: aterrizadaEscala
          ? p.efectividadDirectoAcumAterrizadaVendible
          : p.efectividadDirectoAcumAterrizada,
        efectIndirectoAterrizada: aterrizadaEscala
          ? p.efectividadIndirectoAcumAterrizadaVendible
          : p.efectividadIndirectoAcumAterrizada,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carteraPorSegmento, totalGranularity, carteraMetrica, efectividadAcum, modeloAcum, aterrizadaEscala]);
  // Un solo .xlsx con las 3 hojas (Total + cada ciudad), cada una con su gráfico
  // editable. Usa los datos crudos de la granularidad activa (no el mapeo del
  // gráfico), para incluir todas las columnas (día y acumulado).
  const efectividadExcelSheets = useMemo<ExcelSheetSpec<CarteraTotalDiaPunto>[]>(
    () => [
      {
        sheetName: "Total (ambas ciudades)",
        columns: TOTAL_ACUM_COLUMNS,
        rows: carteraPorSegmento.totalPorDia[totalGranularity],
        chart: TOTAL_ACUM_CHART,
      },
      ...pilotSectors.map((s) => ({
        sheetName: sectorLabels[s],
        columns: SECTOR_ACUM_COLUMNS,
        rows: carteraPorSegmento.totalPorSector[s][totalGranularity],
        chart: sectorAcumChart(sectorLabels[s]),
      })),
    ],
    [carteraPorSegmento, totalGranularity, pilotSectors, sectorLabels]
  );
  const rotacion = inventarioCalle[filter];
  const mixProducto = bundle.mixProducto;

  // Segmento con más volumen de Panquecitas (Carga Radar) del corte activo, para
  // marcarlo en la tabla. Sale del bundle, así que sigue el filtro de ciudad.
  const segmentoTopVolumen = useMemo(() => {
    const top = bundle.detalleSegmentos.reduce<DetalleSegmentoRow | null>(
      (best, r) => (best === null || r.panquecitasTon > best.panquecitasTon ? r : best),
      null
    );
    return top && top.panquecitasTon > 0 ? top.segmento : null;
  }, [bundle.detalleSegmentos]);

  // Precio Correcto: ciudades disponibles + filas filtradas por la ciudad activa.
  const precioCiudades = useMemo(
    () => Array.from(new Set(precioCorrecto.map((r) => r.ciudad))).sort(),
    [precioCorrecto]
  );
  const precioFiltrado = useMemo(
    () => (precioCiudad === "TODAS" ? precioCorrecto : precioCorrecto.filter((r) => r.ciudad === precioCiudad)),
    [precioCorrecto, precioCiudad]
  );

  // Panquecitas vs Harina PAN + el ratio ACUMULADO de cada ciudad. El acumulado
  // se arrastra sumando kg bucket a bucket (Σ Panquecitas ÷ Σ HPM), no
  // promediando ratios: un promedio de ratios daría mal si los volúmenes por
  // período son muy distintos. Sale de los bundles por sector, que ya vienen
  // calculados desde el servidor.
  const panPoints = useMemo<PanVsHarinaPanChartPoint[]>(() => {
    const base = bundle.panVsHarinaPan[panPoblacion][panGranularity];
    const idxPorSector = (s: Sector) =>
      new Map(bundles[s].panVsHarinaPan[panPoblacion][panGranularity].map((p) => [p.bucket, p]));
    const cIdx = idxPorSector("cumana");
    const bIdx = idxPorSector("barquisimeto");

    let cPanq = 0;
    let cHpm = 0;
    let bPanq = 0;
    let bHpm = 0;
    return base.map((p) => {
      const c = cIdx.get(p.bucket);
      if (c) {
        cPanq += c.panquecitasKg;
        cHpm += c.harinaPanKg;
      }
      const b = bIdx.get(p.bucket);
      if (b) {
        bPanq += b.panquecitasKg;
        bHpm += b.harinaPanKg;
      }
      return {
        ...p,
        ratioCumanaAcum: cHpm > 0 ? Math.round((cPanq / cHpm) * 1000) / 10 : null,
        ratioCabudareAcum: bHpm > 0 ? Math.round((bPanq / bHpm) * 1000) / 10 : null,
      };
    });
  }, [bundle, bundles, panPoblacion, panGranularity]);

  // Ratio acumulado de Panquecitas contra el proxy de cada categoría, por ciudad,
  // para la fila bajo las barras de 3 meses. Mismo cálculo y mismos filtros por
  // defecto que el gráfico de ratio (segmentos foco, toda la cartera). La clave
  // usa los nombres fijos de las barras.
  const ratiosPanquecitas3Meses = useMemo<Record<string, number | null>>(() => {
    const nombres: Record<string, string> = {
      [PRODUCT_IDS.MARGARINA]: "Margarina",
      [PRODUCT_IDS.MAYONESA]: "Mayonesa",
      [PRODUCT_IDS.HARINA_PAN]: "Harina PAN",
    };
    const out: Record<string, number | null> = {};
    if (proxy.hasta === null) return out;
    for (const c of proxy.categorias) {
      const nombre = nombres[c.productId];
      if (!nombre) continue;
      for (const sector of pilotSectors) {
        const { ratioAcumPct } = serieRatio(
          proxy.grupos,
          { sector, soloFoco: true, soloRecompraPanquecitas: false, categoria: c.codigo, mesesManual: null },
          proxy.desde,
          proxy.hasta
        );
        out[`${nombre}|${sector}`] = ratioAcumPct === null ? null : Math.round(ratioAcumPct * 10) / 10;
      }
    }
    return out;
  }, [proxy, pilotSectors]);

  // ── Promedio de venta diaria por segmento ────────────────────────
  // El servidor manda el ritmo de cada segmento (kg por día hábil) para el total
  // y cada ciudad: el proxy en las tres categorías y el Radar del rango en
  // Panquecitas.
  const ventaSegmentoData = useMemo<VentaSegmentoPunto[]>(() => {
    if (!comparativas.hayProxy) return [];
    const delCorte = comparativas.ventaPorSegmento.filter((f) => f.sector === segCiudad);
    if (delCorte.length === 0) return [];

    const redondear = (v: number) => (segPorPdv ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10);
    const ratio = (panqDia: number, catDia: number) => (catDia > 0 ? Math.round((panqDia / catDia) * 1000) / 10 : null);

    const puntos = delCorte.map((f) => {
      // "Por PDV" divide entre los clientes del segmento: es lo que hace
      // comparables segmentos de tamaños muy distintos. El ratio no cambia.
      const div = segPorPdv && f.clientes > 0 ? f.clientes : 1;
      return {
        segmento: f.segmento,
        clientes: f.clientes,
        margarina: redondear(f.margarinaKgDia / div),
        mayonesa: redondear(f.mayonesaKgDia / div),
        harinaPan: redondear(f.harinaPanKgDia / div),
        panquecitas: redondear(f.panquecitasKgDia / div),
        ratioMargarina: ratio(f.panquecitasKgDia, f.margarinaKgDia),
        ratioMayonesa: ratio(f.panquecitasKgDia, f.mayonesaKgDia),
        ratioHarinaPan: ratio(f.panquecitasKgDia, f.harinaPanKgDia),
        // Solo para ordenar: el peso del segmento en las tres categorías.
        _peso: f.margarinaKgDia + f.mayonesaKgDia + f.harinaPanKgDia,
      };
    });

    puntos.sort((a, b) => b._peso - a._peso);
    if (segTodos || puntos.length <= 7) return puntos.map(({ _peso: _, ...p }) => p);

    // Los 6 grandes + "Otros": esos 6 son ~90% de la cartera, y sin agrupar el
    // resto quedan barras de un píxel que no se pueden leer ni comparar.
    const top = puntos.slice(0, 6);
    const resto = puntos.slice(6);
    const suma = (f: (p: (typeof puntos)[number]) => number) => resto.reduce((s, p) => s + f(p), 0);
    const otros: VentaSegmentoPunto = {
      segmento: `Otros (${resto.length})`,
      clientes: suma((p) => p.clientes),
      margarina: suma((p) => p.margarina),
      mayonesa: suma((p) => p.mayonesa),
      harinaPan: suma((p) => p.harinaPan),
      panquecitas: suma((p) => p.panquecitas),
      ratioMargarina: ratio(suma((p) => p.panquecitas), suma((p) => p.margarina)),
      ratioMayonesa: ratio(suma((p) => p.panquecitas), suma((p) => p.mayonesa)),
      ratioHarinaPan: ratio(suma((p) => p.panquecitas), suma((p) => p.harinaPan)),
    };
    return [...top.map(({ _peso: _, ...p }) => p), otros];
  }, [comparativas, segCiudad, segPorPdv, segTodos]);

  const potencial3M = comparativas.potencial3M[filter];

  const filtroTexto = filter === "TOTAL" ? "Total" : sectorLabels[filter];

  return (
    <div className="print-root">
      <ReportPrintHeader
        title="Reporte Estratégico de Mercado"
        subtitle="Ventas, penetración, rotación y cobertura — perfil DIENN"
        filtros={[filtroTexto, `Del ${rango.desde} al ${rango.hasta}`]}
      />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dashboard Estratégico — DIENN</h1>
          <p className="text-slate-500 mt-1">Ventas, penetración, rotación y cobertura del mercado</p>
        </div>
        <ReportPrintButton />
      </div>

      {/* ── Filtro reactivo de segmento ────────────────────────────────── */}
      <div className="flex flex-wrap gap-2 mb-6 print:hidden">
        <button
          onClick={() => setFilter("TOTAL")}
          className={`px-4 py-2 rounded-full text-sm font-semibold border transition-colors ${
            filter === "TOTAL"
              ? "bg-slate-900 text-white border-slate-900"
              : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
          }`}
        >
          TOTAL
        </button>
        {pilotSectors.map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={`px-4 py-2 rounded-full text-sm font-semibold border transition-colors ${
              filter === s
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
            }`}
          >
            {sectorLabels[s]}
          </button>
        ))}
        <span className="mx-1 hidden w-px self-stretch bg-slate-200 sm:block" />
        <FiltroFechas key={`${rango.desde}|${rango.hasta}`} rango={rango} base={rangoBase} />
      </div>

      {/* ── BLOQUE 1 · Tarjetas principales (KPI) ─────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6 print-avoid-break">
        <KpiCard
          title="Vol. acumulado en radar — Panquecitas"
          value={`${bundle.volumenRadarAcumulado.panquecitasTon.toLocaleString("es-VE", { maximumFractionDigits: 2 })} Ton`}
          annotation={[
            `Activación de cliente ${bundle.penetracionRadarVsHpm.radarPanquecitasPct}%`,
            // Un solo ratio: el del proxy elegido en el gráfico de abajo.
            ...(ratioElegido
              ? [
                  `Ratio vs ${ratioElegido.etiqueta} ${ratioElegido.pct.toLocaleString("es-VE", { maximumFractionDigits: 1 })}%`,
                ]
              : []),
            `Volumen facturado ${bundle.totalFacturadoToneladas.toLocaleString("es-VE", { maximumFractionDigits: 2 })} Ton`,
          ]}
          product="panquecitas"
        />

        <KpiCard
          title="Vol. acumulado en radar — Harina PAN"
          value={`${bundle.volumenRadarAcumulado.harinaPanTon.toLocaleString("es-VE", { maximumFractionDigits: 2 })} Ton`}
          annotation={`Activación de cliente ${bundle.penetracionRadarVsHpm.hpmPct}%`}
          product="pan"
        />

        <KpiCard
          title="Recompra foco"
          value={bundle.recompraFoco.compradores > 0 ? `${bundle.recompraFoco.pct}%` : "s/d"}
          annotation={`${bundle.recompraFoco.conRecompra} de ${bundle.recompraFoco.compradores} clientes con compra`}
          product="panquecitas"
        />
      </div>

      {/* ── Ratio de Panquecitas contra el proxy de una categoría (17-12-2026) ── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader>
          <CardTitle>Ratio Panquecitas vs. proxy</CardTitle>
        </CardHeader>
        <CardContent>
          <RatioProxyChart
            key={filter}
            data={proxy}
            sectorLabels={sectorLabels}
            sectorInicial={filter === "TOTAL" ? null : filter}
            onRatioChange={setRatioElegido}
          />
        </CardContent>
      </Card>

      <Separator className="mb-4 print:hidden" />

      {/* ── Efectividad y volumen acumulado (total + comparativo por ciudad) ── */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Efectividad y volumen acumulado</h2>
        </div>
        <ExportExcelMultiButton
          filename="Efectividad — 3 gráficos"
          label="Bajar los 3 (Excel)"
          sheets={efectividadExcelSheets}
        />
      </div>

      {/* ── Total acumulado (día/semana/mes, ambas ciudades y modelos) ───── */}
      {carteraTotalDiaData.length > 0 && (
        <Card className="mb-6 print-avoid-break">
          <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Total acumulado (ambas ciudades y modelos)</CardTitle>
            </div>
            <div className="flex flex-col items-end gap-2 print:hidden">
              <div className="flex flex-wrap items-center justify-end gap-2">
                {/* Métrica de efectividad: mismo denominador (a visitar), distinto numerador. */}
                <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
                  {(
                    [
                      ["activos", "Activos (Radar)"],
                      ["facturados", "Facturados"],
                      ["pedidos", "Pedidos"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setCarteraMetrica(key)}
                      className={`px-3 py-1.5 transition-colors ${
                        carteraMetrica === key ? "bg-red-600 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {/* Granularidad propia de este gráfico (día / semana / mes). */}
                <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
                  {GRANULARITY_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      onClick={() => setTotalGranularity(opt.key)}
                      className={`px-3 py-1.5 transition-colors ${
                        totalGranularity === opt.key
                          ? "bg-slate-900 text-white"
                          : "bg-white text-slate-500 hover:bg-slate-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {/* Toggles de activación por modelo (independientes, prenden/apagan). */}
                <button
                  onClick={() => setShowDirectoTotal((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    showDirectoTotal
                      ? "border-[#4f7a5c] bg-[#4f7a5c] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Activación Directo
                </button>
                <button
                  onClick={() => setShowIndirectoTotal((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    showIndirectoTotal
                      ? "border-[#8a6d3b] bg-[#8a6d3b] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Activación Indirecto
                </button>
                {/* Vista día ↔ acumulado, separada: línea principal vs líneas por modelo. */}
                <button
                  onClick={() => setEfectividadAcum((v) => !v)}
                  title="Cambia la línea principal entre el valor del período y el acumulado (activos ÷ cartera total)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    efectividadAcum
                      ? "border-red-600 bg-red-600 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Efectividad: {efectividadAcum ? "Acumulado" : "Día"}
                </button>
                <button
                  onClick={() => setModeloAcum((v) => !v)}
                  title="Cambia las líneas de modelo (Directo/Indirecto) entre el valor del período y el acumulado"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    modeloAcum
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Modelos: {modeloAcum ? "Acumulado" : "Día"}
                </button>
                {/* Barras de volumen Radar del período por modelo (independientes). */}
                <button
                  onClick={() => setVentasDirecto((v) => !v)}
                  title="Muestra las barras de volumen Radar del período del modelo Directo"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ventasDirecto
                      ? "border-[#4f7a5c] bg-[#4f7a5c] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ventas Directo
                </button>
                <button
                  onClick={() => setVentasIndirecto((v) => !v)}
                  title="Muestra las barras de volumen Radar del período del modelo Indirecto"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ventasIndirecto
                      ? "border-[#8a6d3b] bg-[#8a6d3b] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ventas Indirecto
                </button>
                {/* Mismas barras pero por ciudad — la etiqueta lleva kg + ciudad. */}
                <button
                  onClick={() => setVentasCumana((v) => !v)}
                  title="Muestra las barras de volumen Radar del período de Cumaná (solo kg; la ciudad se identifica por color)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ventasCumana
                      ? "border-sky-700 bg-sky-700 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ventas Cumaná
                </button>
                <button
                  onClick={() => setVentasCabudare((v) => !v)}
                  title="Muestra las barras de volumen Radar del período de Barquisimeto (solo kg; la ciudad se identifica por color)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ventasCabudare
                      ? "border-blue-900 bg-blue-900 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ventas Barquisimeto
                </button>
                {/* Prende/apaga la línea de efectividad total (la de la métrica activa). */}
                <button
                  onClick={() => setShowEfectividadTotal((v) => !v)}
                  title="Muestra u oculta la línea de efectividad total (Radar / Facturado / Pedidos)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    showEfectividadTotal
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Línea total: {showEfectividadTotal ? "Visible" : "Oculta"}
                </button>
                {/* Capas de efectividad por ciudad, superpuestas a la total (independientes). */}
                <button
                  onClick={() => setCiudadAcum((v) => !v)}
                  title="Superpone la efectividad ACUMULADA de cada ciudad (Cumaná / Barquisimeto)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ciudadAcum
                      ? "border-sky-700 bg-sky-700 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ciudad Acum.
                </button>
                <button
                  onClick={() => setCiudadDia((v) => !v)}
                  title="Superpone la efectividad DIARIA (no acumulada) de cada ciudad (Cumaná / Barquisimeto)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    ciudadDia
                      ? "border-blue-900 bg-blue-900 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Ciudad Día
                </button>
                {/* Activación "a escala": misma acumulada de la ciudad pero
                    contra la cartera alcanzable — sin los inactivos de
                    licorerías, CS, farmacias, mascotas y animales. */}
                <button
                  onClick={() => setEscalaCumanaOn((v) => !v)}
                  title={`Activación acumulada de Cumaná sin los PDV inactivos de segmentos no vendibles`}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    escalaCumanaOn
                      ? "border-teal-600 bg-teal-600 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Cumaná a escala
                </button>
                <button
                  onClick={() => setEscalaCabudareOn((v) => !v)}
                  title={`Activación acumulada de Barquisimeto sin los PDV inactivos de segmentos no vendibles`}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    escalaCabudareOn
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Barquisimeto a escala
                </button>
                {/* Activación TOTAL a escala: el piloto completo contra la cartera
                    de segmentos foco. Siempre es activación por Radar, igual que
                    las de ciudad, sin importar la métrica elegida arriba. */}
                <button
                  onClick={() => setEscalaTotalOn((v) => !v)}
                  title={`Activación acumulada del total sin los PDV inactivos de segmentos no vendibles (solo segmentos foco)`}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    escalaTotalOn
                      ? "border-emerald-800 bg-emerald-800 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Total a escala
                </button>
                {/* Aterrizada por ciudad: la acumulada de cada ciudad contra su cartera de hoy. */}
                <button
                  onClick={() => setAterrizadaCumanaOn((v) => !v)}
                  title="Activación acumulada de Cumaná contra su cartera de hoy completa desde el día 1"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaCumanaOn
                      ? "border-violet-500 bg-violet-500 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Cumaná aterrizado
                </button>
                <button
                  onClick={() => setAterrizadaCabudareOn((v) => !v)}
                  title="Activación acumulada de Barquisimeto contra su cartera de hoy completa desde el día 1"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaCabudareOn
                      ? "border-violet-900 bg-violet-900 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Barquisimeto aterrizado
                </button>
                {/* Aterrizada por modelo: la acumulada de Directo / Indirecto contra la
                    cartera de hoy de cada modelo (con el botón de escala de abajo). */}
                <button
                  onClick={() => setAterrizadaDirectoOn((v) => !v)}
                  title="Activación acumulada del modelo Directo contra su cartera de hoy completa desde el día 1"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaDirectoOn
                      ? "border-[#4f7a5c] bg-[#4f7a5c] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Directo aterrizado
                </button>
                <button
                  onClick={() => setAterrizadaIndirectoOn((v) => !v)}
                  title="Activación acumulada del modelo Indirecto contra su cartera de hoy completa desde el día 1"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaIndirectoOn
                      ? "border-[#8a6d3b] bg-[#8a6d3b] text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Indirecto aterrizado
                </button>
                {/* Total aterrizado: la acumulada de siempre contra la cartera de hoy completa
                    desde el día 1 (denominador fijo, sin saltos por ampliación). */}
                <button
                  onClick={() => setAterrizadaTotalOn((v) => !v)}
                  title="La activación acumulada de siempre, pero contra la cartera de hoy completa desde el día 1: mismo denominador en todas las fechas, sin saltos por ampliación de cartera"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaTotalOn
                      ? "border-violet-700 bg-violet-700 text-white"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Total aterrizado
                </button>
                {/* Las tres aterrizadas con todos los segmentos o "a escala" (sin los
                    PDV inactivos de segmentos no vendibles). */}
                <button
                  onClick={() => setAterrizadaEscala((v) => !v)}
                  title="Cambia las líneas aterrizadas entre la cartera de hoy completa y la cartera de hoy sin los PDV inactivos de segmentos no vendibles (a escala)"
                  className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    aterrizadaEscala
                      ? "border-violet-700 bg-violet-100 text-violet-900"
                      : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  Aterrizado: {aterrizadaEscala ? "A escala" : "Todos los segmentos"}
                </button>
                {/* Cuál ciudad se superpone (aplica a ambas capas de ciudad). */}
                <select
                  value={ciudadSel}
                  onChange={(e) => setCiudadSel(e.target.value as "ambas" | "cumana" | "barquisimeto")}
                  className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-slate-700"
                >
                  <option value="ambas">Ambas ciudades</option>
                  <option value="cumana">Solo Cumaná</option>
                  <option value="barquisimeto">Solo Barquisimeto</option>
                </select>
              </div>
              <ExportExcelButton
                filename="Cartera total acumulado"
                rows={carteraPorSegmento.totalPorDia[totalGranularity]}
                chart={TOTAL_ACUM_CHART}
                columns={TOTAL_ACUM_COLUMNS}
              />
            </div>
          </CardHeader>
          <CardContent>
            <CarteraTotalDiaChart
              data={carteraTotalDiaData}
              showEfectividad={showEfectividadTotal}
              showDirecto={showDirectoTotal}
              showIndirecto={showIndirectoTotal}
              efectividadColor={efectividadColor}
              showVentasDirecto={ventasDirecto}
              showVentasIndirecto={ventasIndirecto}
              showVentasCumana={ventasCumana}
              showVentasCabudare={ventasCabudare}
              showCiudadAcum={ciudadAcum}
              showCiudadDia={ciudadDia}
              showCumana={ciudadSel !== "barquisimeto"}
              showCabudare={ciudadSel !== "cumana"}
              showEscalaCumana={escalaCumanaOn}
              showEscalaCabudare={escalaCabudareOn}
              showEscalaTotal={escalaTotalOn}
              showAterrizadaTotal={aterrizadaTotalOn}
              showAterrizadaCumana={aterrizadaCumanaOn}
              showAterrizadaCabudare={aterrizadaCabudareOn}
              showAterrizadaDirecto={aterrizadaDirectoOn}
              showAterrizadaIndirecto={aterrizadaIndirectoOn}
            />
          </CardContent>
        </Card>
      )}

      <Separator className="mb-6 print:hidden" />

      {/* ── Precio Correcto: PVP en campo vs objetivo por ciudad (Vista A/B) ── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Precio Correcto (PVP en campo vs objetivo)</CardTitle>
          </div>
          <div className="flex flex-col items-end gap-2 print:hidden">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Toggle de vista: A = dirección de desviación · B = detalle de precios. */}
              <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
                {(
                  [
                    ["A", "Dirección"],
                    ["B", "Detalle"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setPrecioVista(key)}
                    className={`px-3 py-1.5 transition-colors ${
                      precioVista === key ? "bg-slate-900 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {/* Filtro por ciudad. */}
              <select
                value={precioCiudad}
                onChange={(e) => setPrecioCiudad(e.target.value)}
                className="text-sm border border-slate-200 rounded-lg px-3 py-1.5 bg-white text-slate-700"
              >
                <option value="TODAS">Todas las ciudades</option>
                {precioCiudades.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <ExportExcelButton
              filename={`Precio Correcto${precioCiudad !== "TODAS" ? ` — ${precioCiudad}` : ""}`}
              rows={precioFiltrado}
              columns={[
                { header: "Ciudad", value: (r) => r.ciudad, width: 14 },
                { header: "Cliente", value: (r) => r.cliente, width: 34 },
                { header: "Presentación", value: (r) => r.presentacion, width: 14 },
                { header: "Precio (USD)", value: (r) => r.precio, width: 14 },
                { header: "Objetivo (USD)", value: (r) => r.target, width: 14 },
                { header: "Desviación (USD)", value: (r) => Math.round((r.precio - r.target) * 100) / 100, width: 16 },
                { header: "Estado", value: (r) => r.estado, width: 14 },
              ]}
            />
          </div>
        </CardHeader>
        <CardContent>
          {precioFiltrado.length > 0 ? (
            <PrecioCorrectoChart rows={precioFiltrado} vista={precioVista} />
          ) : (
            <div className="h-[300px] flex items-center justify-center text-slate-400">
              <div className="text-center">
                <p className="text-4xl mb-2">🏷️</p>
                <p>Sin precios capturados en campo todavía.</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Separator className="mb-6 print:hidden" />

      {/* ── BLOQUE 3 · Métricas complementarias (tarjetas restantes) ────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-6 print-avoid-break">
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-semibold uppercase tracking-widest mb-2 text-muted-foreground">
              Running de Ventas
            </p>
            <div className="space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Kg / sem</span>
                <span className="font-bold text-slate-900">
                  {bundle.runningVentas.kgPerWeek.toLocaleString("es-VE", { maximumFractionDigits: 1 })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Días hábiles de inv.</span>
                <span className="font-bold text-slate-900">{bundle.runningVentas.diasInventario}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Ton → {bundle.runningVentas.proyeccionMeses} meses</span>
                <span className="font-bold text-slate-900">
                  {bundle.runningVentas.proyeccionToneladas.toLocaleString("es-VE", { maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <KpiCard
          title="Recompra de Franquiciados"
          value={bundle.recompraFranquiciados.compradoras > 0 ? `${bundle.recompraFranquiciados.recompraPct}%` : "s/d"}
          annotation={[
            `${bundle.recompraFranquiciados.conRecompra} con ≥2 fechas de facturación`,
            `${bundle.recompraFranquiciados.compradoras} de ${bundle.recompraFranquiciados.total} franquiciados han facturado`,
          ]}
          product="panquecitas"
        />

        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-semibold uppercase tracking-widest mb-2 text-muted-foreground">
              Potencial 3M con la cartera actual
            </p>
            {potencial3M ? (
              <>
                <div className="space-y-1 text-sm">
                  {(
                    [
                      ["Clientes con Panquecitas", potencial3M.conPanquecitas],
                      ["Clientes sin Panquecitas", potencial3M.sinPanquecitas],
                      ["Cartera completa", potencial3M.total],
                    ] as const
                  ).map(([label, p]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <span className="text-slate-500">
                        {label} <span className="text-xs text-slate-400">({p.clientes.toLocaleString("es-VE")})</span>
                      </span>
                      <span className="font-bold text-slate-900 whitespace-nowrap">
                        {Math.round(p.kg3Meses).toLocaleString("es-VE")} kg
                        <span className="text-xs font-normal text-slate-400">
                          {" "}
                          · {Math.round(p.kg3Meses / 3).toLocaleString("es-VE")}/mes
                        </span>
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between gap-2 border-t pt-1 mt-1">
                    <span className="text-slate-500">Vendido (cartera)</span>
                    <span className="font-bold text-slate-900 whitespace-nowrap">
                      {Math.round(potencial3M.vendidoKg).toLocaleString("es-VE")} kg
                      <span className="text-xs font-normal text-slate-400">
                        {" "}
                        ·{" "}
                        {Math.round((potencial3M.vendidoKg / potencial3M.total.kg3Meses) * 100)}
                        % del potencial
                      </span>
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-400">Sin Harina PAN en el proxy.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-semibold uppercase tracking-widest mb-2 text-muted-foreground">
              Mix de Producto
            </p>
            {mixProducto.every((m) => m.toneladas === 0) ? (
              <p className="text-sm text-slate-400">
                Sin Radar por presentación — carga el reporte de Carga Radar
                (Panquecitas 400g y 800g).
              </p>
            ) : (
              <div className="flex items-baseline gap-4">
                {mixProducto.map((m) => (
                  <div key={m.variant}>
                    <p className="text-2xl font-bold text-slate-900">{m.toneladas} Ton</p>
                    <p className="text-xs text-slate-500">{m.variant}</p>
                    <p className="text-xs text-slate-400">{m.pctSobreTotal}% del total Radar</p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <KpiCard
          title="Tasa de Conversión — Degustaciones"
          value={`${bundle.conversionDegustaciones.rate}%`}
          annotation={[
            `${bundle.conversionDegustaciones.samples.toLocaleString("es-VE")} degustaciones entregadas`,
            `${bundle.conversionDegustaciones.conversions.toLocaleString("es-VE")} se convirtieron en compra`,
          ]}
          product="panquecitas"
          action={
            <ExportExcelMultiButton
              filename={`Degustaciones — ${filtroTexto}`}
              label={`Exportar a Excel (${bundle.conversionDegustaciones.detalle.length})`}
              sheets={degustacionesSheets(bundle.conversionDegustaciones.detalle)}
            />
          }
        />
        <KpiCard
          title="Días de Inventario en Calle"
          value={
            rotacion.coberturaDias == null
              ? "s/d"
              : rotacion.coberturaDias.toLocaleString("es-VE", { maximumFractionDigits: 1 })
          }
          annotation={`Días hábiles · ${rotacion.pdvValidos} PDV medidos`}
        />
        <KpiCard
          title="Clientes en Stock Out"
          value={String(bundle.stockOut.enStockOut)}
          annotation={`de ${bundle.stockOut.universo} clientes`}
          critical={bundle.stockOut.enStockOut > 0}
        />
        <KpiCard
          title="Material POP con Preciador"
          value={bundle.materialPopPreciador.poblacion > 0 ? `${bundle.materialPopPreciador.ratio}%` : "s/d"}
          annotation={`${bundle.materialPopPreciador.conPreciador} de ${bundle.materialPopPreciador.poblacion} visitados con venta`}
          product="panquecitas"
        />
      </div>

      {/* ── Lista desplegable: Stock Out (con ubicación) ───────────────── */}
      <Card className="mb-6 print:hidden">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <button
            type="button"
            onClick={() => setStockOutOpen((v) => !v)}
            className="flex items-center gap-2 text-left"
          >
            <span className="text-slate-400">{stockOutOpen ? "▾" : "▸"}</span>
            <div>
              <CardTitle>Clientes en Stock Out ({bundle.stockOut.enStockOut})</CardTitle>
            </div>
          </button>
          <ExportExcelButton
            filename={`Stock Out — ${filtroTexto}`}
            rows={bundle.stockOut.clientes}
            columns={[
              { header: "Código SAP", value: (r) => r.sapCode ?? "", width: 16 },
              { header: "Cliente", value: (r) => r.name, width: 34 },
              { header: "Unidades en tienda", value: (r) => r.unidadesTienda, width: 18 },
              { header: "Ubicación", value: (r) => r.ubicacion, width: 40 },
            ]}
          />
        </CardHeader>
        {stockOutOpen && (
          <CardContent className="p-0">
            {bundle.stockOut.clientes.length === 0 ? (
              <p className="text-sm text-slate-400 py-6 text-center">
                Ningún cliente con venta está en stock out (≤ {STOCK_OUT_UMBRAL_DIENN} unid. directo / ≤ {STOCK_OUT_UMBRAL_INDIRECTO} indirecto).
              </p>
            ) : (
              <div className="max-h-[360px] overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Cliente</TableHead>
                      <TableHead className="text-right">Unidades en tienda</TableHead>
                      <TableHead>Ubicación</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bundle.stockOut.clientes.map((c: StockOutClientePoint) => (
                      <TableRow key={c.locationId}>
                        <TableCell className="font-medium">{c.name}</TableCell>
                        <TableCell className="text-right">{c.unidadesTienda}</TableCell>
                        <TableCell className="text-slate-500">{c.ubicacion}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        )}
      </Card>

      <Separator className="mb-6 print:hidden" />

      {/* ── Ranking de Volumen por Segmento de cartera ─────────────────── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Ranking de Volumen por Segmento</CardTitle>
          </div>
          <div className="flex flex-col items-end gap-2 print:hidden">
            {/* Volumen en kg o como participación sobre el total de segmentos. */}
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {(
                [
                  [false, "Kg"],
                  [true, "% del total"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={label}
                  onClick={() => setRankingComoPct(key)}
                  className={`px-3 py-1.5 transition-colors ${
                    rankingComoPct === key ? "bg-slate-900 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          <ExportExcelButton
            filename={`Ranking de volumen por segmento — ${filtroTexto}`}
            rows={bundle.rankingSegmentos}
            columns={[
              { header: "Segmento", value: (r) => r.segmento, width: 30 },
              { header: "Volumen (kg)", value: (r) => r.volumenKg, width: 16 },
              { header: "Volumen (Ton)", value: (r) => r.volumenTon, width: 16 },
              { header: "Clientes con venta", value: (r) => r.clientesConVenta, width: 20 },
              { header: "Clientes en cartera", value: (r) => r.clientesCartera, width: 20 },
              { header: "Prom. diario x cliente (kg)", value: (r) => r.promedioDiarioPorCliente, width: 26 },
            ]}
          />
          </div>
        </CardHeader>
        <CardContent>
          {bundle.rankingSegmentos.length === 0 ? (
            <div className="h-[240px] flex items-center justify-center text-slate-400">
              <div className="text-center">
                <p className="text-4xl mb-2">🏷️</p>
                <p>Sin segmentación de cartera todavía.</p>
                <p className="text-xs mt-1">
                  Carga la Cartera Consolidada con la columna &quot;Segmento de Clientes 2&quot;.
                </p>
              </div>
            </div>
          ) : (
            <RankingSegmentoChart data={bundle.rankingSegmentos} comoPct={rankingComoPct} />
          )}
        </CardContent>
      </Card>

      {/* ── Tabla: Detalle de Clientes ─────────────────────────────────── */}
      <Card className="mb-6 print:hidden">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Detalle de Clientes (# clts y ton vendidas)</CardTitle>
          </div>
          <ExportExcelButton
            filename={`Detalle de clientes por segmento — ${filtroTexto}`}
            rows={bundle.detalleSegmentos}
            columns={[
              { header: "Segmento", value: (r) => r.segmento, width: 30 },
              { header: "Vol. Panquecitas (Ton)", value: (r) => r.panquecitasTon, width: 22 },
              { header: "Activación x seg (%)", value: (r) => r.penetracionPct, width: 22 },
              { header: "Recompra x seg (%)", value: (r) => r.recompraPct, width: 22 },
              { header: "% HPM vs Base", value: (r) => r.hpmVsBasePct, width: 18 },
              { header: "% HPM TOTAL", value: (r) => r.hpmTotalPct, width: 18 },
            ]}
          />
        </CardHeader>
        <CardContent className="p-0">
          {bundle.detalleSegmentos.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">Sin clientes en la cartera.</p>
          ) : (
            <div className="max-h-[360px] overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Segmento</TableHead>
                    <TableHead className="text-right">Vol. Panquecitas (Ton)</TableHead>
                    <TableHead className="text-right">Activación x seg (%)</TableHead>
                    <TableHead className="text-right">Recompra x seg (%)</TableHead>
                    <TableHead className="text-right">% HPM vs Base</TableHead>
                    <TableHead className="text-right">% HPM TOTAL</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bundle.detalleSegmentos.map((row) => (
                    <TableRow key={row.segmento}>
                      <TableCell className="font-medium">
                        {row.segmento}
                        {row.segmento === segmentoTopVolumen && (
                          <span className="ml-2 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                            mayor volumen
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-semibold">
                        {row.panquecitasTon.toLocaleString("es-VE", { maximumFractionDigits: 2 })}
                      </TableCell>
                      <TableCell className="text-right">{row.penetracionPct}%</TableCell>
                      <TableCell className="text-right">{row.recompraPct}%</TableCell>
                      <TableCell className="text-right">{row.hpmVsBasePct}%</TableCell>
                      <TableCell className="text-right">{row.hpmTotalPct}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Ventas de los últimos 3 meses (Mavesa + Harina PAN) por ciudad ── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
          <div>
            <CardTitle>Ventas en 3 Meses (proxy) — Margarina, Mayonesa y Harina PAN</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {(
                [
                  [false, "Kg"],
                  [true, "% del total"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={label}
                  onClick={() => setVentas3MesesComoPct(key)}
                  className={`px-3 py-1.5 transition-colors ${
                    ventas3MesesComoPct === key ? "bg-slate-900 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* Línea de índice con Cumaná como base 100. */}
            <button
              onClick={() => setVentas3MesesIndiceCumana((v) => !v)}
              title="Superpone una línea que toma el volumen de Cumaná como 100% y muestra cuánto es Barquisimeto frente a él"
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                ventas3MesesIndiceCumana
                  ? "border-amber-500 bg-amber-500 text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
              }`}
            >
              Cumaná = 100%
            </button>
          </div>
        </CardHeader>
        <CardContent>
          {comparativas.hayProxy ? (
            <>
            <Ventas3MesesPorCiudadChart
              data={comparativas.ventas3MesesPorCiudad}
              comoPct={ventas3MesesComoPct}
              showIndiceCumana={ventas3MesesIndiceCumana}
              ratiosPanquecitas={ratiosPanquecitas3Meses}
            />
            </>
          ) : (
            <div className="h-[400px] flex items-center justify-center text-slate-400">
              <div className="text-center">
                <p className="text-4xl mb-2">📊</p>
                <p>Sin datos del proxy: faltan los códigos de categoría o el CSV.</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Comparativa de portafolio por ciudad ───────────────────────── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
          <CardTitle>Comparativa de Portafolio — Panquecitas vs. proxy en las mismas fechas</CardTitle>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Boton activo={!portafolioComoPct} onClick={() => setPortafolioComoPct(false)}>
              Kg
            </Boton>
            <Boton activo={portafolioComoPct} onClick={() => setPortafolioComoPct(true)}>
              % del total
            </Boton>
            <Boton activo={portafolioConPan} onClick={() => setPortafolioConPan((v) => !v)}>
              + Harina PAN
            </Boton>
          </div>
        </CardHeader>
        <CardContent>
          {comparativas.hayProxy ? (
            <PortafolioPorCiudadChart
              data={comparativas.portafolioPorCiudad}
              comoPct={portafolioComoPct}
              incluirHarinaPan={portafolioConPan}
            />
          ) : (
            <p className="py-16 text-center text-slate-400">
              Sin datos del proxy: faltan los códigos de categoría o el CSV.
            </p>
          )}
        </CardContent>
      </Card>

      {/* ── Promedio de venta diaria por SEGMENTO y categoría ──────────── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between space-y-0">
          <div>
            <CardTitle>Venta Diaria por Segmento de Cliente</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {/* La ciudad sale del gráfico y pasa a ser un corte: es lo que evita
                duplicar todas las barras. */}
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {(
                [
                  ["TOTAL", "Total"],
                  ["cumana", "Cumaná"],
                  ["barquisimeto", "Barquisimeto"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setSegCiudad(key)}
                  className={`px-3 py-1.5 transition-colors ${
                    segCiudad === key ? "bg-sky-700 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {(
                [
                  [false, "kg/día"],
                  [true, "kg/día por PDV"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={label}
                  onClick={() => setSegPorPdv(key)}
                  className={`px-3 py-1.5 transition-colors ${
                    segPorPdv === key ? "bg-slate-900 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setSegPanquecitas((v) => !v)}
              title="Agrega Panquecitas como cuarta barra. Su ritmo es mucho menor y achica la escala de las otras tres."
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                segPanquecitas
                  ? "border-violet-600 bg-violet-600 text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
              }`}
            >
              + Panquecitas
            </button>
            <button
              onClick={() => setSegTodos((v) => !v)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                segTodos
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
              }`}
            >
              {segTodos ? "Ver principales" : "Ver todos los segmentos"}
            </button>
          </div>
        </CardHeader>
        <CardContent>
          {ventaSegmentoData.length > 0 ? (
            <>
              <VentaDiariaPorSegmentoChart
                data={ventaSegmentoData}
                porPdv={segPorPdv}
                showPanquecitas={segPanquecitas}
              />
            </>
          ) : (
            <div className="h-[430px] flex items-center justify-center text-slate-400">
              <div className="text-center">
                <p className="text-4xl mb-2">📊</p>
                <p>Sin datos del proxy: faltan los códigos de categoría o el CSV.</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Panquecitas vs Harina PAN ──────────────────────────────────── */}
      <Card className="mb-6 print-avoid-break">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between space-y-0">
          <div>
            <CardTitle>Panquecitas vs Harina PAN</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {PAN_POBLACION_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  onClick={() => setPanPoblacion(opt.key)}
                  className={`px-3 py-1.5 transition-colors ${
                    panPoblacion === opt.key ? "bg-slate-900 text-white" : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-medium">
              {PAN_GRANULARITY_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  onClick={() => setPanGranularity(opt.key)}
                  className={`px-3 py-1.5 transition-colors ${
                    panGranularity === opt.key
                      ? "bg-slate-900 text-white"
                      : "bg-white text-slate-500 hover:bg-slate-50"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {/* Ratio acumulado por ciudad, superpuesto (eje propio en %). */}
            <button
              onClick={() => setRatioPorCiudadPan((v) => !v)}
              title="Superpone el ratio Panquecitas/Harina PAN acumulado de cada ciudad"
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                ratioPorCiudadPan
                  ? "border-sky-700 bg-sky-700 text-white"
                  : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
              }`}
            >
              Ratio acum. por ciudad
            </button>
            <ExportExcelButton
              filename="datos_panquecitas_vs_harina_pan"
              rows={panPoints}
              columns={[
                { header: "Período", value: (r) => r.label },
                { header: "Panquecitas (kg)", value: (r) => r.panquecitasKg },
                { header: "Harina PAN (kg)", value: (r) => r.harinaPanKg },
                { header: "Ratio acum. Cumaná (%)", value: (r) => r.ratioCumanaAcum ?? "" },
                { header: "Ratio acum. Barquisimeto (%)", value: (r) => r.ratioCabudareAcum ?? "" },
              ]}
            />
          </div>
        </CardHeader>
        <CardContent>
          {panPoints.length > 0 ? (
            <PanVsHarinaPanChart data={panPoints} showRatioCiudades={ratioPorCiudadPan} />
          ) : (
            <div className="h-[300px] flex items-center justify-center text-slate-400">
              <div className="text-center">
                <p className="text-4xl mb-2">📊</p>
                <p>Sin datos de Panquecitas o Harina PAN todavía.</p>
                <p className="text-xs mt-1">Carga Radar de ambos productos (Panquecitas y Harina PAN).</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>


    </div>
  );
}
