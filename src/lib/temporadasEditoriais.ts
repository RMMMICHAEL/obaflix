import { catalogPath } from "./catalog-url";

// Uma entrada por temporada revisada. Numeração normal do catálogo.
export type Edicao = {
  serieId: string;
  titulo: string;
  temporada: number;
  revisao: string;
  introducao: string;
  resumos: Record<number, string>;
};

export const edicoes: Edicao[] = [{
  serieId: "2337",
  titulo: "Dexter",
  revisao: "2026-12-28",
  temporada: 1,
  introducao: "Em Miami, Dexter Morgan lê as marcas de sangue que os outros deixam para trás. Quando a polícia encontra um corpo sem uma gota sequer, o perito se vê diante de um enigma que parece feito para ele. A primeira temporada acompanha a investigação e as regras que Dexter aprendeu com o pai para esconder a própria vida dupla.",
  resumos: {
    1: "Dexter passa os dias ajudando a polícia de Miami a reconstruir crimes e as noites escolhendo suas próprias vítimas. Um caso sem vestígios de sangue desperta a curiosidade do perito. Para a irmã, Debra, a investigação pode abrir uma porta na divisão de homicídios.",
    2: "Um acidente coloca um motorista no radar de Dexter. Enquanto tenta entender como o homem escapou da Justiça, o perito recebe sinais do assassino do caminhão de gelo que parecem uma conversa particular.",
    3: "Uma acusação de assassinato divide a equipe de homicídios. Dexter decide conferir as provas por conta própria e volta a uma lição de Harry sobre a diferença entre ter certeza e conseguir provar.",
    4: "Fotografias de infância ganham outro sentido quando Dexter reconhece detalhes de seu passado nas pistas do assassino. A brincadeira ficou pessoal, e ele precisa descobrir quem mais conhece aquelas lembranças.",
    5: "Uma pista leva a polícia a um homem que pode contar o que aconteceu com ele. Em paralelo, o pedido de ajuda de uma conhecida de Rita conduz Dexter ao negócio de um casal que explora imigrantes.",
    6: "Ao voltar a um lugar que conhece bem, Dexter se vê obrigado a investigar as próprias ações diante dos colegas. Uma testemunha inesperada pode tornar inúteis todos os cuidados que ele tomou.",
    7: "A polícia acredita estar perto de encerrar o caso do caminhão de gelo. Para Dexter, há algo errado na solução que parece convencer todo mundo. Debra precisa decidir em quem confiar.",
    8: "Uma sequência de mortes leva Dexter ao consultório de um terapeuta. Ele pretende investigar o médico como paciente, mas as sessões acabam trazendo à tona perguntas sobre a intimidade que evita com Rita.",
    9: "Uma herança contraria o que Dexter acreditava saber sobre seu pai biológico. A viagem para esvaziar uma casa vira uma investigação sobre a história que Harry escolheu contar aos filhos.",
    10: "Diante de um quarto coberto de sangue, o perito que normalmente mantém a calma perde o controle. Para entender a própria reação, Dexter tenta juntar fragmentos de uma lembrança antiga.",
    11: "Uma nova pista aproxima a equipe da identidade do assassino. Quando alguém próximo fica em perigo, Dexter precisa agir sem revelar aos colegas por que entende tão bem as mensagens deixadas para ele.",
    12: "No fim da temporada, Dexter segue as pistas até um lugar ligado à infância. O que encontra ali põe à prova os laços com Debra e as regras que orientaram suas escolhas desde a adolescência.",
  },
}];

// Um ID de outro ambiente pode apontar para outra série.
export function mesmaSerie(edicao: Edicao, serie: { id: string; titulo: string }) {
  return edicao.serieId === serie.id && edicao.titulo === serie.titulo.trim();
}

export function caminhoTemporada(id: string, titulo: string, temporada: number, episodio?: number) {
  const base = catalogPath("serie", id, titulo) + "/temporada/" + temporada;
  return episodio === undefined ? base : base + "/episodio/" + episodio;
}

export const POR_PAGINA = 48;

// Mesma numeração positiva usada na ingestão. A edição é opcional.
export function resolverPartes(partes: string[]) {
  if (partes.length !== 1 && (partes.length !== 3 || !["episodio", "pagina"].includes(partes[1]))) return null;
  const valido = (n: number, valor: string) =>
    Number.isInteger(n) && n >= 1 && n <= 2147483647 && String(n) === valor;
  const temporada = Number(partes[0]);
  if (!valido(temporada, partes[0])) return null;
  const n = Number(partes[2]);
  if (partes.length === 3 && !valido(n, partes[2])) return null;
  if (partes[1] === "pagina" && n === 1) return null;
  return { temporada, numero: partes[1] === "episodio" ? n : undefined, pagina: partes[1] === "pagina" ? n : 1 };
}

export function tituloTemporada(titulo: string, temporada: number, episodio?: number) {
  return episodio === undefined
    ? `Assistir à ${temporada}ª temporada de ${titulo} online`
    : `Assistir ${titulo} online – Temporada ${temporada}, episódio ${episodio}`;
}
