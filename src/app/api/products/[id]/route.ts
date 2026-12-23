import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { guardDashboardRole } from "@/lib/session";

/**
 * Código de categoría SAP del producto (p. ej. AL04): con él la Carga Proxy
 * asigna las filas del reporte de Venta Acumulada a este producto. Vacío = sin
 * proxy. Es lo único editable del producto.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denegado = await guardDashboardRole("DIENN");
  if (denegado) return denegado;
  try {
    const { id } = await params;
    const body = (await req.json()) as { categoria_sap?: string | null };
    const codigo = (body.categoria_sap ?? "").trim().toUpperCase();
    if (codigo && !/^[A-Z0-9]{2,10}$/.test(codigo)) {
      return Response.json({ error: "El código debe ser alfanumérico, como AL04" }, { status: 400 });
    }
    const supabase = createSupabaseServiceClient();
    const { error } = await supabase
      .from("products")
      .update({ categoria_sap: codigo || null })
      .eq("id", id);
    if (error) return Response.json({ error: error.message }, { status: 400 });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[PATCH /api/products/[id]]", error);
    return Response.json({ error: "Error interno" }, { status: 500 });
  }
}
