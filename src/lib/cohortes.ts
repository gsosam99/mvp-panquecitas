// Altas y bajas de clientes en la cartera del MVP. Son funciones puras, sin
// dependencias de servidor ni de Supabase, para poder importarlas también desde
// Client Components (mismo criterio que src/lib/sectors.ts).
//
// MVP de enero 2027 (DIENN, 17-12-2026). Ya no hay tandas fijas en el código.
// Cada carga de la Cartera de Clientes:
//   - trae la cartera COMPLETA;
//   - lleva una fecha de corte que elige quien sube el archivo;
//   - a los clientes nuevos les pone esa fecha como fecha_incorporacion (alta);
//   - a los que ya no vienen les pone esa fecha como fecha_baja.
// Así, cuando entra una ciudad en abril, los indicadores de enero a marzo no la
// cuentan, ni en Panquecitas ni en el proxy. Si se sumara a los días en que
// todavía no vendía, el ratio caería sin motivo.

/** Arranque del MVP: el dashboard muestra datos solo desde esta fecha. */
export const MVP_INICIO = "2027-01-21";

/** Etiqueta del corte de cartera con el que entró un cliente ("Alta 21-01-2027"). */
export function cohorteDeAlta(fecha: string): string {
  const [y, m, d] = fecha.slice(0, 10).split("-");
  return `Alta ${d}-${m}-${y}`;
}

/** Fecha "YYYY-MM-DD" de una etiqueta "Alta dd-mm-yyyy"; null si no es un corte de alta. */
export function fechaDeCohorte(nombre: string | null | undefined): string | null {
  const m = (nombre ?? "").trim().match(/^Alta (\d{2})-(\d{2})-(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/**
 * Marca para clientes que aparecen vendiendo en el Radar pero no están en la
 * cartera. La Carga Radar los crea en `locations` con esta marca para no
 * perder sus ventas.
 *
 *   - FUERA de la población: no cuentan como clientes ni entran en ningún
 *     indicador (ratio, penetración, activación, efectividad...).
 *   - DENTRO del seguimiento: sus kg y su categoría quedan registrados.
 *
 * Si después vienen en una carga de la cartera, pasan a ser cartera con la
 * fecha de alta de esa carga.
 */
export const COHORTE_FUERA_DE_CARTERA = "Fuera de cartera";

/** ¿Este cliente vende pero no es cartera? */
export function esFueraDeCartera(cohorte: string | null | undefined): boolean {
  return (cohorte ?? "").trim() === COHORTE_FUERA_DE_CARTERA;
}

/**
 * ¿El cliente era cartera en esa fecha? Cuenta desde su alta (inclusive) y
 * hasta el día anterior a su baja.
 *
 * Sin fecha de alta registrada cuenta siempre, a propósito: así un dato
 * incompleto degrada el resultado en vez de vaciar el dashboard.
 */
export function estabaIncorporado(
  fechaIncorporacion: string | null | undefined,
  hasta: string,
  fechaBaja?: string | null
): boolean {
  if (fechaBaja && fechaBaja.slice(0, 10) <= hasta) return false;
  if (!fechaIncorporacion) return true;
  return fechaIncorporacion.slice(0, 10) <= hasta;
}

/**
 * Recorta una lista de clientes a los que eran cartera en `hasta`
 * ("YYYY-MM-DD", inclusive). Es LA operación del modelo: se aplica al
 * denominador (cuántos clientes había) y al numerador (cuáles pudieron
 * comprar). Contar a un cliente en uno y no en el otro distorsiona las tasas.
 */
export function vigentesAl<T extends { fecha_incorporacion?: string | null; fecha_baja?: string | null }>(
  items: readonly T[],
  hasta: string
): T[] {
  return items.filter((i) => estabaIncorporado(i.fecha_incorporacion, hasta, i.fecha_baja));
}

/** Hoy en Venezuela (UTC−4), "YYYY-MM-DD". */
export function hoyVenezuela(): string {
  return new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
}
