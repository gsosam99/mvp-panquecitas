"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { ExportExcelButton } from "@/components/dashboard/ExportExcelButton";
import type { ExcelColumn } from "@/lib/export-excel";
import {
  META_RATIO_PCT,
  PROXY_VENTANA,
  mesesEntre,
  serieRatio,
  type MesProxy,
  type PuntoRatio,
} from "@/lib/proxy-calc";
import type { ProxyDashboardData } from "@/lib/proxy-queries";

// Ratio de Panquecitas contra el proxy de una categoría (DIENN, 17-12-2026).
// Reemplaza a los gráficos separados de Harina PAN 3M, baseline de PAN y
// Margarina/Mayonesa: un solo gráfico con selector de categoría.

const NOMBRES_MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function etiquetaMes(mes: string): string {
  const [y, m] = mes.split("-");
  return `${NOMBRES_MES[Number(m) - 1]}-${y.slice(2)}`;
}

function etiquetaDia(dia: string): string {
  const [, m, d] = dia.split("-");
  return `${d}/${m}`;
}

const kg = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 0 });
const pct = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("es-VE", { maximumFractionDigits: 1 })}%`);

/**
 * Tope del eje de %. Un día con poquísima Harina PAN da un ratio altísimo
 * (73 % el 07-08-2026) y aplastaba la línea acumulada contra el cero. El eje se
 * ajusta al 90 % de los días; el pico se corta arriba y su valor sale en el tooltip.
 */
function topePct(puntos: readonly PuntoGrafico[]): number {
  const dias = puntos.map((p) => p.ratioDiaRedondo ?? 0).sort((a, b) => a - b);
  const p90 = dias[Math.floor((dias.length - 1) * 0.9)] ?? 0;
  const acum = Math.max(0, ...puntos.map((p) => p.ratioAcumRedondo ?? 0));
  return Math.ceil(Math.max(META_RATIO_PCT * 2, p90, acum * 1.2));
}

interface PuntoGrafico extends PuntoRatio {
  label: string;
  ratioDiaRedondo: number | null;
  ratioAcumRedondo: number | null;
}

const Grafico = dynamic(
  async () => {
    const { ResponsiveContainer, ComposedChart, CartesianGrid, XAxis, YAxis, Tooltip, Legend, Bar, Line, ReferenceLine } =
      await import("recharts");

    function GraficoInner({ puntos, proxyKgDia }: { puntos: PuntoGrafico[]; proxyKgDia: number }) {
      const metaKg = (proxyKgDia * META_RATIO_PCT) / 100;
      return (
        <ResponsiveContainer width="100%" height={360}>
          <ComposedChart data={puntos} margin={{ top: 20, right: 20, left: 10, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#64748b" }} minTickGap={12} />
            {/* Los dos ejes arrancan en 0: un día con más devoluciones que ventas
                no dibuja barra (mismo criterio que el gráfico de efectividad,
                DIENN 18-09-2026), pero sí resta en el ratio acumulado. */}
            <YAxis
              yAxisId="kg"
              tick={{ fontSize: 12, fill: "#64748b" }}
              domain={[0, (max: number) => Math.max(max, metaKg * 1.1)]}
              tickFormatter={(v: number) => kg(v)}
              allowDataOverflow
              width={56}
            />
            <YAxis
              yAxisId="pct"
              orientation="right"
              tick={{ fontSize: 12, fill: "#64748b" }}
              tickFormatter={(v: number) => `${v}%`}
              domain={[0, topePct(puntos)]}
              allowDataOverflow
              width={44}
            />
            <Tooltip
              contentStyle={{ fontSize: 13, borderRadius: 8, border: "1px solid #e2e8f0" }}
              formatter={(value, name) => {
                const v = Number(value ?? 0);
                if (name === "panquecitasKg") return [`${v.toLocaleString("es-VE", { maximumFractionDigits: 1 })} kg`, "Panquecitas"];
                if (name === "ratioDiaRedondo") return [`${v}%`, "Ratio del día"];
                if (name === "ratioAcumRedondo") return [`${v}%`, "Ratio acumulado"];
                return [String(value ?? ""), String(name ?? "")];
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: 13 }}
              formatter={(value: string) =>
                value === "panquecitasKg"
                  ? "Panquecitas del día (kg)"
                  : value === "ratioDiaRedondo"
                    ? "Ratio del día (%)"
                    : value === "ratioAcumRedondo"
                      ? "Ratio acumulado (%)"
                      : value
              }
            />
            <ReferenceLine
              yAxisId="kg"
              y={metaKg}
              stroke="#16a34a"
              strokeWidth={2}
              strokeDasharray="6 4"
              label={{
                value: `Meta ${META_RATIO_PCT}%: ${kg(metaKg)} kg/día`,
                position: "insideTopLeft",
                fill: "#15803d",
                fontSize: 13,
                fontWeight: 600,
                stroke: "#ffffff",
                strokeWidth: 4,
                paintOrder: "stroke",
              }}
            />
            <Bar yAxisId="kg" dataKey="panquecitasKg" fill="#1a65bd" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Line
              yAxisId="pct"
              type="monotone"
              dataKey="ratioDiaRedondo"
              stroke="#94a3b8"
              strokeWidth={1.5}
              dot={{ r: 2, fill: "#94a3b8" }}
              connectNulls
              isAnimationActive={false}
            />
            <Line
              yAxisId="pct"
              type="monotone"
              dataKey="ratioAcumRedondo"
              stroke="#c2410c"
              strokeWidth={2.5}
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      );
    }
    return GraficoInner;
  },
  { ssr: false, loading: () => <div className="h-[360px] bg-slate-50 rounded-lg animate-pulse" /> }
);

export function Boton({
  activo,
  onClick,
  children,
  title,
}: {
  activo: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
        activo ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      }`}
    >
      {children}
    </button>
  );
}

