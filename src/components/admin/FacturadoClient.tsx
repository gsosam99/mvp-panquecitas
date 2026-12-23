"use client";

import { useState } from "react";
import { FacturadoHpmDropzone } from "@/components/admin/FacturadoHpmDropzone";
import { SapUploadClient } from "@/components/admin/SapUploadClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Producto = "panquecitas" | "harina-pan";

const PRODUCTOS: { key: Producto; label: string }[] = [
  { key: "panquecitas", label: "Panquecitas" },
  { key: "harina-pan", label: "Harina PAN" },
];

/**
 * Una sola pantalla para el reporte de pedido y facturado de SAP. Cada producto
 * va a su propia tabla, así que primero se elige de cuál es el archivo.
 */
export function FacturadoClient() {
  const [producto, setProducto] = useState<Producto>("panquecitas");
  const nombre = PRODUCTOS.find((p) => p.key === producto)!.label;

  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900 mb-4">Facturado</h1>

      <fieldset className="mb-6">
        <legend className="text-sm font-medium text-slate-700 mb-2">¿De qué producto es el reporte?</legend>
        <div className="flex flex-wrap gap-2">
          {PRODUCTOS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={producto === key}
              onClick={() => setProducto(key)}
              className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                producto === key
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      {producto === "panquecitas" ? (
        <SapUploadClient mode="facturacion" />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Pedido y facturado de {nombre}</CardTitle>
          </CardHeader>
          <CardContent>
            <FacturadoHpmDropzone />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
