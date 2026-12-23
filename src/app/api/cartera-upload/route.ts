import { createSupabaseServiceClient } from "@/lib/supabase/server";
import { guardDashboardRole } from "@/lib/session";
import { isExcludedDistribuidor, sectorGroup } from "@/lib/sectors";
import { cohorteDeAlta, esFueraDeCartera } from "@/lib/cohortes";
import type { ParsedCarteraRow } from "@/types";

// Carga de la Cartera de Clientes (MVP de enero 2027, DIENN 17-12-2026).
//
// El archivo es la cartera COMPLETA y la carga lleva una fecha de corte:
//   - Cliente nuevo, o que estaba "Fuera de cartera" o dado de baja: entra con
//     esa fecha como alta (fecha_incorporacion) y sin baja.
//   - Cliente que ya era cartera: conserva su alta. Volver a subir el mismo
//     archivo no reescribe la historia.
//   - Cliente que era cartera y no viene en el archivo: sale desde la fecha de
//     corte (fecha_baja). No se borra: su historial de ventas lo referencia y
//     sus kg siguen en el seguimiento.
//
// Con `simular: true` no escribe nada: devuelve cuántas altas y bajas haría,
// para que la pantalla las muestre antes de confirmar.
//
// No toca sap_sell_in_records: eso es de la Carga Radar.

interface Registrada {
  fecha: string | null;
  cohorte: string | null;
  baja: string | null;
}

/** sap_code → alta, cohorte y baja ya registradas. Paginado: `locations` supera las 1000 filas. */
async function getRegistradas(
  supabase: ReturnType<typeof createSupabaseServiceClient>
): Promise<Map<string, Registrada>> {
  const PAGINA = 1000;
  const out = new Map<string, Registrada>();

  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await supabase
      .from("locations")
      .select("sap_code, fecha_incorporacion, cohorte, fecha_baja")
      .order("sap_code", { ascending: true })
      .range(desde, desde + PAGINA - 1);
    if (error) throw error;

    const pagina = (data ?? []) as {
      sap_code: string;
      fecha_incorporacion: string | null;
      cohorte: string | null;
      fecha_baja: string | null;
    }[];
    for (const r of pagina) {
      out.set(r.sap_code.trim(), {
        fecha: r.fecha_incorporacion ? r.fecha_incorporacion.slice(0, 10) : null,
        cohorte: r.cohorte,
        baja: r.fecha_baja ? r.fecha_baja.slice(0, 10) : null,
      });
    }
    if (pagina.length < PAGINA) break;
  }

  return out;
}

/** ¿Era cartera activa (no "Fuera de cartera" y sin baja)? */
function esCarteraActiva(r: Registrada): boolean {
  return !esFueraDeCartera(r.cohorte) && r.baja === null;
}

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const LOTE = 500;

