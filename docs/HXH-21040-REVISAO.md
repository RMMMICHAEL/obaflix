# Hunter x Hunter 21040 — revisão

Escopo: TMDB 46298. Regra Webcine medida por metadados e projeção da ficha web/Electron em 62/74/12. Nenhuma alteração de banco, API pública, IDs ou coordenadas canônicas.

## Android TV pendente

`android/tv/src/main/java/com/obaflix/tv/catalogo/ApiObaflix.kt:339` lê todas as linhas da API; linha 358 deriva temporadas delas. `Modelos.kt` filtra por temporada e `TelaDetalhe.kt` usa essas coordenadas para reprodução e passa a lista ao player. Reduzir a resposta da API eliminaria aliases necessários ao histórico. A TV precisa de campos de apresentação separados, resolução de aliases no progresso e teste nativo; não foi alterada neste PR. A API mantém suas 270 linhas e filtro canônico `temporada`.

## Segurança e consumo

Revisados: regra de coordenadas, projeção, links, progresso e dados enviados ao cliente. Nenhum novo endpoint, host, credencial, token ou permissão. Sem risco novo identificado; nenhuma mitigação adicional necessária. Projeção local em memória; nenhuma consulta adicional a Vercel/Supabase ou provedor.

## Limites e rollback

Fixture sintetizada a partir dos metadados confirmados pelo solicitante: anime Webcine 3827, TMDB 46298, ano 2011; T1 1–62, T2 63–136, T3 137–148. Não é captura independente da API. Sem reprodução externa, banco, migração, deploy ou validação visual em aparelho. Próximo episódio mantém o contrato existente; não foi exercitado em runtime.

Rollback: reverter o commit deste PR. Nenhum dado exige reversão.

## Validação executada

- `node --test --experimental-test-module-mocks --import tsx src/lib/__tests__/episodeCoordinates.test.ts src/lib/__tests__/serieGrupos.test.ts`: 74/74 passam, sem pulados.
- Fixture cobre todas as 270 linhas, precedência sobre estratégia canônica aprendida, bordas 62/63 e 136/137, 148 IDs únicos, 122 aliases e preservação de coordenadas sem mutação.
- `tsc --noEmit --incremental false`: passou após geração local do cliente Prisma (sem banco).
- `git diff --check`: passou.
- Por instrução explícita do solicitante, não foi executada a bateria ampla `test:web`, apesar do padrão do AGENTS.md. Não foram repetidos testes já aprovados.
