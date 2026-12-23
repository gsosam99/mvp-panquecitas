import type { Metadata } from "next";
import { DesgloseDataClient } from "@/components/dashboard/DesgloseDataClient";
import { getClientesSinRecompra } from "@/lib/clientes-sin-recompra";
import { getCruceInventarioRadar } from "@/lib/cruce-mercaderista-radar";
import { getActivacionAjustada } from "@/lib/dienn-queries";
import { fijarRango, rangoDeParams, rangoPorDefecto } from "@/lib/rango";
import { requireDashboardRole } from "@/lib/session";
import { SECTOR_LABELS } from "@/lib/universe";

export const metadata: Metadata = { title: "Desglose Data — Panquecitas" };

export default async function DesgloseDataPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireDashboardRole("DIENN");
  const rango = rangoDeParams(await searchParams);
  // Antes de cualquier lectura: todas consultan el rango (ver src/lib/rango.ts).
  fijarRango(rango);

  const [clientesSinRecompra, cruce, total, cumana, barquisimeto] = await Promise.all([
    getClientesSinRecompra(),
    getCruceInventarioRadar(),
    getActivacionAjustada(),
    getActivacionAjustada("cumana"),
    getActivacionAjustada("barquisimeto"),
  ]);

  return (
    <DesgloseDataClient
      clientesSinRecompra={clientesSinRecompra}
      cruce={cruce}
      activacion={{ TOTAL: total, cumana, barquisimeto }}
      sectorLabels={SECTOR_LABELS}
      rango={rango}
      rangoBase={rangoPorDefecto()}
    />
  );
}
