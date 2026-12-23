# Decisiones de implementación — Cambios Panquecitas (login por cédula, cartera, Mercaderista, Admin, DIENN)

Este documento resume las decisiones y supuestos tomados al implementar los cambios descritos en
"Cambios en app Panquecitas - Versión Ale" (las 3 pestañas: login/mercaderista/promotora, admin,
DIENN) más el roster de personal de campo y la cartera de clientes. Está pensado para que el
equipo lo revise y confirme/corrija donde haga falta — varios puntos no tenían una fórmula o
fuente de datos exacta en el documento original, así que se tomó la interpretación más razonable
y se documenta aquí explícitamente.



## Cartera de clientes: no se importó el archivo pegado en el chat

Se construyó la funcionalidad completa para cargar/actualizar la cartera de clientes (pantalla
Admin → "Cartera de Clientes", parser `parseCarteraExcel` en `src/lib/excel-parser.ts`), pero
**no se hizo la carga inicial con los datos que Ale pegó en el chat**. Motivo: el archivo llegó ya
convertido a tabla markdown por una herramienta externa, y esa conversión tiene errores de
codificación visibles (ej. "CUMANÃ" en vez de "CUMANÁ", "BÃ¡sico" en vez de "Básico"). Corregir
eso a ciegas fila por fila (sin poder verificar contra el archivo Excel/CSV original) es un riesgo
real de corromper datos de clientes reales (nombres, códigos SAP). Es más seguro que el equipo
suba el archivo Excel/CSV original directamente en Admin → Cartera de Clientes, donde el parser lo
procesa sin pasar por esa conversión con errores.

## Roster de personal de campo

Sí se cargó completo (son solo 4 personas, sin riesgo de codificación) en el seed de la migración
003:

| Cédula | Nombre | Rol | Oficina de Venta |
|---|---|---|---|
| 30124915 | Mariana Di Buongrazio | Promotora | Barquisimeto Este |
| 29611053 | Mikhaela Barboza | Mercaderista | Barquisimeto Este |
| 20675455 | Imalay Castro | Promotora | Cumaná |
| 1234 | Isabella Maggio | Mercaderista | Cumaná |

Se agregó una pantalla Admin ("Personal de Campo") para agregar/editar/desactivar personas sin
tocar código, ya que el documento dice "la base de datos que te enviaremos" — se asumió que esta
lista se actualiza con el tiempo.

## Decisiones de interpretación

1. **Login de campo**: se mantienen las 2 tarjetas de perfil (Promotora/Mercaderista) en la home;
   el registro pide solo cédula. El servidor la valida contra `field_workers`; si no existe, error
   "Cédula no registrada"; si existe pero con otro rol, error explicando cuál es su rol real.
   Nombre/apellido/oficina se toman del roster.

2. **Sectorización**: se reemplazó la clasificación por centro poblado (Cumaná/Marigüitar/
   Güirintal vs. Cabudare) por Oficina de Venta (`locations.oficina_venta`, valores "CUMANA" /
   "BARQUISIMETO ESTE"). Afecta: qué PDV ve cada trabajador de campo, los sectores en Admin, y el
   filtro de segmento en DIENN.

3. **Cartera de clientes → columna nueva**: se agregó `locations.oficina_venta`. La carga de
   cartera es un *upsert* por código SAP; se verificó que el upload mensual de ventas (Carga SAP)
   no la pisa, porque ese payload no incluye esa columna.

4. **"Segmento" = columna "Tipo de Cliente"** de la cartera (HIPERMERCADOS, SUPERMERCADOS,
   BODEGAS, PANADERIA/PASTELERIA, etc.), no el enum interno `LocationType` (que solo tiene 4
   valores gruesos). Se usa así en la tabla de DIENN y en las reglas de alerta de Admin, porque el
   documento de Admin menciona esos valores literalmente.

