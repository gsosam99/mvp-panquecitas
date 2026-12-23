/** Círculo girando con texto. `flotante` lo pone sobre la página, que sigue visible detrás. */
export function IndicadorCarga({ texto, flotante = false }: { texto: string; flotante?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        flotante
          ? "fixed inset-0 z-50 flex items-center justify-center bg-white/60 print:hidden"
          : "flex min-h-[60vh] items-center justify-center"
      }
    >
      <div
        className={`flex flex-col items-center gap-4 ${
          flotante ? "rounded-xl border border-slate-200 bg-white px-8 py-6 shadow-lg" : ""
        }`}
      >
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-slate-200 border-t-slate-900" aria-hidden="true" />
        <p className="text-sm font-medium text-slate-600">{texto}</p>
      </div>
    </div>
  );
}
