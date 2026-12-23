"use client";

import { useMemo, useState } from "react";
import { Boton, DetalleProxy } from "@/components/dashboard/RatioProxyChart";
import { proxyEstandar } from "@/lib/proxy-calc";
import type { ProxyDashboardData } from "@/lib/proxy-queries";

/**
 * El proxy estándar que hoy usa el dashboard, por categoría, ciudad y
 * segmento, con su cálculo mes a mes. Solo cuenta la cartera vigente.
 */
export function ProxyResumen({ data, sectorLabels }: { data: ProxyDashboardData; sectorLabels: Record<string, string> }) {
  const [categoria, setCategoria] = useState(data.categorias[0]?.codigo ?? "");
  const [sector, setSector] = useState<string | null>(null);
  const [soloFoco, setSoloFoco] = useState(true);

  const proxy = useMemo(() => {
    const kgPorMes = new Map<string, number>();
    let clientes = 0;
    for (const g of data.grupos) {
      if (g.baja) continue;
      if (sector !== null && g.sector !== sector) continue;
      if (soloFoco && !g.foco) continue;
      clientes += g.clientes;
      for (const [mes, kg] of Object.entries(g.proxyKg[categoria] ?? {})) kgPorMes.set(mes, (kgPorMes.get(mes) ?? 0) + kg);
    }
    return { ...proxyEstandar(kgPorMes), clientes };
  }, [data, categoria, sector, soloFoco]);

  if (data.categorias.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        Ningún producto tiene código de categoría SAP todavía. Asígnalo en Productos para ver aquí su proxy.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {data.categorias.map((c) => (
            <Boton key={c.codigo} activo={c.codigo === categoria} onClick={() => setCategoria(c.codigo)}>
              {c.nombre} <span className="font-mono opacity-70">{c.codigo}</span>
            </Boton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Boton activo={sector === null} onClick={() => setSector(null)}>
            Total
          </Boton>
          {Object.keys(sectorLabels).map((s) => (
            <Boton key={s} activo={sector === s} onClick={() => setSector(s)}>
              {sectorLabels[s]}
            </Boton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Boton activo={soloFoco} onClick={() => setSoloFoco(true)}>
            Solo foco
          </Boton>
          <Boton activo={!soloFoco} onClick={() => setSoloFoco(false)}>
            Todos los segmentos
          </Boton>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        {proxy.clientes.toLocaleString("es-VE")} clientes de la cartera de hoy. Los meses sin venta cuentan como 0.
      </p>
      <DetalleProxy meses={proxy.meses} kgDia={proxy.kgDia} manual={false} />
    </div>
  );
}