5. **Rediseño del módulo Anaquel — cambio de comportamiento real, no solo de UI**: el documento
   nuevo pide contar un **total único** de unidades en anaquel (ya no separado por presentación
   400g/800g como hacía la versión anterior). Se agregó `mercaderista_visits.total_units_anaquel`
   y **se dejó de insertar filas `ANAQUEL` en `inventory_audits`** (esa zona queda como dato
   histórico, no se borra el enum ni el constraint por seguridad, pero el código nuevo no la usa
   más). El precio por presentación (400g/800g, con opción "no disponible") ahora vive en
   `mercaderista_visits.price_400` / `price_800` (+ flags `_na`), no en `inventory_audits`.

6. **Consecuencia sobre "Mix de Producto" en DIENN**: originalmente se planteó calcular el mix
   400g/800g desde "anaquel + depósito". Al construir el punto 5 quedó claro que el anaquel nuevo
   ya no distingue presentación, así que **el mix se calcula solo desde el depósito** (bultos/
   unidades sueltas por presentación, que sí se sigue capturando). Es una aproximación de mezcla
   de inventario en depósito, no de ventas reales — no hay otra fuente disponible hoy.

7. **Alerta "% cobertura material POP"** (Admin, Bloque 1): el documento dice "Criterio de
   alerta: NO en materiales con preciadores". Se interpretó como: el material POP está presente
   (`pop_present = true`) pero su preciador no tiene el precio marcado (`pop_price_tag = false`).
   La "lista de incidencias" es el listado de esos PDV.

8. **Caras frontales** (Admin, Bloque 1): regla nueva por tipo de cliente. Si `tipo_cliente` ∈
   {HIPERMERCADOS, SUPERMERCADOS, DIST.VIVER/BEB NO AL, MAYOR VIVE/CONF/BEBI} → alerta si caras
   frontales < 4. Para el resto → alerta si no hay presencia de producto. Reemplaza la regla
   anterior de "< 2" global.

9. **"Tienda Perfecta" (Admin) vs. "Tienda Ideal" (DIENN)**: el documento da el nombre nuevo para
   Admin pero no una fórmula distinta para "Tienda Ideal" en DIENN — solo dice que debe
   incluirse ahí. Se renombró la función existente (`getIndiceTiendaPerfecta`, antes
   `getIndiceTiendaIdeal`) y se muestra el **mismo cálculo** bajo ambos nombres (Admin y DIENN)
   hasta que el equipo defina una fórmula distinta para "Tienda Ideal".

10. **Gráfico "Cobertura y Comunicación por Ciudad"** (DIENN): no existe en el sistema ningún dato
    de campañas de comunicación ni metas por ciudad. Se usa un proxy: *Cobertura* = % acumulado
    semanal de PDV visitados por mercaderista; *Comunicación* = % acumulado semanal de PDV con
    material POP presente; "Ciudad" = los 2 sectores; la "meta" es el universo total de PDV del
    sector (no hay una meta editable todavía).

11. **Columnas "% HPM vs Base" y "% HPM TOTAL"** (tabla Detalle de Clientes, DIENN): HPM = Harina
    PAN. `% HPM TOTAL` = kg de Harina PAN del segmento / kg de Harina PAN de todo el universo.
    `% HPM vs Base` = participación de Panquecitas sobre el Harina PAN de ese segmento (mismo
    cálculo que ya existía como `shareMvp` en el modelo de escalamiento, aplicado por segmento).

12. **Pedidos pendientes por entregar** (DIENN): no hay archivo de ejemplo del reporte SAP. Se
    construyó: tabla `sap_pending_orders`, un parser "best-effort" (`parsePendingOrdersExcel`)
    que busca columnas por nombre de encabezado en vez de posición fija, pantalla Admin de carga,
    y el listado en DIENN. **El layout exacto se debe ajustar cuando llegue un archivo real** —
    ver comentarios en `src/lib/excel-parser.ts`.

13. **Imágenes de referencia** (Dangler/Tent Card/Preciador, caras frontales 3/6): las fotos del
    documento están incrustadas en el PDF, no como archivos de imagen independientes, así que no
    se pudieron extraer como assets reales. Se muestran tarjetas de referencia con texto
    descriptivo en su lugar. Reemplazar por fotos reales en `public/` cuando estén disponibles
    (ver `MATERIAL_REFERENCE` en `src/components/field/AuditWizard.tsx`).

