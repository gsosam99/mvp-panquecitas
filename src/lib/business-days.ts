// Días hábiles (Lunes–Viernes). Todos los cálculos de la app que prorratean
// por días — ritmo diario de venta, días de inventario, rotación en calle —
// usan DÍAS HÁBILES, no días calendario: el producto se vende y se despacha de
// lunes a viernes, así que dividir por 7 (o contar fines de semana) subestima
// el ritmo diario real. Un mes tiene ~21-22 días hábiles.

/** Días hábiles por semana (L–V). */
export const DIAS_HABILES_POR_SEMANA = 5;

/**
 * Días hábiles en un ciclo de ronda quincenal. El ciclo dura ~14 días
 * calendario entre rondas; excluyendo fines de semana quedan ~10 días hábiles.
 */
export const DIAS_HABILES_POR_QUINCENA = 10;

/**
 * Días hábiles (L–V) entre dos fechas "YYYY-MM-DD", ambas incluidas.
 * Devuelve al menos 1 para poder usarse como divisor sin riesgo.
 *
 * Se cuenta en UTC a propósito: las fechas de los reportes SAP vienen como
 * fecha pura (sin hora ni zona), así que interpretarlas en local desplazaría
 * el día en husos negativos como el de Venezuela.
 */
export function contarDiasHabiles(desde: string, hasta: string): number {
  const inicio = Date.parse(`${desde.slice(0, 10)}T00:00:00Z`);
  const fin = Date.parse(`${hasta.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(inicio) || Number.isNaN(fin) || fin < inicio) return 1;

  let habiles = 0;
  for (let t = inicio; t <= fin; t += 86_400_000) {
    const dow = new Date(t).getUTCDay(); // 0=Dom, 6=Sáb
    if (dow !== 0 && dow !== 6) habiles++;
  }
  return Math.max(1, habiles);
}

/**
 * Los días hábiles (L–V) de [desde, hasta], ambos incluidos, como fechas ISO.
 * Lista vacía si el rango no es válido o va al revés. Mismo conteo en UTC y
 * por el mismo motivo que contarDiasHabiles.
 */
export function diasHabilesEntre(desde: string, hasta: string): string[] {
  const inicio = Date.parse(`${desde.slice(0, 10)}T00:00:00Z`);
  const fin = Date.parse(`${hasta.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(inicio) || Number.isNaN(fin) || fin < inicio) return [];

  const dias: string[] = [];
  for (let t = inicio; t <= fin; t += 86_400_000) {
    const d = new Date(t);
    const dow = d.getUTCDay(); // 0=Dom, 6=Sáb
    if (dow !== 0 && dow !== 6) dias.push(d.toISOString().slice(0, 10));
  }
  return dias;
}

/**
 * El día hábil al que se imputa una venta: la misma fecha si cae de lunes a
 * viernes, y el lunes siguiente si cae sábado o domingo (DIENN, 14-09-2026).
 *
 * Las series diarias del piloto son SOLO de días hábiles: cada día hábil
 * aparece, con 0 si no hubo venta, y entra al divisor del promedio de ratios
 * (DIENN, 11-09-2026 — el 10-09 sin ventas en Cabudare tiene que bajarle el
 * ratio). Una venta de fin de semana no puede quedar como un punto aparte,
 * porque sumaría un día que no es hábil al divisor, ni puede descartarse,
 * porque son kilos reales. Se suma al siguiente hábil.
 *
 * Hay que aplicarla ANTES de agrupar por día y también al calcular el último
 * día reportado: una venta de sábado que cierra el reporte extiende la serie
 * hasta el lunes.
 */
export function siguienteDiaHabil(dia: string): string {
  const t = Date.parse(`${dia.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t)) return dia.slice(0, 10);
  const dow = new Date(t).getUTCDay(); // 0=Dom, 6=Sáb
  const salto = dow === 6 ? 2 : dow === 0 ? 1 : 0;
  return new Date(t + salto * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Días hábiles de "3 meses" (21 por mes). Es una constante, no un conteo del
 * calendario (decisión del usuario, 26-08-2026): convierte el proxy, que es un
 * ritmo por día hábil, en un volumen de 3 meses con el mismo multiplicador para
 * todas las categorías.
 */
export const DIAS_HABILES_3M = 63;
