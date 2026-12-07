"use client";

import { useEffect } from "react";

// Solo actúa si falla el layout raíz. Reemplaza al documento completo, así que
// no tiene los estilos globales: va con estilos en línea.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error("[global]", error);
  }, [error]);

  return (
    <html lang="es">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f8fafc", color: "#0f172a" }}>
        <title>Error — Panquecitas</title>
        <main style={{ maxWidth: 420, margin: "80px auto", padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 18, color: "#be123c" }}>Algo salió mal</h1>
          <p style={{ fontSize: 14, color: "#475569" }}>La aplicación no pudo cargar. Intenta de nuevo.</p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ marginTop: 12, padding: "8px 16px", borderRadius: 8, border: 0, background: "#0f172a", color: "#fff", cursor: "pointer" }}
          >
            Reintentar
          </button>
        </main>
      </body>
    </html>
  );
}