14. **Moneda en el módulo de Precio**: el documento no menciona USD/Bs. para el nuevo módulo de
    precio, pero la app ya tenía esa lógica (tasa BCV, conversión manual) en el anaquel viejo. Se
    reutilizó tal cual, ahora aplicada al nuevo módulo de precio.

15. **Horizonte de proyección "Ton → Meses"** (DIENN, tarjeta Running de Ventas): el documento no
    especifica a cuántos meses proyectar. Se usó un horizonte fijo de **3 meses** al ritmo semanal
    actual — ajustar `PROYECCION_MESES` en `src/lib/dienn-queries.ts` si el equipo prefiere otro
    horizonte.

16. **Filtro reactivo de segmento en DIENN** (Tabs TOTAL / sector): se precalculan los 3 cortes
    posibles (TOTAL, Cumaná, Barquisimeto Este) en el servidor y se le pasan todos al cliente, que
    solo cambia cuál mostrar — así el cambio de filtro es instantáneo sin ida y vuelta al
    servidor, tal como pide el documento ("re-filtrarse e instanciarse en tiempo real").

## Ronda 2 — "Arreglos app Panquecitas" (bugs de Admin + motor de Sell-Out + tickets Promotora)

### Bugs de Admin corregidos

- **`sectorGroup` no toleraba tildes/mayúsculas**: el roster de personal (`field_workers`) se
  cargó con "Cumaná" (con tilde), pero la cartera trae "CUMANA" (sin tilde) y la comparación era
  exacta — por eso el personal de Cumaná no veía ningún PDV. Ahora `sectorGroup` normaliza
  (`normalize("NFD")` + quitar diacríticos) antes de comparar, en `src/lib/sectors.ts`.
- **"Personal de Campo" aparecía vacío hasta crear a alguien**: la página usaba
  `createSupabaseServerClient()` (cliente anon, sujeto a RLS) para leer `field_workers`, tabla sin
  política de lectura para anon/authenticated (por diseño). Se cambió a
  `createSupabaseServiceClient()`, igual que ya hacía `/api/field-workers`.
- **Pestaña "Localidades" eliminada**: era redundante con "Cartera de Clientes" — se borró la
  página, su cliente (`LocationsClient.tsx`) y sus rutas (`/api/locations`).
- Se agregó un diagnóstico "sin sector reconocido" en la respuesta de la carga de cartera, para
  detectar de inmediato si una carga futura trae valores de Oficina de Venta que no calzan con
  Cumaná/Barquisimeto Este (mismo síntoma que el bug original, pero por datos, no por código).

### Motor de Sell-Out y Mix de Producto

> **Actualización 09-12-2026:** se quitaron los módulos Despachos SAP y Sell-Out de Cadenas
> (pantallas, rutas, parsers) y el motor por rondas `computeSellOut()`, por decisión de DIENN
> (07-12-2026). Nunca se cargaron datos en `sap_dispatches` ni en `sell_out_reportado`. El
> dashboard sigue mostrando el Sell-Out por cliente (`getSellOutPorClienteDiff`: Radar −
> inventario del mercaderista). Las tablas se eliminan en un paso aparte.

17. **Conteo de anaquel por presentación**: el documento nuevo pide que el ejemplo del Sell-Out
    use unidades exhibidas "de 800g" específicamente, lo que choca con la decisión #5 de la ronda
    anterior (anaquel = un solo total, sin presentación). Se resolvió **sumando** dos contadores
    nuevos (`anaquel_400_units`, `anaquel_800_units`) al mismo paso del wizard, que deben sumar el
    total ya existente — no se quitó nada de lo ya construido.

18. **El reporte SAP de "Carga SAP" no sirve para el corte D-1**: es un reporte mensual agregado
    (cada fila queda con fecha 1º de mes), no despachos individuales con fecha real. La fórmula de
    Sell-Out pedida necesita fecha real por despacho para el corte "D-1" entre rondas. Se creó una
    tabla y carga nuevas (`sap_dispatches`, Admin → Despachos SAP) independientes del reporte
    mensual existente. **El motor de Sell-Out no tiene datos hasta que se cargue al menos un
    archivo de despachos real** — el formato exacto de ese reporte tampoco se confirmó todavía, así
    que el parser (`parseDispatchesExcel`) es "best-effort" por nombre de columna, igual que
    `parsePendingOrdersExcel`.

