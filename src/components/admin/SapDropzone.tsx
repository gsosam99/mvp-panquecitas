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
import type { ParsedSapRadarRow, ParsedSapFacturacionRow, ParseError } from "@/types";

type SapDropzoneMode = "radar" | "facturacion";

interface SapDropzoneProps {
  mode: SapDropzoneMode;
  onCommitSuccess: (batchId: string, count: number, locationsCount: number) => void;
}

type UploadState = "idle" | "parsing" | "previewing" | "uploading" | "done";

type ParsedData =
  | {
      format: "radar";
      /** Colapsado a un día por cliente+material — solo para la vista previa. */
      valid: ParsedSapRadarRow[];
      /**
       * TODAS las filas del archivo (cliente + material + día) sin colapsar.
       * Es lo que se envía a guardar: `valid` se queda con el último día de
       * cada cliente+material y descarta el resto del volumen del mes.
       */
      filas: ParsedSapRadarRow[];
      errors: ParseError[];
      fechas: { sap_code: string; material_code: string; fecha: string }[];
    }
  | { format: "facturacion"; valid: ParsedSapFacturacionRow[]; errors: ParseError[] };

const MODE_LABEL: Record<SapDropzoneMode, string> = {
  radar: "Radar (Harina PAN o Panquecitas)",
  facturacion: "Pedidos y Facturado (Panquecitas)",
};

const MODE_HINT: Record<SapDropzoneMode, string> = {
  radar: "\"Radar HPM.xls\" o \"Radar panquecitas.xls\" — export SAP (.xls MHTML o .xlsx)",
  facturacion: "Reporte de Pedido/Facturado — export SAP (.xls MHTML o .xlsx)",
};

