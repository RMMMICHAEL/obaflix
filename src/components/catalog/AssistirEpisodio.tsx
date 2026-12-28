"use client";

import Link from "next/link";
import { Play } from "lucide-react";
import { useAquisicaoApp } from "./AcquisitionProvider";

export function AssistirEpisodio({ id, titulo, temporada, episodio, temporadaOrigem, numeroOrigem }: {
  id: string; titulo: string; temporada: number; episodio: number;
  temporadaOrigem: number; numeroOrigem: number;
}) {
  const { deveInterceptar, abrir } = useAquisicaoApp();
  return (
    <Link href={`/assistir/serie/${id}/t${temporadaOrigem}/ep${numeroOrigem}`} prefetch={false}
      className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 font-bold text-zinc-950 hover:bg-zinc-200"
      onClick={event => {
        if (!deveInterceptar) return;
        event.preventDefault();
        abrir({ titulo, contexto: `Temporada ${temporada}, episódio ${episodio}` });
      }}>
      <Play size={18} fill="currentColor" aria-hidden="true" /> Assistir ao episódio {episodio}
    </Link>
  );
}
