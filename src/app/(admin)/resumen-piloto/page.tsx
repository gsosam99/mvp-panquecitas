import type { Metadata } from "next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getResumenPiloto } from "@/lib/resumen-piloto-queries";
import { requireDashboardRole } from "@/lib/session";

export const metadata: Metadata = { title: "Resumen del Piloto — Panquecitas" };

export default async function ResumenPilotoPage() {
  // Solo DIENN: Administrador ve únicamente el Dashboard.
  await requireDashboardRole("DIENN");
  const resumen = await getResumenPiloto();
  const cartera = resumen.composicionCartera;
  const pct = (n: number) =>
    cartera.total > 0 ? (Math.round((n / cartera.total) * 1000) / 10).toLocaleString("es-VE") : "0";

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Resumen del Piloto</h1>
        <p className="text-slate-500 mt-1">
          Estructura comercial y tandas de incorporación de la cartera, calculado en vivo contra la base de datos.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 mb-6">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-slate-500">Total PDV (sectores piloto)</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-slate-900">{resumen.totalPdv}</p>
            <p className="text-xs text-slate-400 mt-1">
              {resumen.pdvEnCartera} en cartera · {resumen.pdvFueraDeCartera} marcados &quot;Fuera de cartera&quot;
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-slate-500">Grupos vendedores</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-slate-900">{resumen.gruposVendedores.length}</p>
            <p className="text-xs text-slate-400 mt-1">{resumen.gruposVendedores.join(", ") || "—"}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-slate-500">Vendedores (asesor encargado)</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-slate-900">{resumen.cantidadVendedores}</p>
            <p className="text-xs text-slate-400 mt-1">Nombres distintos en la columna &quot;Asesor Encargado&quot;.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-slate-500">Franquiciados — Cumaná</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-slate-900">{resumen.franquiciados}</p>
            <p className="text-xs text-slate-400 mt-1">
              Modelo indirecto de Cumaná (14-08 y 08-09). No cuentan como PDV, solo Pedido/Facturado.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-slate-500">Franquiciados — Cabudare</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold text-slate-900">{resumen.distribuidorasIntermediarias}</p>
            <p className="text-xs text-slate-400 mt-1">
              Modelo indirecto de Barquisimeto Este, grupo W05 (01-09). Mismo tratamiento: no cuentan como PDV.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Composición de la cartera</CardTitle>
          <p className="text-xs text-slate-400 mt-1">
            Sobre los {cartera.total} PDV en cartera (sin los &quot;Fuera de cartera&quot;). &quot;Mixto&quot; cuenta como
            Directo.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 mb-6">
            {[
              { label: "Modelo directo", n: cartera.directos },
              { label: "Modelo indirecto", n: cartera.indirectos },
              ...(cartera.sinEsquema > 0 ? [{ label: "Sin esquema cargado", n: cartera.sinEsquema }] : []),
            ].map((m) => (
              <div key={m.label} className="rounded-lg border border-slate-100 p-4">
                <p className="text-sm text-slate-500">{m.label}</p>
                <p className="text-2xl font-bold text-slate-900">
                  {m.n} <span className="text-base font-medium text-slate-500">· {pct(m.n)}%</span>
                </p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-4 font-medium">Segmento</th>
                  <th className="py-2 px-2 text-right font-medium">PDV</th>
                  <th className="py-2 px-2 text-right font-medium">% cartera</th>
                  <th className="py-2 px-2 text-right font-medium">Directos</th>
                  <th className="py-2 pl-2 text-right font-medium">Indirectos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cartera.segmentos.map((s) => (
                  <tr key={s.segmento}>
                    <td className="py-2 pr-4 text-slate-900">{s.segmento}</td>
                    <td className="py-2 px-2 text-right font-medium text-slate-900">{s.cantidad}</td>
                    <td className="py-2 px-2 text-right text-slate-700">{s.pct.toLocaleString("es-VE")}%</td>
                    <td className="py-2 px-2 text-right text-slate-700">{s.directos}</td>
                    <td className="py-2 pl-2 text-right text-slate-700">{s.indirectos}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 font-semibold text-slate-900">
                  <td className="py-2 pr-4">Total</td>
                  <td className="py-2 px-2 text-right">{cartera.total}</td>
                  <td className="py-2 px-2 text-right">100%</td>
                  <td className="py-2 px-2 text-right">{cartera.directos}</td>
                  <td className="py-2 pl-2 text-right">{cartera.indirectos}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>PDV por ciudad</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {resumen.porSector.map((s) => (
              <div key={s.sector} className="rounded-lg border border-slate-100 p-4">
                <div className="flex items-baseline justify-between">
                  <p className="font-medium text-slate-900">{s.label}</p>
                  <p className="text-2xl font-bold text-slate-900">{s.total}</p>
                </div>
                <div className="mt-3 space-y-1 text-sm text-slate-500">
                  <div className="flex justify-between">
                    <span>Directos</span>
                    <span className="font-medium text-slate-700">{s.directos}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Indirectos</span>
                    <span className="font-medium text-slate-700">{s.indirectos}</span>
                  </div>
                  {s.sinEsquema > 0 && (
                    <div className="flex justify-between">
                      <span>Sin esquema cargado</span>
                      <span className="font-medium text-slate-700">{s.sinEsquema}</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>PDV por tanda de incorporación</CardTitle>
          <p className="text-xs text-slate-400 mt-1">
            La tanda es CUÁNDO entró el cliente a la cartera; el esquema de atención es CÓMO se le atiende
            (Directo/Indirecto — &quot;Mixto&quot; cuenta como Directo) — son dos campos independientes. Por eso un
            PDV &quot;Indirecto&quot; en una ciudad no siempre coincide con el tamaño de la tanda
            &quot;Indirecto&quot; de esa ciudad: puede haber indirectos de otras tandas (p. ej. del Piloto original),
            o PDV de esta tanda sin el esquema cargado todavía en la Cartera de Clientes.
          </p>
        </CardHeader>
        <CardContent>
          <div className="divide-y divide-slate-100">
            {resumen.porCohorte.map((c) => (
              <div key={c.nombre} className="py-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{c.nombre}</p>
                    {c.desde && <p className="text-xs text-slate-400">Cuenta en el universo desde el {c.desde}</p>}
                  </div>
                  <p className="text-2xl font-bold text-slate-900">{c.cantidad}</p>
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  De estos: {c.directos} directos · {c.indirectos} indirectos
                  {c.sinEsquema > 0 && <> · {c.sinEsquema} sin esquema cargado</>}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
