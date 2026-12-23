// Lector del CSV del proxy: reporte SAP "Venta Acumulada" (N7_V_SD88_WEB), con
// una fila por cliente × grupo vendedor × categoría y una columna de KGL por mes.
// Es puro (sin servidor) porque corre en el navegador: el archivo de un año
// entero pesa demasiado para mandarlo crudo al servidor, así que se lee y se
// agrega acá y se sube ya resumido, en lotes.
//
// Formato observado (muestra del 09-12-2026):
//   - separador ";", coma decimal, celdas vacías = 0, nombres entre comillas;
//   - 5 filas de encabezado: la 4ª trae los meses ("oct-25" … "sept-26",
//     "Resultado total") y la 5ª los nombres de columna ("Cliente (T)",
//     "Tipo de Cliente (N)", "Categoria de productos (N)", "Area de Ventas
//     (Ofic. Vta) (N)", "KGL"…);
//   - "Resultado total" es el PROMEDIO de los meses con dato, no la suma: se ignora;
//   - el mismo cliente se repite por grupo vendedor (p. ej. W28 y W29): se suman.

export interface FilaProxy {
  sap_code: string;
  categoria_sap: string;
  /** Primer día del mes, "YYYY-MM-01". */
  mes: string;
  kg: number;
  tipo_cliente: string | null;
  oficina_venta: string | null;
}

export interface CategoriaLeida {
  codigo: string;
  nombre: string;
  kg: number;
  clientes: number;
}

export interface ProxyCsvResult {
  filas: FilaProxy[];
  meses: string[];
  categorias: CategoriaLeida[];
  oficinas: string[];
  errores: string[];
}

const MESES: Record<string, number> = {
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, set: 9, oct: 10, nov: 11, dic: 12,
};

/** "oct-25" / "sept-26" / "ene.2026" → "2025-10-01". null si no es un mes. */
export function parsearMes(texto: string): string | null {
  const m = texto.trim().toLowerCase().match(/^([a-zñ]+)[\s.\-/]*(\d{2}|\d{4})$/);
  if (!m) return null;
  const mes = MESES[m[1]];
  if (!mes) return null;
  const anio = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
  return `${anio}-${String(mes).padStart(2, "0")}-01`;
}

