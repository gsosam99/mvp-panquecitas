import type { Metadata } from "next";
import Link from "next/link";
import { fijarRango, rangoPorDefecto } from "@/lib/rango";
import { requireDashboardRole } from "@/lib/session";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { getCiudadesConProxy, getHarinaPanCiudad, getPerfilPiloto } from "@/lib/bqto-queries";
import {
  CIUDAD_FIJA,
  CIUDADES,
  CIUDADES_COMPLETAS,
  MESES_PROYECCION,
  META_PCT,
  esCiudadCompleta,
  esGigante,
  proyeccionPorTipo,
  resumenBqto,
  resumenCombinado,
  sumarEscenarios,
  ZONAS_VARIABLES,
  type BqtoFila,
  type BqtoResumen,
  type CiudadCompleta,
  type ClienteZona,
  type EscenarioProyeccion,
  type FilaTipoProyeccion,
  type ReferenciaActivacion,
} from "@/lib/bqto-completo";

export const metadata: Metadata = { title: "Ciudades completas — Panquecitas" };

// Módulo aparte de DIENN (24-09-2026): ratios de ciudades completas con la
// Harina PAN del proxy de toda la ciudad — Barquisimeto, Guanare, Maracay,
// Barcelona, Acarigua y Cumaná — y la combinación Cumaná + una zona variable
// (25-09-2026). No sale en el Dashboard principal ni se mezcla con los datos
// del piloto. El cálculo vive en src/lib/bqto-completo.ts.
//
// La proyección usa el perfil del piloto POR TIPO DE CLIENTE (27-09-2026) y
// muestra aparte a los clientes "gigantes", que no tienen equivalente en el
// piloto.

type Vista = CiudadCompleta | "ambas";

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

const kg = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 0 });
const pct = (n: number) => n.toLocaleString("es-VE", { maximumFractionDigits: 1 });
const mes = (yyyymm: string) => `${MESES[Number(yyyymm.slice(5, 7)) - 1] ?? yyyymm} ${yyyymm.slice(0, 4)}`;

const COLOR_META = "#16a34a";
const COLOR_PROYECCION = "#1a65bd";

interface Escenario {
  referencia: string;
  poblacion: string;
  e: EscenarioProyeccion;
}

interface FilaMeta {
  label: string;
  clientes: number;
  panMes: number;
  destacada?: boolean;
}

interface Detalle {
  titulo: string;
  filas: FilaTipoProyeccion[];
}

/** Barra horizontal rotulada con su kg; el ancho es relativo a `max`. */
function Barra({ valor, max, color, texto }: { valor: number; max: number; color: string; texto: string }) {
  // Se escala al 75% del ancho para que el rótulo quepa a la derecha de la barra más larga.
  const ancho = max > 0 ? Math.max(0.5, (valor / max) * 75) : 0;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <div className="h-5 rounded shrink-0" style={{ width: `${ancho}%`, background: color }} />
      <span className="text-xs font-semibold text-slate-700 whitespace-nowrap">{texto}</span>
    </div>
  );
}

/**
 * Las poblaciones que se proyectan: todos y foco, y cada una sin gigantes si
 * la zona los tiene (si no, serían filas repetidas).
 */
function poblaciones(clientes: ClienteZona[], umbral: number): { poblacion: string; clientes: ClienteZona[] }[] {
  const sinGigantes = clientes.filter((c) => !esGigante(c, umbral));
  const hayGigantes = sinGigantes.length < clientes.length;
  return [
    { poblacion: "Todos los clientes", clientes },
    ...(hayGigantes ? [{ poblacion: "Todos, sin gigantes", clientes: sinGigantes }] : []),
    { poblacion: "Segmentos foco", clientes: clientes.filter((c) => c.foco) },
    ...(hayGigantes ? [{ poblacion: "Foco, sin gigantes", clientes: sinGigantes.filter((c) => c.foco) }] : []),
  ];
}