19. **Rondas de visita fijas**: las 4 fechas dadas (10-14/08, 24-28/08, 07-11/09, 21-25/09) se
    guardaron como constante en `src/data/visit-rounds.ts`. Para cada cliente, la "visita de la
    ronda N" es su visita de mercaderista más reciente dentro de esa ventana de fechas; si no hay
    ninguna, esa ronda queda sin dato para ese cliente (no se inventa ni se interpola).

20. **Cálculo en vivo, sin tabla de caché**: el Sell-Out (incluyendo el arrastre de negativos entre
    rondas) se calcula cada vez que se abre el dashboard DIENN (`computeSellOut()` en
    `src/lib/sellout-queries.ts`), no se guarda en una tabla aparte. Más simple y sin riesgo de
    desincronización, aceptable para el volumen de datos de este MVP.

21. **Resolución de presentación (SKU) en despachos/Sell-Out reportado/Cartera**: como no hay un
    mapeo oficial de SKU de SAP a presentación, se usa una heurística (`resolveVariantFromSku` en
    `src/data/catalog.ts`): si el texto de la columna SKU/presentación contiene "400" o "800", se
    asigna esa presentación; si no, el despacho no se puede desglosar por presentación y queda
    fuera del cálculo del Mix de Producto (pero si se identifican, sí se cuenta). Ajustar esta
    heurística cuando se conozcan los códigos SKU reales.

22. **Sell-Out reportado por Cadenas**: a diferencia de despachos/pedidos pendientes, aquí sí se
    dieron las columnas exactas (Nº cliente, Fecha Inicio, Fecha Fin, Volumen/Unidades, SKU
    opcional), así que `parseSellOutReportadoExcel` sigue ese layout tal cual, sin heurística de
    nombres alternativos más allá de sinónimos directos.

23. **Cómo se marca un cliente como "Reportado_B2B"**: no existe hoy una pantalla de edición de
    cliente individual (se quitó "Localidades"). Se agregó una columna opcional "Fuente Sell-Out"
    reconocida por `parseCarteraExcel` — si el próximo archivo de cartera la incluye con valores
    tipo "B2B"/"Reportado", ese cliente pasa a `Reportado_B2B` en la próxima carga.

24. **"Días de Inventario en Calle"**: se calculó como inventario promedio (kg) ÷ ritmo diario de
    Sell-Out real (Sell-Out total ÷ (14 días × número de pares de rondas con dato)), mismo estilo
    que el cálculo ya existente de "Días de inv." en la tarjeta Running de Ventas.

25. **Reporte de Mercaderistas (DIENN, 17-09-2026)**: la sección del final del dashboard DIENN
    (`ReporteMercaderistas.tsx`) no agrega datos nuevos, reúne lo que ya captura el wizard de
    auditoría. Decisiones: (a) los porcentajes globales se miden sobre la **última visita de cada
    PDV** del período, para que un PDV visitado muchas veces no pese más que los demás — el corte
    por mercaderista sí usa todas sus visitas, porque ahí se evalúa el trabajo hecho; (b) el
    universo son **los 358 del piloto inicial** (cohorte "Piloto original"), NO la cartera
    ampliada: los mercaderistas solo visitan esos PDV, así que medir la cobertura contra los 1100+
    de la cartera la hundiría con PDV que nadie se propuso visitar. Se incluyen todos, visitados o
    no, para ver quién no ha sido visitado y quién fue visitado pero **no compró Panquecitas**
    (Radar acumulado = 0); (c) un PDV de otra tanda solo aparece si tiene visitas registradas (la
    app de campo le lista al mercaderista todos los PDV de su sector), marcado y fuera de los
    denominadores por defecto; (d) la presencia por presentación sale de la casilla "no disponible"
    (`price_400_na`/`price_800_na`), el único dato por presentación que se captura — no hay
    presencia por SKU, ni fotos, ni precios de competencia en el formulario.

