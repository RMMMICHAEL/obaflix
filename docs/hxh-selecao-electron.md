# Hunter × Hunter: seleção e rótulo no Electron

14/12/2026. Base oficial 2eef3ee (PR #110). Branch fix/hxh-21040-selecao-electron.

Objetivo: manter a identidade selecionada e apresentar temporada/posição dos grupos 62/74/12. Não alterar IDs, coordenadas, catálogo, histórico, autorização ou provedores.

## Evidência e causa

Executável instalado: `%LOCALAPPDATA%/Programs/obaflix/Obaflix.exe`, versão 1.0.17. O `resources/app.asar` confirma package.json 1.0.17 e electron/main.js com host padrão https://obaflix.vercel.app e entrada /desktop. A variável OBAFLIX_URL pode substituir o host; não havia processo Obaflix ativo na inspeção, portanto o host efetivamente carregado nesta sessão não foi observado. Nenhum perfil ou histórico privado foi lido.

A lista projetada mantém a identidade canônica; o player ainda rotulava pela temporada do arco. T1E28 seleciona abs-28, /assistir/serie/21040/t2/ep28. T2E28 seleciona abs-90, /assistir/serie/21040/t5/ep90. São IDs e URLs distintos. A fixture de metadados comprova essa diferença e as coordenadas Webcine; não comprova o conteúdo do vídeo externo. Não há evidência de cache substituir o ID clicado neste caminho.

## Correção e limites

O servidor resolve o rótulo pelo ID real ou alias na mesma projeção da ficha. O player recebe propriedades exclusivamente de apresentação; identidade, requisições de reprodução e gravação de progresso continuam com os valores anteriores. A lista passa a numerar pela posição no grupo, permitindo selecionar visualmente T2E28 em vez de apresentar 90 como número local. Catálogo incompleto mantém o comportamento anterior. Somente títulos configurados para projeção recebem uma consulta adicional de metadados locais, sem requisição adicional a provedor.

Não foi alterada a navegação legado de próximo/anterior nem o rótulo calculado do aviso de próximo episódio; sua ordenação por registros canônicos/aliases é uma limitação anterior, separada deste clique. Não foi reproduzido o clique visual no binário com conta de teste: a prova nesta rodada é de código e metadados, sem tocar o perfil real. Sem reprodução externa, deploy ou pacote.

## Validação, segurança e rollback

75 testes focados de coordenadas e projeção aprovados: IDs/URLs distintos para 28 e 90, aliases, bordas 62/63 e 136/137, 148 identidades e 122 aliases sem mutação. TypeScript sem erros. Teste da ficha executado separadamente; resultado no log local teste-ficha.log.

Revisão de segurança: rota autenticada, consulta apenas id/temporada/numeroEp, apresentação do player e fluxo de identidade/progresso revisados. Nenhum novo segredo, URL de provedor ou dado pessoal exposto; sessão/autorização inalteradas. Mitigação: rótulos derivados no servidor, sem aceitar coordenadas de exibição como identidade. Nenhuma migração ou alteração de histórico.

Depois de revisão e deploy web autorizado, o Electron instalado recebe a correção ao carregar a página do servidor; não exige novo EXE ou AAB para esta alteração. Validar com perfil/conta de teste: abrir a ficha 21040, selecionar T1E28 e T2E28, comparar URLs e rótulos. Não usar o perfil do dono. Rollback: reverter o commit desta branch e, se publicado futuramente, restaurar deployment anterior; nenhum dado precisa ser revertido.
