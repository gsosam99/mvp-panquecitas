import { cache } from "react";
import { MVP_INICIO, hoyVenezuela } from "@/lib/cohortes";

// Rango de fechas elegido en el dashboard (?desde=&hasta=). Se fija UNA vez al
// entrar a la página y las lecturas lo consultan, en vez de pasarlo como
// parámetro por cada función.
//
// Es por request: `cache` de React devuelve el mismo objeto dentro de un render
// y uno nuevo en el siguiente. Fuera de un render (Route Handlers) no hay rango
// y las lecturas traen todo, como antes.

export interface Rango {
  /** "YYYY-MM-DD", incluido. */
  desde: string;
  /** "YYYY-MM-DD", incluido. */
  hasta: string;
}

/** Primer día con datos de Panquecitas, antes del MVP de enero 2027. */
export const DATOS_INICIO = "2026-08-03";

const almacen = cache((): { rango: Rango | null } => ({ rango: null }));

export function fijarRango(rango: Rango): void {
  almacen().rango = rango;
}

export function rangoActual(): Rango | null {
  return almacen().rango;
}

/** ¿La fecha cae en el rango elegido? Sin rango, siempre. Acepta fecha o fecha con hora. */
export function enRango(fecha: string): boolean {
  const r = almacen().rango;
  if (!r) return true;
  const dia = fecha.slice(0, 10);
  return dia >= r.desde && dia <= r.hasta;
}

/**
 * ¿La fecha sirve de historial para medir algo dentro del rango? Es el caso de
 * la rotación entre visitas: la última visita cae en el rango, pero la anterior
 * puede ser de antes. El tope es siempre el cierre del rango. Un rango del MVP
 * no usa historial del piloto de agosto-septiembre.
 */
export function enHistorial(fecha: string): boolean {
  const r = almacen().rango;
  if (!r) return true;
  const dia = fecha.slice(0, 10);
  return dia <= r.hasta && (r.desde < MVP_INICIO || dia >= MVP_INICIO);
}

/** Fecha a la que se mira la cartera: el cierre del rango, o hoy si no hay rango. */
export function fechaCorte(): string {
  const hoy = hoyVenezuela();
  const r = almacen().rango;
  return r && r.hasta < hoy ? r.hasta : hoy;
}

/** Primer día que cuenta para los promedios por día hábil. */
export function inicioConteo(): string {
  const r = almacen().rango;
  return r && r.desde > DATOS_INICIO ? r.desde : DATOS_INICIO;
}

/**
 * Rango por defecto: todo lo transcurrido del MVP. Antes del arranque muestra
 * los datos de agosto y septiembre de 2026; desde MVP_INICIO quedan archivados
 * (siguen en la base y se ven eligiendo esas fechas).
 */
export function rangoPorDefecto(): Rango {
  const hoy = hoyVenezuela();
  return { desde: hoy >= MVP_INICIO ? MVP_INICIO : DATOS_INICIO, hasta: hoy };
}

/** ¿Es una fecha "YYYY-MM-DD" que existe en el calendario? */
function esFecha(v: string | undefined): v is string {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}

/** Lee ?desde=&hasta= de la URL. Lo que falte o no sea una fecha usa el valor por defecto. */
export function rangoDeParams(params: Record<string, string | string[] | undefined>): Rango {
  const uno = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const base = rangoPorDefecto();
  const desdeParam = uno(params.desde);
  const hastaParam = uno(params.hasta);
  const desde = esFecha(desdeParam) ? desdeParam : base.desde;
  const hasta = esFecha(hastaParam) ? hastaParam : base.hasta;
  return desde <= hasta ? { desde, hasta } : { desde: hasta, hasta: desde };
}
