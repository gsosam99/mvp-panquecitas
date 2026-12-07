"use client";

import { ErrorFallback } from "@/components/errors/ErrorFallback";

// Flujos de campo (auditoría y promociones). La barra superior queda visible.
export default function FieldError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorFallback
      error={error}
      retry={retry}
      origen="campo"
      detalle="No se pudo cargar esta pantalla. Revisa tu conexión e intenta de nuevo."
      volverHref="/"
    />
  );
}
