"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { IndicadorCarga } from "@/components/ui/indicador-carga";
import type { Rango } from "@/lib/rango";

// Filtro de fechas de los módulos de DIENN. El rango va en la URL
// (?desde=&hasta=) y el servidor recalcula ventas e indicadores con él: no es
// un recorte de los gráficos ya dibujados.

const CAMPO =
  "rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200";

export function FiltroFechas({
  rango,
  base,
}: {
  rango: Rango;
  /** Rango por defecto: todo lo transcurrido del MVP. */
  base: Rango;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [cargando, iniciar] = useTransition();
  const [desde, setDesde] = useState(rango.desde);
  const [hasta, setHasta] = useState(rango.hasta);

  const navegar = (nuevo: Rango | null) => {
    const q = new URLSearchParams(params.toString());
    if (nuevo) {
      q.set("desde", nuevo.desde);
      q.set("hasta", nuevo.hasta);
    } else {
      q.delete("desde");
      q.delete("hasta");
    }
    const texto = q.toString();
    iniciar(() => router.push(texto ? `${pathname}?${texto}` : pathname, { scroll: false }));
  };

  const invalido = !desde || !hasta || desde > hasta;
  const sinCambios = desde === rango.desde && hasta === rango.hasta;
  const esTodo = rango.desde === base.desde && rango.hasta === base.hasta;

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalido) navegar({ desde, hasta });
      }}
    >
      <label className="flex items-center gap-1.5 text-sm text-slate-600">
        Desde
        <input type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} className={CAMPO} />
      </label>
      <label className="flex items-center gap-1.5 text-sm text-slate-600">
        Hasta
        <input type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} className={CAMPO} />
      </label>
      <button
        type="submit"
        disabled={invalido || sinCambios || cargando}
        className="rounded-full border border-slate-900 bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition-opacity disabled:opacity-40"
      >
        Aplicar
      </button>
      <button
        type="button"
        disabled={esTodo || cargando}
        onClick={() => {
          setDesde(base.desde);
          setHasta(base.hasta);
          navegar(null);
        }}
        className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
          esTodo
            ? "border-indigo-700 bg-indigo-700 text-white"
            : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
        }`}
      >
        Todo el MVP
      </button>
      {cargando && <IndicadorCarga texto="Actualizando los datos…" flotante />}
    </form>
  );
}