const COLUMNAS_EXCEL: ExcelColumn<PuntoRatio>[] = [
  { header: "Día", value: (p) => p.dia, width: 12 },
  { header: "Día hábil", value: (p) => (p.esHabil ? "Sí" : "No"), width: 10 },
  { header: "Clientes en cartera", value: (p) => p.clientes, width: 18 },
  { header: "Panquecitas (kg)", value: (p) => Math.round(p.panquecitasKg * 10) / 10, width: 16 },
  { header: "Proxy del día (kg)", value: (p) => Math.round(p.proxyKg * 10) / 10, width: 18 },
  { header: "Ratio del día (%)", value: (p) => (p.ratioDiaPct === null ? "" : Math.round(p.ratioDiaPct * 10) / 10), width: 16 },
  { header: "Ratio acumulado (%)", value: (p) => (p.ratioAcumPct === null ? "" : Math.round(p.ratioAcumPct * 10) / 10), width: 18 },
];

/** De dónde sale el proxy: año de referencia (estándar o meses a mano) o Harina PAN de las mismas fechas. */
type ModoProxy = "estandar" | "manual" | "hpm";

/** El ratio que muestra el gráfico, para repetirlo en la tarjeta de volumen. */
export interface RatioElegido {
  pct: number;
  /** Contra qué se mide, p. ej. "proxy Harina PAN" o "Harina PAN mismas fechas". */
  etiqueta: string;
}

