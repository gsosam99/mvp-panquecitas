// Constantes de sectorización puras (sin dependencias de servidor/Supabase)
// para que puedan importarse también desde Client Components — ver
// src/lib/universe.ts, que las re-exporta junto con las queries que sí
// necesitan el cliente de Supabase (server-only).

export const CUMANA_SECTOR = "Cumaná" as const;
export const BARQUISIMETO_SECTOR = "Barquisimeto" as const;

export const PILOT_SECTORS = [CUMANA_SECTOR, BARQUISIMETO_SECTOR] as const;

/**
 * Ciudades del MVP de enero 2027 (DIENN, 17-12-2026): Barquisimeto completo
 * (oficinas Este, Oeste y Centro) y Cumaná. Desde abril 2027 entran ciudades
 * nuevas cada 2 meses; para eso este tipo tiene que pasar a derivarse de la
 * cartera en vez de ser una lista fija.
 */
export type Sector = "cumana" | "barquisimeto";

// Rango Unicode de marcas diacríticas combinantes (para quitar tildes tras
// normalize("NFD")) — mismo enfoque que normalizeHeader() en excel-parser.ts.
const DIACRITICS_RE = new RegExp(
  `[${String.fromCharCode(0x0300)}-${String.fromCharCode(0x036f)}]`,
  "g"
);

function foldSector(value: string): string {
  return value.trim().toUpperCase().normalize("NFD").replace(DIACRITICS_RE, "").replace(/\s+/g, " ");
}

// Comparación sin tildes ni espacios: la cartera trae "CUMANA" (sin tilde),
// pero el roster de personal (field_workers, cargado a mano desde Admin) o
// cargas futuras pueden traer "Cumaná"/"CUMANÁ" — deben resolver al mismo
// sector. Bug real detectado: con comparación exacta, un trabajador con
// oficina_venta="Cumaná" nunca hacía match contra "CUMANA" y no veía PDVs.
const OFICINAS_POR_SECTOR: Record<Sector, readonly string[]> = {
  cumana: ["CUMANA"],
  barquisimeto: ["BARQUISIMETO ESTE", "BARQUISIMETO OESTE", "BARQUISIMETO CENTRO", "BARQUISIMETO"],
};

const SECTOR_POR_OFICINA = new Map<string, Sector>(
  (Object.entries(OFICINAS_POR_SECTOR) as [Sector, readonly string[]][]).flatMap(([sector, oficinas]) =>
    oficinas.map((o) => [foldSector(o), sector] as [string, Sector])
  )
);

export function sectorGroup(oficinaVenta: string | null | undefined): Sector | null {
  if (!oficinaVenta) return null;
  return SECTOR_POR_OFICINA.get(foldSector(oficinaVenta)) ?? null;
}

export const SECTOR_LABELS: Record<Sector, string> = {
  cumana: CUMANA_SECTOR,
  barquisimeto: BARQUISIMETO_SECTOR,
};

/** Las ciudades del MVP, en el orden de las pestañas. */
export const SECTOR_KEYS: readonly Sector[] = ["barquisimeto", "cumana"];

