"use client";

import { ErrorFallback } from "@/components/errors/ErrorFallback";

// Red de seguridad para lo que no tiene un error.tsx más cercano (acceso, registro, inicio).
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorFallback error={error} retry={retry} origen="app" volverHref="/" />;
}
