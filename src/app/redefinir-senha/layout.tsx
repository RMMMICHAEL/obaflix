import type { Metadata } from "next";
export const metadata: Metadata = { title: "Redefinir senha", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }

export const dynamic = "force-dynamic";
