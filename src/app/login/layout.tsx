import type { Metadata } from "next";
export const metadata: Metadata = { title: "Entrar", robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) { return children; }

export const dynamic = "force-dynamic";
