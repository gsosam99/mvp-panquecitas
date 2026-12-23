import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { guardDashboardRole } from "@/lib/session";
import type { FilaProxy } from "@/lib/proxy-csv";

// Carga del proxy de categorías (menú "Carga Proxy"). El CSV se lee y se suma
// en el navegador (src/lib/proxy-csv.ts) y llega en lotes, porque un año
// entero no cabe en un solo request.
//
// La carga REEMPLAZA las categorías y meses que trae el archivo: el primer
// lote (`primero: true`) borra esas filas y los siguientes solo insertan. Volver
// a subir el mismo archivo deja el mismo resultado.

const FECHA_MES_RE = /^\d{4}-\d{2}-01$/;
const MAX_FILAS_POR_LOTE = 10_000;
const LOTE_DB = 1000;

interface Body {
  filas?: FilaProxy[];
  batch_id?: string;
  primero?: boolean;
  categorias?: string[];
  meses?: string[];
}

export async function POST(req: Request) {
  try {
    const denegado = await guardDashboardRole("DIENN");
    if (denegado) return denegado;
    const supabase = createSupabaseServiceClient();

    const body = (await req.json()) as Body;
    const filas = body.filas ?? [];
    const batchId = body.batch_id ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
      return Response.json({ error: "Falta el identificador de la carga" }, { status: 400 });
    }
    if (filas.length > MAX_FILAS_POR_LOTE) {
      return Response.json({ error: `Lote demasiado grande (máximo ${MAX_FILAS_POR_LOTE} filas)` }, { status: 400 });
    }

    const validas = filas.filter(
      (f) =>
        typeof f.sap_code === "string" &&
        f.sap_code.trim() !== "" &&
        typeof f.categoria_sap === "string" &&
        f.categoria_sap.trim() !== "" &&
        FECHA_MES_RE.test(f.mes) &&
        Number.isFinite(f.kg)
    );
    if (validas.length !== filas.length) {
      return Response.json({ error: `${filas.length - validas.length} filas con formato inválido` }, { status: 400 });
    }

    let borradas = 0;
    if (body.primero) {
      const categorias = (body.categorias ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean);
      const meses = (body.meses ?? []).filter((m) => FECHA_MES_RE.test(m));
      if (categorias.length === 0 || meses.length === 0) {
        return Response.json({ error: "El primer lote debe traer las categorías y los meses del archivo" }, { status: 400 });
      }
      // Por categoría, para que cada DELETE quede acotado.
      for (const categoria of categorias) {
        const { count, error } = await supabase
          .from("proxy_ventas_mes")
          .delete({ count: "exact" })
          .eq("categoria_sap", categoria)
          .in("mes", meses);
        if (error) throw error;
        borradas += count ?? 0;
      }
    }

    const registros = validas.map((f) => ({
      sap_code: f.sap_code.trim(),
      categoria_sap: f.categoria_sap.trim().toUpperCase(),
      mes: f.mes,
      kg: Math.round(f.kg * 1000) / 1000,
      tipo_cliente: f.tipo_cliente,
      oficina_venta: f.oficina_venta,
      upload_batch_id: batchId,
    }));
    for (let i = 0; i < registros.length; i += LOTE_DB) {
      const { error } = await supabase
        .from("proxy_ventas_mes")
        .upsert(registros.slice(i, i + LOTE_DB), { onConflict: "sap_code,categoria_sap,mes", ignoreDuplicates: false });
      if (error) throw error;
    }

    return Response.json({ guardadas: registros.length, borradas });
  } catch (error) {
    console.error("[POST /api/proxy-upload]", error);
    return Response.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