export function SapDropzone({ mode, onCommitSuccess }: SapDropzoneProps) {
  const [state, setState] = useState<UploadState>("idle");
  const [dragOver, setDragOver] = useState(false);
  const [parsed, setParsed] = useState<ParsedData | null>(null);
  const [fileName, setFileName] = useState("");
  const [doneSummary, setDoneSummary] = useState("");

  const parseFile = useCallback(async (file: File) => {
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      toast.error("Solo se aceptan archivos .xlsx o .xls");
      return;
    }
    setState("parsing");
    setFileName(file.name);
    try {
      const buffer = await file.arrayBuffer();
      const { isSapWorkbook, parseSapFacturacionMhtml, parseSapRadarMhtml } = await import("@/lib/sap-mhtml-parser");

      if (!isSapWorkbook(buffer)) {
        toast.error('Este archivo no parece el reporte de SAP: se espera el .xls exportado ("Web Page, Single File") o ese mismo archivo guardado como .xlsx.');
        setState("idle");
        return;
      }

      if (mode === "radar") {
        const result = await parseSapRadarMhtml(buffer);
        setParsed({
          format: "radar",
          valid: result.valid,
          // Sin colapsar, ni siquiera por cliente+material+día: `filasCrudas`
          // conserva las dos filas de un cliente Mixto en el mismo día y el
          // servidor las suma. El fallback a `valid` solo aplica a los returns
          // de error temprano del parser, que no traen filas.
          filas: result.filasCrudas ?? result.filas ?? result.valid,
          errors: result.errors,
          fechas: result.fechas ?? [],
        });
      } else {
        const result = await parseSapFacturacionMhtml(buffer);
        setParsed({ format: "facturacion", valid: result.valid, errors: result.errors });
      }
      setState("previewing");
    } catch {
      toast.error("Error al leer el archivo.");
      setState("idle");
    }
  }, [mode]);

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

  async function handleCommit() {
    if (!parsed?.valid.length) return;
    setState("uploading");
    const batchId = crypto.randomUUID();
    try {
      // Radar: se manda TODA fila cliente+material+día y la ruta suma el
      // mes. Antes se mandaba `valid`, que el parser deja con un solo día
      // por cliente+material — en el export del 21-08-2026 eso descartaba
      // 1,21 de 5,42 toneladas antes de llegar al servidor.
      //
      // Las filas van LIVIANAS (cliente, material, día y kg) y los datos del
      // cliente una sola vez por código en `clientes`. Repetirlos en cada fila,
      // más la lista de `fechas` (que son las mismas llaves de las filas),
      // pasaba el límite de 4,5 MB de Vercel a fin de mes: el Radar HPM del
      // 29-09-2026 trae ~11.300 filas y la carga fallaba con "Error de
      // conexión". Las fechas ahora las saca la ruta de las filas.
      let payload: Record<string, unknown>;
      if (parsed.format === "radar") {
        const clientes = new Map<string, ParsedSapRadarRow>();
        for (const f of parsed.filas) clientes.set(f.sap_code, f);
        payload = {
          format: "radar",
          rows: parsed.filas.map((f) => ({
            sap_code: f.sap_code,
            material_code: f.material_code,
            material_name: f.material_name,
            fecha: f.fecha,
            quantity_kg: f.quantity_kg,
          })),
          clientes: [...clientes.values()].map((c) => ({
            sap_code: c.sap_code,
            client_name: c.client_name,
            tipo_cliente: c.tipo_cliente,
            esquema_atencion: c.esquema_atencion,
            grupo_vendedor: c.grupo_vendedor,
            region: c.region,
            oficina_venta: c.oficina_venta,
            zona_venta: c.zona_venta,
          })),
          batchId,
        };
      } else {
        payload = { format: parsed.format, rows: parsed.valid, batchId };
      }
      const res = await fetch("/api/sap-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      // Si Vercel corta la petición (cuerpo muy grande, tiempo agotado) la
      // respuesta no es JSON: se muestra el código HTTP en vez de un "Error
      // de conexión" que no dice nada.
      const data = (await res.json().catch(() => ({
        error: `Respuesta inesperada del servidor (HTTP ${res.status})`,
      }))) as {
        inserted?: number;
        /** Filas sustituidas: las dos cargas reemplazan el período que trae el archivo. */
        deleted?: number;
        /** Rango de fechas que cubre el archivo (solo Pedidos y Facturado). */
        periodo?: string;
        ceros_omitidos?: number;
        devoluciones?: number;
        fechas_eliminadas?: number;
        locations_upserted?: number;
        clientes_fuera_cartera?: number;
        clientes_otras_oficinas?: number;
        error?: string;
        detail?: string;
      };
      if (!res.ok) {
        toast.error(data.detail ? `${data.error}: ${data.detail}` : (data.error ?? "Error al guardar"));
        setState("previewing");
        return;
      }
      setState("done");
      const foraCarteraNote = !data.clientes_fuera_cartera
        ? ""
        : parsed.format === "facturacion"
          ? ` · ${data.clientes_fuera_cartera} clientes fuera de la cartera (ignorados)`
          : ` · ${data.clientes_fuera_cartera} clientes nuevos fuera de la cartera (se guardan sus ventas, no cuentan en los indicadores)`;
      if (parsed.format === "facturacion") {
        // El reporte no es inmutable (un pedido se factura días después), así
        // que la carga REEMPLAZA el período que trae en vez de saltar las
        // llaves ya cargadas. `deleted` son las filas sustituidas.
        const deletedNote = data.deleted ? ` · ${data.deleted} reemplazadas de cargas anteriores` : "";
        const periodoNote = data.periodo ? ` · período ${data.periodo}` : "";
        onCommitSuccess(batchId, data.inserted ?? 0, data.locations_upserted ?? 0);
        setDoneSummary(
          `${data.inserted} registros de pedido/facturado${deletedNote}${periodoNote} · ${data.locations_upserted} localidades actualizadas${foraCarteraNote}`
        );
        toast.success("Carga completada");
      } else {
        // El Radar se guarda con una fila por cliente + material + DÍA, y la
        // carga reemplaza el rango de fechas que trae el archivo: `inserted` son las
        // ventas diarias del archivo y `deleted` las que se reemplazaron. Al
        // recargar el mismo archivo los dos números coinciden.
        const deletedNote = data.deleted ? ` · ${data.deleted} reemplazadas de cargas anteriores` : "";
        const cerosNote = data.ceros_omitidos ? ` · ${data.ceros_omitidos} filas en cero omitidas` : "";
        // Las devoluciones (kg negativos) SI se guardan y restan. Se declaran
        // porque hacen que el total baje respecto de la carga anterior.
        const devolucionesNote = data.devoluciones ? ` · ${data.devoluciones} devoluciones (restan)` : "";
        const fechasNote = data.fechas_eliminadas
          ? ` · ${data.fechas_eliminadas} fechas de cargas anteriores reemplazadas`
          : "";
        onCommitSuccess(batchId, data.inserted ?? 0, data.locations_upserted ?? 0);
        setDoneSummary(
          `${data.inserted} ventas diarias${deletedNote}${cerosNote}${devolucionesNote}${fechasNote} · ${data.locations_upserted} localidades actualizadas${foraCarteraNote}`
        );
        toast.success(`${data.inserted} ventas diarias cargadas${foraCarteraNote}`);
      }
    } catch {
      toast.error("Error de conexión. Intenta de nuevo.");
      setState("previewing");
    }
  }

  function handleReset() {
    setState("idle");
    setParsed(null);
    setFileName("");
    setDoneSummary("");
  }

  // ── Idle / Parsing ───────────────────────────────────────────────────────────
  if (state === "idle" || state === "parsing") {
    return (
      <div
        onDrop={handleDrop}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors cursor-pointer ${
          dragOver ? "border-slate-500 bg-slate-50" : "border-slate-300 hover:border-slate-400 hover:bg-slate-50"
        }`}
        onClick={() => document.getElementById("sap-file-input")?.click()}
      >
        <input
          id="sap-file-input"
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={handleFileInput}
        />
        {state === "parsing" ? (
          <p className="text-slate-500 animate-pulse">Procesando {fileName}…</p>
        ) : (
          <>
            <div className="text-4xl mb-3">📂</div>
            <p className="font-medium text-slate-700">Arrastra el archivo de {MODE_LABEL[mode]} aquí</p>
            <p className="text-sm text-slate-400 mt-1">o haz clic para seleccionar (.xlsx, .xls)</p>
            <p className="text-xs text-slate-400 mt-2">{MODE_HINT[mode]}</p>
          </>
        )}
      </div>
    );
  }

  // ── Previewing / Uploading ───────────────────────────────────────────────────
  if ((state === "previewing" || state === "uploading") && parsed) {
    const uniqueClients = new Set(parsed.valid.map((r) => r.sap_code)).size;

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-slate-900">{fileName}</h3>
            <div className="flex flex-wrap gap-2 mt-1">
              <Badge variant="default">{parsed.valid.length} registros</Badge>
              <Badge variant="secondary">{uniqueClients} localidades</Badge>
              <Badge variant="outline">
                {parsed.format === "facturacion" ? "Pedido/Facturado (Panquecitas)" : "Radar (acumulado del mes)"}
              </Badge>
              {parsed.errors.length > 0 && (
                <Badge variant="destructive">{parsed.errors.length} errores</Badge>
              )}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={handleReset}>
            Cambiar archivo
          </Button>
        </div>

        {parsed.errors.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>
              <ul className="space-y-1 text-sm">
                {parsed.errors.slice(0, 5).map((err, i) => (
                  <li key={i}>{err.field}: {err.message}</li>
                ))}
                {parsed.errors.length > 5 && (
                  <li>…y {parsed.errors.length - 5} errores más.</li>
                )}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {parsed.valid.length > 0 && parsed.format === "facturacion" && (
          <FacturacionPreviewTable rows={parsed.valid} />
        )}
        {parsed.valid.length > 0 && parsed.format === "radar" && (
          <RadarPreviewTable rows={parsed.valid} />
        )}

        <div className="flex justify-end gap-3">
          <Button variant="outline" onClick={handleReset} disabled={state === "uploading"}>
            Cancelar
          </Button>
          <Button
            onClick={handleCommit}
            disabled={!parsed.valid.length || state === "uploading"}
          >
            {state === "uploading"
              ? "Cargando…"
              : `Confirmar · ${uniqueClients} localidades · ${parsed.valid.length} registros`}
          </Button>
        </div>
      </div>
    );
  }

  // ── Done ─────────────────────────────────────────────────────────────────────
  return (
    <div className="text-center py-8">
      <div className="text-4xl mb-3">✅</div>
      <p className="font-medium text-slate-700">Carga completada</p>
      {doneSummary && <p className="text-sm text-slate-500 mt-1">{doneSummary}</p>}
      <Button variant="outline" className="mt-4" onClick={handleReset}>
        Cargar otro archivo
      </Button>
    </div>
  );
}

function RadarPreviewTable({ rows }: { rows: ParsedSapRadarRow[] }) {
  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="max-h-64 overflow-y-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cód. SAP</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Material</TableHead>
              <TableHead>Día (corte)</TableHead>
              <TableHead className="text-right">Venta Acumulada KG</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 100).map((row, i) => (
              <TableRow key={i}>
                <TableCell className="font-mono text-xs">{row.sap_code}</TableCell>
                <TableCell className="text-xs max-w-[180px] truncate">{row.client_name}</TableCell>
                <TableCell className="text-xs">{row.tipo_cliente}</TableCell>
                <TableCell className="text-xs max-w-[160px] truncate">{row.material_name}</TableCell>
                <TableCell className="text-xs">{row.fecha}</TableCell>
                <TableCell className="text-right text-xs font-medium">
                  {row.quantity_kg.toLocaleString("es-VE", { maximumFractionDigits: 1 })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > 100 && (
        <p className="text-xs text-slate-400 text-center py-2 border-t">Mostrando 100 de {rows.length} registros</p>
      )}
    </div>
  );
}

function FacturacionPreviewTable({ rows }: { rows: ParsedSapFacturacionRow[] }) {
  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="max-h-64 overflow-y-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Cód. SAP</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Tipo</TableHead>
              <TableHead>Esquema</TableHead>
              <TableHead>Material</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead className="text-right">Pedido KG</TableHead>
              <TableHead className="text-right">Facturado KG</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 100).map((row, i) => (
              <TableRow key={i}>
                <TableCell className="font-mono text-xs">{row.sap_code}</TableCell>
                <TableCell className="text-xs max-w-[160px] truncate">{row.client_name}</TableCell>
                <TableCell className="text-xs">{row.tipo_cliente}</TableCell>
                <TableCell className="text-xs">{row.esquema_atencion}</TableCell>
                <TableCell className="text-xs max-w-[160px] truncate">{row.material_name}</TableCell>
                <TableCell className="text-xs">{row.fecha}</TableCell>
                <TableCell className="text-right text-xs font-medium">
                  {row.cantidad_pedido_kg.toLocaleString("es-VE", { maximumFractionDigits: 1 })}
                </TableCell>
                <TableCell className="text-right text-xs font-medium">
                  {row.cantidad_facturada_kg.toLocaleString("es-VE", { maximumFractionDigits: 1 })}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > 100 && (
        <p className="text-xs text-slate-400 text-center py-2 border-t">Mostrando 100 de {rows.length} registros</p>
      )}
    </div>
  );
}
