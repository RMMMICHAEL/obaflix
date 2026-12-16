/** Generation 0 represents credentials issued before the versioned rollout. */
export const MAX_CREDENTIAL_VERSION = 2147483647;
export function versaoCredencial(valor: unknown): number | null {
  if (valor === undefined) return 0;
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0 && valor <= MAX_CREDENTIAL_VERSION ? valor : null;
}
export function credencialDaVersaoAtual(versaoEmitida: unknown, versaoAtual: unknown): boolean {
  // Missing current state is never treated as an existing version-zero account.
  if (versaoAtual === undefined) return false;
  const atual = versaoCredencial(versaoAtual);
  const emitida = versaoCredencial(versaoEmitida);
  return atual !== null && emitida !== null && atual === emitida;
}
export function proximaVersaoCredencial(versao: unknown): number | null {
  if (versao === undefined) return null;
  const atual = versaoCredencial(versao);
  return atual !== null && atual < MAX_CREDENTIAL_VERSION ? atual + 1 : null;
}
