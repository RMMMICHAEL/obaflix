import type { ObaflixSurface } from "@/config/obaflix-surface";
import { resolverContaGoogle, type PerfilGoogle, type RepoUsuarios, type ResultadoGoogle } from "./googleSignIn";
import { ambienteTesteIsolado } from "./isolamentoTeste";
import { migrarContaGmailPrisma } from "./googleLegacyMigrationPrisma";

export function migracaoGmailEmHomologacao(env: Record<string, string | undefined> = process.env): boolean {
  return ambienteTesteIsolado(env) &&
    env.OBAFLIX_CREDENTIAL_VERSION_ENFORCED === "true" &&
    env.OBAFLIX_GOOGLE_LEGACY_MIGRATION_ENABLED === "true";
}

type Opcoes = NonNullable<Parameters<typeof resolverContaGoogle>[3]>;
type Deps = { habilitada?: boolean; migrar?: typeof migrarContaGmailPrisma };

/** Shared Google login for web and native. Production keeps the original refusal rule. */
export async function resolverGoogleComMigracao(
  repo: RepoUsuarios, perfil: PerfilGoogle, superficie: ObaflixSurface,
  opcoes: Opcoes = {}, deps: Deps = {},
): Promise<ResultadoGoogle> {
  const r = await resolverContaGoogle(repo, perfil, superficie, opcoes);
  if (r.ok || r.motivo !== "vincular_exige_senha" || opcoes.vinculoAutorizadoPara ||
      !(deps.habilitada ?? migracaoGmailEmHomologacao())) return r;
  const m = await (deps.migrar ?? migrarContaGmailPrisma)(perfil, superficie);
  if (m.ok) return { ok: true, usuario: m.usuario, acao: "vinculada" };
  // A concurrent successful migration may already have linked this exact Google identity.
  // The existing resolver will only authorize an established subject or its normal policy.
  if (m.motivo === "conflito") return resolverContaGoogle(repo, perfil, superficie, opcoes);
  return r;
}
