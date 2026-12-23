"use client";

import { useState } from "react";
import { ClientesInactivosSegmentos } from "@/components/dashboard/ClientesInactivosSegmentos";
import { ClientesSinRecompra } from "@/components/dashboard/ClientesSinRecompra";
import { CruceMercaderistaRadar } from "@/components/dashboard/CruceMercaderistaRadar";
import { FiltroFechas } from "@/components/dashboard/FiltroFechas";
import type { ClientesSinRecompraResult } from "@/lib/clientes-sin-recompra-utils";
import type { CruceInventarioRadarResult } from "@/lib/cruce-mercaderista-radar";
import type { ActivacionAjustadaResult } from "@/lib/dienn-queries";
import type { Rango } from "@/lib/rango";
import type { Sector } from "@/lib/sectors";

type Corte = "TOTAL" | Sector;

/** Las tablas de detalle por cliente y por segmento, fuera del Dashboard. */
export function DesgloseDataClient({
  clientesSinRecompra,
  cruce,
  activacion,
  sectorLabels,
  rango,
  rangoBase,
}: {
  clientesSinRecompra: ClientesSinRecompraResult;
  cruce: CruceInventarioRadarResult;
  activacion: Record<Corte, ActivacionAjustadaResult>;
  sectorLabels: Record<Sector, string>;
  rango: Rango;
  rangoBase: Rango;
}) {
  const [corte, setCorte] = useState<Corte>("TOTAL");
  const cortes: { key: Corte; label: string }[] = [
    { key: "TOTAL", label: "Total" },
    { key: "cumana", label: sectorLabels.cumana },
    { key: "barquisimeto", label: sectorLabels.barquisimeto },
  ];
  const filtroTexto = corte === "TOTAL" ? "Total" : sectorLabels[corte];

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-4">Desglose Data</h1>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-6 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {cortes.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={corte === key}
              onClick={() => setCorte(key)}
              className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                corte === key
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <FiltroFechas key={`${rango.desde}|${rango.hasta}`} rango={rango} base={rangoBase} />
      </div>

      <ClientesSinRecompra
        data={clientesSinRecompra}
        sector={corte}
        filtroTexto={filtroTexto}
        sectorLabels={sectorLabels}
      />
      <ClientesInactivosSegmentos
        data={activacion[corte]}
        porCiudad={cortes.map(({ key, label }) => ({ label, data: activacion[key] }))}
        filtroTexto={filtroTexto}
      />
      <CruceMercaderistaRadar data={cruce} sector={corte} filtroTexto={filtroTexto} sectorLabels={sectorLabels} />
    </div>
  );
}