// Las 6 franquiciadas del modelo INDIRECTO de Barquisimeto Este (Cabudare). El
// nombre de la constante quedó de cuando se creyó que eran solo distribuidoras
// sueltas coladas por el reporte de Pedidos y Facturado; DIENN confirmó el
// 01-09-2026 que son las que abastecen a los PDV del grupo vendedor W05 —la
// tanda "Indirecto Cabudare" de src/lib/cohortes.ts—, el mismo rol que las de
// Cumaná en la lista de abajo. NO BORRAR pensando que son basura vieja.
//
// Ellas mismas traen grupo vendedor W05, así que la regla de cohorte les
// asignaría "Indirecto Cabudare"; da igual, porque estar en esta lista las
// saca del universo antes de que eso importe. Misma situación que las de
// Cumaná con U27/U28.
//
// Pasan el filtro de sector pero NO son puntos de venta finales, solo
// abastecen a abastos/bodegas. Se excluyen aquí a nivel de código porque la
// limpieza en la base de datos no es suficiente por sí sola (si vuelven a
// aparecer en un reporte y se refrescan sus datos de cartera, la fila
// persiste). Nunca deben contar en el universo real del piloto ni recibir
// visitas de mercaderista/promotora.
// Ver conversación con Alejandro (07-08-2026), Mariana Di Buongrazio
// (08-08-2026) y DIENN (01-09-2026).
export const DISTRIBUIDORAS_INTERMEDIARIAS_SAP_CODES = [
  "22401103", // DISTRIBUIDORA ANCALU, S.A — grupo vendedor W05, abastece 73 PDV (DIENN, 01-09-2026)
  "22401504", // DISTRIBUIDORA LEOMAR, S.A
  "22401950", // DISTRIBUIDORA LA EXCELENCIA, C.A
  "22403639", // DISTRIBUIDORA D'AVALLGAR, C.A.
  "22405578", // DISTRIBUIDORA KATAO, C.A
  "22406035", // DISTRIBUIDORA ANTONELLI F&G, C.A
] as const;

// Franquiciadas del modelo indirecto de Cumaná: 5 con el arranque del
// 14-08-2026 (Alejandro, 21-08-2026) y 7 más con la ampliación del
// 08-09-2026 (DIENN, 11-09-2026). Mismo tratamiento que las de arriba: no
// son población, solo se leen para lo facturado y lo pedido. Los PDV reales
// que abastecen SÍ son cartera y se distinguen por los grupos vendedores
// U27/U28 — ver COHORTES_NUEVAS en src/lib/cohortes.ts.
//
// Las 7 de la segunda tanda ("Indirecto Cumaná 2", 08-09-2026) salen de las
// columnas FQ_COD y RS_FQ del archivo de cartera, que dicen qué franquiciada
// abastece a cada PDV. El comentario entre paréntesis es su zona de franquicia
// y cuántos PDV atiende, para poder cuadrar la tanda: las 7 suman los 975.
// Ojo, esas dos columnas están en AE/AF, fuera del rango con filtro del Excel
// (A:AD), así que no aparecen si solo se mira la tabla filtrada.
const FRANQUICIADAS_CUMANA_2_SAP_CODES = [
  "22403033", // DISTRIBUIDORA TRES REIS C.A. (V0411A, 130 PDV)
  "22401861", // DISTRIBUIDORA BLANCO SALAZAR, S.A. (V1471A, 122 PDV)
  "22403700", // INVERSIONES KODSO, C.A. (V1463A, 164 PDV)
  "22405252", // DISTRIBUIDORA HERMANO BLANCO, C.A. (V1460A, 144 PDV)
  "22405973", // DISTRIBUIDORA MARGON 2024, C.A. (V1468A, 233 PDV)
  "22406051", // DISTRIBUIDORA LOS GONZALEZ ZZ CA (V1461A, 84 PDV)
  "22406064", // HERMANOS BENITEZ RAMOS, C.A (V1464A, 98 PDV)
] as const;

export const FRANQUICIADAS_INDIRECTO_SAP_CODES = [
  "22401000", // COMERCIAL VELIZ SUCRE, C.A.
  "22403226", // KEYKA, C.A.
  "22403689", // DISTRIBUIDORA NURCARLYS, C.A.
  "22405444", // DISTRIBUIDORA RCY 85, C.A.
  "22405792", // INVERSIONES C.C., C.A.
  // ── Segunda tanda, 08-09-2026 ──
  ...FRANQUICIADAS_CUMANA_2_SAP_CODES,
] as const;

const EXCLUDED_DISTRIBUIDOR_SAP_CODES = new Set<string>([
  ...DISTRIBUIDORAS_INTERMEDIARIAS_SAP_CODES,
  ...FRANQUICIADAS_INDIRECTO_SAP_CODES,
]);

export function isExcludedDistribuidor(sapCode: string | null | undefined): boolean {
  return !!sapCode && EXCLUDED_DISTRIBUIDOR_SAP_CODES.has(sapCode.trim());
}