function CajaReferencia({ referencia: ref }: { referencia: ReferenciaActivacion }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-2">{ref.etiqueta}</p>
      <div className="space-y-1 text-sm">
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Activación total</span>
          <span className="font-bold text-slate-900">
            {pct(ref.activacionPct)}%{" "}
            <span className="text-xs font-normal text-slate-400">
              ({ref.activos.toLocaleString("es-VE")} de {ref.cartera.toLocaleString("es-VE")})
            </span>
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-slate-500">Panquecitas por cliente activo (promedio)</span>
          <span className="font-bold text-slate-900">{pct(ref.kgPorActivoMes)} kg/mes</span>
        </div>
      </div>
    </div>
  );
}

function TablaDetalle({ detalle }: { detalle: Detalle }) {
  return (
    <details className="rounded-lg border border-slate-200">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-slate-900">
        {detalle.titulo}
      </summary>
      <div className="overflow-x-auto px-3 pb-3">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b text-left uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-3 font-semibold">Tipo de cliente</th>
              <th className="py-2 pr-3 font-semibold text-right">Clientes</th>
              <th className="py-2 pr-3 font-semibold text-right">Harina PAN / mes</th>
              <th className="py-2 pr-3 font-semibold text-right">Meta 4% / mes</th>
              <th className="py-2 pr-3 font-semibold text-right">% a activar (el del piloto)</th>
              <th className="py-2 pr-3 font-semibold text-right">kg / activo / mes</th>
              <th className="py-2 pr-3 font-semibold text-right">Clientes activados</th>
              <th className="py-2 pr-3 font-semibold text-right">Volumen / mes</th>
              <th className="py-2 font-semibold text-right">% de la meta</th>
            </tr>
          </thead>
          <tbody>
            {detalle.filas.map((f) => (
              <tr key={f.tipo} className={`border-b last:border-0 ${f.conPerfil ? "" : "text-slate-400"}`}>
                <td className="py-1.5 pr-3">
                  {f.tipo}
                  {!f.conPerfil && <span className="ml-1">(sin perfil en el piloto)</span>}
                </td>
                <td className="py-1.5 pr-3 text-right">{f.clientes.toLocaleString("es-VE")}</td>
                <td className="py-1.5 pr-3 text-right">{kg(f.panMes)} kg</td>
                <td className="py-1.5 pr-3 text-right" style={{ color: COLOR_META }}>
                  {kg(f.metaMes)} kg
                </td>
                <td className="py-1.5 pr-3 text-right">
                  {f.conPerfil ? (
                    <>
                      {pct(f.activacionPct)}%
                      {f.carteraPiloto > 0 && (
                        <span className="text-slate-400">
                          {" "}
                          ({f.activosPiloto} de {f.carteraPiloto})
                        </span>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-1.5 pr-3 text-right">{f.conPerfil ? pct(f.kgPorActivoMes) : "—"}</td>
                <td className="py-1.5 pr-3 text-right">{kg(f.activados)}</td>
                <td className="py-1.5 pr-3 text-right font-semibold" style={{ color: COLOR_PROYECCION }}>
                  {kg(f.kgMes)} kg
                </td>
                <td className="py-1.5 text-right">{f.metaMes > 0 ? `${pct((f.kgMes / f.metaMes) * 100)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function VistaResumen({
  nombre,
  r,
  filasMeta,
  referencias,
  escenarios,
  detalles,
  gigantes,
}: {
  nombre: string;
  r: BqtoResumen;
  filasMeta: FilaMeta[];
  referencias: ReferenciaActivacion[];
  escenarios: Escenario[];
  detalles: Detalle[];
  gigantes: ClienteZona[];
}) {
  const maxBarra = Math.max(0, ...escenarios.flatMap(({ e }) => [e.metaMes, e.kgMes]));
  const metaGigantesMes = gigantes.reduce((s, c) => s + c.panMes, 0) * META_PCT;
  const metaTotalMes = r.promedioMesKg * META_PCT;

  return (
    <>
      {/* ── 1. Venta de Harina PAN ───────────────────────────────── */}
      <div className="grid gap-4 md:grid-cols-3">
        <KpiCard
          title={`Harina PAN del año de referencia · ${nombre}`}
          value={`${kg(r.totalKg)} kg`}
          annotation={[
            `${mes(r.desde)} a ${mes(r.hasta)}`,
            `${pct(r.totalKg / 1000)} Ton · ${r.clientes.toLocaleString("es-VE")} clientes`,
          ]}
          product="pan"
        />
        <KpiCard title="Proxy mensual" value={`${kg(r.promedioMesKg)} kg`} product="pan" />
        <KpiCard title="Proxy por día hábil" value={`${kg(r.promedioDiaKg)} kg`} product="pan" />
      </div>

      {/* ── 2. Meta del 4% ───────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Meta 4% — {nombre}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Población</th>
                  <th className="py-2 pr-4 font-semibold text-right">Clientes</th>
                  <th className="py-2 pr-4 font-semibold text-right">Harina PAN / mes</th>
                  <th className="py-2 pr-4 font-semibold text-right">Meta 4% / mes</th>
                  <th className="py-2 font-semibold text-right">Meta 4% · {MESES_PROYECCION} meses</th>
                </tr>
              </thead>
              <tbody>
                {filasMeta.map((f) => (
                  <tr key={f.label} className={`border-b last:border-0 ${f.destacada ? "bg-slate-50" : ""}`}>
                    <td className={`py-2 pr-4 text-slate-900 ${f.destacada ? "font-bold" : "font-medium"}`}>
                      {f.label}
                    </td>
                    <td className="py-2 pr-4 text-right">{f.clientes.toLocaleString("es-VE")}</td>
                    <td className="py-2 pr-4 text-right">{kg(f.panMes)} kg</td>
                    <td className="py-2 pr-4 text-right font-bold" style={{ color: COLOR_META }}>
                      {kg(f.panMes * META_PCT)} kg
                    </td>
                    <td className="py-2 text-right font-bold" style={{ color: COLOR_META }}>
                      {kg(f.panMes * META_PCT * MESES_PROYECCION)} kg
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── 2b. Clientes gigantes ────────────────────────────────── */}
      {gigantes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              Clientes gigantes — {gigantes.length} {gigantes.length === 1 ? "cliente" : "clientes"},{" "}
              {pct(metaTotalMes > 0 ? (metaGigantesMes / metaTotalMes) * 100 : 0)}% de la meta
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4 font-semibold">Cliente</th>
                    <th className="py-2 pr-4 font-semibold">Tipo</th>
                    <th className="py-2 pr-4 font-semibold text-right">Harina PAN / mes</th>
                    <th className="py-2 font-semibold text-right">Meta 4% / mes</th>
                  </tr>
                </thead>
                <tbody>
                  {[...gigantes]
                    .sort((a, b) => b.panMes - a.panMes)
                    .map((c) => (
                      <tr key={`${c.ciudad}|${c.sap_code}`} className="border-b last:border-0">
                        <td className="py-2 pr-4 font-medium text-slate-900">
                          {c.nombre} <span className="text-xs text-slate-400">({c.sap_code})</span>
                        </td>
                        <td className="py-2 pr-4 text-slate-500">{c.tipo}</td>
                        <td className="py-2 pr-4 text-right">{kg(c.panMes)} kg</td>
                        <td className="py-2 text-right font-semibold" style={{ color: COLOR_META }}>
                          {kg(c.panMes * META_PCT)} kg
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── 3. Proyección con el perfil del piloto ───────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Proyección: si se activa {nombre} como el piloto, ¿cuánto daría?</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className={`grid gap-4 ${referencias.length > 2 ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
            {referencias.map((ref) => (
              <CajaReferencia key={ref.etiqueta} referencia={ref} />
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3 font-semibold">Perfil de</th>
                  <th className="py-2 pr-3 font-semibold">Población</th>
                  <th className="py-2 pr-3 font-semibold text-right">Clientes</th>
                  <th className="py-2 pr-3 font-semibold text-right">Activación</th>
                  <th className="py-2 pr-3 font-semibold text-right">Clientes activados</th>
                  <th className="py-2 pr-3 font-semibold text-right">Volumen / mes</th>
                  <th className="py-2 pr-3 font-semibold text-right">Meta 4% / mes</th>
                  <th className="py-2 pr-3 font-semibold text-right">% de la meta</th>
                  <th className="py-2 pr-3 font-semibold text-right">Volumen {MESES_PROYECCION} meses</th>
                  <th className="py-2 font-semibold text-right">Meta {MESES_PROYECCION} meses</th>
                </tr>
              </thead>
              <tbody>
                {escenarios.map(({ referencia, poblacion, e }) => (
                  <tr key={`${referencia}|${poblacion}`} className="border-b last:border-0">
                    <td className="py-2 pr-3 text-slate-500">{referencia}</td>
                    <td className="py-2 pr-3 font-medium text-slate-900">{poblacion}</td>
                    <td className="py-2 pr-3 text-right">{e.clientesBase.toLocaleString("es-VE")}</td>
                    <td className="py-2 pr-3 text-right">{pct(e.activacionPct)}%</td>
                    <td className="py-2 pr-3 text-right">{e.clientesActivados.toLocaleString("es-VE")}</td>
                    <td className="py-2 pr-3 text-right font-bold" style={{ color: COLOR_PROYECCION }}>
                      {kg(e.kgMes)} kg
                    </td>
                    <td className="py-2 pr-3 text-right" style={{ color: COLOR_META }}>
                      {kg(e.metaMes)} kg
                    </td>
                    <td className="py-2 pr-3 text-right font-bold">{pct(e.pctMeta)}%</td>
                    <td className="py-2 pr-3 text-right font-bold" style={{ color: COLOR_PROYECCION }}>
                      {kg(e.kgPeriodo)} kg
                    </td>
                    <td className="py-2 text-right" style={{ color: COLOR_META }}>
                      {kg(e.metaPeriodo)} kg
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Comparación visual mensual: meta 4% vs. volumen proyectado. */}
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ background: COLOR_META }} /> Meta 4% / mes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-sm" style={{ background: COLOR_PROYECCION }} /> Volumen proyectado /
                mes
              </span>
            </div>
            {escenarios.map(({ referencia, poblacion, e }) => (
              <div key={`barra|${referencia}|${poblacion}`} className="space-y-1">
                <p className="text-sm font-medium text-slate-900">
                  {poblacion} <span className="font-normal text-slate-500">· perfil de {referencia}</span>
                </p>
                <Barra valor={e.metaMes} max={maxBarra} color={COLOR_META} texto={`${kg(e.metaMes)} kg`} />
                <Barra
                  valor={e.kgMes}
                  max={maxBarra}
                  color={COLOR_PROYECCION}
                  texto={`${kg(e.kgMes)} kg · ${pct(e.pctMeta)}% de la meta`}
                />
              </div>
            ))}
          </div>

          <div className="space-y-2">
            {detalles.map((d) => (
              <TablaDetalle key={d.titulo} detalle={d} />
            ))}
          </div>

        </CardContent>
      </Card>
    </>
  );
}

export default async function CiudadesCompletasPage({
  searchParams,
}: {
  searchParams: Promise<{ ciudad?: string; con?: string }>;
}) {
  await requireDashboardRole("DIENN");

  // El perfil de la cartera se mide sobre todo lo transcurrido del MVP.
  fijarRango(rangoPorDefecto());

  const { ciudad: param, con: paramCon } = await searchParams;
  const vista: Vista = param === "ambas" ? "ambas" : esCiudadCompleta(param) ? param : "barquisimeto";
  // Zona que acompaña a Cumaná en la combinación.
  const con: CiudadCompleta =
    esCiudadCompleta(paramCon) && ZONAS_VARIABLES.includes(paramCon) ? paramCon : "barquisimeto";

  // Solo se leen las filas de las ciudades que se muestran: el proxy de una
  // ciudad completa son decenas de miles de filas.
  const visibles: CiudadCompleta[] = vista === "ambas" ? [CIUDAD_FIJA, con] : [vista];
  const [{ referencias: refs, umbralGiganteMes }, conProxy, ...filasVisibles] = await Promise.all([
    getPerfilPiloto(),
    getCiudadesConProxy(),
    ...visibles.map(getHarinaPanCiudad),
  ]);
  const filasPorCiudad: Partial<Record<CiudadCompleta, BqtoFila[]>> = Object.fromEntries(
    visibles.map((c, i) => [c, filasVisibles[i]])
  );
  const resumenes: Partial<Record<CiudadCompleta, BqtoResumen | null>> = Object.fromEntries(
    visibles.map((c, i) => [c, resumenBqto(filasVisibles[i])])
  );

  // El perfil "propio" de una ciudad: el de su sector piloto si lo tiene; si
  // no, el del piloto total (DIENN, 25-09-2026).
  const refPropia = (c: CiudadCompleta): ReferenciaActivacion => {
    const sector = CIUDADES_COMPLETAS[c].sector;
    return sector ? refs[sector] : refs.total;
  };

  const nombreFija = CIUDADES_COMPLETAS[CIUDAD_FIJA].nombre;
  const nombreCombo = `${nombreFija} + ${CIUDADES_COMPLETAS[con].nombre}`;
  const pestanas: { vista: Vista; label: string; href: string }[] = [
    ...CIUDADES.map((c) => ({
      vista: c as Vista,
      label: CIUDADES_COMPLETAS[c].nombre,
      href: `/bqto-completo?ciudad=${c}`,
    })),
    { vista: "ambas", label: `${nombreFija} + zona`, href: `/bqto-completo?ciudad=ambas&con=${con}` },
  ];

  let contenido: React.ReactNode;
  if (vista === "ambas") {
    const combo: CiudadCompleta[] = [CIUDAD_FIJA, con];
    const cargadas = combo.filter((c) => resumenes[c]);
    const faltan = combo.filter((c) => !resumenes[c]);
    const r = resumenCombinado(combo.map((c) => filasPorCiudad[c] ?? []));

    // Cumaná queda fija; la otra zona se elige aquí.
    const selectorZona = (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-500">{nombreFija} +</span>
        {ZONAS_VARIABLES.map((z) => (
          <Link
            key={z}
            href={`/bqto-completo?ciudad=ambas&con=${z}`}
            className={`px-2.5 py-1 rounded-md border text-sm transition-colors ${
              z === con
                ? "bg-slate-900 text-white border-slate-900"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            {CIUDADES_COMPLETAS[z].nombre}
            {!conProxy.has(z) && <span className="ml-1 text-xs opacity-70">(sin datos)</span>}
          </Link>
        ))}
      </div>
    );

    if (!r) {
      contenido = (
        <>
          {selectorZona}
          <Alert>
            <AlertDescription>Todavía no está cargada ninguna de las dos: {nombreCombo}.</AlertDescription>
          </Alert>
        </>
      );
    } else {
      const cadaUna = `cada ciudad la suya (${cargadas
        .map((c) => `${CIUDADES_COMPLETAS[c].nombre} con ${refPropia(c).etiqueta}`)
        .join(", ")})`;
      // Las poblaciones se arman con los clientes de las dos ciudades; "cada
      // ciudad la suya" proyecta cada ciudad con su perfil y suma el resultado.
      const escenarios: Escenario[] = [
        ...poblaciones(r.porCliente, umbralGiganteMes).map((p) => ({
          referencia: refs.total.etiqueta,
          poblacion: p.poblacion,
          e: proyeccionPorTipo(p.clientes, refs.total).e,
        })),
        ...poblaciones(r.porCliente, umbralGiganteMes).map((p) => ({
          referencia: cadaUna,
          poblacion: p.poblacion,
          e: sumarEscenarios(
            cargadas.map((c) =>
              proyeccionPorTipo(
                p.clientes.filter((x) => x.ciudad === c),
                refPropia(c)
              ).e
            )
          ),
        })),
      ];
      const referencias = [refs.total, ...cargadas.map(refPropia)].filter(
        (ref, i, arr) => arr.findIndex((x) => x.etiqueta === ref.etiqueta) === i
      );
      contenido = (
        <>
          {selectorZona}
          {faltan.length > 0 && (
            <Alert>
              <AlertDescription>
                Falta cargar {faltan.map((c) => CIUDADES_COMPLETAS[c].nombre).join(", ")}: la suma solo incluye{" "}
                {cargadas.map((c) => CIUDADES_COMPLETAS[c].nombre).join(", ")}.
              </AlertDescription>
            </Alert>
          )}
          <VistaResumen
            nombre={nombreCombo}
            r={r}
            filasMeta={[
              ...cargadas.flatMap((c) => {
                const rc = resumenes[c]!;
                const nombre = CIUDADES_COMPLETAS[c].nombre;
                return [
                  { label: `${nombre} · todos los clientes`, clientes: rc.clientes, panMes: rc.promedioMesKg },
                  { label: `${nombre} · segmentos foco`, clientes: rc.clientesFoco, panMes: rc.promedioMesFocoKg },
                ];
              }),
              { label: "Total · todos los clientes", clientes: r.clientes, panMes: r.promedioMesKg, destacada: true },
              { label: "Total · segmentos foco", clientes: r.clientesFoco, panMes: r.promedioMesFocoKg, destacada: true },
            ]}
            referencias={referencias}
            escenarios={escenarios}
            detalles={[
              {
                titulo: `Detalle por tipo — ${nombreCombo} con el perfil de ${refs.total.etiqueta}`,
                filas: proyeccionPorTipo(r.porCliente, refs.total).filas,
              },
              ...cargadas.map((c) => ({
                titulo: `Detalle por tipo — ${CIUDADES_COMPLETAS[c].nombre} con el perfil de ${refPropia(c).etiqueta}`,
                filas: proyeccionPorTipo(resumenes[c]!.porCliente, refPropia(c)).filas,
              })),
            ]}
            gigantes={r.porCliente.filter((c) => esGigante(c, umbralGiganteMes))}
          />
        </>
      );
    }
  } else {
    const r = resumenes[vista];
    const { nombre, sector } = CIUDADES_COMPLETAS[vista];
    const referencias = sector ? [refs.total, refs[sector]] : [refs.total];
    contenido = !r ? (
      <Alert>
        <AlertDescription>
          No hay Harina PAN de {nombre} en el proxy. Pon su código de categoría en Productos y sube el CSV en{" "}
          <Link href="/proxy" className="font-medium underline underline-offset-2">
            Carga Proxy
          </Link>
          .
        </AlertDescription>
      </Alert>
    ) : (
      <>
        <VistaResumen
          nombre={nombre}
          r={r}
          filasMeta={[
            { label: "Todos los clientes", clientes: r.clientes, panMes: r.promedioMesKg },
            { label: "Segmentos foco", clientes: r.clientesFoco, panMes: r.promedioMesFocoKg },
          ]}
          referencias={referencias}
          escenarios={referencias.flatMap((ref) =>
            poblaciones(r.porCliente, umbralGiganteMes).map((p) => ({
              referencia: ref.etiqueta,
              poblacion: p.poblacion,
              e: proyeccionPorTipo(p.clientes, ref).e,
            }))
          )}
          detalles={referencias.map((ref) => ({
            titulo: `Detalle por tipo — ${nombre} con el perfil de ${ref.etiqueta}`,
            filas: proyeccionPorTipo(r.porCliente, ref).filas,
          }))}
          gigantes={r.porCliente.filter((c) => esGigante(c, umbralGiganteMes))}
        />
      </>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Ciudades completas</h1>
      </div>

      <nav className="flex flex-wrap gap-2">
        {pestanas.map((p) => {
          const activa = p.vista === vista;
          const sinDatos = p.vista !== "ambas" && !conProxy.has(p.vista);
          return (
            <Link
              key={p.vista}
              href={p.href}
              className={`px-3 py-1.5 rounded-md text-sm font-medium border transition-colors ${
                activa
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {p.label}
              {sinDatos && <span className="ml-1 text-xs opacity-70">(sin datos)</span>}
            </Link>
          );
        })}
      </nav>


      {contenido}
    </div>
  );
}
