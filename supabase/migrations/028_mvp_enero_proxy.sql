-- 028 — MVP de enero 2027 (17-12-2026)
--
-- 1. Proxy de categorías: ventas MENSUALES por cliente y categoría SAP del año
--    de referencia (dic-25 a dic-26), cargadas una sola vez desde el CSV del
--    reporte "Venta Acumulada" (menú "Carga Proxy"). Reemplaza a
--    radar_3m_ventas_dia y a radar_margarina/mayonesa_*_records como fuente del
--    promedio contra el que se compara Panquecitas.
--
--    Se guarda por SAP_CODE (no por location_id), igual que radar_3m_ventas_dia:
--    el cliente se cruza contra la cartera al LEER, así que una ciudad que entra
--    en abril usa el proxy ya cargado sin volver a subirlo. El archivo repite al
--    cliente por grupo vendedor; la carga suma esas filas antes de guardar, de
--    ahí la clave única (sap_code, categoria_sap, mes).
--
-- 2. products.categoria_sap: el código de categoría del reporte (p. ej. AL04)
--    que corresponde a cada producto del catálogo. La carga del proxy asigna las
--    filas por este código.
--
-- 3. locations.fecha_baja: la carga de la cartera pasa a ser la cartera
--    COMPLETA. El cliente que no viene en el archivo sale de la cartera desde la
--    fecha de corte elegida; no se borra porque su historial de ventas lo
--    referencia. fecha_incorporacion sigue siendo la fecha de alta.

create table if not exists public.proxy_ventas_mes (
  id              uuid primary key default gen_random_uuid(),
  sap_code        text not null,
  categoria_sap   text not null,
  -- Primer día del mes ("2026-01-01").
  mes             date not null,
  kg              numeric(14,3) not null default 0,
  tipo_cliente    text,
  oficina_venta   text,
  upload_batch_id uuid,
  created_at      timestamptz not null default now(),
  unique (sap_code, categoria_sap, mes)
);

-- RLS habilitado sin políticas: solo service-role accede (igual que
-- radar_3m_ventas_dia y facturado_hpm_dia).
alter table public.proxy_ventas_mes enable row level security;
grant all on public.proxy_ventas_mes to service_role;

create index if not exists idx_proxy_ventas_mes_categoria on public.proxy_ventas_mes(categoria_sap, mes);
create index if not exists idx_proxy_ventas_mes_batch on public.proxy_ventas_mes(upload_batch_id);

alter table public.products add column if not exists categoria_sap text;

alter table public.locations add column if not exists fecha_baja date;
