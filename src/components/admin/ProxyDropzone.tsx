"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ProxyCsvResult } from "@/lib/proxy-csv";

type Estado = "idle" | "leyendo" | "revisando" | "subiendo" | "listo";

/** Filas por request: un año entero no cabe en uno solo (límite de 4,5 MB de Vercel). */
const FILAS_POR_LOTE = 5000;

interface Props {
  /** Códigos de categoría SAP que ya tienen producto en el catálogo (p. ej. AL04 → Harina PAN). */
  categoriasMapeadas: { codigo: string; nombre: string }[];
}

/** Lee el archivo como UTF-8 y, si trae caracteres inválidos, como Windows-1252 (lo que exporta SAP). */
async function leerTexto(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  return utf8.includes("�") ? new TextDecoder("windows-1252").decode(buffer) : utf8;
}

function etiquetaMes(mes: string): string {
  const [y, m] = mes.split("-");
  const nombres = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return `${nombres[Number(m) - 1]}-${y.slice(2)}`;
}

export function ProxyDropzone({ categoriasMapeadas }: Props) {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>("idle");
  const [archivo, setArchivo] = useState("");
  const [resultado, setResultado] = useState<ProxyCsvResult | null>(null);
  const [progreso, setProgreso] = useState(0);
  const [arrastrando, setArrastrando] = useState(false);

  const mapeadas = new Map(categoriasMapeadas.map((c) => [c.codigo, c.nombre]));

  async function leer(file: File) {
    if (!/\.(csv|txt)$/i.test(file.name)) {
      toast.error("Sube el reporte en CSV (separado por punto y coma)");
      return;
    }
    setEstado("leyendo");
    setArchivo(file.name);
    try {
      const { parseProxyCsv } = await import("@/lib/proxy-csv");
      const r = parseProxyCsv(await leerTexto(file));
      setResultado(r);
      setEstado("revisando");
    } catch {
      toast.error("No pude leer el archivo");
      setEstado("idle");
    }
  }

  async function subir() {
    if (!resultado?.filas.length) return;
    setEstado("subiendo");
    setProgreso(0);
    const batchId = crypto.randomUUID();
    const categorias = resultado.categorias.map((c) => c.codigo);
    try {
      for (let i = 0; i < resultado.filas.length; i += FILAS_POR_LOTE) {
        const res = await fetch("/api/proxy-upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filas: resultado.filas.slice(i, i + FILAS_POR_LOTE),
            batch_id: batchId,
            primero: i === 0,
            categorias,
            meses: resultado.meses,
          }),
        });
        const data = (await res.json()) as { guardadas?: number; error?: string };
        if (!res.ok) {
          toast.error(data.error ?? "Error al guardar el proxy");
          setEstado("revisando");
          return;
        }
        setProgreso(Math.min(resultado.filas.length, i + FILAS_POR_LOTE));
      }
      setEstado("listo");
      toast.success(`Proxy cargado: ${resultado.filas.length.toLocaleString("es-VE")} filas cliente × categoría × mes`);
      router.refresh();
    } catch {
      toast.error("Error de conexión. Vuelve a subir el archivo: la carga reemplaza lo anterior.");
      setEstado("revisando");
    }
  }

  function reiniciar() {
    setEstado("idle");
    setResultado(null);
    setArchivo("");
    setProgreso(0);
  }

  if (estado === "idle" || estado === "leyendo") {
    return (
      <div
        onDrop={(e) => {
          e.preventDefault();
          setArrastrando(false);
          const f = e.dataTransfer.files[0];
          if (f) leer(f);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setArrastrando(true);
        }}
        onDragLeave={() => setArrastrando(false)}
        onClick={() => document.getElementById("proxy-file-input")?.click()}
        className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors cursor-pointer ${
          arrastrando ? "border-slate-500 bg-slate-50" : "border-slate-300 hover:border-slate-400 hover:bg-slate-50"
        }`}
      >
        <input
          id="proxy-file-input"
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) leer(f);
          }}
        />
        {estado === "leyendo" ? (
          <p className="text-slate-500 animate-pulse">Leyendo {archivo}…</p>
        ) : (
          <>
            <p className="font-medium text-slate-700">Arrastra aquí el CSV de Venta Acumulada (N7_V_SD88_WEB)</p>
            <p className="text-sm text-slate-400 mt-1">o haz clic para seleccionarlo</p>
          </>
        )}
      </div>
    );
  }

  if (!resultado) return null;
  const sinMapear = resultado.categorias.filter((c) => !mapeadas.has(c.codigo));

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-semibold text-slate-900">{archivo}</h3>
          <div className="flex flex-wrap gap-2 mt-1">
            <Badge variant="default">{resultado.filas.length.toLocaleString("es-VE")} filas cliente × categoría × mes</Badge>
            <Badge variant="secondary">
              {resultado.meses.length} meses: {resultado.meses.length > 0 && `${etiquetaMes(resultado.meses[0])} a ${etiquetaMes(resultado.meses[resultado.meses.length - 1])}`}
            </Badge>
            <Badge variant="secondary">{resultado.oficinas.length} oficinas</Badge>
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={reiniciar} disabled={estado === "subiendo"}>
          Cambiar archivo
        </Button>
      </div>

      {resultado.errores.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>{resultado.errores.join(" ")}</AlertDescription>
        </Alert>
      )}

      <div className="rounded-lg border border-slate-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-3 py-2 font-medium">Categoría SAP</th>
              <th className="text-left px-3 py-2 font-medium">Producto en el catálogo</th>
              <th className="text-right px-3 py-2 font-medium">Clientes</th>
              <th className="text-right px-3 py-2 font-medium">kg del archivo</th>
            </tr>
          </thead>
          <tbody>
            {resultado.categorias.map((c) => (
              <tr key={c.codigo} className="border-t border-slate-100">
                <td className="px-3 py-2 text-slate-900">
                  <span className="font-mono">{c.codigo}</span> {c.nombre}
                </td>
                <td className="px-3 py-2">
                  {mapeadas.get(c.codigo) ?? <span className="text-amber-700">Sin producto asignado</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{c.clientes.toLocaleString("es-VE")}</td>
                <td className="px-3 py-2 text-right tabular-nums">{c.kg.toLocaleString("es-VE")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sinMapear.length > 0 && (
        <p className="text-xs text-slate-500">
          Las categorías sin producto asignado se guardan igual, pero no aparecen en el dashboard hasta que les pongas su
          código en Productos ({sinMapear.map((c) => c.codigo).join(", ")}).
        </p>
      )}
      <p className="text-xs text-slate-500">
        La carga reemplaza lo que ya estaba guardado para estas categorías y meses. Se guardan todos los clientes del
        archivo; el dashboard toma solo los que están en la cartera.
      </p>

      <div className="flex items-center justify-end gap-3">
        {estado === "subiendo" && (
          <span className="text-sm text-slate-500 tabular-nums">
            {progreso.toLocaleString("es-VE")} / {resultado.filas.length.toLocaleString("es-VE")}
          </span>
        )}
        {estado === "listo" ? (
          <Button variant="outline" onClick={reiniciar}>
            Cargar otro archivo
          </Button>
        ) : (
          <Button onClick={subir} disabled={!resultado.filas.length || estado === "subiendo"}>
            {estado === "subiendo" ? "Subiendo…" : "Confirmar carga"}
          </Button>
        )}
      </div>
    </div>
  );
}
