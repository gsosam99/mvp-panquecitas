import type { Metadata } from "next";
import { requireDashboardRole } from "@/lib/session";
import { ProxyDropzone } from "@/components/admin/ProxyDropzone";
import { ProxyResumen } from "@/components/admin/ProxyResumen";
import { getCategoriasMapeadas, getProxyDashboard } from "@/lib/proxy-queries";
import { SECTOR_LABELS } from "@/lib/sectors";

export const metadata: Metadata = { title: "Carga Proxy — Panquecitas" };

export default async function ProxyPage() {
  // Solo DIENN: Administrador ve únicamente el Dashboard.
  await requireDashboardRole("DIENN");
  const [categorias, proxy] = await Promise.all([getCategoriasMapeadas(), getProxyDashboard()]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Carga Proxy</h1>
        <p className="text-slate-500 mt-1">
          Ventas mensuales del año de referencia (diciembre 2025 a diciembre 2026) por cliente y categoría, del reporte
          SAP de Venta Acumulada en CSV. Contra este proxy se mide Panquecitas en el dashboard: cada mes se pasa a kg por
          día hábil, se promedia con los dos meses anteriores y, de esos valores, se quitan el más alto y el más bajo.
        </p>
      </div>
      <ProxyDropzone categoriasMapeadas={categorias.map(({ codigo, nombre }) => ({ codigo, nombre }))} />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Proxy guardado</h2>
        <ProxyResumen data={proxy} sectorLabels={SECTOR_LABELS} />
      </section>
    </div>
  );
}
