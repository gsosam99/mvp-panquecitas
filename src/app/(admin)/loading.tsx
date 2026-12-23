import { IndicadorCarga } from "@/components/ui/indicador-carga";

// Se muestra al instante al entrar y al cambiar de módulo, mientras el
// servidor arma la página. El menú queda visible porque vive en el layout.
export default function Loading() {
  return <IndicadorCarga texto="Cargando los datos…" />;
}
