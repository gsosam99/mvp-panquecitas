import type { Metadata } from "next";
import { FacturadoClient } from "@/components/admin/FacturadoClient";
import { requireDashboardRole } from "@/lib/session";

export const metadata: Metadata = { title: "Facturado — Panquecitas" };

export default async function FacturadoPage() {
  await requireDashboardRole("DIENN");
  return <FacturadoClient />;
}