export function RatioProxyChart({
  data,
  sectorLabels,
  sectorInicial = null,
  onRatioChange,
}: {
  data: ProxyDashboardData;
  sectorLabels: Record<string, string>;
  /** Ciudad elegida en las pestañas del dashboard (null = total). */
  sectorInicial?: string | null;
  /** Avisa el ratio acumulado cada vez que cambia. Debe ser estable (un setState). */
  onRatioChange?: (ratio: RatioElegido | null) => void;
}) {
  const [categoria, setCategoria] = useState<string>(data.categorias[0]?.codigo ?? "");
  const [sector, setSector] = useState<string | null>(sectorInicial);
  const [soloFoco, setSoloFoco] = useState(true);
  const [soloRecompra, setSoloRecompra] = useState(false);
  // Sin categorías cargadas en el proxy, lo único que se puede comparar es la
  // Harina PAN de las mismas fechas.
  const hayProxy = data.categorias.some((c) => c.meses.length > 0);
  const [modo, setModo] = useState<ModoProxy>(hayProxy ? "estandar" : "hpm");
  const manual = modo === "manual";
  const hpm = modo === "hpm";
  const [mesesManual, setMesesManual] = useState<string[]>([]);
  const [verDetalle, setVerDetalle] = useState(false);

  const mesesVentana = useMemo(() => mesesEntre(PROXY_VENTANA.desde, PROXY_VENTANA.hasta), []);
  const categoriaSel = data.categorias.find((c) => c.codigo === categoria);
  const mesesConDato = new Set(categoriaSel?.meses ?? []);

  const serie = useMemo(
    () =>
      serieRatio(
        data.grupos,
        {
          sector,
          soloFoco,
          soloRecompraPanquecitas: soloRecompra,
          categoria,
          mesesManual: manual ? mesesManual : null,
          hpmSimultaneo: hpm,
        },
        data.desde,
        data.hasta ?? data.desde
      ),
    [data, sector, soloFoco, soloRecompra, categoria, manual, hpm, mesesManual]
  );

  const puntos: PuntoGrafico[] = useMemo(
    () =>
      data.hasta === null
        ? []
        : serie.puntos.map((p) => ({
            ...p,
            label: etiquetaDia(p.dia),
            ratioDiaRedondo: p.ratioDiaPct === null ? null : Math.round(p.ratioDiaPct * 10) / 10,
            ratioAcumRedondo: p.ratioAcumPct === null ? null : Math.round(p.ratioAcumPct * 10) / 10,
          })),
    [serie, data.hasta]
  );

  const proxyKgDia = serie.proxyKgDia;
  const nombreCategoria = hpm ? "Harina PAN" : (categoriaSel?.nombre ?? categoria);
  const sectores = Object.keys(sectorLabels);

  // La ciudad solo se nombra cuando no es la de las pestañas del dashboard.
  const ratioAcum = data.hasta === null ? null : serie.ratioAcumPct;
  const etiqueta =
    (hpm ? "Harina PAN mismas fechas" : `proxy ${nombreCategoria}${manual ? " (meses elegidos)" : ""}`) +
    (sector !== sectorInicial ? ` · ${sector === null ? "Total" : sectorLabels[sector]}` : "");
  useEffect(() => {
    onRatioChange?.(ratioAcum === null ? null : { pct: ratioAcum, etiqueta });
  }, [ratioAcum, etiqueta, onRatioChange]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {!hpm && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-500 mr-1">Categoría</span>
            {data.categorias.map((c) => (
              <Boton key={c.codigo} activo={c.codigo === categoria} onClick={() => setCategoria(c.codigo)}>
                {c.nombre}
              </Boton>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Ciudad</span>
          <Boton activo={sector === null} onClick={() => setSector(null)}>
            Total
          </Boton>
          {sectores.map((s) => (
            <Boton key={s} activo={sector === s} onClick={() => setSector(s)}>
              {sectorLabels[s]}
            </Boton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Segmentos</span>
          <Boton activo={soloFoco} onClick={() => setSoloFoco(true)} title="Sin los segmentos no foco (licorerías, mascotas, farmacias…)">
            Solo foco
          </Boton>
          <Boton activo={!soloFoco} onClick={() => setSoloFoco(false)}>
            Todos
          </Boton>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Clientes</span>
          <Boton activo={!soloRecompra} onClick={() => setSoloRecompra(false)}>
            Toda la cartera
          </Boton>
          <Boton
            activo={soloRecompra}
            onClick={() => setSoloRecompra(true)}
            title="Solo clientes que compraron Panquecitas en 2 días distintos o más; el proxy se calcula con esos mismos clientes"
          >
            Recompra Panquecitas
          </Boton>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Proxy</span>
          {hayProxy && (
            <>
              <Boton
                activo={modo === "estandar"}
                onClick={() => setModo("estandar")}
                title="Roll-over de 3 meses sobre dic-25 a dic-26, sin el mes más alto ni el más bajo"
              >
                Estándar
              </Boton>
              <Boton activo={manual} onClick={() => setModo("manual")} title="kg de los meses elegidos ÷ sus días hábiles">
                Elegir meses
              </Boton>
            </>
          )}
          <Boton
            activo={hpm}
            onClick={() => setModo("hpm")}
            title="Harina PAN de la Carga Radar de los mismos clientes y las mismas fechas"
          >
            Harina PAN mismas fechas
          </Boton>
          {!hayProxy && (
            <span className="text-xs text-amber-700 ml-2">
              Para el proxy del año de referencia faltan los códigos de categoría (Productos) o el CSV (Carga Proxy)
            </span>
          )}
        </div>
      </div>

      {manual && (
        <div className="flex flex-wrap items-center gap-1.5">
          {mesesVentana.map((m) => {
            const activo = mesesManual.includes(m);
            return (
              <button
                key={m}
                type="button"
                disabled={!mesesConDato.has(m)}
                onClick={() => setMesesManual((prev) => (activo ? prev.filter((x) => x !== m) : [...prev, m].sort()))}
                className={`px-2 py-1 rounded-md border text-xs transition-colors disabled:opacity-40 ${
                  activo ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {etiquetaMes(m)}
              </button>
            );
          })}
          {mesesManual.length === 0 && <span className="text-xs text-amber-700 ml-2">Elige al menos un mes</span>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tarjeta titulo="Ratio acumulado" valor={pct(serie.ratioAcumPct)} nota={`Meta ${META_RATIO_PCT}%`} destacado />
        <Tarjeta titulo={hpm ? "Harina PAN mismas fechas" : `Proxy ${nombreCategoria}`} valor={`${kg(proxyKgDia)} kg/día`} nota={hpm ? "Promedio del rango" : manual ? "Meses elegidos" : "Estándar"} />
        <Tarjeta titulo="Panquecitas acumulado" valor={`${kg(serie.panquecitasKgTotal)} kg`} nota={`contra ${kg(serie.proxyKgTotal)} kg de ${hpm ? "Harina PAN" : "proxy"}`} />
        <Tarjeta
          titulo="Clientes"
          valor={(serie.puntos[serie.puntos.length - 1]?.clientes ?? 0).toLocaleString("es-VE")}
          nota={soloRecompra ? "con recompra de Panquecitas" : "en cartera al último día"}
        />
      </div>

      {data.hasta === null ? (
        <p className="text-sm text-slate-500 py-8 text-center">
          No hay ventas de la Carga Radar en las fechas elegidas.
        </p>
      ) : (
        <Grafico puntos={puntos} proxyKgDia={proxyKgDia} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {hpm ? (
          <span />
        ) : (
          <button
            type="button"
            onClick={() => setVerDetalle((v) => !v)}
            className="text-xs font-medium text-slate-600 underline underline-offset-2"
          >
            {verDetalle ? "Ocultar el cálculo del proxy" : "Ver el cálculo del proxy mes a mes"}
          </button>
        )}
        <ExportExcelButton
          filename={`Ratio Panquecitas vs ${nombreCategoria}`}
          columns={COLUMNAS_EXCEL}
          rows={serie.puntos}
        />
      </div>

      {!hpm && verDetalle && serie.proxyHoy && <DetalleProxy meses={serie.proxyHoy.meses} kgDia={serie.proxyHoy.kgDia} manual={manual} />}
    </div>
  );
}

function Tarjeta({ titulo, valor, nota, destacado = false }: { titulo: string; valor: string; nota: string; destacado?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${destacado ? "border-orange-200 bg-orange-50" : "border-slate-200 bg-white"}`}>
      <p className="text-xs text-slate-500">{titulo}</p>
      <p className={`text-xl font-bold tabular-nums ${destacado ? "text-orange-700" : "text-slate-900"}`}>{valor}</p>
      <p className="text-xs text-slate-400">{nota}</p>
    </div>
  );
}

export function DetalleProxy({ meses, kgDia, manual }: { meses: MesProxy[]; kgDia: number; manual: boolean }) {
  return (
    <div className="rounded-lg border border-slate-200 overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-slate-600">
          <tr>
            <th className="text-left px-3 py-2 font-medium">Mes</th>
            <th className="text-right px-3 py-2 font-medium">kg</th>
            <th className="text-right px-3 py-2 font-medium">Días hábiles</th>
            <th className="text-right px-3 py-2 font-medium">kg/día</th>
            {!manual && <th className="text-right px-3 py-2 font-medium">Roll-over 3 meses</th>}
            {!manual && <th className="text-left px-3 py-2 font-medium"></th>}
          </tr>
        </thead>
        <tbody>
          {meses.map((m) => (
            <tr key={m.mes} className={`border-t border-slate-100 ${m.descartado ? "text-slate-400" : "text-slate-900"}`}>
              <td className="px-3 py-1.5">{etiquetaMes(m.mes)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{kg(m.kg)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{m.diasHabiles}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{kg(m.kgDia)}</td>
              {!manual && <td className="px-3 py-1.5 text-right tabular-nums">{m.rollOver === null ? "—" : kg(m.rollOver)}</td>}
              {!manual && (
                <td className="px-3 py-1.5">
                  {m.descartado === "max" ? "Descartado (más alto)" : m.descartado === "min" ? "Descartado (más bajo)" : ""}
                </td>
              )}
            </tr>
          ))}
          <tr className="border-t border-slate-200 font-semibold text-slate-900">
            <td className="px-3 py-2" colSpan={manual ? 3 : 4}>
              {manual ? "Proxy (kg de los meses ÷ sus días hábiles)" : "Proxy (promedio de los roll-over que quedan)"}
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{kg(kgDia)} kg/día</td>
            {!manual && <td />}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
