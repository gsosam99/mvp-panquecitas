"use client";

import { ErrorFallback } from "@/components/errors/ErrorFallback";

// Envuelve las páginas de Administrador/DIENN; el menú (layout) queda visible.
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorFallback
      error={error}
      retry={retry}
      origen="admin"
      volverHref="/dashboard"
      volverLabel="Ir al Dashboard"
    />
  );
}