/** "1.234,5" → 1234.5; "" → 0. Coma decimal y punto de miles, como exporta SAP. */
export function parsearNumero(texto: string): number {
  const limpio = texto.trim().replace(/\s/g, "");
  if (!limpio) return 0;
  const n = Number(limpio.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/** Separa una línea CSV con ";" respetando comillas (y "" como comilla escapada). */
function partirLinea(linea: string): string[] {
  const out: string[] = [];
  let actual = "";
  let enComillas = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (enComillas) {
      if (c === '"' && linea[i + 1] === '"') {
        actual += '"';
        i++;
      } else if (c === '"') {
        enComillas = false;
      } else {
        actual += c;
      }
    } else if (c === '"') {
      enComillas = true;
    } else if (c === ";") {
      out.push(actual);
      actual = "";
    } else {
      actual += c;
    }
  }
  out.push(actual);
  return out;
}

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

export function parseProxyCsv(texto: string): ProxyCsvResult {
  const lineas = texto.replace(/^﻿/, "").split(/\r?\n/);
  const errores: string[] = [];

  // Fila de meses: la primera con al menos 2 celdas que parecen mes.
  let filaMeses = -1;
  let columnasMes: { col: number; mes: string }[] = [];
  for (let i = 0; i < Math.min(lineas.length, 20); i++) {
    const celdas = partirLinea(lineas[i]);
    const meses = celdas
      .map((c, col) => ({ col, mes: parsearMes(c) }))
      .filter((x): x is { col: number; mes: string } => x.mes !== null);
    if (meses.length >= 2) {
      filaMeses = i;
      columnasMes = meses;
      break;
    }
  }
  if (filaMeses < 0) {
    return { filas: [], meses: [], categorias: [], oficinas: [], errores: ["No encontré la fila de meses (oct-25, nov-25…)."] };
  }

  // Fila de nombres de columna: la primera después de los meses que trae "Cliente".
  let filaNombres = -1;
  let colCliente = -1;
  let colTipo = -1;
  let colCategoria = -1;
  let colCategoriaNombre = -1;
  let colOficina = -1;
  for (let i = filaMeses + 1; i < Math.min(lineas.length, filaMeses + 5); i++) {
    const celdas = partirLinea(lineas[i]).map(normalizar);
    const idx = (pred: (c: string) => boolean) => celdas.findIndex(pred);
    const cliente = idx((c) => c.startsWith("cliente"));
    if (cliente < 0) continue;
    filaNombres = i;
    colCliente = cliente;
    colTipo = idx((c) => c.startsWith("tipo de cliente"));
    colCategoria = idx((c) => c.startsWith("categoria"));
    // La categoría viene en dos columnas seguidas: código y nombre.
    colCategoriaNombre = colCategoria >= 0 && celdas[colCategoria + 1]?.startsWith("categoria") ? colCategoria + 1 : -1;
    colOficina = idx((c) => c.startsWith("area de ventas") || c.startsWith("oficina"));
    break;
  }
  if (filaNombres < 0 || colCategoria < 0) {
    return {
      filas: [],
      meses: [],
      categorias: [],
      oficinas: [],
      errores: ['No encontré las columnas "Cliente" y "Categoria de productos" debajo de la fila de meses.'],
    };
  }

  const acumulado = new Map<string, FilaProxy>();
  const nombresCategoria = new Map<string, string>();
  const clientesPorCategoria = new Map<string, Set<string>>();
  const kgPorCategoria = new Map<string, number>();
  const oficinas = new Set<string>();

  for (let i = filaNombres + 1; i < lineas.length; i++) {
    if (!lineas[i].trim()) continue;
    const celdas = partirLinea(lineas[i]);
    const sap = (celdas[colCliente] ?? "").trim();
    const categoria = (celdas[colCategoria] ?? "").trim().toUpperCase();
    // Subtotales de SAP ("Resultado", "Total") y filas sin cliente o categoría.
    if (!sap || !categoria || /resultado|total/i.test(sap) || /resultado|total/i.test(categoria)) continue;

    const tipo = colTipo >= 0 ? (celdas[colTipo] ?? "").trim() || null : null;
    const oficina = colOficina >= 0 ? (celdas[colOficina] ?? "").trim().toUpperCase() || null : null;
    if (oficina) oficinas.add(oficina);
    if (colCategoriaNombre >= 0 && !nombresCategoria.has(categoria)) {
      nombresCategoria.set(categoria, (celdas[colCategoriaNombre] ?? "").trim());
    }

    for (const { col, mes } of columnasMes) {
      const kg = parsearNumero(celdas[col] ?? "");
      if (kg === 0) continue;
      const clave = `${sap}|${categoria}|${mes}`;
      const previa = acumulado.get(clave);
      if (previa) previa.kg += kg;
      else acumulado.set(clave, { sap_code: sap, categoria_sap: categoria, mes, kg, tipo_cliente: tipo, oficina_venta: oficina });
      kgPorCategoria.set(categoria, (kgPorCategoria.get(categoria) ?? 0) + kg);
      if (!clientesPorCategoria.has(categoria)) clientesPorCategoria.set(categoria, new Set());
      clientesPorCategoria.get(categoria)!.add(sap);
    }
  }

  const filas = [...acumulado.values()].map((f) => ({ ...f, kg: Math.round(f.kg * 1000) / 1000 }));
  if (filas.length === 0) errores.push("El archivo no trae ventas (todas las celdas de KGL están vacías).");

  return {
    filas,
    meses: [...new Set(columnasMes.map((c) => c.mes))].sort(),
    categorias: [...kgPorCategoria.entries()]
      .map(([codigo, kg]) => ({
        codigo,
        nombre: nombresCategoria.get(codigo) ?? "",
        kg: Math.round(kg),
        clientes: clientesPorCategoria.get(codigo)?.size ?? 0,
      }))
      .sort((a, b) => b.kg - a.kg),
    oficinas: [...oficinas].sort(),
    errores,
  };
}