26. **Clientes sin Recompra (DIENN, 22-09-2026)**: tarjeta al final del dashboard DIENN
    (`ClientesSinRecompra.tsx`, query en `src/lib/clientes-sin-recompra.ts`) con los PDV de la
    cartera vigente que ya compraron Panquecitas y llevan **14 días o más sin pedir**. Decisiones:
    una compra = una fecha distinta en `radar_ventas_fechas`, contando todo el histórico del
    cliente (también lo anterior a su incorporación); los días se miden hasta la **última fecha del
    Radar cargado**, no hasta hoy, para que un reporte cargado con atraso no ponga a todos en
    alerta; los 14 días son la ÚNICA condición de entrada — un cliente con una sola compra reciente
    no está en alerta, todavía puede estar vendiéndola (corrección de DIENN el 22-09-2026, antes
    entraba por tener 1 sola compra aunque fuera de anteayer); dentro de la alerta hay dos
    categorías excluyentes según el historial: "Solo 1 compra" (probó y no repuso) y "+2 semanas
    sin pedir" (2+ compras y paró). Los inactivos no entran: ya están en "Clientes Inactivos por
    Segmento".

## Ajustes del dashboard para el MVP de enero 2027 (DIENN, 23-12-2026)

Reemplazan lo que digan los puntos anteriores sobre estas pantallas.

- **Fechas:** el filtro va en la URL (`?desde=&hasta=`) y el servidor recalcula ventas e indicadores
  con ese rango (`src/lib/rango.ts`). La cartera y las altas/bajas se miran al cierre del rango. Por
  defecto muestra todo lo transcurrido del MVP.
- **Archivado de agosto-septiembre:** no se borra nada. Desde el 21-01-2027 (`MVP_INICIO`) el rango
  por defecto empieza ese día; los datos anteriores se ven eligiendo esas fechas.
- **Proxy con Harina PAN de las mismas fechas:** el gráfico de ratio puede usar como proxy la Harina
  PAN de la Carga Radar de los mismos clientes y días, incluidos los fines de semana. La tarjeta de
  Panquecitas muestra un solo ratio: el que esté elegido en el gráfico.
- **Recompra foco:** clientes de segmentos foco con compra en 2 o más días distintos ÷ clientes foco
  con al menos una compra, dentro del rango. Reemplaza a la tarjeta "Índice Tienda Ideal".
- **Gráficos de 3 meses sobre el proxy** (`src/lib/comparativas-proxy.ts`): "3 meses" es el proxy en
  kg por día hábil × 63. La comparativa de portafolio usa los días hábiles del rango. El Potencial 3M
  es el 4 % de la Harina PAN del proxy. Salen vacíos hasta poner los códigos de categoría en
  Productos y subir el CSV.
- **Ciudades completas:** también lee el proxy, por oficina de venta. El proxy se calcula sobre el
  total de la ciudad y se reparte entre los clientes según su peso en el año.
- **Desglose Data:** módulo nuevo con clientes sin recompra, inactivos por segmento, activación
  ajustada y rotación por PDV y segmento.
- **Facturado:** un solo módulo; se elige el producto y cada uno sigue yendo a su propia tabla.
- **Retirados del código (las tablas siguen en la base):** Reporte de Mercaderistas, Motivos de No
  Venta, Sell-Out cadenas, Despachos, Radar 3 Meses, Margarina y Mayonesa (Referencia y Actual) y la
  carga de Ciudades completas.

## Qué falta confirmar con el equipo

- Formato real del reporte SAP de pedidos pendientes (columnas exactas).
- Formato real del reporte SAP de despachos (columnas exactas) — hoy el motor de Sell-Out no
  muestra datos hasta que se cargue al menos un archivo de despachos.
- Fórmula real de "Tienda Ideal" en DIENN, si debe ser distinta de "Tienda Perfecta" en Admin.
- Fuente real de metas/campañas de comunicación por ciudad (hoy es un proxy).
- Horizonte de proyección de "Ton → Meses" (hoy fijo en 3 meses).
- Códigos SKU reales de SAP para 400g/800g (hoy se infiere por texto "400"/"800" en la columna).
- Confirmar la carga de la cartera de clientes (la más reciente y la anterior) con el archivo
  Excel/CSV original (no el texto pegado en el chat).
