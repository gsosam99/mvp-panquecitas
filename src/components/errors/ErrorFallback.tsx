"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

interface ErrorFallbackProps {
  /** Lo que se lanzó. Desde un Server Component llega como Error con `digest`. */
  error: unknown;
  /** Vuelve a pedir y renderizar el segmento (API de error.tsx en Next 16.5). */
  retry: () => void;
  /** Dónde se registra el error en la consola, para ubicarlo en los logs. */
  origen: string;
  /** Texto de apoyo bajo el título. */
  detalle?: string;
  /** Enlace de salida si reintentar no basta. */
  volverHref?: string;
  volverLabel?: string;
}

/**
 * Pantalla de error compartida por los error.tsx de cada segmento. En
 * producción Next no manda el mensaje real de un error de servidor, solo su
 * `digest`: se muestra para poder buscarlo en los logs de Vercel.
 */
export function ErrorFallback({
  error,
  retry,
  origen,
  detalle = "No se pudo cargar esta pantalla. Intenta de nuevo; si sigue fallando, avisa al equipo con el código de abajo.",
  volverHref,
  volverLabel = "Volver al inicio",
}: ErrorFallbackProps) {
  useEffect(() => {
    console.error(`[${origen}]`, error);
  }, [error, origen]);

  const digest =
    error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  return (
    <section role="alert" className="mx-auto my-12 max-w-md rounded-xl border border-rose-100 bg-white p-6 text-center">
      <h2 className="text-lg font-semibold text-rose-700">Algo salió mal</h2>
      <p className="mt-2 text-sm text-slate-600">{detalle}</p>
      {digest && <p className="mt-3 font-mono text-xs text-slate-400">Código: {digest}</p>}
      <div className="mt-5 flex items-center justify-center gap-3">
        <Button onClick={() => retry()}>Reintentar</Button>
        {volverHref && (
          <Link href={volverHref} className="text-sm font-medium text-slate-600 underline-offset-4 hover:underline">
            {volverLabel}
          </Link>
        )}
      </div>
    </section>
  );
}
