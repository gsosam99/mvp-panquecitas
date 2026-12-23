'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { DashboardRole } from '@/types';

type NavLink = { href: string; label: string };

// La carga de datos y la gestión de catálogo/personal viven en DIENN.
// Administrador se queda solo con el Dashboard de ejecución, para no
// alterar desde ese perfil la calidad de lo que se visualiza.
const NAV_ITEMS: Record<DashboardRole, NavLink[]> = {
  ADMIN: [{ href: '/dashboard', label: 'Dashboard' }],
  DIENN: [
    { href: '/dashboard', label: 'Dashboard' },
    { href: '/desglose-data', label: 'Desglose Data' },
    { href: '/sap-upload', label: 'Carga Radar' },
    { href: '/proxy', label: 'Carga Proxy' },
    { href: '/facturado', label: 'Facturado' },
    { href: '/cartera', label: 'Cartera de Clientes' },
    { href: '/resumen-piloto', label: 'Resumen del Piloto' },
    // Módulo aparte: ratios de ciudades completas (Barquisimeto, Cumaná y las dos), fuera del Dashboard.
    { href: '/bqto-completo', label: 'Ciudades completas' },
    { href: '/modelo-atencion', label: 'Plan de Visita' },
    { href: '/products', label: 'Productos' },
    { href: '/personal', label: 'Personal de Campo' },
  ],
};

const linkClass = (active: boolean) =>
  `shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-md text-sm font-medium transition-colors ${
    active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
  }`;

export function AdminNav({ role }: { role: DashboardRole }) {
  const pathname = usePathname();
  const router = useRouter();
  const items = NAV_ITEMS[role];

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/');
    router.refresh();
    toast.success('Sesión cerrada');
  }

  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-40 print:hidden">
      <div className="container mx-auto px-4 max-w-7xl">
        {/* En pantallas chicas el menú va en su propia fila y se desliza; desde md
            va junto al logo y pasa a una segunda línea si no cabe. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-h-14 py-1.5 md:flex-nowrap">
          <span className="font-bold text-primary text-lg">Panquecitas</span>
          <nav className="order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto md:order-none md:w-auto md:flex-1 md:flex-wrap md:overflow-visible">
            {items.map((item) => (
              <Link key={item.href} href={item.href} className={linkClass(pathname === item.href)}>
                {item.label}
              </Link>
            ))}
          </nav>
          <Button variant="ghost" size="sm" className="shrink-0" onClick={handleLogout}>
            Cerrar sesión
          </Button>
        </div>
      </div>
    </header>
  );
}
