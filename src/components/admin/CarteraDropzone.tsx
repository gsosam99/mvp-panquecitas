"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { CarteraParseResult, ParsedCarteraRow } from "@/types";

interface CarteraDropzoneProps {
  onCommitSuccess: (count: number, sinSector: number) => void;
}

type UploadState = "idle" | "parsing" | "previewing" | "uploading" | "done";

/** Lo que hace (o haría, si es simulación) la carga contra la cartera registrada. */
interface ResumenCarga {
  simulado: boolean;
  clientes_en_archivo: number;
  filas_repetidas_en_archivo: number;
  se_mantienen: number;
  altas: number;
  reincorporados: number;
  altas_por_oficina: Record<string, number>;
  bajas: number;
  bajas_codigos: string[];
  fechas_del_archivo: number;
  sin_sector: number;
  con_segmento: number;
  fecha_corte: string;
}

/** Hoy en Venezuela (UTC−4), para el valor por defecto de la fecha de corte. */
function hoy(): string {
  return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
}

export function CarteraDropzone({ onCommitSuccess }: CarteraDropzoneProps) {
  const [state, setState] = useState<UploadState>("idle");
  const [dragOver, setDragOver] = useState(false);
  const [parseResult, setParseResult] = useState<CarteraParseResult | null>(null);
  const [fileName, setFileName] = useState("");
  const [fechaCorte, setFechaCorte] = useState(hoy);
  const [resumen, setResumen] = useState<ResumenCarga | null>(null);

  const parseFile = useCallback(async (file: File) => {
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      toast.error("Solo se aceptan archivos .xlsx o .xls");
      return;
    }
    setState("parsing");
    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const { parseCarteraExcel } = await import("@/lib/excel-parser");
      const result = await parseCarteraExcel(buffer);
      setParseResult(result);
      setState("previewing");
    } catch {
      toast.error("Error al leer el archivo Excel.");
      setState("idle");
    }
  }, []);

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) parseFile(file);
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) parseFile(file);
  }

  async function enviar(simular: boolean): Promise<ResumenCarga | null> {
    if (!parseResult?.valid.length) return null;
    const res = await fetch("/api/cartera-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows: parseResult.valid, fecha_corte: fechaCorte, simular }),
    });
    const data = (await res.json()) as ResumenCarga & { error?: string };
    if (!res.ok) {
      toast.error(data.error ?? "Error al procesar la cartera");
      return null;
    }
    return data;
  }

  /** Paso 1: simula la carga para mostrar altas y bajas antes de escribir nada. */
  async function handleRevisar() {
    setState("uploading");
    try {
      const data = await enviar(true);
      setResumen(data);
    } catch {
      toast.error("Error de conexión. Intenta de nuevo.");
    }
    setState("previewing");
  }

  /** Paso 2: aplica la carga. */
  async function handleCommit() {
    setState("uploading");
    try {
      const data = await enviar(false);
      if (!data) {
        setState("previewing");
        return;
      }
      setResumen(data);
      setState("done");
      onCommitSuccess(data.clientes_en_archivo, data.sin_sector);
      toast.success(
        `Cartera actualizada: ${data.altas + data.reincorporados} altas y ${data.bajas} bajas al ${data.fecha_corte}`
      );
      if (data.sin_sector) {
        toast.warning(
          `${data.sin_sector} clientes con una oficina de ventas que no es de las ciudades del MVP: no aparecerán en el dashboard ni en campo.`
        );
      }
      if (!data.con_segmento) {
        toast.warning('Ninguna fila traía "Segmento de Clientes 2": el filtro de segmentos foco no va a funcionar.');
      }
    } catch {
      toast.error("Error de conexión. Intenta de nuevo.");
      setState("previewing");
    }
  }

  function handleReset() {
    setState("idle");
    setParseResult(null);
    setFileName("");
    setResumen(null);
  }

  function getStats(rows: ParsedCarteraRow[]) {
    const oficinas = [...new Set(rows.map((r) => r.oficina_venta))].sort();
    return { oficinas };
  }

  if (state === "idle" || state === "parsing") {
    return (
      <div
        onDrop={handleDrop}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors cursor-pointer ${
          dragOver ? "border-slate-500 bg-slate-50" : "border-slate-300 hover:border-slate-400 hover:bg-slate-50"
        }`}
        onClick={() => document.getElementById("cartera-file-input")?.click()}
      >
        <input
          id="cartera-file-input"
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={handleFileInput}
        />
        {state === "parsing" ? (
          <p className="text-slate-500 animate-pulse">Procesando {fileName}…</p>
        ) : (
          <>
            <div className="text-4xl mb-3">📇</div>
            <p className="font-medium text-slate-700">Arrastra el Excel de cartera de clientes aquí</p>
            <p className="text-sm text-slate-400 mt-1">o haz clic para seleccionar (.xlsx, .xls)</p>
            <p className="text-xs text-slate-400 mt-2">
              Debe incluir columnas: Nº cliente, Nombre, Oficina de Ventas, Tipo de Cliente, Centro Poblado
            </p>
          </>
        )}
      </div>
    );
  }

  if ((state === "previewing" || state === "uploading") && parseResult) {
    const { oficinas } = getStats(parseResult.valid);

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-slate-900">{fileName}</h3>
            <div className="flex flex-wrap gap-2 mt-1">
              <Badge variant="default">{parseResult.valid.length} clientes</Badge>
              {oficinas.map((o) => (
                <Badge key={o} variant="secondary">
                  {o}
                </Badge>
              ))}
              {parseResult.errors.length > 0 && (
                <Badge variant="destructive">{parseResult.errors.length} errores</Badge>
              )}
              {/* El ranking por segmento de DIENN depende de esta columna: hay que
                  poder ver ANTES de confirmar si se reconoció o no. */}
              <Badge variant={parseResult.segmentoDetectado ? "secondary" : "destructive"}>
                {parseResult.segmentoDetectado ? "Segmento de Clientes 2 ✓" : "Sin columna de segmento"}
              </Badge>
            </div>
            {!parseResult.segmentoDetectado && parseResult.headers && (
              <div className="text-xs text-slate-500">
                No reconocí la columna de segmento. Debe llamarse{" "}
                <span className="font-medium">&quot;Segmento de Clientes 2&quot;</span>. Encabezados encontrados en el
                archivo: <span className="font-mono">{parseResult.headers.join(" · ")}</span>
              </div>
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={handleReset}>
            Cambiar archivo
          </Button>
        </div>

        {parseResult.errors.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>
              <ul className="space-y-1 text-sm">
                {parseResult.errors.slice(0, 5).map((err, i) => (
                  <li key={i}>
                    {err.field}: {err.message}
                  </li>
                ))}
                {parseResult.errors.length > 5 && <li>…y {parseResult.errors.length - 5} errores más.</li>}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {parseResult.valid.length > 0 && (
          <div className="border rounded-lg overflow-hidden">
            <div className="max-h-64 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cód. SAP</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Oficina de Ventas</TableHead>
                    <TableHead>Centro Poblado</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parseResult.valid.slice(0, 100).map((row, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-mono text-xs">{row.sap_code}</TableCell>
                      <TableCell className="text-xs max-w-[180px] truncate">{row.name}</TableCell>
                      <TableCell className="text-xs">{row.tipo_cliente}</TableCell>
                      <TableCell className="text-xs">{row.oficina_venta}</TableCell>
                      <TableCell className="text-xs">{row.centro_poblado}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {parseResult.valid.length > 100 && (
              <p className="text-xs text-slate-400 text-center py-2 border-t">
                Mostrando 100 de {parseResult.valid.length} registros
              </p>
            )}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 p-4 space-y-3">
          <label className="block text-sm font-medium text-slate-900" htmlFor="cartera-fecha-corte">
            Fecha de corte
          </label>
          <p className="text-xs text-slate-500">
            El archivo debe traer la cartera completa. Los clientes nuevos cuentan desde esta fecha y los que ya no
            vienen salen de la cartera desde esta fecha (sus ventas se conservan).
          </p>
          <input
            id="cartera-fecha-corte"
            type="date"
            value={fechaCorte}
            onChange={(e) => {
              setFechaCorte(e.target.value);
              setResumen(null);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
          />
          {resumen && <ResumenCartera resumen={resumen} />}
        </div>

        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={handleReset} disabled={state === "uploading"}>
            Cancelar
          </Button>
          {resumen ? (
            <Button onClick={handleCommit} disabled={state === "uploading"}>
              {state === "uploading" ? "Cargando…" : "Confirmar carga"}
            </Button>
          ) : (
            <Button
              onClick={handleRevisar}
              disabled={!parseResult.valid.length || !fechaCorte || state === "uploading"}
            >
              {state === "uploading" ? "Revisando…" : "Revisar altas y bajas"}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="py-8 space-y-4">
      <div className="text-center">
        <div className="text-4xl mb-3">✅</div>
        <p className="font-medium text-slate-700">Carga completada</p>
      </div>
      {resumen && (
        <div className="max-w-xl mx-auto">
          <ResumenCartera resumen={resumen} />
        </div>
      )}
      <div className="text-center">
        <Button variant="outline" onClick={handleReset}>
          Cargar otro archivo
        </Button>
      </div>
    </div>
  );
}

function ResumenCartera({ resumen }: { resumen: ResumenCarga }) {
  const oficinas = Object.entries(resumen.altas_por_oficina);
  return (
    <div className="rounded-lg border border-slate-200 p-4 text-sm text-slate-600 space-y-2">
      <p className="font-medium text-slate-900">
        {resumen.simulado ? "Esto va a pasar" : "Esto pasó"} al {resumen.fecha_corte}
      </p>
      <ul className="space-y-1">
        <li>
          Siguen en cartera: <span className="font-medium">{resumen.se_mantienen}</span> (conservan su fecha de alta)
        </li>
        <li>
          Altas nuevas: <span className="font-medium">{resumen.altas}</span>
          {resumen.reincorporados > 0 && (
            <>
              {" "}· vuelven a la cartera: <span className="font-medium">{resumen.reincorporados}</span>
            </>
          )}
        </li>
        {oficinas.length > 0 && (
          <li className="text-xs text-slate-500">
            Altas por oficina: {oficinas.map(([o, n]) => `${o} ${n}`).join(" · ")}
          </li>
        )}
        <li className={resumen.bajas > 0 ? "text-amber-700" : undefined}>
          Bajas (no vienen en el archivo): <span className="font-medium">{resumen.bajas}</span>
        </li>
        {resumen.filas_repetidas_en_archivo > 0 && (
          <li>
            Filas repetidas en el archivo: <span className="font-medium">{resumen.filas_repetidas_en_archivo}</span>{" "}
            (se conservó la última de cada Nº cliente)
          </li>
        )}
        {resumen.fechas_del_archivo > 0 && (
          <li>
            Clientes con fecha de alta tomada de la columna del archivo:{" "}
            <span className="font-medium">{resumen.fechas_del_archivo}</span>
          </li>
        )}
      </ul>
      {resumen.bajas_codigos.length > 0 && (
        <p className="font-mono text-xs text-slate-500 break-all">
          Bajas (primeros {resumen.bajas_codigos.length}): {resumen.bajas_codigos.join(" · ")}
        </p>
      )}
    </div>
  );
}