export async function POST(req: Request) {
  try {
    const denegado = await guardDashboardRole("DIENN");
    if (denegado) return denegado;
    const supabase = createSupabaseServiceClient();

    const body = (await req.json()) as { rows?: ParsedCarteraRow[]; fecha_corte?: string; simular?: boolean };
    const rows = body.rows ?? [];
    const fechaCorte = (body.fecha_corte ?? "").trim();
    if (!rows.length) {
      return Response.json({ error: "El archivo no trae clientes" }, { status: 400 });
    }
    if (!FECHA_RE.test(fechaCorte)) {
      return Response.json({ error: "Falta la fecha de corte (alta de los clientes nuevos)" }, { status: 400 });
    }

    const uniqueByCode = new Map<string, ParsedCarteraRow>();
    for (const row of rows) uniqueByCode.set(row.sap_code.trim(), row);

    let registradas: Map<string, Registrada>;
    try {
      registradas = await getRegistradas(supabase);
    } catch {
      return Response.json(
        { error: "Falta correr el migration 028_mvp_enero_proxy.sql (columna fecha_baja) antes de cargar la cartera." },
        { status: 409 }
      );
    }

    let altas = 0;
    let reincorporados = 0;
    let fechasDelArchivo = 0;
    const altasPorOficina = new Map<string, number>();

    const locationsToUpsert = Array.from(uniqueByCode.values()).map((row) => {
      const registrada = registradas.get(row.sap_code.trim());
      const activa = registrada ? esCarteraActiva(registrada) : false;

      let fecha_incorporacion: string;
      let cohorte: string | null;

      if (activa && registrada) {
        fecha_incorporacion = row.fecha_incorporacion ?? registrada.fecha ?? fechaCorte;
        if (row.fecha_incorporacion && row.fecha_incorporacion !== registrada.fecha) fechasDelArchivo += 1;
        cohorte = row.fecha_incorporacion ? cohorteDeAlta(fecha_incorporacion) : registrada.cohorte;
      } else {
        fecha_incorporacion = row.fecha_incorporacion ?? fechaCorte;
        cohorte = cohorteDeAlta(fecha_incorporacion);
        if (registrada) reincorporados += 1;
        else altas += 1;
        const oficina = row.oficina_venta || "(sin oficina)";
        altasPorOficina.set(oficina, (altasPorOficina.get(oficina) ?? 0) + 1);
      }

      return {
        sap_code: row.sap_code,
        name: row.name,
        type: row.type,
        tipo_cliente: row.tipo_cliente || null,
        segmento_cliente: row.segmento_cliente || null,
        oficina_venta: row.oficina_venta || null,
        centro_poblado: row.centro_poblado || null,
        municipio: row.municipio || null,
        region: row.region || null,
        grupo_vendedor: row.grupo_vendedor || null,
        asesor_encargado: row.asesor_encargado || null,
        fuente_sell_out: row.fuente_sell_out ?? "Calculado",
        esquema_atencion: row.esquema_atencion || null,
        fecha_incorporacion,
        cohorte,
        fecha_baja: null,
      };
    });

    // Bajas: cartera activa que no vino en el archivo. Las distribuidoras y
    // franquiciadas excluidas no son población, así que no se dan de baja.
    const bajas = [...registradas.entries()]
      .filter(([code, r]) => esCarteraActiva(r) && !uniqueByCode.has(code) && !isExcludedDistribuidor(code))
      .map(([code]) => code);

    const sinSector = locationsToUpsert.filter((l) => sectorGroup(l.oficina_venta) === null).length;
    const conSegmento = locationsToUpsert.filter((l) => l.segmento_cliente !== null).length;

    const resumen = {
      clientes_en_archivo: uniqueByCode.size,
      filas_repetidas_en_archivo: rows.length - uniqueByCode.size,
      se_mantienen: uniqueByCode.size - altas - reincorporados,
      altas,
      reincorporados,
      altas_por_oficina: Object.fromEntries(altasPorOficina),
      bajas: bajas.length,
      bajas_codigos: bajas.slice(0, 100),
      fechas_del_archivo: fechasDelArchivo,
      sin_sector: sinSector,
      con_segmento: conSegmento,
      fecha_corte: fechaCorte,
    };

    if (body.simular) return Response.json({ simulado: true, ...resumen });

    for (let i = 0; i < locationsToUpsert.length; i += LOTE) {
      const { error } = await supabase
        .from("locations")
        .upsert(locationsToUpsert.slice(i, i + LOTE), { onConflict: "sap_code", ignoreDuplicates: false });
      if (error) throw error;
    }

    for (let i = 0; i < bajas.length; i += LOTE) {
      const { error } = await supabase
        .from("locations")
        .update({ fecha_baja: fechaCorte })
        .in("sap_code", bajas.slice(i, i + LOTE));
      if (error) throw error;
    }

    return Response.json({ simulado: false, ...resumen });
  } catch (error) {
    console.error("[POST /api/cartera-upload]", error);
    return Response.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
