import {
  getCarteraPorSegmento,
  getConversionDegustaciones,
  getDetalleClientesPorSegmento,
  getMaterialPopPreciador,
  getMixProducto,
  getPanVsHarinaPan,
  getPenetracionRadarVsHpm,
  getPrecioCorrecto,
  getRankingVolumenPorSegmento,
  getRecompraFoco,
  getRecompraFranquiciados,
  getRunningVentas,
  getStockOut,
  getTotalFacturadoToneladas,
  getVolumenRadarAcumulado,
} from "@/lib/dienn-queries";
import { getComparativasProxy } from "@/lib/comparativas-proxy";
import { getCruceInventarioRadar } from "@/lib/cruce-mercaderista-radar";
import { getProxyDashboard } from "@/lib/proxy-queries";
import { fijarRango, rangoPorDefecto, type Rango } from "@/lib/rango";
import { resumirRotacion } from "@/lib/rotacion-utils";
import { SECTOR_LABELS, type Sector } from "@/lib/universe";
import { DiennDashboardClient, type SectorBundle } from "@/components/dashboard/DiennDashboardClient";

const SECTORES: Sector[] = ["cumana", "barquisimeto"];

async function getBundle(sector?: Sector): Promise<SectorBundle> {
  const [
    totalFacturadoToneladas,
    volumenRadarAcumulado,
    mixProducto,
    panVsHarinaPanClientes,
    panVsHarinaPanUniverso,
    runningVentas,
    recompraFoco,
    penetracionRadarVsHpm,
    stockOut,
    materialPopPreciador,
    detalleSegmentos,
    conversionDegustaciones,
    rankingSegmentos,
    recompraFranquiciados,
  ] = await Promise.all([
    getTotalFacturadoToneladas(sector),
    getVolumenRadarAcumulado(sector),
    getMixProducto(sector),
    getPanVsHarinaPan(sector, "clientes"),
    getPanVsHarinaPan(sector, "universo"),
    getRunningVentas(sector),
    getRecompraFoco(sector),
    getPenetracionRadarVsHpm(sector),
    getStockOut(sector),
    getMaterialPopPreciador(sector),
    getDetalleClientesPorSegmento(sector),
    getConversionDegustaciones(sector),
    getRankingVolumenPorSegmento(sector),
    getRecompraFranquiciados(sector),
  ]);

  return {
    totalFacturadoToneladas,
    volumenRadarAcumulado,
    mixProducto,
    panVsHarinaPan: { clientes: panVsHarinaPanClientes, universo: panVsHarinaPanUniverso },
    runningVentas,
    recompraFoco,
    penetracionRadarVsHpm,
    stockOut,
    materialPopPreciador,
    detalleSegmentos,
    conversionDegustaciones,
    rankingSegmentos,
    recompraFranquiciados,
  };
}

// Las pestañas de ciudad cambian en el cliente sin volver al servidor: aquí se
// precalculan los tres cortes (Total y cada ciudad). El filtro de fechas sí
// vuelve al servidor, porque los indicadores se recalculan con el rango.
export async function DiennStrategicDashboard({ rango }: { rango: Rango }) {
  // Antes de cualquier lectura: todas consultan el rango (ver src/lib/rango.ts).
  fijarRango(rango);

  const [total, cumana, barquisimeto, carteraPorSegmento, precioCorrecto, comparativas, cruce, proxy] =
    await Promise.all([
      getBundle(undefined),
      getBundle("cumana"),
      getBundle("barquisimeto"),
      getCarteraPorSegmento(),
      getPrecioCorrecto(),
      getComparativasProxy(),
      getCruceInventarioRadar(),
      getProxyDashboard(),
    ]);

  const inventarioCalle = (sector?: Sector) => {
    const { coberturaDias, pdvValidos } = resumirRotacion(
      sector ? cruce.filas.filter((f) => f.sector === sector) : cruce.filas
    );
    return { coberturaDias, pdvValidos };
  };

  return (
    <DiennDashboardClient
      bundles={{ TOTAL: total, cumana, barquisimeto }}
      sectorLabels={SECTOR_LABELS}
      pilotSectors={SECTORES}
      carteraPorSegmento={carteraPorSegmento}
      precioCorrecto={precioCorrecto}
      comparativas={comparativas}
      inventarioCalle={{
        TOTAL: inventarioCalle(),
        cumana: inventarioCalle("cumana"),
        barquisimeto: inventarioCalle("barquisimeto"),
      }}
      proxy={proxy}
      rango={rango}
      rangoBase={rangoPorDefecto()}
    />
  );
}
