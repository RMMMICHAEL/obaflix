"use client";

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Play, Pause, AlertCircle, RotateCcw, Cast, Flag, Volume2, VolumeX, Maximize, Minimize2, PictureInPicture2, Settings2, Check } from "lucide-react";
import { AndroidMediaActions } from "@/components/android/AndroidMediaActions";
import { useFonteParaMidia, type SessaoDownloadDoPlayer } from "@/components/android/useFonteParaMidia";
import { pidDeEpisodio, pidDeFilme, rotuloDeEpisodio } from "@/lib/androidMedia";
import { fetchComPrazo, PRAZO_FONTES_MS } from "@/lib/androidCast";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { createProgressSaver, PROGRESS_CHECKPOINT_MS } from "@/lib/playerProgress";

// ── Loading dots ───────────────────────────────────────────────────────────────
function BouncingDots({ size = "md" }: { size?: "sm" | "md" }) {
  const sz = size === "sm" ? "w-2 h-2" : "w-3 h-3";
  return (
    <div className="flex gap-2 items-center">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`rounded-full bg-[#E50914] ${sz} animate-bounce`}
          style={{ animationDelay: `${i * 0.15}s` }}
        />
      ))}
    </div>
  );
}

// ── JW Player loader (singleton, loads script once) ────────────────────────────
import { classificarEtapa, logEtapa } from "@/lib/playerDiag";
import { AnuncioIndisponivel, AnuncioRecusado, ModalDeAnuncio, useAnuncio } from "./useAnuncio";
import { executarFluxoDeAnuncio } from "@/lib/ads/fluxoDoCliente";
import { AcaoInterrompida, liberarAcao, ehAcaoCancelada, ehAcaoInterrompida } from "@/lib/ads/acaoPatrocinada";
import { ajustarIntervalo, mascararTempo, segundosDoTexto, textoDoTempo, cursorDaMascara, parsearCenas, parsearSugestoesIA, tituloDeCena } from "@/lib/recorte";
import { executarTentativaDownload, executarLoteDownload, type OperacaoDownload, type RetryDownload } from "@/lib/downloadElectron";
import { verificarDownloadAtual, controlarMidia } from "@/lib/prepararDownload";
import { instalarDiagnosticoNavegacao, observarFaseNavegacao, registrarFaseNavegacao } from "@/lib/playerNavegacaoDiag";
import { BannerDesktop } from "@/components/ads/BannerDesktop";
import { DownloadModal } from "./DownloadModal";
import {
  classificarFalha, decidirAcao, backoffMs, sourceIdDe, logFailover, logFonte, LIMITES,
} from "@/lib/playerFailover";
import { passoDoCarregamentoInicial, telaDoPlayer } from "@/lib/playerCarregamento";

const JW_CDN = "https://ssl.p.jwpcdn.com/player/v/8.19.1/jwplayer.js";
// Licença encontrada no app Megaflix desktop (resources/app.asar → player page)
const JW_KEY = "64HPbvSQorQcd52B8XFuhMtEoitbvY/EXJmMBfKcXZQU2Rnn";
let jwLoaded = false;
let jwLoading = false;
const jwQueue: (() => void)[] = [];

function loadJW(cb: () => void) {
  if (jwLoaded) { cb(); return; }
  jwQueue.push(cb);
  if (jwLoading) return;
  jwLoading = true;
  const s = document.createElement("script");
  s.src = JW_CDN;
  s.onload = () => { jwLoaded = true; jwLoading = false; jwQueue.forEach((fn) => fn()); jwQueue.length = 0; };
  document.head.appendChild(s);
}

// ── Types ──────────────────────────────────────────────────────────────────────
interface Props {
  titulo: string;
  nomeEpisodio?: string;
  thumbUrl?: string;
  logoUrl?: string | null;
  sinopse?: string | null;
  conteudoId: string;
  conteudoTipo: "filme" | "serie";
  tmdbId?: string | null;
  episodioId?: string;
  temporada?: number;
  numeroEp?: number;
  temporadaExibida?: number;
  numeroEpExibido?: number;
  prevUrl?: string;
  nextUrl?: string;
  duracaoSeg?: number;
  initialProgressoSeg?: number;
}

type Status = "idle" | "extracting" | "loading" | "playing" | "error";

/** Intervalo mínimo entre reaberturas de sessão — teto de requisições. */
const REABERTURA_MIN_INTERVALO_MS = 60_000;

/**
 * A sessão de fontes morreu no servidor (410 / `codigo: "sessao_invalida"`).
 * Distinto de "esta fonte falhou": nenhuma outra fonte da mesma sessão
 * resolveria, então o tratamento é reabrir, não trocar de servidor.
 */
class ErroSessao extends Error {
  motivo?: string;
  constructor(motivo?: string) {
    super("Sessão de reprodução expirada");
    this.name = "ErroSessao";
    this.motivo = motivo;
  }
}
type StreamTipo = "hls" | "mp4" | "iframe" | "native";

/**
 * Uma fonte, como /api/player/fontes devolve.
 *
 * Não há `embedUrl`, `provider` nem host: o cliente identifica a fonte por um id
 * opaco e o servidor traduz. O que sobra são capacidades — o player precisa
 * saber COMO tratar a fonte, nunca QUEM a serve.
 *
 * Para conta administrativa a resposta traz campos técnicos a mais; eles são
 * opcionais aqui e só existem depois de o servidor confirmar o role no banco.
 */
interface Fonte {
  id: string;
  rotulo: string;
  idioma: "dub" | "leg" | null;
  disponivel: boolean;
  motivoIndisponivel?: string;
  /** Extrator nativo disponível: a extração roda no aparelho (IP residencial). */
  nativo: boolean;
  /** Embed que já é player completo: carrega em iframe sem extração. */
  iframeDireto: boolean;
  /** Precisa do desafio Cloudflare visível no Android antes da extração. */
  iframeDesafio: boolean;
  /** Iframe deste provedor nunca reproduz: cair nele significa falha real. */
  iframeInvalido: boolean;
  /** Sem extrator conhecido — só serve como iframe de última linha. */
  semExtrator: boolean;
  /** Diagnóstico administrativo. Ausente para usuário comum. */
  provider?: string;
  servidor?: string;
  host?: string;
  embedUrl?: string;
  videoId?: number;
  /** Opção interna Superflix mantida somente no processo/app local. */
  superflixLocal?: { sessionId: string; optionKey: string; parentId: string; isFile: boolean };
}
interface SubtitleTrack { file: string; label?: string; kind?: string; default?: boolean; referer?: string; }
interface QualityLevel { label?: string; height?: number; width?: number; bitrate?: number; }
interface AudioTrack { name?: string; label?: string; language?: string; }
interface CaptionTrack { id?: string | number; label?: string; language?: string; }

type CaptionColor = "softWhite" | "warmYellow" | "cyan";
type CaptionSize = "small" | "standard" | "large" | "extraLarge";
type CaptionEdgeStyle = "uniform" | "dropshadow" | "none";

interface CaptionPreferences {
  color: CaptionColor;
  size: CaptionSize;
  backgroundOpacity: number;
  edgeStyle: CaptionEdgeStyle;
}

const CAPTION_PREFERENCES_KEY = "obaflix.caption-preferences.v1";
const CAPTION_COLORS: Record<CaptionColor, { label: string; value: string }> = {
  softWhite: { label: "Branco", value: "#f5f4f2" },
  warmYellow: { label: "Amarelo", value: "#ffd866" },
  cyan: { label: "Ciano", value: "#7ee7f2" },
};
const CAPTION_SIZES: Record<CaptionSize, { label: string; scale: number }> = {
  small: { label: "Pequena", scale: 0.84 },
  standard: { label: "Padrão", scale: 1 },
  large: { label: "Grande", scale: 1.2 },
  extraLarge: { label: "Extra", scale: 1.42 },
};
const DEFAULT_CAPTION_PREFERENCES: CaptionPreferences = {
  color: "softWhite",
  size: "standard",
  backgroundOpacity: 68,
  edgeStyle: "uniform",
};

function readCaptionPreferences(value: string | null): CaptionPreferences {
  if (!value) return DEFAULT_CAPTION_PREFERENCES;
  try {
    const parsed = JSON.parse(value) as Partial<CaptionPreferences>;
    const color = parsed.color && parsed.color in CAPTION_COLORS
      ? parsed.color
      : DEFAULT_CAPTION_PREFERENCES.color;
    const size = parsed.size && parsed.size in CAPTION_SIZES
      ? parsed.size
      : DEFAULT_CAPTION_PREFERENCES.size;
    const backgroundOpacity = typeof parsed.backgroundOpacity === "number"
      ? Math.min(100, Math.max(0, Math.round(parsed.backgroundOpacity)))
      : DEFAULT_CAPTION_PREFERENCES.backgroundOpacity;
    const edgeStyle = parsed.edgeStyle === "uniform" || parsed.edgeStyle === "dropshadow" || parsed.edgeStyle === "none"
      ? parsed.edgeStyle
      : DEFAULT_CAPTION_PREFERENCES.edgeStyle;
    return { color, size, backgroundOpacity, edgeStyle };
  } catch {
    return DEFAULT_CAPTION_PREFERENCES;
  }
}

function captionFontSize(preferences: CaptionPreferences) {
  const viewportHeight = typeof window === "undefined" ? 720 : window.innerHeight;
  const base = Math.min(34, Math.max(20, Math.round(viewportHeight * 0.052)));
  return Math.round(base * CAPTION_SIZES[preferences.size].scale);
}

function jwCaptionStyles(preferences: CaptionPreferences) {
  return {
    backgroundColor: "#101014",
    backgroundOpacity: preferences.backgroundOpacity,
    color: CAPTION_COLORS[preferences.color].value,
    edgeColor: "#09090d",
    edgeStyle: preferences.edgeStyle,
    fontFamily: "Arial, Helvetica, sans-serif",
    fontOpacity: 100,
    fontSize: captionFontSize(preferences),
    windowColor: "#101014",
    windowOpacity: 0,
  };
}

function captionTextShadow(edgeStyle: CaptionEdgeStyle) {
  if (edgeStyle === "none") return "none";
  if (edgeStyle === "dropshadow") return "0 0.12em 0.18em rgba(9, 9, 13, 0.98)";
  return [
    "-0.055em -0.055em 0 #09090d",
    "0.055em -0.055em 0 #09090d",
    "-0.055em 0.055em 0 #09090d",
    "0.055em 0.055em 0 #09090d",
    "0 0.1em 0.16em rgba(9, 9, 13, 0.92)",
  ].join(",");
}

function friendlyPlayerError(error: unknown, label: string, privado = false): string {
  if (privado) return "Não foi possível reproduzir esta fonte. Tente novamente.";
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const detail = raw.trim();
  if (!detail || detail === "null" || /erro desconhecido/i.test(detail)) {
    return `${label}: o servidor não informou a causa da falha.`;
  }
  if (/handshake failed|sslhandshake/i.test(detail)) {
    return `${label}: o servidor recusou a conexão segura. Tente novamente ou escolha outro servidor.`;
  }
  if (/stream n[aã]o encontrado|servidor compatível não encontrado/i.test(detail)) {
    return `${label}: nenhuma mídia disponível foi encontrada para este título.`;
  }
  return detail.startsWith(`${label}:`) ? detail : `${label}: ${detail}`;
}

// Monta a URL do proxy para o path nativo Electron (rola3/4 via IPC, CDN com IP do usuário).
// "native=1" identifica explicitamente esse path para o interceptor do main.js, que precisa
// diferenciá-lo do path web/W3 (URLs assinadas com "sig", que devem passar pelo Vercel).
function buildElectronProxyUrl(cdnUrl: string, referer?: string | null) {
  // O bridge Android entrega a m?dia por um servidor local no pr?prio aparelho.
  // Essa URL nunca pode ir ao Vercel/Electron proxy.
  if (
    typeof window !== "undefined" &&
    (window as any).__OBAFLIX_ANDROID__ === true
  ) {
    try {
      const parsed = new URL(cdnUrl);
      if (
        parsed.protocol === "http:" &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
      ) {
        return cdnUrl;
      }
    } catch {}
  }

  const ref = referer ? `&ref=${encodeURIComponent(referer)}` : "";
  return `/api/player/proxy?url=${encodeURIComponent(cdnUrl)}&native=1${ref}`;
}

// Extrai o hostname real de uma URL de erro do JW Player.
// No path Electron (native=1), srcUrl tem forma https://obaflix.vercel.app/api/player/proxy?url=<cdnUrl>&native=1 —
// o hostname relevante está dentro do parâmetro url=, não no proxy.
/**
 * Etiqueta anônima e estável para o host de origem de um erro.
 *
 * Antes devolvia o hostname do CDN, que ia parar no console do navegador e —
 * via onConsoleMessage — no logcat do Android. Duas linhas com a mesma etiqueta
 * continuam significando "mesmo host", que é o que o diagnóstico precisa; qual
 * host é, só o backend sabe.
 */
const etiquetasHost = new Map<string, string>();
function diagDomain(srcUrl: string): string {
  if (!srcUrl) return "n/a";
  let host: string;
  try {
    const u = new URL(srcUrl);
    const inner = u.searchParams.get("url");
    host = new URL(inner || srcUrl).hostname;
  } catch {
    return "url-invalida";
  }
  let etiqueta = etiquetasHost.get(host);
  if (!etiqueta) {
    etiqueta = `h${etiquetasHost.size + 1}`;
    etiquetasHost.set(host, etiqueta);
  }
  return etiqueta;
}

/** Só o nome do arquivo pedido — sem host, sem query, sem token. */
function diagArquivo(srcUrl: string): string {
  try {
    const caminho = new URL(srcUrl).pathname;
    return caminho.substring(caminho.lastIndexOf("/") + 1) || "/";
  } catch {
    return "-";
  }
}

// Emite um log de recuperação padronizado com prefixo único [recovery].
// Campos fixos em todos os caminhos: reason, gen, attempt, fi, pos, sinceRenewal, detail.
function recoveryLog(
  level: "log" | "warn",
  reason: string,
  gen: number | null,
  attempt: number | null,
  fi: number,
  len: number,
  pos: number,
  sinceRenewal: number,
  detail: string,
) {
  const msg = [
    "[recovery]",
    `reason=${reason}`,
    `gen=${gen ?? "-"}`,
    `attempt=${attempt ?? "-"}`,
    `fi=${fi}/${len - 1}`,
    `pos=${pos}s`,
    `sinceRenewal=${sinceRenewal >= 0 ? `${sinceRenewal}ms` : "never"}`,
    `→ ${detail}`,
  ].join("  ");
  if (level === "warn") console.warn(msg);
  else console.log(msg);
}

function formatTime(s: number): string {
  if (!isFinite(s) || s < 0) return "0:00";
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${m}:${String(sec).padStart(2, "0")}`;
}

// ── Component ──────────────────────────────────────────────────────────────────
export function CustomPlayer({
  titulo, nomeEpisodio, thumbUrl, logoUrl, sinopse,
  conteudoId, conteudoTipo, tmdbId,
  episodioId, temporada, numeroEp, temporadaExibida, numeroEpExibido, prevUrl, nextUrl, duracaoSeg, initialProgressoSeg = 0,
}: Props) {
  const router = useRouter();
  const temporadaRotulo = temporadaExibida ?? temporada;
  const episodioRotulo = numeroEpExibido ?? numeroEp;

  // Refs
  const videoRef = useRef<HTMLVideoElement>(null);   // native tipo only (rola4/Safari)
  const jwRef = useRef<any>(null);                   // JW Player instance
  const jwHostRef = useRef<HTMLDivElement>(null);     // React owns only this stable host
  const jwMountRef = useRef<HTMLDivElement | null>(null); // Imperative mount belongs to one JW instance
  // Cada identidade mantém suas próprias referências e fila, inclusive durante
  // a desmontagem do episódio anterior. Callbacks antigos não gravam no novo.
  const progressState = useMemo(() => ({
    identity: { conteudoId, conteudoTipo, episodioId, temporada, numeroEp },
    position: { current: 0 },
    duration: { current: 0 },
    started: { current: false },
    save: createProgressSaver<{
      conteudoId: string; conteudoTipo: Props["conteudoTipo"];
      episodioId: Props["episodioId"]; temporada: Props["temporada"];
      numeroEp: Props["numeroEp"]; progressoSeg: number; duracaoSeg: number | undefined;
    }>(async (snapshot) => {
      const response = await fetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot),
        // Corpo pequeno; mantém também um envio já iniciado ao fechar a página.
        // Não garante entrega se o navegador/processo for encerrado.
        keepalive: true,
      });
      return response.ok;
    }),
  }), [conteudoId, conteudoTipo, episodioId, temporada, numeroEp]);
  const progressoRef = progressState.position;
  const durationRef = progressState.duration;
  const autoSkipDoneRef = useRef(false);
  // [DIAG] timestamp do último load() — para medir intervalo até o primeiro erro/warning pós-renovação
  const lastLoadAtRef = useRef(0);
  const mediaSessionRef = useRef<{ api: { stop: (id: string) => Promise<unknown> }; id: string } | null>(null);
  const stopMediaSession = useCallback(() => {
    const session = mediaSessionRef.current;
    mediaSessionRef.current = null;
    if (session) void session.api.stop(session.id).catch(() => {});
  }, []);
  const extractAbortRef = useRef<AbortController | null>(null);
  const isProxiedRef = useRef(false);
  /**
   * O plano desta conta permite baixar?
   *
   * Vem de `/api/player/fontes` — decisão do servidor, não do cliente. Nasce
   * `false` e só sobe quando a resposta diz `true`: enquanto a sessão não abriu,
   * não há direito confirmado, e oferecer o botão antes disso seria mostrar e
   * depois tirar.
   */
  const { data: sessaoDaConta } = useSession();
  const usuarioAtual = (sessaoDaConta?.user as { id?: string } | undefined)?.id ?? "";
  const [podeBaixarPeloPlano, setPodeBaixarPeloPlano] = useState(false);
  const [controleCortes, setControleCortes] = useState(false);
  const [nivelCortes, setNivelCortes] = useState("nenhum");
  const [anuncioNoDownload, setAnuncioNoDownload] = useState(false);
  const fecharDownload = useCallback(() => setShowDownload(false), []);
  const podeCortar = controleCortes ? ["individual", "lote", "ia"].includes(nivelCortes) : podeBaixarPeloPlano;
  const podeLote = controleCortes ? ["lote", "ia"].includes(nivelCortes) : podeBaixarPeloPlano;
  const orientarPlano = (recurso: string) => setDownloadResultado({ caminho: "", erro: `Para ${recurso}, contrate um plano que inclua esse recurso. Consulte os planos em sua conta.` });
  const directStreamRef = useRef<string | null>(null);
  const streamRefererRef = useRef<string | null>(null);
  const reExtractCountRef = useRef(0); // falhas consecutivas de renovação por fonte (reseta a cada play bem-sucedido)
  const reExtractingRef = useRef(false); // impede re-extrações concorrentes (vários "error" do hls.js em sequência)
  const reExtractDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null); // debounce antes de iniciar renovação
  const reExtractGenerationRef = useRef(0); // monotônico — identifica cada chamada de runReExtract; resposta com geração antiga é descartada
  const suppressErrorUntilRef = useRef(0); // timestamp (ms) até quando "error" do JW deve ser ignorado (eco tardio da mídia anterior pós-load())
  const lastReExtractSuccessAtRef = useRef(0); // timestamp (ms) da última renovação bem-sucedida — usado pro cooldown mínimo
  const mp4CooldownUntilRef = useRef(0); // timestamp (ms) até quando re-extração MP4 está em cooldown após falha
  const streamExpiresAtRef = useRef<number | null>(null); // epoch (ms) declarado pelo token da cadeia (SuperFlix); null = desconhecido
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null); // renovação agendada antes do token expirar
  const serverSwitchCountRef = useRef(0); // total de trocas automáticas de servidor nesta sessão
  const userAudioTrackRef = useRef<number | null>(null); // null = sem escolha manual; senão, índice escolhido pelo usuário — mantido durante todo o episódio (até remontagem por key={episodio.id})
  const userQualityRef = useRef<number | null>(null); // null = automática; índice do JW quando o usuário fixa uma qualidade
  const userCaptionRef = useRef<number | null>(null); // null = seleção inicial; 0 = desligada; >0 = faixa escolhida
  const isChangingAudioTrackRef = useRef(false); // impede re-entrada no handler audioTracks: setCurrentAudioTrack() dispara audioTracks de forma síncrona → sem essa flag entra em recursão infinita
  // Representa "nenhum frame válido foi exibido ainda" para esta fonte.
  // No Electron, só sai do estado inicial depois do callback do compositor;
  // JW firstFrame/play não provam que houve vídeo visível.
  // Web preserva o critério histórico firstFrame/play.
  // Enquanto true: erros → initial-load-fallback (fonte inválida, não token expirado).
  // Enquanto false: erros → lógica normal de token-renewal.
  const initialLoadRef = useRef(true);
  // Stable refs to avoid stale closures in JW Player callbacks
  const saveProgressRef = useRef<() => Promise<void>>(async () => {});
  const switchFonteRef = useRef<(idx: number) => void>(() => {});
  // Identidade da fonte ativa por URL, imune ao crescimento da lista de fontes.
  const fonteSelecionadaRef = useRef<string | null>(null);
  const allFontesRef = useRef<Fonte[]>([]);
  const resolverUrlNativaRef = useRef<(id: string, signal?: AbortSignal, tentativa?: number) => Promise<string>>(
    async () => { throw new Error("indisponível"); },
  );
  // ── Failover ──────────────────────────────────────────────────────────────
  // Epoch monotônica da fonte ativa. Toda requisição carrega a epoch em que
  // começou; erro com epoch diferente é eco da fonte anterior e não diz nada
  // sobre a atual. Substitui a janela de 2s do suppressErrorUntilRef, que
  // adivinhava por tempo.
  const sourceEpochRef = useRef(0);
  const sourceIdRef = useRef("00000000");
  const retriesRef = useRef(0);
  // Timestamps das extrações automáticas — o orçamento é por janela, porque
  // cada extração reserva um slot de stream no Redis (MAX_CONCURRENT = 5).
  const extracoesRef = useRef<number[]>([]);
  const failoverAntesRef = useRef(0);
  const failoverAposRef = useRef(0);
  const escolhaManualRef = useRef(false);
  // Posição real no momento da troca. initialProgressoSeg é prop fixada na
  // montagem: retomar por ela depois que a reprodução avançou rebaixaria
  // dezenas de minutos de vídeo — ~468 MB por episódio.
  const retomarEmRef = useRef(0);
  const retomarPreparacaoRef = useRef(false);
  const pausarPreparacaoRef = useRef(false);
  // Lido por ref dentro do switchFonte. Como prop na lista de dependencias,
  // qualquer atualizacao trocava a identidade do switchFonte, que e dependencia
  // do extract, que dispara o efeito de extracao: a fonte tocando era
  // reextraida do nada.
  const initialProgressoSegRef = useRef(initialProgressoSeg);
  initialProgressoSegRef.current = initialProgressoSeg;
  // Ultima URL efetivamente extraida, para nao reextrair a mesma fonte.
  const ultimoExtraidoRef = useRef<string | null>(null);
  const stallUltimoRef = useRef(0);
  const firstFrameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Solta o listener de erro do <video>; ele nasce dentro do setup do JW. */
  const soltarErroMidiaRef = useRef<null | (() => void)>(null);
  /**
   * Id da tentativa de carga. A época distingue FONTES; esta distingue cada
   * `load()` dentro da mesma fonte, que a época não vê. Sem isso, o vigia
   * armado na tentativa 1 dispara durante a tentativa 2 e derruba uma carga que
   * ainda tinha prazo. Todo callback assíncrono compara antes de agir.
   */
  const tentativaIdRef = useRef(0);
  const stallTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const nextUrlRef = useRef(nextUrl);
  const nextEpCountdownActiveRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryDoneRef = useRef(false);
  const extractRef = useRef<(url: string) => void>(() => {});
  const castContextRef = useRef<any>(null);
  // Guarda desmontagem: impede setState/callbacks após unmount e durante navegação auto-skip
  const unmountedRef = useRef(false);
  // UI controls
  const containerRef = useRef<HTMLDivElement>(null);
  const controlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetControlsTimerRef = useRef<() => void>(() => {});

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      extractAbortRef.current?.abort();
      stopMediaSession();
    };
  }, []);

  useEffect(() => { nextUrlRef.current = nextUrl; }, [nextUrl]);

  // No Electron (.exe): inclui rola3/rola4 como players principais
  // No site: remove rola3/rola4 (só funcionam com IP residencial via app nativo)
  const desktopBridge = typeof window !== "undefined" ? (window as any).obaflixDesktop : null;
  const isDesktop = !!desktopBridge;
  const isAndroid = desktopBridge?.platform === "android" ||
    (typeof window !== "undefined" && (window as any).__OBAFLIX_ANDROID__ === true);

  /**
   * Lista de fontes, montada pelo servidor. A sessão é o que autoriza traduzir
   * um id opaco de volta para a URL real, e vive só no Redis.
   *
   * A lista continua crescendo depois do primeiro render — as alternativas do
   * Playerflix e os servidores do Webcine chegam depois —, exatamente como
   * antes; o que mudou é que quem acrescenta é o servidor.
   */
  const [sessaoFontes, setSessaoFontes] = useState<string | null>(null);
  const [allFontes, setAllFontes] = useState<Fonte[]>([]);
  const sessaoFontesRef = useRef<string | null>(null);
  // Preserva a fronteira base/alternativas. A ação só lê este contexto.
  const fontesDownloadRef = useRef<{
    sessao: string;
    base: Fonte[];
    alternativas?: Promise<Fonte[] | null>;
  } | null>(null);
  /**
   * URL real por fonte, resolvida sob demanda em Electron/Android. Fica em ref
   * porque a renovação de token reextrai a MESMA fonte várias vezes por
   * episódio — sem o cache seria uma ida ao servidor por renovação.
   */
  const urlNativaRef = useRef<Map<string, string>>(new Map());
  /**
   * Coordenada de episódio por fonte (ver lib/episodeCoordinates.ts). Alguns
   * provedores numeram as temporadas de outro jeito; o servidor manda até 4
   * tentativas por fonte e o aparelho, que é quem extrai, pede a seguinte
   * quando a atual não reproduz. O episódio do Obaflix não muda — só o que o
   * provedor recebe. `tentativaNativaRef` guarda a que funcionou, para a
   * renovação de token reextrair a mesma.
   */
  const tentativaNativaRef = useRef<Map<string, number>>(new Map());
  const totalTentativasRef = useRef<Map<string, number>>(new Map());
  /**
   * Mesma memória no site, onde quem itera é o servidor (/extract): a resposta
   * diz qual índice reproduziu e a renovação de token pede esse primeiro. Sem
   * isto a renovação recomeçava da tentativa 0 e podia trocar de episódio no
   * meio da reprodução.
   */
  const parametroTentativaRef = useRef((fonteId: string) => {
    const t = tentativaNativaRef.current.get(fonteId);
    return t ? `&tentativa=${t}` : "";
  });
  const lembrarTentativaRef = useRef((fonteId: string, data: { tentativa?: unknown } | null) => {
    const t = data?.tentativa;
    if (typeof t === "number" && Number.isInteger(t) && t >= 0 && t < 4) tentativaNativaRef.current.set(fonteId, t);
  });
  /**
   * Última reabertura de sessão. Existe para não repetir o incidente que esta
   * regressão produziu: com a sessão morta, cada fonte tentada gerava um
   * token/extract próprio e o player percorria a lista inteira gerando
   * requisição a cada passo. Agora a sessão é reaberta no máximo uma vez por
   * minuto, e uma falha de sessão nunca vira troca de servidor.
   */
  const ultimaReaberturaRef = useRef(0);
  const abrirSessaoRef = useRef<((signal?: AbortSignal) => Promise<Fonte[] | null>) | null>(null);
  const sessaoAbortRef = useRef<AbortController | null>(null);
  const instanciaPlaybackRef = useRef("");
  const recuperacaoPlaybackRef = useRef<string | null>(null);
  const montadoRef = useRef(true);
  const entradaEmRef = useRef(Date.now());
  const [navegandoEpisodio, setNavegandoEpisodio] = useState(false);
  const navegarEpisodioRef = useRef<(url: string) => void>(() => {});
  const retryDownloadRef = useRef<RetryDownload | null>(null);
  const recortePreflightRef = useRef<Pick<OperacaoDownload, "fonteId" | "stream" | "referer" | "tipo"> | null>(null);
  const downloadPendenteRef = useRef(false);
  const preparandoDownloadRef = useRef(false);
  const prepararAbortRef = useRef<AbortController | null>(null);
  const [preparandoDownload, setPreparandoDownload] = useState<"completo" | "trecho" | null>(null);
  // Servidores que já falharam de forma fatal, por id de fonte, com o motivo.
  const [servidoresFalhos, setServidoresFalhos] = useState<Record<string, string>>({});

  // ── Download ────────────────────────────────────────────────────────────────
  const [showDownload, setShowDownload] = useState(false);
  const [downloadProgresso, setDownloadProgresso] = useState<
    { pct: number; atual: number; total: number; bytes: number } | null
  >(null);
  const [downloadResultado, setDownloadResultado] = useState<
    { caminho: string; erro?: string } | null
  >(null);

  // ── Recorte ─────────────────────────────────────────────────────────────────
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);
  const [recorteAtivo, setRecorteAtivo] = useState(false);
  const [recorteInicio, setRecorteInicio] = useState(0);
  const [recorteFim, setRecorteFim] = useState(0);
  const [recorteTextos, setRecorteTextos] = useState({ inicio: "00:00", fim: "00:00" });
  const formatoManualRef = useRef({ inicio: false, fim: false });
  const [arrastandoAlca, setArrastandoAlca] = useState<"inicio" | "fim" | null>(null);

  // ── Múltiplas cenas ───────────────────────────────────────────────────────────
  // Cada cena reaproveita o mesmo recorte/download de uma cena única; o lote só
  // as baixa em sequência, cada uma com a sua própria autorização.
  type CenaEditor = { id: number; inicio: number; fim: number; tInicio: string; tFim: string; titulo?: string };
  const [multiCenasAtivo, setMultiCenasAtivo] = useState(false);
  const [cenas, setCenas] = useState<CenaEditor[]>([]);
  const [textoCenas, setTextoCenas] = useState("");
  const [cenasAviso, setCenasAviso] = useState<string | null>(null);
  const [lotePreview, setLotePreview] = useState<number | null>(null);
  const [loteProgresso, setLoteProgresso] = useState<{ indice: number; total: number } | null>(null);
  const [loteResultado, setLoteResultado] = useState<{ concluidas: number; falhas: number; total: number; caminho?: string } | null>(null);
  const [mostrarTutorialCenas, setMostrarTutorialCenas] = useState(false);
  const loteCanceladoRef = useRef(false);
  const cenaIdRef = useRef(0);
  const novaCena = useCallback((inicio: number, fim: number, titulo?: string): CenaEditor => ({
    id: ++cenaIdRef.current, inicio, fim, tInicio: textoDoTempo(inicio), tFim: textoDoTempo(fim), titulo,
  }), []);

  // A montagem da lista saiu daqui. Ela vivia neste arquivo, e por isso cada
  // domínio de provedor era string literal do bundle — visível sem sequer
  // fazer login. Agora /api/player/fontes monta no servidor e devolve ids
  // opacos; a ordem e as regras por ambiente são as mesmas de antes, em
  // src/lib/fontes.ts.
  const ambiente: "web" | "electron" | "android" =
    isAndroid ? "android" : isDesktop ? "electron" : "web";

  useEffect(() => {
    if (ambiente === "electron") instalarDiagnosticoNavegacao();
  }, [ambiente]);

  const removerJWElectron = useCallback((player = jwRef.current, mount = jwMountRef.current) => {
    if (player && jwRef.current !== player) return;
    if (!player && mount && jwMountRef.current !== mount) return;
    const mountDestaInstancia = !!mount && jwMountRef.current === mount;
    // Libera primeiro as refs para reentrância do cleanup, remove só esta instância
    // JW e, por fim, somente o mount que foi criado para ela.
    if (player && jwRef.current === player) jwRef.current = null;
    if (mountDestaInstancia) jwMountRef.current = null;
    if (player) controlarMidia(() => observarFaseNavegacao("cleanup-jw", () => player.remove()));
    if (mountDestaInstancia) mount!.remove();
  }, []);

  // Fluxo de anuncio. A sequencia vive em `src/lib/ads/fluxoDoCliente.ts` e e
  // testada la; o hook traz so o que precisa de DOM — abrir o Direct Link,
  // chamar a ponte nativa e esperar o clique.
  const {
    portas: portasDeAnuncio,
    modal: modalDeAnuncio,
    aoConfirmar: confirmarAnuncio,
    aoFechar: fecharAnuncio,
    aoAssinar: assinarPlano,
    saiuParaPlanos,
  } = useAnuncio();
  const portasDeAnuncioRef = useRef(portasDeAnuncio);
  portasDeAnuncioRef.current = portasDeAnuncio;

  const [fonteIdx, setFonteIdx] = useState(0);
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  // Carregamento inicial explícito (ver src/lib/playerCarregamento.ts): da
  // montagem até a primeira mídia pronta, a tela é a de carregamento — durante a
  // autorização, o anúncio, a sessão, a extração e o failover automático — e erro
  // de uma fonte só aparece quando não há mais recuperação pendente.
  const [carregamentoInicial, setCarregamentoInicial] = useState(true);
  const [sessaoPendente, setSessaoPendente] = useState(true);
  const [alternativasPendentes, setAlternativasPendentes] = useState(false);
  const [erroTerminal, setErroTerminal] = useState(false);
  // Failovers antes do primeiro frame já contados quando este título abriu: o
  // teto do carregamento inicial é o mesmo do failover, medido a partir daqui.
  const failoverAntesBaseRef = useRef(0);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [streamTipo, setStreamTipo] = useState<StreamTipo>("hls");
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrack[]>([]);
  // Unified playback state (JW + native)
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1); // 0–1
  const [muted, setMuted] = useState(false);
  // Controls UI
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPiP, setIsPiP] = useState(false);
  const [qualityLevels, setQualityLevels] = useState<QualityLevel[]>([]);
  const [currentQuality, setCurrentQuality] = useState(0);
  const [visualQualityLabel, setVisualQualityLabel] = useState("");
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [currentAudioTrack, setCurrentAudioTrack] = useState(0);
  const [captionTracks, setCaptionTracks] = useState<CaptionTrack[]>([]);
  const [currentCaption, setCurrentCaption] = useState(0);
  const [showPlaybackSettings, setShowPlaybackSettings] = useState(false);
  const [showCaptionAppearance, setShowCaptionAppearance] = useState(false);
  const [captionPreferences, setCaptionPreferences] = useState<CaptionPreferences>(DEFAULT_CAPTION_PREFERENCES);
  const [captionPreferencesReady, setCaptionPreferencesReady] = useState(false);
  const captionPreferencesRef = useRef(DEFAULT_CAPTION_PREFERENCES);
  const [autoPlayBlocked, setAutoPlayBlocked] = useState(false);
  const [nextEpCountdown, setNextEpCountdown] = useState<number | null>(null);
  const [showRetry, setShowRetry] = useState(false);
  const [recovering, setRecovering] = useState(false); // mini spinner durante re-extração MP4 silenciosa
  // chromecast
  const [castAvailable, setCastAvailable] = useState(false);
  const [isCasting, setIsCasting] = useState(false);
  // sources dropdown
  const [showSources, setShowSources] = useState(false);
  // Painel técnico. Só existe quando a resposta de /api/player/fontes veio na
  // projeção administrativa — o que só acontece depois de o servidor confirmar
  // o role no banco. O cliente não decide quem é admin.
  const [showDiag, setShowDiag] = useState(false);

  const fonte = allFontes[fonteIdx];

  // Espelhados em ref pelo mesmo motivo de initialProgressoSegRef: entrar na
  // lista de dependências de um callback trocaria a identidade dele a cada
  // render, e aqui isso não compra nada — o callback só lê no momento do clique.
  const streamTipoRef = useRef(streamTipo);
  streamTipoRef.current = streamTipo;
  const fonteAtualEhDeSessaoRef = useRef(false);
  fonteAtualEhDeSessaoRef.current = !!(fonte?.superflixLocal || fonte?.iframeDesafio);
  const fonteAtualIdRef = useRef<string | null>(null);
  fonteAtualIdRef.current = fonte?.id ?? null;

  const capturarSessaoDoPlayer = useCallback((): SessaoDownloadDoPlayer | null => {
    const sessao = sessaoFontesRef.current;
    const contexto = fontesDownloadRef.current;
    if (!sessao || contexto?.sessao !== sessao) return null;
    const stream = directStreamRef.current;
    const tipo = streamTipoRef.current;
    const fonteId = fonteAtualIdRef.current;
    return {
      sessao,
      base: contexto.base,
      alternativas: contexto.alternativas,
      atual: stream && fonteId && (tipo === "mp4" || tipo === "hls") ? {
        fonteId,
        midia: {
          origem: fonteAtualEhDeSessaoRef.current ? "superflix" : "nativo",
          stream, tipo,
          referer: streamRefererRef.current,
          expiresAt: streamExpiresAtRef.current,
        },
      } : undefined,
    };
  }, []);
  const downloadAndroid = useFonteParaMidia({
    conteudoId, conteudoTipo, temporada, numeroEp, capturarSessaoDoPlayer,
  });

  /**
   * A fonte que já está tocando, para os botões de baixar/transmitir do Android.
   *
   * Não resolve nada: devolve o que a extração desta reprodução já produziu.
   * Uma segunda resolução aqui gastaria outra extração e, pior, mexeria no
   * estado do player enquanto o vídeo toca.
   *
   * `tentativa > 0` devolve null de propósito: dentro do player a fonte é a que
   * o usuário escolheu no seletor de servidor. Trocar por conta própria por
   * causa de um download recusado mudaria o vídeo debaixo dele.
   *
   * Baixar e transmitir continuam sendo ações patrocinadas aqui dentro: antes de
   * entregar a mídia ao Android, a ação é liberada (`liberar` abre o convite se o
   * servidor exigir) e a concessão é consumida por `/api/player/fontes` contra a
   * sessão desta reprodução, com a finalidade da ação. A concessão de reprodução
   * que abriu o vídeo não serve para isso.
   */
  const fonteAtualParaMidia = useCallback(async (
    tentativa: number,
    finalidade: "download" | "transmissao",
    liberar: (finalidade: "download" | "transmissao") => Promise<string | null>,
    // Tipo da operação de download, para o servidor exigir o direito certo
    // (`completo`→downloads, `individual`/`lote`→cortesNivel). Ausente ⇒ completo.
    // Não é prova de autorização: o servidor resolve o direito; isto só diz o quê.
    corte?: "individual" | "lote",
  ) => {
    if (tentativa > 0) return null;
    const stream = directStreamRef.current;
    if (!stream) return null;
    // "iframe" e "native" não são mídia direta: no primeiro quem reproduz é o
    // player do próprio provedor, e não há arquivo a baixar nem URL a entregar.
    const tipo = streamTipoRef.current;
    if (tipo !== "hls" && tipo !== "mp4") return null;

    // Lança AcaoCancelada (X, assinar) ou AcaoInterrompida — sobem para o botão.
    const concessao = await liberar(finalidade);
    const interrompida = (motivo: string) =>
      Object.assign(new Error(`acao interrompida: ${motivo}`), { name: "AcaoInterrompida", motivo });
    let res: Response;
    try {
      // Com prazo: depois do anúncio, esta é a única etapa de rede da ação no
      // player. Estourar aqui vira "servidores indisponíveis" e o botão volta a
      // ocioso, em vez de girar sem fim. Reabrir pediria anúncio de novo, então
      // não há retentativa — é terminal, como as demais falhas desta chamada.
      res = await fetchComPrazo(
        "/api/player/fontes",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessao: sessaoFontesRef.current,
            acao: true,
            finalidade,
            ...(corte ? { corte } : {}),
            ...(concessao ? { concessao } : {}),
            conteudoId,
            conteudoTipo,
            temporada: temporada ?? null,
            numeroEp: numeroEp ?? null,
            ambiente,
          }),
        },
        PRAZO_FONTES_MS,
        "fontes",
      );
    } catch {
      throw interrompida("servidores_indisponiveis");
    }
    if (!res.ok) {
      if (res.status === 410) throw interrompida("sessao_expirada");
      if (res.status === 403) {
        const recusa = await res.json().catch(() => null);
        if (recusa?.codigo === "download_nao_autorizado") {
          orientarPlano(corte === "lote" ? "baixar cortes em lote" : corte === "individual" ? "baixar cortes individuais" : "baixar conteúdo completo");
          return null;
        }
        throw interrompida("acao_nao_liberada");
      }
      throw interrompida("servidores_indisponiveis");
    }
    return {
      // Marca a origem presa à sessão do navegador. O Android recusa "superflix"
      // para download e transmissão — a mídia dessas fontes não vale fora do
      // contexto que a autorizou.
      origem: fonteAtualEhDeSessaoRef.current ? "superflix" : "nativo",
      stream,
      tipo,
      referer: streamRefererRef.current,
      expiresAt: streamExpiresAtRef.current,
    };
  }, [conteudoId, conteudoTipo, temporada, numeroEp, ambiente]);

  // Cast e autorização do recorte mantêm a fonte atual; somente Baixar busca outras.
  const resolverMidiaAndroid = useCallback((
    tentativa: number,
    finalidade: "download" | "transmissao",
    liberar: (finalidade: "download" | "transmissao") => Promise<string | null>,
  ) => finalidade === "download"
    ? downloadAndroid.resolverFonte(tentativa, finalidade, liberar)
    : fonteAtualParaMidia(tentativa, finalidade, liberar),
  [downloadAndroid, fonteAtualParaMidia]);

  // Rótulo usado no diagnóstico: distingue "Player 1 · WatchPlayer" de
  // "Player 1 · VIP Player", em vez de só "Player 1 falhou".
  // Rótulo do diagnóstico. Para usuário comum é o genérico ("Servidor 3"); a
  // conta administrativa recebe `servidor` do backend e vê o nome real junto.
  const rotuloDiag = fonte?.servidor ? `${fonte.rotulo} · ${fonte.servidor}` : fonte?.rotulo ?? "?";

  allFontesRef.current = allFontes;
  sessaoFontesRef.current = sessaoFontes ?? sessaoFontesRef.current;

  // As alternativas do Player 1 entram no meio da lista alguns segundos depois do
  // primeiro render, deslocando todos os índices seguintes. Sem realinhar, quem já
  // tivesse avançado para o Player 2 seria jogado numa fonte do Player 1 no meio da
  // reprodução. A identidade da fonte é a URL; o índice é só posição.
  useEffect(() => {
    // Sem isto, a fonte inicial ficava sem identidade ate a primeira troca, e o
    // realinhamento nao protegia justamente o momento em que a lista cresce.
    if (!fonteSelecionadaRef.current && allFontes[fonteIdx]?.id) {
      fonteSelecionadaRef.current = allFontes[fonteIdx].id;
      sourceIdRef.current = sourceIdDe(allFontes[fonteIdx].id);
    }
    const alvo = fonteSelecionadaRef.current;
    if (!alvo) return;
    if (allFontes[fonteIdx]?.id === alvo) return;
    const novoIdx = allFontes.findIndex((f) => f.id === alvo);
    if (novoIdx >= 0 && novoIdx !== fonteIdx) {
      console.log(`[diag/server] lista cresceu; fonte realinhada idx=${fonteIdx}→${novoIdx}`);
      setFonteIdx(novoIdx);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allFontes.length]);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(CAPTION_PREFERENCES_KEY);
    } catch {
      // O player continua com o padrão acessível quando o armazenamento é bloqueado.
    }
    const saved = readCaptionPreferences(stored);
    captionPreferencesRef.current = saved;
    setCaptionPreferences(saved);
    setCaptionPreferencesReady(true);
  }, []);

  useEffect(() => {
    captionPreferencesRef.current = captionPreferences;
    if (captionPreferencesReady) {
      try {
        window.localStorage.setItem(CAPTION_PREFERENCES_KEY, JSON.stringify(captionPreferences));
      } catch {
        // Preferências continuam válidas durante a sessão quando o storage é bloqueado.
      }
    }

    const applyStyles = () => {
      const player = jwRef.current;
      if (player?.setCaptions) player.setCaptions(jwCaptionStyles(captionPreferences));
    };
    applyStyles();
    window.addEventListener("resize", applyStyles);
    return () => window.removeEventListener("resize", applyStyles);
  }, [captionPreferences, captionPreferencesReady]);

  // ── Chromecast SDK ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof window === "undefined") return;
    // Chromecast não funciona no Electron/Android — evita session_error
    // _obaflixBridge é injetado via addJavascriptInterface antes da página carregar (Android)
    // obaflixDesktop é injetado via preload (Electron)
    if ((window as any).obaflixDesktop || (window as any)._obaflixBridge) return;
    // __onGCastApiAvailable é chamado pelo SDK assim que ele carrega
    (window as any).__onGCastApiAvailable = (isAvailable: boolean) => {
      if (!isAvailable) return;
      const castApi = (window as any).cast;
      const chromeApi = (window as any).chrome;
      const ctx = castApi.framework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: chromeApi.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
        autoJoinPolicy: chromeApi.cast.AutoJoinPolicy.ORIGIN_SCOPED,
      });
      castContextRef.current = ctx;
      setCastAvailable(true);
      const ss = castApi.framework.SessionState;
      ctx.addEventListener(
        castApi.framework.CastContextEventType.SESSION_STATE_CHANGED,
        (e: any) => {
          if (e.sessionState === ss.SESSION_STARTED || e.sessionState === ss.SESSION_RESUMED) {
            setIsCasting(true);
          } else if (e.sessionState === ss.SESSION_ENDED) {
            setIsCasting(false);
            // retoma o player local quando a transmissão encerra
            if (jwRef.current) { try { jwRef.current.play(); } catch { /**/ } }
          }
        }
      );
    };
    // Carrega SDK apenas uma vez por página
    if (!(window as any).__castSdkInjected) {
      (window as any).__castSdkInjected = true;
      const s = document.createElement("script");
      s.src = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
      document.head.appendChild(s);
    }
  }, []);

  // ── handleCast ───────────────────────────────────────────────────────────────
  const handleCast = async () => {
    const ctx = castContextRef.current;
    if (!ctx) return;
    if (isCasting) { ctx.endCurrentSession(true); return; }

    const url = directStreamRef.current || streamUrl;
    if (!url) return;

    try {
      await ctx.requestSession();
      const session = ctx.getCurrentSession();
      if (!session) return;

      const chromeApi = (window as any).chrome;
      const mediaInfo = new chromeApi.cast.media.MediaInfo(url, "application/vnd.apple.mpegurl");
      const meta = new chromeApi.cast.media.GenericMediaMetadata();
      meta.title = titulo;
      if (thumbUrl) meta.images = [{ url: thumbUrl }];
      mediaInfo.metadata = meta;

      const loadReq = new chromeApi.cast.media.LoadRequest(mediaInfo);
      if (progressoRef.current > 5) loadReq.currentTime = progressoRef.current;

      await session.loadMedia(loadReq);
      // pausa o player local para evitar áudio duplo
      if (jwRef.current) { try { jwRef.current.pause(); } catch { /**/ } }
    } catch (err: any) {
      if (err?.code !== "CANCEL") console.error("[CAST]", err);
    }
  };

  // ── Save progress ────────────────────────────────────────────────────────────
  const saveProgress = useCallback(async () => {
    // Zero inicial não cria histórico; zero após reproduzir é um seek válido.
    if (progressoRef.current > 0) progressState.started.current = true;
    if (!progressState.started.current) return;
    await progressState.save({
      ...progressState.identity,
      progressoSeg: Math.max(0, Math.floor(progressoRef.current)),
      duracaoSeg: durationRef.current || duracaoSeg,
    });
  }, [conteudoId, conteudoTipo, episodioId, temporada, numeroEp, duracaoSeg, progressState, progressoRef, durationRef]);

  saveProgressRef.current = saveProgress;

  useEffect(() => {
    const t = setInterval(saveProgress, PROGRESS_CHECKPOINT_MS);
    const onHide = () => { if (document.visibilityState === "hidden") saveProgress(); };
    const onUnload = () => saveProgress();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onUnload);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onUnload);
      void saveProgress();
    };
  }, [saveProgress]);

  // ── Controls visibility + fullscreen ────────────────────────────────────────
  const resetControlsTimer = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => setControlsVisible(false), 3500);
  }, []);
  resetControlsTimerRef.current = resetControlsTimer;

  const toggleFullscreen = useCallback(() => {
    // Mantém o fullscreen durante a troca de episódio.
    // O container do CustomPlayer é desmontado pelo router.push(nextUrl), mas o
    // documentElement permanece montado durante a navegação do Next.js.
    const el = document.documentElement;
    const bridge = (window as { obaflixDesktop?: { toggleFullscreen?: () => void } }).obaflixDesktop;

    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch((error) => {
        console.error("[player] exitFullscreen falhou:", error?.name, error?.message);
        bridge?.toggleFullscreen?.();
      });
      return;
    }

    // No Electron, uma versao do app que nega a permissao "fullscreen" faz esta
    // promise ficar PENDENTE para sempre: nao resolve nem rejeita, entao o botao
    // parecia morto e nem o catch rodava. Por isso o fallback e por tempo, e nao
    // so por erro — assim as instalacoes antigas do .exe tambem voltam a ter tela
    // cheia, usando a janela nativa via bridge.
    let resolvido = false;
    el.requestFullscreen?.().then(
      () => { resolvido = true; },
      (error) => {
        resolvido = true;
        console.error("[player] requestFullscreen falhou:", error?.name, error?.message);
        bridge?.toggleFullscreen?.();
      },
    );

    if (bridge?.toggleFullscreen) {
      window.setTimeout(() => {
        if (resolvido || document.fullscreenElement) return;
        console.error("[player] requestFullscreen ficou pendente — usando a janela nativa do Electron");
        bridge.toggleFullscreen?.();
      }, 700);
    }
  }, []);

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  // ── Picture-in-picture ─────────────────────────────────────────────────────
  // Dois caminhos de reproducao tem um <video> de verdade no DOM: o nativo, que e
  // o nosso videoRef, e o do JW Player, que cria o proprio elemento dentro do
  // container. O caminho "iframe" e de outra origem — nao ha elemento acessivel,
  // entao o botao nem aparece em vez de aparecer quebrado.
  const getVideoElement = useCallback((): HTMLVideoElement | null => {
    if (streamTipo === "native") return videoRef.current;
    if (streamTipo === "hls" || streamTipo === "mp4") {
      return jwMountRef.current?.querySelector<HTMLVideoElement>("video")
        ?? document.querySelector<HTMLVideoElement>("#jw-player-container video");
    }
    return null;
  }, [streamTipo]);

  const pipDisponivel =
    typeof document !== "undefined" &&
    document.pictureInPictureEnabled &&
    streamTipo !== "iframe";

  const togglePiP = useCallback(async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return;
      }
      const video = getVideoElement();
      if (!video) {
        console.error("[player] PiP indisponivel: nenhum <video> acessivel para", streamTipo);
        return;
      }
      // O JW Player marca o proprio elemento com disablePictureInPicture em
      // algumas versoes; sem limpar isso o navegador recusa o pedido.
      video.disablePictureInPicture = false;
      await video.requestPictureInPicture();
    } catch (error) {
      const e = error as { name?: string; message?: string };
      console.error("[player] PiP falhou:", e?.name, e?.message);
    }
  }, [getVideoElement, streamTipo]);

  // O usuario pode sair do PiP pela janelinha do proprio sistema, entao o estado
  // vem dos eventos do documento e nao do clique no botao.
  useEffect(() => {
    const entrou = () => setIsPiP(true);
    const saiu = () => setIsPiP(false);
    document.addEventListener("enterpictureinpicture", entrou);
    document.addEventListener("leavepictureinpicture", saiu);
    return () => {
      document.removeEventListener("enterpictureinpicture", entrou);
      document.removeEventListener("leavepictureinpicture", saiu);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (streamTipo === "iframe") return;
      if (e.code === "Space" || e.code === "KeyK") {
        e.preventDefault();
        if (jwRef.current) {
          const state = jwRef.current.getState?.();
          if (state === "playing") jwRef.current.pause();
          else jwRef.current.play();
        } else if (videoRef.current) {
          if (videoRef.current.paused) videoRef.current.play().catch(() => {});
          else videoRef.current.pause();
        }
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        const pos = progressoRef.current;
        if (jwRef.current) jwRef.current.seek(pos + 10);
        else if (videoRef.current) videoRef.current.currentTime = Math.min(pos + 10, (videoRef.current.duration || Infinity) - 1);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        const newPos = Math.max(0, progressoRef.current - 10);
        if (jwRef.current) jwRef.current.seek(newPos);
        else if (videoRef.current) videoRef.current.currentTime = newPos;
      } else if (e.code === "KeyF") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === "KeyI") {
        e.preventDefault();
        togglePiP();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [streamTipo, toggleFullscreen, togglePiP, progressoRef]);

  // ── switchFonte ──────────────────────────────────────────────────────────────
  const switchFonte = useCallback((idx: number, manual = false) => {
    prepararAbortRef.current?.abort();
    retomarPreparacaoRef.current = false;
    extractAbortRef.current?.abort();
    stopMediaSession();
    // REQUISITO: a nova fonte retoma da posição REAL, nunca de initialProgressoSeg,
    // que é prop fixada na montagem. Trocar aos 40 min e voltar ao começo
    // rebaixaria ~360 MB — mais do que toda a economia da extração nativa.
    retomarEmRef.current = Math.max(progressoRef.current, initialProgressoSegRef.current);
    sourceEpochRef.current += 1;
    tentativaIdRef.current += 1;
    const proxima = allFontesRef.current[idx];
    if (proxima) {
      logFonte("fonte_seguinte", { servidor: proxima.servidor ?? proxima.rotulo ?? "?" });
    }
    sourceIdRef.current = sourceIdDe(allFontesRef.current[idx]?.id ?? String(idx));
    // Uma troca automatica nao herda a escolha do usuario: depois que o sistema
    // moveu a fonte, o servidor ativo nao foi mais decisao dele.
    escolhaManualRef.current = manual;
    retriesRef.current = 0;
    stallUltimoRef.current = 0;
    if (firstFrameTimerRef.current) { clearTimeout(firstFrameTimerRef.current); firstFrameTimerRef.current = null; }
    if (stallTimerRef.current) { clearInterval(stallTimerRef.current); stallTimerRef.current = null; }
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    if (reExtractDebounceRef.current) { clearTimeout(reExtractDebounceRef.current); reExtractDebounceRef.current = null; }
    if (expiryTimerRef.current) { clearTimeout(expiryTimerRef.current); expiryTimerRef.current = null; }
    if (ambiente === "electron") removerJWElectron();
    else if (jwRef.current) { try { jwRef.current.remove(); } catch {} jwRef.current = null; }
    streamExpiresAtRef.current = null;
    // Guarda a fonte por URL, não por índice: a lista cresce quando as
    // alternativas do Player 1 chegam, e aí o índice passa a apontar para outra.
    fonteSelecionadaRef.current = allFontesRef.current[idx]?.id ?? null;
    setFonteIdx(idx);
    setStatus("idle");
    setStreamUrl(null);
    setSubtitleTracks([]);
    setError("");
    setShowRetry(false);
    setPlaying(false);
    setPosition(0);
    setDuration(0);
    setQualityLevels([]);
    setCurrentQuality(0);
    setVisualQualityLabel("");
    setAudioTracks([]);
    setCurrentAudioTrack(0);
    setCaptionTracks([]);
    setCurrentCaption(0);
    setShowPlaybackSettings(false);
    setAutoPlayBlocked(false);
    setNextEpCountdown(null);
    autoSkipDoneRef.current = false;
    autoRetryDoneRef.current = false;
    nextEpCountdownActiveRef.current = false;
    isProxiedRef.current = false;
    directStreamRef.current = null;
    streamRefererRef.current = null;
    reExtractCountRef.current = 0;
    reExtractingRef.current = false;
    suppressErrorUntilRef.current = 0;
    lastReExtractSuccessAtRef.current = 0;
    mp4CooldownUntilRef.current = 0;
    serverSwitchCountRef.current += 1;
    isChangingAudioTrackRef.current = false;
    initialLoadRef.current = true; // nova fonte = novo ciclo de carga inicial
    // Fonte nova precisa extrair, mesmo que ja tenha sido tocada antes.
    ultimoExtraidoRef.current = null;
  }, [progressoRef]);

  switchFonteRef.current = switchFonte;

  // ── Extract ──────────────────────────────────────────────────────────────────
  /**
   * Resolve a URL real de uma fonte. Só em Electron/Android, e só para as
   * fontes que o servidor marcou como de extração local — nesses ambientes o
   * aparelho precisa fazer a requisição ele mesmo, senão o CDN recusa o IP de
   * datacenter da Vercel e a mídia volta para o proxy (centenas de MB por
   * episódio). No site esta função nunca é chamada.
   */
  const resolverUrlNativa = useCallback(async (fonteId: string, signal?: AbortSignal, tentativa?: number) => {
    // Sem índice explícito: a coordenada que já reproduziu (renovação de token),
    // ou a primeira.
    const t = tentativa ?? tentativaNativaRef.current.get(fonteId) ?? 0;
    const chave = `${fonteId}#${t}`;
    const cache = urlNativaRef.current.get(chave);
    if (cache) return cache;
    const sessao = sessaoFontesRef.current;
    if (!sessao) throw new Error("Sessão de reprodução indisponível");
    const res = await fetch("/api/player/fonte-nativa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(t === 0 ? { sessao, fonteId } : { sessao, fonteId, tentativa: t }),
      signal,
    });
    if (!res.ok) throw new Error("Fonte indisponível");
    const { embedUrl, tentativas } = await res.json();
    if (!embedUrl) throw new Error("Fonte indisponível");
    urlNativaRef.current.set(chave, embedUrl);
    totalTentativasRef.current.set(
      fonteId,
      Number.isInteger(tentativas) && tentativas >= 1 ? Math.min(tentativas, 4) : 1,
    );
    return embedUrl as string;
  }, []);

  resolverUrlNativaRef.current = resolverUrlNativa;

  /**
   * Roda `tentar` sobre as coordenadas da fonte até uma reproduzir. O critério
   * de sucesso é o de sempre, decidido por quem chama (stream presente, sem
   * erro). Finito: no máximo o total declarado pelo servidor (≤ 4), cada índice
   * uma vez, começando pelo que já funcionou. Todas falhando, relança o erro da
   * última — o failover para o próximo servidor segue exatamente como antes.
   * `null` de `tentar` = extração abortada: devolve null sem tentar mais nada.
   */
  const tentarCoordenadasNativas = useCallback(async <T,>(
    fonteId: string,
    signal: AbortSignal,
    tentar: (embedUrl: string) => Promise<{ ok: true; valor: T } | { ok: false; erro: Error } | null>,
  ): Promise<T | null> => {
    const preferida = tentativaNativaRef.current.get(fonteId) ?? 0;
    const feitas = new Set<number>();
    let ultimoErro: unknown = new Error("Stream não encontrado");
    for (let passo = 0; passo < 4; passo++) {
      const total = totalTentativasRef.current.get(fonteId) ?? 1;
      const t = passo === 0
        ? preferida
        : Array.from({ length: total }, (_, i) => i).find((i) => !feitas.has(i));
      if (t === undefined) break;
      feitas.add(t);
      let r: Awaited<ReturnType<typeof tentar>>;
      try {
        const embedUrl = await resolverUrlNativa(fonteId, signal, t);
        r = await tentar(embedUrl);
      } catch (e) {
        if (signal.aborted) throw e;
        r = { ok: false, erro: e instanceof Error ? e : new Error(String(e)) };
      }
      if (r === null) return null;
      if (r.ok) {
        tentativaNativaRef.current.set(fonteId, t);
        return r.valor;
      }
      ultimoErro = r.erro;
      const totalAgora = totalTentativasRef.current.get(fonteId) ?? 1;
      if (feitas.size >= totalAgora) break;
      console.warn(`[player] coordenada ${t + 1}/${totalAgora} sem vídeo; tentando a próxima no mesmo servidor`);
    }
    throw ultimoErro;
  }, [resolverUrlNativa]);

  const applyEffectiveSuperflixOption = useCallback((
    sessionId: string,
    requestedOptionKey: string,
    result: {
      effectiveOptionKey?: string;
      effectiveOptionLabel?: string;
      effectiveOptionIsFile?: boolean;
    },
  ) => {
    const effectiveKey = result.effectiveOptionKey || requestedOptionKey;
    let updated = allFontesRef.current;
    let effectiveIndex = updated.findIndex((item) =>
      item.superflixLocal?.sessionId === sessionId &&
      item.superflixLocal.optionKey === effectiveKey,
    );

    if (effectiveIndex < 0) {
      // Após um bootstrap renovado a opção pode ganhar uma nova chave opaca.
      // Atualizamos a entrada solicitada sem criar ou inferir qualquer ID real.
      const requestedIndex = updated.findIndex((item) =>
        item.superflixLocal?.sessionId === sessionId &&
        item.superflixLocal.optionKey === requestedOptionKey,
      );
      if (requestedIndex < 0) return null;
      const previous = updated[requestedIndex];
      const replacement: Fonte = {
        ...previous,
        id: `sf-local:${sessionId}:${effectiveKey}`,
        rotulo: result.effectiveOptionLabel || previous.rotulo,
        superflixLocal: {
          ...previous.superflixLocal!,
          optionKey: effectiveKey,
          isFile: result.effectiveOptionIsFile ?? previous.superflixLocal!.isFile,
        },
      };
      updated = [...updated];
      updated[requestedIndex] = replacement;
      effectiveIndex = requestedIndex;
    } else if (
      result.effectiveOptionLabel &&
      updated[effectiveIndex].rotulo !== result.effectiveOptionLabel
    ) {
      updated = [...updated];
      updated[effectiveIndex] = {
        ...updated[effectiveIndex],
        rotulo: result.effectiveOptionLabel,
      };
    }

    if (updated !== allFontesRef.current) {
      allFontesRef.current = updated;
      setAllFontes(updated);
    }

    const effective = updated[effectiveIndex];
    fonteSelecionadaRef.current = effective.id;
    ultimoExtraidoRef.current = effective.id;
    sourceIdRef.current = sourceIdDe(effective.id);
    escolhaManualRef.current = false;
    setFonteIdx((current) => current === effectiveIndex ? current : effectiveIndex);
    return effective;
  }, []);

  // ── Extract ──────────────────────────────────────────────────────────────────
  const extract = useCallback(async (fonteId: string) => {
    extractAbortRef.current?.abort();
    stopMediaSession();
    const ctrl = new AbortController();
    extractAbortRef.current = ctrl;
    isProxiedRef.current = false;
    directStreamRef.current = null;
    streamRefererRef.current = null;
    setAutoPlayBlocked(false);
    setStatus("extracting");
    setError("");
    setStreamUrl(null);
    try {
      const alvo = allFontesRef.current.find((f) => f.id === fonteId);
      if (!alvo) throw new Error("Servidor compatível não encontrado");
      const sessao = sessaoFontesRef.current;
      if (!sessao) throw new Error("Sessão de reprodução indisponível");

      const desktop = typeof window !== "undefined" && (window as any).obaflixDesktop;
      const mediaApi = desktop?.startLocalMedia
        ? { start: desktop.startLocalMedia, stop: desktop.stopLocalMedia }
        : (typeof window !== "undefined" && (window as any).obaflixMedia);
      console.info("[obaflix-media] EXTRACT_ROUTE", {
        isAndroid,
        nativo: alvo.nativo,
        hasMediaApi: typeof mediaApi?.start === "function",
        hasDesktopExtractor: typeof desktop?.extractStream === "function",
        iframeDireto: alvo.iframeDireto,
        iframeDesafio: alvo.iframeDesafio,
      });
      let tipo: string;
      let playerUrl: string;

      // Superflix em duas etapas: o navegador aparece somente para autorização.
      // Assim que o bootstrap legítimo responde, o overlay fecha e estes itens
      // locais substituem o servidor externo no seletor nativo do Obaflix.
      if (alvo.superflixLocal && desktop?.resolveSuperflix) {
        const data = await desktop.resolveSuperflix(
          alvo.superflixLocal.sessionId,
          alvo.superflixLocal.optionKey,
        );
        if (ctrl.signal.aborted || unmountedRef.current) return;
        if (data.error || !data.stream) throw new Error(data.error || "Stream não encontrado");
        applyEffectiveSuperflixOption(
          alvo.superflixLocal.sessionId,
          alvo.superflixLocal.optionKey,
          data,
        );
        streamExpiresAtRef.current = data.expiresAt ?? null;
        tipo = data.tipo ?? "hls";
        playerUrl = buildElectronProxyUrl(data.stream, data.referer);
        streamRefererRef.current = data.referer ?? null;
        directStreamRef.current = data.stream;
        setSubtitleTracks((data.subtitles ?? []).map((track: SubtitleTrack) => ({
          ...track,
          file: buildElectronProxyUrl(track.file, track.referer || data.referer),
          kind: "captions",
        })));
      } else if (alvo.iframeDesafio && desktop?.prepareSuperflix && desktop?.resolveSuperflix) {
        type Preparado = { sessionId: string; options: { key: string; label: string; isFile?: boolean }[] };
        type Resolvido = {
          stream?: string;
          tipo?: string;
          referer?: string;
          subtitles?: SubtitleTrack[];
          expiresAt?: number | null;
          effectiveOptionKey?: string;
          effectiveOptionLabel?: string;
          effectiveOptionIsFile?: boolean;
          error?: string;
        };

        // As opções locais substituem o servidor externo no seletor — mesmo
        // splice de sempre, agora feito com a coordenada que resolveu.
        const inserirOpcoes = (prepared: Preparado) => {
          const outerIndex = allFontesRef.current.findIndex((item) => item.id === fonteId);
          const localOptions: Fonte[] = prepared.options.map((option) => ({
            ...alvo,
            id: `sf-local:${prepared.sessionId}:${option.key}`,
            rotulo: option.label,
            iframeDesafio: false,
            iframeDireto: false,
            superflixLocal: {
              sessionId: prepared.sessionId,
              optionKey: option.key,
              parentId: fonteId,
              isFile: !!option.isFile,
            },
          }));
          const updated = [...allFontesRef.current];
          updated.splice(Math.max(0, outerIndex), 1, ...localOptions);
          allFontesRef.current = updated;
          setAllFontes(updated);
          return { localOptions, selectedIndex: Math.max(0, outerIndex) };
        };

        // Cada coordenada de episódio passa pelo mesmo prepare + opções. Só a
        // última preparada que não reproduziu é mostrada no seletor, como antes.
        let ultimaPreparada: Preparado | null = null;
        let resolvida: { prepared: Preparado; data: Resolvido; chosen: number } | null;
        try {
          resolvida = await tentarCoordenadasNativas(fonteId, ctrl.signal, async (embedUrl) => {
            if (ctrl.signal.aborted || unmountedRef.current) return null;
            const prepared = await desktop.prepareSuperflix(embedUrl);
            if (ctrl.signal.aborted || unmountedRef.current) return null;
            if (prepared.error) return { ok: false, erro: new Error(prepared.error) };
            if (!prepared.sessionId || !Array.isArray(prepared.options) || !prepared.options.length) {
              return { ok: false, erro: new Error("Superflix não retornou servidores") };
            }
            let chosenAqui = 0;
            let dataAqui: Resolvido = {};
            for (let index = 0; index < prepared.options.length; index += 1) {
              dataAqui = await desktop.resolveSuperflix(prepared.sessionId, prepared.options[index].key);
              if (ctrl.signal.aborted || unmountedRef.current) return null;
              if (!dataAqui.error && dataAqui.stream) {
                chosenAqui = index;
                break;
              }
              console.warn(`[superflix] candidato ${index + 1} rejeitado; tentando o próximo`);
            }
            if (dataAqui.error || !dataAqui.stream) {
              ultimaPreparada = prepared;
              return { ok: false, erro: new Error(dataAqui.error || "Stream não encontrado") };
            }
            return { ok: true, valor: { prepared, data: dataAqui, chosen: chosenAqui } };
          });
        } catch (erro) {
          if (ultimaPreparada && !ctrl.signal.aborted && !unmountedRef.current) inserirOpcoes(ultimaPreparada);
          throw erro;
        }
        if (!resolvida || ctrl.signal.aborted || unmountedRef.current) return;

        const { prepared } = resolvida;
        // Sucesso garante `stream` (critério acima); o tipo não sabe disso.
        const data = resolvida.data as Resolvido & { stream: string };
        let chosen = resolvida.chosen;
        const { localOptions, selectedIndex } = inserirOpcoes(prepared);
        const effectiveKey = data.effectiveOptionKey || prepared.options[chosen].key;
        const effectiveOffset = localOptions.findIndex((item) =>
          item.superflixLocal?.optionKey === effectiveKey,
        );
        if (effectiveOffset >= 0) chosen = effectiveOffset;
        const selected = applyEffectiveSuperflixOption(
          prepared.sessionId,
          prepared.options[chosen].key,
          data,
        ) || localOptions[chosen];
        setFonteIdx(selectedIndex + chosen);
        fonteSelecionadaRef.current = selected.id;
        ultimoExtraidoRef.current = selected.id;
        sourceIdRef.current = sourceIdDe(selected.id);
        streamExpiresAtRef.current = data.expiresAt ?? null;
        tipo = data.tipo ?? "hls";
        playerUrl = buildElectronProxyUrl(data.stream, data.referer);
        streamRefererRef.current = data.referer ?? null;
        directStreamRef.current = data.stream;
        setSubtitleTracks((data.subtitles ?? []).map((track) => ({
          ...track,
          file: buildElectronProxyUrl(track.file, track.referer || data.referer),
          kind: "captions",
        })));
      } else if (isAndroid && alvo.iframeDesafio) {
        // Compatibilidade com APK antigo: a versão nova nunca usa o embed para
        // seleção, mas o site ainda pode ser aberto por uma instalação anterior.
        const data = await tentarCoordenadasNativas(fonteId, ctrl.signal, async (embedUrl) => {
          if (ctrl.signal.aborted || unmountedRef.current) return null;
          const r = await desktop.extractStream(embedUrl);
          return r.error || !r.stream
            ? { ok: false, erro: new Error(r.error || "Stream não encontrado") }
            : { ok: true, valor: r };
        });
        if (!data || ctrl.signal.aborted || unmountedRef.current) return;
        streamExpiresAtRef.current = data.expiresAt ?? null;
        tipo = data.tipo ?? "hls";
        playerUrl = buildElectronProxyUrl(data.stream, data.referer);
        streamRefererRef.current = data.referer ?? null;
        directStreamRef.current = data.stream;
        setSubtitleTracks((data.subtitles ?? []).map((track: SubtitleTrack) => ({
          ...track,
          file: buildElectronProxyUrl(track.file, track.referer || data.referer),
          kind: "captions",
        })));
      } else if (alvo.iframeDireto) {
        // Embed que já é player completo. Carrega direto no iframe para não
        // gastar uma chamada ao Vercel Compute tentando extrair uma mídia que
        // deve continuar dentro do player do próprio provedor.
        const embedUrl = await resolverUrlNativa(fonteId, ctrl.signal);
        if (ctrl.signal.aborted || unmountedRef.current) return;
        setStreamTipo("iframe");
        setStreamUrl(embedUrl);
        setStatus("playing");
        return;
      } else if ((mediaApi?.start || desktop?.extractStream) && alvo.nativo) {
        // Electron/Android: extração nativa via bridge (IP residencial do usuário)
        type Nativo = { sessionId?: string; streamType?: string; stream?: string; tipo?: string; referer?: string; subtitles?: SubtitleTrack[]; expiresAt?: number | null; error?: string };
        const data = await tentarCoordenadasNativas<Nativo & { stream: string }>(fonteId, ctrl.signal, async (embedUrl) => {
          if (ctrl.signal.aborted || unmountedRef.current) return null;
          const useLocalPlayerflix = !!mediaApi?.start && isAndroid && conteudoTipo === "serie" &&
            /^https:\/\/(?:[^/]+\.)?playerflix\.ink\/inc\/Ajax\.php(?:[/?]|$)/i.test(embedUrl);
          console.info("[obaflix-media] NATIVE_START", {
            via: useLocalPlayerflix ? "mediaApi" : "desktop.extractStream",
            sourceId: fonteId,
            playerflix: /^https:\/\/(?:[^/]+\.)?playerflix\.ink\/inc\/Ajax\.php(?:[/?]|$)/i.test(embedUrl),
          });
          const r: Nativo = await (useLocalPlayerflix
            ? mediaApi.start({ embedUrl, sourceId: fonteId, contentType: conteudoTipo })
            : desktop.extractStream(embedUrl));
          if (ctrl.signal.aborted || unmountedRef.current) {
            if (r.sessionId) void mediaApi?.stop(r.sessionId).catch(() => {});
            return null;
          }
          if (r.error || !r.stream) {
            // Sessão local de uma coordenada que não reproduziu: encerra antes
            // da próxima, para não deixar servidor local órfão.
            if (r.sessionId) void mediaApi?.stop(r.sessionId).catch(() => {});
            return { ok: false, erro: new Error(r.error || "Stream não encontrado") };
          }
          return { ok: true, valor: r as Nativo & { stream: string } };
        });
        if (!data) return;
        if (data.sessionId) mediaSessionRef.current = { api: mediaApi, id: data.sessionId };
        console.info("[obaflix-media] NATIVE_RESULT", {
          session: !!data.sessionId,
          localStream: /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(data.stream),
          type: data.streamType ?? data.tipo ?? "hls",
        });
        streamExpiresAtRef.current = data.expiresAt ?? null;
        tipo = data.streamType ?? data.tipo ?? "hls";
        // No Electron, usamos a URL direta (DevTools do Electron é local, não exposto)
        playerUrl = tipo === "iframe" ? data.stream! : buildElectronProxyUrl(data.stream!, data.referer);
        streamRefererRef.current = data.referer ?? null;
        directStreamRef.current = data.stream!;
        setSubtitleTracks((data.subtitles ?? []).map((track) => ({
          ...track,
          file: buildElectronProxyUrl(track.file, track.referer || data.referer),
          kind: "captions",
        })));
      } else {
        // Web: obtém play token primeiro, depois extrai. Nenhuma URL de provedor
        // trafega — o id opaco é o que identifica a fonte nas duas chamadas.
        const tokenRes = await fetch("/api/player/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessao, fonteId }),
          signal: ctrl.signal,
        });
        if (!tokenRes.ok) {
          // 410 = a sessão inteira morreu. Trocar de fonte aqui só produziria
          // outro token 410; quem resolve é reabrir a sessão, uma vez.
          const erro = await tokenRes.json().catch(() => ({}));
          if (erro?.codigo === "sessao_invalida") throw new ErroSessao(erro.motivo);
          throw new Error("Falha ao obter autorização de reprodução");
        }
        const { playToken } = await tokenRes.json();

        const extractRes = await fetch(
          `/api/player/extract?sessao=${encodeURIComponent(sessao)}&fonteId=${encodeURIComponent(fonteId)}`
          + `&playToken=${encodeURIComponent(playToken)}${parametroTentativaRef.current(fonteId)}`,
          { signal: ctrl.signal },
        );
        const data = await extractRes.json();
        lembrarTentativaRef.current(fonteId, data);

        // A rota responde 404 quando a extração falha numa fonte cujo iframe
        // nunca reproduz. Antes ela devolvia 200 com a URL do provedor, e era o
        // cliente que descobria que aquilo não ia tocar.
        if (!extractRes.ok) {
          if (data?.codigo === "sessao_invalida") throw new ErroSessao(data.motivo);
          const motivo = data.motivo ?? "desconhecido";
          setServidoresFalhos((atual) => (atual[fonteId] ? atual : {
            ...atual,
            [fonteId]: motivo === "timeout" ? "sem resposta" : "extração falhou",
          }));
          logEtapa(rotuloDiag, motivo === "timeout" ? "TIMEOUT" : "EXTRACT_FAILED", { mensagem: motivo });
          throw new Error(data.error || `Stream não encontrado (${motivo})`);
        }

        tipo = data.tipo ?? "hls";
        if (tipo === "iframe") {
          // Desistência da extração: o provedor serve o próprio player. O motivo
          // vem do servidor ("timeout", "sem_fonte_extraivel", "erro").
          const motivo = data.motivo ?? "desconhecido";
          setServidoresFalhos((atual) => (atual[fonteId] ? atual : {
            ...atual,
            [fonteId]: motivo === "timeout" ? "sem resposta" : "extração falhou",
          }));
          logEtapa(rotuloDiag, motivo === "timeout" ? "TIMEOUT" : "EXTRACT_FAILED", { mensagem: motivo });
          console.warn(`[player] extração desistiu: motivo=${motivo} fonte=${alvo.rotulo} — servindo iframe do provedor`);
          playerUrl = data.stream!;
        } else if (tipo === "mp4_direct") {
          // CDN bloqueia IPs de datacenter — serve URL direta ao browser (IP residencial passa)
          if (!data.stream) throw new Error("Stream não encontrado");
          playerUrl = data.stream;
          tipo = "mp4";
        } else if (tipo === "hls_direct") {
          // Só chega aqui quando a rota MEDIU que o CDN aceita origem arbitrária.
          // Evita ~188 MB de Transfer Out por episódio.
          if (!data.stream) throw new Error("Stream não encontrado");
          playerUrl = data.stream;
          tipo = "hls";
        } else {
          if (!data.streamToken) throw new Error("Stream não encontrado");
          // MP4: streamToken já é a URL proxy HMAC-assinada (permite range requests repetidos ao buscar posição)
          // HLS: streamToken é um token AES-GCM single-use opaco
          playerUrl = data.streamToken.startsWith("/")
            ? data.streamToken
            : `/api/player/proxy?t=${encodeURIComponent(data.streamToken)}`;
        }
        directStreamRef.current = playerUrl;

        // Legendas separadas da faixa de video.
        if (Array.isArray(data.subtitles) && data.subtitles.length) {
          setSubtitleTracks(
            data.subtitles.map((t: { url: string; label?: string; language?: string }) => ({
              file: t.url,
              label: t.label || t.language || "Legenda",
              kind: "captions" as const,
            })),
          );
        }
        // A lista cresce quando o servidor descobre servidores internos da fonte
        // (os do Webcine chegam junto da extração). Já vem projetada e opaca.
        if (Array.isArray(data.fontes) && data.fontes.length) {
          setAllFontes(data.fontes as Fonte[]);
        }
      }

      if (ctrl.signal.aborted || unmountedRef.current) return;
      setStreamTipo(tipo as StreamTipo);
      if (tipo === "iframe") {
        setStreamUrl(playerUrl);
        setStatus("playing");
      } else {
        setStreamUrl(playerUrl);
        setStatus("loading");
      }
    } catch (e: any) {
      if (ctrl.signal.aborted || unmountedRef.current || e?.name === "AbortError") return;

      // Sessão morta não é falha da fonte: nenhuma outra fonte da mesma sessão
      // funcionaria, e tentar todas era exatamente o que multiplicava as
      // requisições. Reabre uma vez e retoma no MESMO índice — a lista é
      // determinística para o mesmo conteúdo e ambiente, então a posição
      // continua apontando para o mesmo servidor.
      if (e instanceof ErroSessao) {
        const desdeUltima = Date.now() - ultimaReaberturaRef.current;
        if (desdeUltima < REABERTURA_MIN_INTERVALO_MS) {
          console.warn(`[diag/sessao] reabertura recusada: ${desdeUltima}ms desde a anterior (motivo=${e.motivo})`);
          setErroTerminal(true);
          setError("Sua sessão de reprodução expirou. Recarregue a página para continuar.");
          setStatus("error");
          return;
        }
        console.warn(`[diag/sessao] sessao_invalida (motivo=${e.motivo}) — reabrindo uma vez`);
        try {
          const nova = await abrirSessaoRef.current?.();
          if (nova === null || ctrl.signal.aborted || unmountedRef.current) return;
          if (!nova) throw new Error("sem sessão após reabrir");
          const equivalente = nova[fonteIdx] ?? nova[0];
          if (!equivalente) throw new Error("sem fontes após reabrir");
          extractRef.current(equivalente.id);
          return;
        } catch {
          if (ctrl.signal.aborted || unmountedRef.current) return;
          setErroTerminal(true);
          setError("Sua sessão de reprodução expirou. Recarregue a página para continuar.");
          setStatus("error");
          return;
        }
      }

      if (fonteIdx < allFontes.length - 1) {
        switchFonte(fonteIdx + 1);
      } else {
        setError(friendlyPlayerError(e, fonte?.rotulo ?? "Servidor", ambiente === "electron"));
        setStatus("error");
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fonteIdx, allFontes.length, switchFonte, isAndroid, resolverUrlNativa, tentarCoordenadasNativas, applyEffectiveSuperflixOption]);

  extractRef.current = extract;

  useEffect(() => {
    const alvo = fonte?.id;
    if (!alvo) return;
    // `extract` troca de identidade quando allFontes.length muda — e ele muda
    // alguns segundos depois do primeiro render, quando as alternativas do
    // Player 1 chegam. Sem esta guarda, a fonte que ja estava tocando era
    // reextraida, e uma falha nessa reextracao derrubava a reproducao para a
    // fonte seguinte sem passar pela camada de failover.
    if (ultimoExtraidoRef.current === alvo) return;
    ultimoExtraidoRef.current = alvo;
    extract(alvo);
  }, [fonte?.id, extract]);

  // ── Download da mídia atual ─────────────────────────────────────────────────
  // Só no app desktop: o navegador não consegue mandar o Referer que os CDNs
  // exigem, e os segmentos vêm de dezenas de hosts que barrariam por CORS.
  // `podeBaixarPeloPlano` primeiro, e é a condição nova: as outras três dizem se
  // o download é tecnicamente possível (app desktop, mídia resolvida, tipo
  // suportado); esta diz se a conta tem direito. Sem ela, `Plano.downloads` era
  // coluna sem consumidor.
  const podeBaixar = (controleCortes || podeBaixarPeloPlano) && !!desktopBridge?.downloadMedia &&
    (ambiente === "electron" || (!!directStreamRef.current && (streamTipo === "hls" || streamTipo === "mp4")));

  const prepararDownload = useCallback(async (modo: "completo" | "trecho") => {
    if (ambiente !== "electron") return !!directStreamRef.current;
    if (preparandoDownloadRef.current || !(modo === "completo" ? podeBaixarPeloPlano : podeCortar)) return false;
    preparandoDownloadRef.current = true;
    setPreparandoDownload(modo);
    setShowDownload(false);
    setDownloadResultado(null);
    const instancia = instanciaPlaybackRef.current;
    const usuario = usuarioAtual;
    const epoch = sourceEpochRef.current;
    const posicao = progressoRef.current;
    const ctrl = new AbortController();
    prepararAbortRef.current = ctrl;
    const ativa = () => !ctrl.signal.aborted && sourceEpochRef.current === epoch && montadoRef.current && instancia === instanciaPlaybackRef.current &&
      usuario === operacaoAtualRef.current(modo).usuario && fonteSelecionadaRef.current === operacaoAtualRef.current(modo).fonteId;
    try {
      const sourceId = fonteSelecionadaRef.current;
      const tipo = streamTipoRef.current;
      const stream = directStreamRef.current;
      const referer = streamRefererRef.current;
      const fonteAtual = fonte && fonte.id === sourceId && stream && (tipo === "hls" || tipo === "mp4")
        ? { stream, tipo, referer: referer ?? undefined, fonteId: sourceId }
        : null;
      const compativel = await verificarDownloadAtual(fonteAtual, async (midia) => {
        const resultado = await desktopBridge?.checkDownloadMedia?.({
          stream: midia.stream, referer: midia.referer, tipo: midia.tipo, modo, posicao,
        });
        return resultado?.ok === true;
      });
      if (!ativa()) return false;
      if (!compativel || directStreamRef.current !== stream || fonteSelecionadaRef.current !== sourceId) {
        setDownloadResultado({ caminho: "", erro: "Este servidor não permite download. Selecione outro servidor e tente novamente." });
        setShowDownload(false);
        setShowSources(true);
        return false;
      }
      return true;
    } catch {
      if (ativa()) {
        setDownloadResultado({ caminho: "", erro: "Este servidor não permite download. Selecione outro servidor e tente novamente." });
        setShowDownload(false);
        setShowSources(true);
      }
      return false;
    } finally {
      preparandoDownloadRef.current = false;
      if (prepararAbortRef.current === ctrl) prepararAbortRef.current = null;
      if (montadoRef.current) setPreparandoDownload(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambiente, fonte, usuarioAtual, podeBaixarPeloPlano, podeCortar, desktopBridge]);

  useEffect(() => {
    desktopBridge?.onDownloadProgress?.((p: { pct: number; atual: number; total: number; bytes: number; etapa: string }) => {
      if (p.etapa === "concluido") return;
      setDownloadProgresso({ pct: p.pct ?? 0, atual: p.atual ?? 0, total: p.total ?? 0, bytes: p.bytes ?? 0 });
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arrastar a alça pela barra. As duas nunca se cruzam: o mínimo é um segundo.
  const aplicarArrasteAlca = useCallback((frac: number) => {
    const t = Math.max(0, Math.min(duration, frac * duration));
    if (!arrastandoAlca) return;
    const intervalo = ajustarIntervalo(arrastandoAlca, t, recorteInicio, recorteFim, duration);
    setRecorteInicio(intervalo.inicio);
    setRecorteFim(intervalo.fim);
    setRecorteTextos({ inicio: textoDoTempo(intervalo.inicio), fim: textoDoTempo(intervalo.fim) });
    formatoManualRef.current = { inicio: false, fim: false };
    retryDownloadRef.current = null;
  }, [arrastandoAlca, duration, recorteInicio, recorteFim]);

  useEffect(() => {
    if (!arrastandoAlca) return;
    const soltar = () => setArrastandoAlca(null);
    window.addEventListener("mouseup", soltar);
    return () => window.removeEventListener("mouseup", soltar);
  }, [arrastandoAlca]);

  /** Abre o recorte já centrado em onde o usuário está assistindo. */
  const abrirRecorte = useCallback(async (lote = false) => {
    if (lote && !podeLote) return;
    if (!await prepararDownload("trecho") || !montadoRef.current) return;
    const midiaPreparada = operacaoAtualRef.current("trecho");
    recortePreflightRef.current = {
      fonteId: midiaPreparada.fonteId, stream: midiaPreparada.stream,
      referer: midiaPreparada.referer, tipo: midiaPreparada.tipo,
    };
    const agora = progressoRef.current;
    const fim = Math.min(duration || agora + 300, agora + 300);
    const intervalo = ajustarIntervalo("inicio", agora, agora, fim, duration || fim);
    setRecorteInicio(intervalo.inicio);
    setRecorteFim(intervalo.fim);
    setRecorteTextos({ inicio: textoDoTempo(intervalo.inicio), fim: textoDoTempo(intervalo.fim) });
    formatoManualRef.current = { inicio: false, fim: false };
    retryDownloadRef.current = null;
    setMultiCenasAtivo(lote);
    setRecorteAtivo(!lote);
    setShowDownload(false);
  }, [duration, prepararDownload, progressoRef, podeLote]);

  /** Pré-visualização: pula para o início do recorte e para no fim. */
  const previsualizarRecorte = useCallback(() => {
    const player = jwRef.current;
    if (player) { player.seek(recorteInicio); controlarMidia(() => player.play(), ambiente === "electron"); }
    else if (videoRef.current) { videoRef.current.currentTime = recorteInicio; videoRef.current.play().catch(() => {}); }
  }, [recorteInicio, ambiente]);

  // Durante a pré-visualização, para ao chegar no fim do recorte.
  useEffect(() => {
    if (!recorteAtivo) return;
    if (position < recorteFim || position > recorteFim + 1.5) return;
    if (jwRef.current) jwRef.current.pause();
    else videoRef.current?.pause();
  }, [position, recorteAtivo, recorteFim]);

  const operacaoAtual = useCallback((modo: "completo" | "trecho"): OperacaoDownload => ({
    usuario: usuarioAtual,
    instancia: instanciaPlaybackRef.current, sessao: sessaoFontesRef.current,
    conteudoId, temporada, numeroEp, fonteId: fonteSelecionadaRef.current ?? fonte?.id ?? "",
    stream: directStreamRef.current ?? "", referer: streamRefererRef.current ?? "",
    tipo: streamTipoRef.current === "mp4" ? "mp4" : "hls",
    titulo: [titulo, temporada && numeroEp ? `T${temporada}E${numeroEp}` : null].filter(Boolean).join(" "),
    modo, inicioSeg: modo === "trecho" ? recorteInicio : undefined,
    fimSeg: modo === "trecho" ? recorteFim : undefined,
  }), [usuarioAtual, conteudoId, temporada, numeroEp, fonte?.id, titulo, recorteInicio, recorteFim]);
  const operacaoAtualRef = useRef(operacaoAtual);
  operacaoAtualRef.current = operacaoAtual;
  useEffect(() => { retryDownloadRef.current = null; }, [usuarioAtual, fonte?.id, streamUrl, recorteInicio, recorteFim]);

  const iniciarDownload = useCallback(async (modo: "completo" | "trecho", retentativa = false) => {
    if (!desktopBridge?.downloadMedia || downloadPendenteRef.current || preparandoDownloadRef.current) return;
    if (!retentativa && modo === "completo" && !await prepararDownload(modo)) return;
    if (!directStreamRef.current || !montadoRef.current) return;
    if (!retentativa && modo === "trecho") {
      const preparada = recortePreflightRef.current;
      const atual = operacaoAtualRef.current("trecho");
      if (!preparada || preparada.fonteId !== atual.fonteId || preparada.stream !== atual.stream ||
        preparada.referer !== atual.referer || preparada.tipo !== atual.tipo) {
        setDownloadResultado({ caminho: "", erro: "Este servidor não permite download. Selecione outro servidor e tente novamente." });
        setShowDownload(false);
        setShowSources(true);
        return;
      }
    }
    // Segunda checagem do mesmo direito, e não redundância inútil: `podeBaixar`
    // decide se o botão aparece, isto decide se a ação acontece. Uma UI
    // desatualizada — sessão reaberta com plano diferente, painel já montado —
    // não deve conseguir disparar o download.
    if (!(modo === "completo" ? podeBaixarPeloPlano : podeCortar)) return;
    const operacao = operacaoAtualRef.current(modo);
    downloadPendenteRef.current = true;
    setShowDownload(false);
    setDownloadResultado(null);
    let tentativaIpc = false;
    try {
      const r = await executarTentativaDownload(operacao, retentativa, retryDownloadRef.current, {
        autorizar: async () => !!await fonteAtualParaMidia(0, "download", (finalidade) => liberarAcao({
          conteudoId, conteudoTipo, temporada, numeroEp, plataforma: "electron", finalidade,
        }, portasDeAnuncio), modo === "trecho" ? "individual" : undefined),
        atual: () => montadoRef.current ? operacaoAtualRef.current(modo) : null,
        guardarRetry: (retry) => { retryDownloadRef.current = retry; },
        iniciar: async (capturada) => {
          tentativaIpc = true;
          setDownloadProgresso({ pct: 0, atual: 0, total: 0, bytes: 0 });
          return desktopBridge.downloadMedia(capturada);
        },
      });
      if (!montadoRef.current) return;
      setDownloadProgresso(null);
      if (r?.ok) { retryDownloadRef.current = null; setDownloadResultado({ caminho: r.caminho ?? "" }); }
      else if (r?.cancelado) retryDownloadRef.current = null;
      else if (!r?.cancelado) setDownloadResultado({ caminho: "", erro: "Não foi possível concluir o download. Tente novamente." });
    } catch (e: any) {
      if (!montadoRef.current) return;
      setDownloadProgresso(null);
      if (!tentativaIpc) retryDownloadRef.current = null;
      if (ehAcaoCancelada(e)) return;
      setDownloadResultado({ caminho: "", erro: ehAcaoInterrompida(e)
        ? "Não foi possível liberar o download. Tente novamente."
        : "Falha no download. Tente novamente." });
    } finally {
      downloadPendenteRef.current = false;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conteudoId, conteudoTipo, temporada, numeroEp, podeBaixarPeloPlano, podeCortar, fonteAtualParaMidia, portasDeAnuncio]);

  // ── Múltiplas cenas ───────────────────────────────────────────────────────────
  // Abre o editor de cenas verificando a fonte atual, igual ao recorte: a mesma
  // preparação e o mesmo preflight de fonte valem para o lote inteiro.
  // Troca de abas do editor de trecho. A fonte já foi validada ao abrir pelo menu
  // ("Baixar trecho…" roda o preflight em abrirRecorte); alternar de aba não refaz
  // preflight, não inicia download e não cria cenas — a lista já montada é mantida.
  const irParaAbaManual = useCallback(() => { setMultiCenasAtivo(false); setRecorteAtivo(true); }, []);
  const irParaAbaVarios = useCallback(() => { if (!podeLote) { orientarPlano("baixar cortes em lote"); return; } setRecorteAtivo(false); setMultiCenasAtivo(true); }, [podeLote]);
  const fecharEditor = useCallback(() => { setRecorteAtivo(false); setMultiCenasAtivo(false); }, []);

  // Reordena a lista de trechos (subir/descer). A ordem define a numeração do lote.
  const moverCena = useCallback((id: number, dir: -1 | 1) => {
    setCenas((atual) => {
      const i = atual.findIndex((c) => c.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= atual.length) return atual;
      const copia = atual.slice();
      [copia[i], copia[j]] = [copia[j], copia[i]];
      return copia;
    });
    setLoteResultado(null);
  }, []);

  // Adiciona à lista exatamente o intervalo marcado pelas alças (a mesma seleção
  // do modo Manual, agora também visível e ajustável na aba Vários trechos).
  const adicionarSelecao = useCallback(() => {
    const inicio = Math.max(0, Math.round(recorteInicio));
    const fim = Math.max(inicio + 1, Math.round(recorteFim));
    setCenas((atual) => [...atual, novaCena(inicio, fim)]);
    setLoteResultado(null);
  }, [recorteInicio, recorteFim, novaCena]);

  const importarTextoCenas = useCallback(() => {
    // Sugestões da IA (JSON) entram com título; texto mm:ss-mm:ss segue como antes.
    // Só preenche a lista: revisar, editar, remover e baixar continuam com o usuário.
    const { cenas: novas, ignoradas } = parsearSugestoesIA(textoCenas, duration) ?? parsearCenas(textoCenas, duration);
    if (novas.length) setCenas((atual) => [...atual, ...novas.map((c) => novaCena(c.inicio, c.fim, c.titulo))]);
    setTextoCenas("");
    setLoteResultado(null);
    setCenasAviso(
      novas.length
        ? `${novas.length} cena(s) adicionada(s)${ignoradas ? `; ${ignoradas} ignorada(s)` : ""}.`
        : "Nenhum intervalo válido. Use mm:ss-mm:ss, um por linha.",
    );
  }, [textoCenas, duration, novaCena]);

  // Cortes AI: o player envia só o título, o episódio e o pedido; o servidor
  // localiza a legenda. A resposta entra pelo mesmo importador do JSON. Nada é baixado.
  const [pedidoIA, setPedidoIA] = useState("");
  const [pedindoIA, setPedindoIA] = useState(false);
  const [temAssinaturaIA, setTemAssinaturaIA] = useState(false);
  const podeUsarIA = nivelCortes === "ia" || temAssinaturaIA;
  useEffect(() => {
    setTemAssinaturaIA(false);
    if (!multiCenasAtivo) return;
    const controller = new AbortController();
    // A assinatura AI independe do controle comercial global de cortes.
    void fetch("/api/billing/me", { cache: "no-store", signal: controller.signal })
      .then(async (r) => r.ok ? r.json() : null)
      .then((dados) => { if (!controller.signal.aborted) setTemAssinaturaIA(dados?.cortes?.plano?.id === "cortes-ai"); })
      .catch(() => {});
    return () => controller.abort();
  }, [multiCenasAtivo, usuarioAtual]);
  const pedirCortesIA = useCallback(async () => {
    if (!podeUsarIA || pedindoIA || pedidoIA.trim().length < 3) return;
    setPedindoIA(true);
    setCenasAviso("Cortes AI analisando…");
    try {
      const r = await fetch("/api/cortes/ia", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conteudoId, temporada, episodio: numeroEp, duracaoVideo: duration || undefined, tema: pedidoIA.trim() }),
      });
      const dados = await r.json().catch(() => null);
      if (!r.ok) { setCenasAviso(dados?.error ?? "O Cortes AI não respondeu."); return; }
      const { cenas: novas, ignoradas } = parsearSugestoesIA(JSON.stringify(dados), duration) ?? { cenas: [], ignoradas: 0 };
      if (novas.length) setCenas((atual) => [...atual, ...novas.map((c) => novaCena(c.inicio, c.fim, c.titulo))]);
      setLoteResultado(null);
      setCenasAviso(novas.length
        ? `Cortes AI: ${novas.length} sugestão(ões) na lista${ignoradas ? `; ${ignoradas} ignorada(s)` : ""}. Revise antes de baixar.`
        : "Cortes AI não encontrou trechos para esse pedido.");
    } catch {
      setCenasAviso("O Cortes AI não respondeu.");
    } finally {
      setPedindoIA(false);
    }
  }, [podeUsarIA, pedindoIA, pedidoIA, conteudoId, temporada, numeroEp, duration, novaCena]);

  const editarCenaTexto = useCallback((id: number, campo: "inicio" | "fim", texto: string) => {
    const mascara = mascararTempo(texto);
    const chave = campo === "inicio" ? "tInicio" : "tFim";
    setCenas((atual) => atual.map((c) => (c.id === id ? { ...c, [chave]: mascara } : c)));
    setLoteResultado(null);
  }, []);

  // No blur, normaliza o campo contra o intervalo: horário inválido volta ao valor
  // anterior; válido reajusta início/fim (fim nunca abaixo de início + 1 s).
  const comitarCena = useCallback((id: number, campo: "inicio" | "fim") => {
    setCenas((atual) => atual.map((c) => {
      if (c.id !== id) return c;
      const seg = segundosDoTexto(campo === "inicio" ? c.tInicio : c.tFim);
      if (seg === null) return { ...c, tInicio: textoDoTempo(c.inicio), tFim: textoDoTempo(c.fim) };
      const total = duration > 0 ? duration : Math.max(c.inicio, c.fim, seg) + 1;
      const intervalo = ajustarIntervalo(campo, seg, c.inicio, c.fim, total);
      return { ...c, inicio: intervalo.inicio, fim: intervalo.fim, tInicio: textoDoTempo(intervalo.inicio), tFim: textoDoTempo(intervalo.fim) };
    }));
  }, [duration]);

  const editarTituloCena = useCallback((id: number, titulo: string) => {
    setCenas((atual) => atual.map((c) => (c.id === id ? { ...c, titulo } : c)));
    setLoteResultado(null);
  }, []);

  const removerCena = useCallback((id: number) => {
    setCenas((atual) => atual.filter((c) => c.id !== id));
    setLoteResultado(null);
  }, []);

  const previsualizarCena = useCallback((cena: CenaEditor) => {
    // Move a seleção (alças + faixa) para o trecho e pré-visualiza a partir do seu
    // início; não altera a lista. A parada no fim usa o mesmo lotePreview.
    setRecorteInicio(cena.inicio);
    setRecorteFim(cena.fim);
    setRecorteTextos({ inicio: textoDoTempo(cena.inicio), fim: textoDoTempo(cena.fim) });
    const player = jwRef.current;
    if (player) { player.seek(cena.inicio); controlarMidia(() => player.play(), ambiente === "electron"); }
    else if (videoRef.current) { videoRef.current.currentTime = cena.inicio; videoRef.current.play().catch(() => {}); }
    setLotePreview(cena.fim);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambiente]);

  // Pré-visualização de cena: para ao chegar no fim, sem ativar o recorte.
  useEffect(() => {
    if (lotePreview === null) return;
    if (position < lotePreview || position > lotePreview + 1.5) return;
    if (jwRef.current) jwRef.current.pause();
    else videoRef.current?.pause();
    setLotePreview(null);
  }, [position, lotePreview]);

  const cancelarLote = useCallback(() => {
    loteCanceladoRef.current = true;
    desktopBridge?.cancelDownload?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Baixa as cenas como UMA ação: autoriza uma vez (um convite/concessão) e então
  // recorta todas da mesma fonte já validada. O contexto é reconferido antes de
  // cada cena; se a fonte/usuário/conteúdo/sessão mudar, o lote para.
  const baixarCenas = useCallback(async () => {
    if (!desktopBridge?.downloadMedia || downloadPendenteRef.current || preparandoDownloadRef.current) return;
    if (!directStreamRef.current || !montadoRef.current || !podeLote || !cenas.length) return;
    const base = operacaoAtualRef.current("trecho");
    const preparada = recortePreflightRef.current;
    if (!preparada || preparada.fonteId !== base.fonteId || preparada.stream !== base.stream ||
      preparada.referer !== base.referer || preparada.tipo !== base.tipo) {
      setMultiCenasAtivo(false);
      setDownloadResultado({ caminho: "", erro: "Este servidor não permite download. Selecione outro servidor e tente novamente." });
      setShowSources(true);
      return;
    }
    const largura = String(cenas.length).length;
    const operacoes: OperacaoDownload[] = cenas.map((c, i) => ({
      ...base, modo: "trecho", inicioSeg: c.inicio, fimSeg: c.fim,
      titulo: [String(i + 1).padStart(largura, "0"), tituloDeCena(c.titulo), base.titulo].filter(Boolean).join(" - "),
    }));
    // A fonte validada pela autorização única só vale enquanto nada disto muda.
    const contextoValido = () =>
      montadoRef.current &&
      base.usuario === usuarioAtual &&
      base.fonteId === (fonteSelecionadaRef.current ?? fonte?.id ?? "") &&
      base.stream === (directStreamRef.current ?? "") &&
      base.referer === (streamRefererRef.current ?? "") &&
      sessaoFontesRef.current === base.sessao;
    downloadPendenteRef.current = true;
    loteCanceladoRef.current = false;
    setShowDownload(false);
    setDownloadResultado(null);
    setLoteResultado(null);
    let ultimoCaminho = ""; // um arquivo concluído, para o "Ver na pasta" do lote
    try {
      const resumo = await executarLoteDownload(operacoes, {
        autorizar: async () => !!await fonteAtualParaMidia(0, "download", (finalidade) => liberarAcao({
          conteudoId, conteudoTipo, temporada, numeroEp, plataforma: "electron", finalidade,
        }, portasDeAnuncio), "lote"),
        contextoValido,
        iniciar: async (operacao) => {
          setDownloadProgresso({ pct: 0, atual: 0, total: 0, bytes: 0 });
          try { return await desktopBridge.downloadMedia(operacao); }
          catch (e) { return ehAcaoCancelada(e) ? { cancelado: true } : { error: "falha" }; }
        },
        aoIniciarCena: (indice) => { if (montadoRef.current) setLoteProgresso({ indice, total: operacoes.length }); },
        aoConcluirCena: (_indice, resultado) => {
          if (montadoRef.current) setDownloadProgresso(null);
          if (resultado.ok && resultado.caminho) ultimoCaminho = resultado.caminho;
        },
        cancelado: () => loteCanceladoRef.current || !montadoRef.current,
      });
      if (!montadoRef.current) return;
      setLoteResultado({ concluidas: resumo.concluidas, falhas: resumo.falhas, total: resumo.total, caminho: ultimoCaminho || undefined });
    } catch {
      if (montadoRef.current) setLoteResultado({ concluidas: 0, falhas: cenas.length, total: cenas.length });
    } finally {
      downloadPendenteRef.current = false;
      if (montadoRef.current) { setLoteProgresso(null); setDownloadProgresso(null); }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cenas, conteudoId, conteudoTipo, temporada, numeroEp, podeLote, fonteAtualParaMidia, portasDeAnuncio, usuarioAtual, fonte?.id]);

  // Registra qual servidor interno está sendo tentado. Sem isso o log só diz
  // "Player 1 falhou", sem distinguir qual das fontes do Playerflix falhou.
  useEffect(() => {
    if (!fonte) return;
    const posicao = allFontes.findIndex((f) => f.id === fonte.id) + 1;
    // `servidor` só existe na resposta administrativa; para usuário comum a
    // linha sai apenas com o rótulo genérico e a posição na lista.
    console.log(
      `[diag/server] fonte=${fonte.rotulo} attempt=${posicao}/${allFontes.length}` +
      (fonte.servidor ? ` server=${fonte.servidor} provider=${fonte.provider ?? "-"}` : ""),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fonte?.id]);

  /**
   * Abre uma sessão de fontes e devolve a lista já opaca. Reutilizável: serve
   * tanto para a montagem quanto para a reabertura depois de o servidor
   * responder `sessao_invalida`.
   */
  const abrirSessao = useCallback(async (signal?: AbortSignal): Promise<Fonte[] | null> => {
    const instanciaDaChamada = instanciaPlaybackRef.current;
    const portasDaChamada = portasDeAnuncioRef.current;
    const atual = () => montadoRef.current && !unmountedRef.current &&
      instanciaDaChamada === instanciaPlaybackRef.current && !signal?.aborted;
    // null distingue cancelamento/resposta obsoleta de uma sessão válida sem fontes.
    if (!atual()) return null;
    try {
    // ── Anúncio, antes de abrir a sessão ────────────────────────────────────
    //
    // Pergunta ao servidor se esta reprodução precisa de anúncio e, se precisar,
    // roda o fluxo. A concessão que volta é consumida por `/fontes` logo abaixo
    // — o cliente não decide nada, só encaminha.
    //
    // Assinante e flag desligada recebem PERMITIDO e seguem direto. O custo é
    // uma requisição a mais, e ela some no ruído do `fetch` que já existia.
    // Recusa comercial não é falha de mídia: tem nome próprio para a interface
    // nunca mostrar "servidor/nenhuma mídia disponível" por causa dela.
    const erroComercial = (motivo: string) =>
      Object.assign(new Error(motivo), { name: "LiberacaoComercial", motivo });

    const fluxo = await executarFluxoDeAnuncio(
      {
        conteudoId,
        conteudoTipo,
        temporada: temporada ?? null,
        numeroEp: numeroEp ?? null,
        plataforma: ambiente === "android" ? "android" : ambiente === "electron" ? "electron" : null,
        finalidade: "reproducao",
        ...(ambiente === "electron" ? { instancia: instanciaPlaybackRef.current,
          ...(recuperacaoPlaybackRef.current ? { recuperacao: recuperacaoPlaybackRef.current } : {}) } : {}),
      },
      { ...portasDaChamada, exibirAnuncio: async (entrada) => {
        // O mínimo é só visual e só precede o convite; a API responde sem atraso.
        if (ambiente === "electron") {
          const restante = Math.max(0, 1000 - (Date.now() - entradaEmRef.current));
          if (restante) await new Promise((resolve) => setTimeout(resolve, restante));
        }
        if (!atual()) return { concluido: false };
        return portasDaChamada.exibirAnuncio(entrada);
      } },
    );
    if (!atual()) return null;

    // Desistir de ver anúncio não é erro, e não deve virar tela vermelha.
    if (fluxo.situacao === "cancelado") throw new AnuncioRecusado();
    // Sem meio de exibir o anúncio, a sessão não é nem tentada: `/fontes`
    // recusaria de qualquer forma, e o usuário veria "não foi possível carregar
    // os servidores" em vez da razão real.
    if (fluxo.situacao === "indisponivel") throw new AnuncioIndisponivel();
    if (fluxo.situacao === "falhou") throw erroComercial("liberacao_falhou");

    // A concessão — ou o passe de cota, para o episódio que a política deixou
    // passar — é consumida por `/fontes` na criação da sessão, para esta
    // finalidade e este conteúdo.
    const res = await fetch("/api/player/fontes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conteudoId,
        conteudoTipo,
        temporada: temporada ?? null,
        numeroEp: numeroEp ?? null,
        ambiente,
        finalidade: "reproducao",
        ...(ambiente === "electron" ? { instancia: instanciaPlaybackRef.current } : {}),
        ...(fluxo.concessao ? { concessao: fluxo.concessao } : {}),
      }),
      signal,
    });
    if (!atual()) return null;
    if (!res.ok) {
      const recusa = await res.json().catch(() => null);
      if (!atual()) return null;
      if (res.status === 403 && recusa?.codigo === "anuncio_necessario") throw erroComercial("anuncio_necessario");
      if (res.status === 403 && recusa?.codigo === "conteudo_indisponivel_no_plano") {
        throw erroComercial("conteudo_indisponivel_no_plano");
      }
      throw new Error("Não foi possível carregar os servidores");
    }
    const data = await res.json();
    if (!atual()) return null;
    if (typeof data?.recuperacao === "string") recuperacaoPlaybackRef.current = data.recuperacao;
    const lista: Fonte[] = Array.isArray(data?.fontes) ? data.fontes : [];
    // Direito de download, decidido no servidor. Comparação estrita com `true`:
    // resposta sem o campo, `undefined` ou qualquer outro valor deixa o botão
    // fora. Quem decide é `direitosDoCliente` em playbackAuthorization.ts.
    setPodeBaixarPeloPlano(data?.direitos?.downloads === true);
    setControleCortes(data?.direitos?.cortesControleAtivo === true);
    setNivelCortes(data?.direitos?.cortesNivel ?? "nenhum");
    setAnuncioNoDownload(data?.direitos?.anuncio === true);
    sessaoFontesRef.current = data?.sessao ?? null;
    fontesDownloadRef.current = typeof data?.sessao === "string"
      ? { sessao: data.sessao, base: lista.map((f) => ({ ...f })) } : null;
    // Os ids mudam a cada sessão: o cache de URL nativa da anterior não vale.
    urlNativaRef.current.clear();
    tentativaNativaRef.current.clear();
    totalTentativasRef.current.clear();
    ultimaReaberturaRef.current = Date.now();
    setSessaoFontes(data?.sessao ?? null);
    setAllFontes(lista);
    return lista;
    } catch (erro) {
      // Fetch/json abortado da instância antiga também termina normalmente.
      // Erros de uma chamada ainda ativa (inclusive comerciais) continuam reais.
      if (!atual()) return null;
      throw erro;
    }
  }, [conteudoId, conteudoTipo, temporada, numeroEp, ambiente]);

  abrirSessaoRef.current = abrirSessao;

  // Carrega a lista de fontes do servidor.
  //
  // Duas fases, pelo mesmo motivo de sempre: a lista base sai rápido e a
  // reprodução começa; as alternativas do Playerflix custam até 8s no provedor
  // e chegam depois, de forma aditiva. Antes as duas fases existiam com a
  // montagem no cliente — agora as duas rodam no servidor e o navegador recebe
  // só ids opacos.
  useEffect(() => {
    montadoRef.current = true;
    instanciaPlaybackRef.current = crypto.randomUUID();
    recuperacaoPlaybackRef.current = null;
    retryDownloadRef.current = null;
    entradaEmRef.current = Date.now();
    setNavegandoEpisodio(false);
    setServidoresFalhos({});
    setAllFontes([]);
    setSessaoFontes(null);
    sessaoFontesRef.current = null;
    fontesDownloadRef.current = null;
    urlNativaRef.current.clear();
    tentativaNativaRef.current.clear();
    totalTentativasRef.current.clear();
    ultimaReaberturaRef.current = 0;
    // Título novo: a tela volta ao carregamento desde o primeiro frame, e nada do
    // título anterior (erro, "tocando") vaza para ele.
    setCarregamentoInicial(true);
    setErroTerminal(false);
    setAlternativasPendentes(false);
    setSessaoPendente(true);
    setStatus("idle");
    setError("");
    failoverAntesBaseRef.current = failoverAntesRef.current;
    if (!conteudoId || (conteudoTipo === "serie" && (!temporada || !numeroEp))) {
      // Sem conteúdo não há o que carregar: fica "Nenhuma fonte disponível".
      setSessaoPendente(false);
      setCarregamentoInicial(false);
      return;
    }

    const ctrl = new AbortController();
    sessaoAbortRef.current = ctrl;
    // Falha que nenhuma outra fonte resolveria: aparece na hora, sem esperar.
    const falhaTerminal = (mensagem: string) => {
      setError(mensagem);
      setErroTerminal(true);
      setStatus("error");
    };

    (async () => {
      try {
        const lista = await abrirSessao(ctrl.signal);
        if (lista === null || ctrl.signal.aborted || !montadoRef.current || unmountedRef.current) return;
        setSessaoPendente(false);
        if (!lista.length) {
          falhaTerminal("Nenhum servidor disponível para este título.");
          return;
        }
        // A lista ainda pode crescer: até a fase 2 responder, a falha da última
        // fonte da lista base não é o fim.
        setAlternativasPendentes(true);

        // Fase 2: aditiva. Falha, lista vazia ou lentidão deixam a base como está.
        const contextoDownload = fontesDownloadRef.current;
        const sessaoDaExpansao = sessaoFontesRef.current;
        const alternativas = (async (): Promise<Fonte[] | null> => {
          const res2 = await fetch("/api/player/fontes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              conteudoId,
              conteudoTipo,
              temporada: temporada ?? null,
              numeroEp: numeroEp ?? null,
              ambiente,
              sessao: sessaoDaExpansao,
              alternativas: true,
            }),
            signal: ctrl.signal,
          });
          if (res2.status === 410) throw new AcaoInterrompida("sessao_expirada");
          if (!res2.ok) return null;
          const data2 = await res2.json();
          if (ctrl.signal.aborted || !montadoRef.current || unmountedRef.current) return null;
          return Array.isArray(data2?.fontes) ? data2.fontes as Fonte[] : [];
        })();
        if (contextoDownload?.sessao === sessaoDaExpansao) contextoDownload.alternativas = alternativas;
        // Playback conserva sua tolerância à falha; a ação recebe a expiração tipada.
        const lista2 = await alternativas.catch(() => null);
        if (!lista2 || ctrl.signal.aborted || !montadoRef.current || unmountedRef.current ||
            sessaoFontesRef.current !== sessaoDaExpansao) return;
        if (lista2.length > lista.length) {
          console.log(`[diag/server] alternativas=${lista2.length - lista.length} total=${lista2.length}`);
          setAllFontes(lista2);
        }
      } catch (e: any) {
        if (e?.name === "AbortError" || ctrl.signal.aborted || !montadoRef.current || unmountedRef.current) return;
        setSessaoPendente(false);
        // Fechar o convite no X, ou ir escolher um plano, não é erro: a
        // reprodução simplesmente não começa. No X volta para a página do título
        // — o estado anterior, igual ao botão Voltar. Indo para os planos, o
        // modal já navegou, e isto não pode sobrescrever a navegação.
        if (e?.name === "AnuncioRecusado") {
          if (!saiuParaPlanos()) {
            router.push(conteudoTipo === "filme" ? `/filme/${conteudoId}` : `/serie/${conteudoId}`);
          }
          return;
        }
        // Configuração nossa que falta, ou plataforma sem meio de exibição. A
        // mensagem não expõe qual das duas — isso é log de servidor.
        if (e?.name === "AnuncioIndisponivel") {
          falhaTerminal("Anúncio temporariamente indisponível. Tente novamente em instantes.");
          return;
        }
        // Liberação comercial recusada — concessão vencida, conteúdo fora do
        // plano, autorização indisponível. Mensagem própria: "servidor" e
        // "nenhuma mídia disponível" ficam só para falha real de mídia.
        if (e?.name === "LiberacaoComercial") {
          falhaTerminal(
            e.motivo === "conteudo_indisponivel_no_plano"
              ? "Este título não está disponível no seu plano."
              : "Não foi possível liberar a reprodução agora. Tente novamente.",
          );
          return;
        }
        if (!sessaoFontesRef.current) {
          falhaTerminal("Não foi possível carregar os servidores. Tente novamente.");
        }
      } finally {
        // Fase 2 respondeu, falhou ou nem começou: a lista não cresce mais.
        if (!ctrl.signal.aborted && montadoRef.current && !unmountedRef.current) setAlternativasPendentes(false);
      }
    })();

    return () => {
      ctrl.abort();
      if (sessaoAbortRef.current === ctrl) sessaoAbortRef.current = null;
      montadoRef.current = false;
      prepararAbortRef.current?.abort();
      recuperacaoPlaybackRef.current = null;
      retryDownloadRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conteudoId, conteudoTipo, temporada, numeroEp, ambiente, abrirSessao]);

  // Renova só a lease já existente enquanto esta instância está aberta.
  // Não exibe anúncio nem cria passe no heartbeat. Expiração/falha é fail-closed.
  useEffect(() => {
    if (ambiente !== "electron") return;
    const timer = setInterval(() => {
      const recuperacao = recuperacaoPlaybackRef.current;
      if (!recuperacao || !montadoRef.current) return;
      fetch("/api/playback/authorize", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conteudoId, conteudoTipo, temporada, numeroEp,
          plataforma: "electron", finalidade: "reproducao", instancia: instanciaPlaybackRef.current,
          recuperacao, renovar: true }),
      }).catch(() => {});
    }, 10 * 60_000);
    return () => clearInterval(timer);
  }, [ambiente, conteudoId, conteudoTipo, temporada, numeroEp]);
  useEffect(() => { recuperacaoPlaybackRef.current = null; retryDownloadRef.current = null; }, [usuarioAtual]);

  navegarEpisodioRef.current = (url) => {
    if (ambiente === "electron") {
      if (!montadoRef.current) return;
      registrarFaseNavegacao("nav:start");
      montadoRef.current = false;
      setNavegandoEpisodio(true);
      unmountedRef.current = true;
      observarFaseNavegacao("abort-session", () => sessaoAbortRef.current?.abort());
      observarFaseNavegacao("abort-download-prep", () => prepararAbortRef.current?.abort());
      controlarMidia(() => observarFaseNavegacao("pause-jw", () => jwRef.current?.pause()));
      controlarMidia(() => observarFaseNavegacao("pause-video", () => videoRef.current?.pause()));
      observarFaseNavegacao("abort-extract", () => extractAbortRef.current?.abort());
      recuperacaoPlaybackRef.current = null;
      retryDownloadRef.current = null;
    }
    if (ambiente === "electron") {
      void observarFaseNavegacao("save-progress:start", () => saveProgressRef.current()).catch(() => {}).then(() => {
        registrarFaseNavegacao("save-progress:finish");
        observarFaseNavegacao("router-push:start", () => router.push(url));
        registrarFaseNavegacao("router-push:finish");
      }).catch(() => {});
    } else {
      void saveProgressRef.current().catch(() => {}).then(() => router.push(url)).catch(() => {});
    }
  };

  // Carregamento inicial: a cada mudança de estado, decide se a primeira mídia
  // ficou pronta, se a falha que chegou tem outra tentativa (trocar de fonte ou
  // esperar sessão/alternativas) ou se é o fim. A regra e os testes vivem em
  // src/lib/playerCarregamento.ts.
  //
  // É também o que corrige um erro gravado por quem enxergava a lista antiga:
  // os handlers de falha do player capturam `allFontes.length` do momento em
  // que a mídia foi montada, e as alternativas chegam depois.
  useEffect(() => {
    const passo = passoDoCarregamentoInicial({
      carregamentoInicial,
      status,
      indiceDaFonte: fonteIdx,
      totalDeFontes: allFontes.length,
      sessaoPendente,
      alternativasPendentes,
      erroTerminal,
      escolhaManual: escolhaManualRef.current,
      failoversUsados: failoverAntesRef.current - failoverAntesBaseRef.current,
      tetoDeFailovers: LIMITES.FAILOVERS_ANTES_FIRSTFRAME,
    });
    if (passo === "concluir" || passo === "encerrar_com_erro") {
      setCarregamentoInicial(false);
      return;
    }
    if (passo === "trocar_fonte") {
      console.warn(`[diag/server] falha na carga inicial; fonte seguinte idx=${fonteIdx}→${fonteIdx + 1}`);
      failoverAntesRef.current += 1;
      switchFonte(fonteIdx + 1);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregamentoInicial, status, fonteIdx, allFontes.length, sessaoPendente, alternativasPendentes, erroTerminal]);

  // Rede de segurança do carregamento do SuperFlix: se o load do iframe não
  // chegar (bloqueio de rede, desafio travado), a tela não pode ficar presa no
  // spinner esperando um evento que não vem.
  //
  // O limite é curto de propósito: o carregamento cobre o iframe e, como a
  // escolha do servidor é manual, cada segundo a mais é um segundo em que o
  // toque do usuário não passa.
  useEffect(() => {
    if (status !== "extracting" || streamTipo !== "iframe") return;
    if (!streamUrl || !fonte?.iframeDesafio) return;
    const timer = setTimeout(() => setStatus("playing"), 4000);
    return () => clearTimeout(timer);
  }, [status, streamTipo, streamUrl]);

  // ── JW Player setup (hls / mp4) ──────────────────────────────────────────────
  useEffect(() => {
    if (!streamUrl || streamTipo === "iframe" || streamTipo === "native") return;

    // Destroy previous player if any
    if (ambiente === "electron") removerJWElectron();
    else if (jwRef.current) { try { jwRef.current.remove(); } catch {} jwRef.current = null; }

    // Electron: um mount novo por player. React reconcilia apenas jwHostRef;
    // toda a árvore criada pelo JW fica sob este nó imperativo dedicado.
    let container: HTMLElement | null = null;
    let mountDoEfeito: HTMLDivElement | null = null;
    if (ambiente === "electron") {
      const host = jwHostRef.current;
      if (!host) return;
      mountDoEfeito = document.createElement("div");
      mountDoEfeito.id = "jw-player-container";
      mountDoEfeito.className = "absolute inset-0 w-full h-full";
      host.appendChild(mountDoEfeito);
      jwMountRef.current = mountDoEfeito;
      container = mountDoEfeito;
    } else container = document.getElementById("jw-player-container");
    if (!container) return;
    if (ambiente !== "electron") container.innerHTML = "";

    // streamUrl já é /api/player/proxy?t=<token> (stream token opaco) ou URL do Electron
    const fileType = streamTipo === "mp4" ? "mp4" : "hls";

    // Fonte única pelo proxy autenticado — CDN URL nunca exposta ao browser
    const sources: any[] = [{ file: streamUrl, type: fileType }];
    const tracks = subtitleTracks.map((track, index) => ({
      file: track.file,
      label: track.label || "Português",
      kind: "captions",
      default: track.default ?? index === 0,
    }));

    let cancelado = false;
    let playerDoEfeito: any = null;
    loadJW(() => {
      // Componente pode ter desmontado enquanto o script JW carregava
      if (unmountedRef.current || (ambiente === "electron" && cancelado)) return;
      const jw = (window as any).jwplayer;
      if (!jw) return;
      jw.key = JW_KEY;

      logFonte("fonte_iniciada", {
        servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
        n: fonteIdx + 1,
        total: allFontes.length,
      });

      const player = jw(container!.id).setup({
        sources,
        tracks,
        image: thumbUrl || undefined,
        controls: false,
        sharing: false,
        autostart: true,
        displaytitle: false,
        displaydescription: false,
        renderCaptionsNatively: false,
        captions: jwCaptionStyles(captionPreferencesRef.current),
        hls: { bufferingGoal: 80 },
        width: "100%",
        height: "100%",
        stretching: "uniform",
      });
      playerDoEfeito = player;

      jwRef.current = player;
      // Congelada aqui: o handler de erro compara contra sourceEpochRef atual.
      const epochNoSetup = sourceEpochRef.current;

      // Retomada: posição real preservada pelo switchFonte (failover ou troca
      // manual), caindo para o progresso salvo apenas na primeira carga.
      const retomarEm = retomarPreparacaoRef.current ? retomarEmRef.current : Math.max(retomarEmRef.current, initialProgressoSeg);
      if (retomarEm > 5 || retomarPreparacaoRef.current) {
        player.once("firstFrame", () => {
          if (unmountedRef.current) return;
          controlarMidia(() => player.seek(retomarEm));
          if (retomarPreparacaoRef.current && pausarPreparacaoRef.current) controlarMidia(() => player.pause());
        });
      }

      // Retry automático: 8s sem play → 1 re-extração silenciosa; se ainda travar → mostra botão
      // autoRetryDoneRef é resetado apenas no switchFonte (troca de fonte), não em re-extração
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      setShowRetry(false);
      retryTimerRef.current = setTimeout(() => {
        if (unmountedRef.current) return;
        const state = jwRef.current?.getState?.();
        if (!state || state === "playing" || state === "paused") return;
        if (!autoRetryDoneRef.current) {
          autoRetryDoneRef.current = true;
          extractRef.current(fonte?.id ?? "");
        } else {
          setShowRetry(true);
        }
      }, 8000);

      // firstFrame é apenas o evento do JW. No Electron, só o callback do
      // compositor confirma vídeo visível e encerra o estado de carga inicial.
      player.on("firstFrame", () => {
        if (unmountedRef.current) return;
        if (ambiente !== "electron") {
          initialLoadRef.current = false;
          retriesRef.current = 0;
          if (firstFrameTimerRef.current) {
            clearTimeout(firstFrameTimerRef.current);
            firstFrameTimerRef.current = null;
          }
          logFonte("fonte_reproduzindo", {
            servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
            n: fonteIdx + 1,
            total: allFontes.length,
            apos: serverSwitchCountRef.current,
          });
          logEtapa(rotuloDiag, "JW_FIRST_FRAME", {
            ms: lastLoadAtRef.current > 0 ? Date.now() - lastLoadAtRef.current : undefined,
          });
          return;
        }
        // O evento JW firstFrame não garante um frame de vídeo apresentado ao
        // compositor. Separe esse marco do diagnóstico de vídeo visível.
        logEtapa(rotuloDiag, "JW_FIRST_FRAME", {
          ms: lastLoadAtRef.current > 0 ? Date.now() - lastLoadAtRef.current : undefined,
        });
        const host = jwHostRef.current;
        // O JW substitui o div inicial; o compositor precisa do container vivo.
        const mount = ambiente === "electron" ? player.getContainer?.() ?? mountDoEfeito : container;
        // getContainer vem sem tipo do JW; o cast fica aqui para a expressão do mount seguir JS puro (playerDiag.test).
        const video = (mount?.querySelector("video") ?? null) as HTMLVideoElement | null;
        const quadrosDecodificados = () => {
          try { return Number(video?.getVideoPlaybackQuality?.().totalVideoFrames ?? 0); }
          catch { return 0; }
        };
        console.info(`[diag/frame] jw_first_frame mount_connected=${mount?.isConnected ? 1 : 0} host_contains_mount=${host && mount ? Number(host.contains(mount)) : 0} video_element=${video ? 1 : 0} dimensions=${video?.videoWidth ?? 0}x${video?.videoHeight ?? 0} ready_state=${video?.readyState ?? 0} decoded_frames=${quadrosDecodificados()}`);
        const confirmarFrameVisivel = () => {
          if (unmountedRef.current || jwRef.current !== player) return;
          if (!video?.isConnected || (ambiente === "electron" && (!mount?.isConnected || !host?.contains(mount))) || video.videoWidth <= 0 || video.videoHeight <= 0) {
            console.info(`[diag/frame] compositor_frame=invalid video_connected=${video?.isConnected ? 1 : 0} dimensions=${video?.videoWidth ?? 0}x${video?.videoHeight ?? 0} decoded_frames=${quadrosDecodificados()}`);
            return;
          }
          console.info(`[diag/frame] compositor_frame=presented dimensions=${video.videoWidth}x${video.videoHeight} decoded_frames=${quadrosDecodificados()}`);
          if (ambiente === "electron") {
            logFonte("fonte_reproduzindo", {
              servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
              n: fonteIdx + 1,
              total: allFontes.length,
              apos: serverSwitchCountRef.current,
            });
            initialLoadRef.current = false;
            reExtractCountRef.current = 0;
            retriesRef.current = 0;
            if (firstFrameTimerRef.current) {
              clearTimeout(firstFrameTimerRef.current);
              firstFrameTimerRef.current = null;
            }
          }
        };
        if (video?.requestVideoFrameCallback) {
          let callbackId = 0;
          const timer = window.setTimeout(() => {
            if (unmountedRef.current) return;
            console.info("[diag/frame] compositor_frame=not_observed within_ms=2000");
            try { video.cancelVideoFrameCallback?.(callbackId); } catch { /* player desmontado */ }
          }, 2000);
          callbackId = video.requestVideoFrameCallback(() => {
            window.clearTimeout(timer);
            confirmarFrameVisivel();
          });
        } else {
          console.info("[diag/frame] compositor_frame=unsupported");
        }
      });

      player.on("play", () => {
        if (unmountedRef.current) return;
        if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
        setShowRetry(false);
        setStatus("playing");
        setPlaying(true);
        if (ambiente !== "electron") initialLoadRef.current = false; // web mantém fallback histórico; Electron espera frame apresentado
        if (ambiente !== "electron") reExtractCountRef.current = 0;
        resetControlsTimerRef.current();
      });
      player.on("pause", () => {
        if (unmountedRef.current) return;
        const pausedPosition = player.getPosition();
        if (Number.isFinite(pausedPosition)) progressoRef.current = Math.max(0, Math.floor(pausedPosition));
        setPlaying(false);
        setControlsVisible(true);
        if (controlsTimerRef.current) { clearTimeout(controlsTimerRef.current); controlsTimerRef.current = null; }
        saveProgressRef.current();
      });
      player.on("complete", () => {
        if (unmountedRef.current) return;
        const finalPosition = player.getPosition();
        const finalDuration = player.getDuration();
        // Alguns players já zeram a posição ao emitir complete. Não transformar
        // essa limpeza interna em um seek ao início do conteúdo concluído.
        if (Number.isFinite(finalPosition) && finalPosition > 0) progressoRef.current = Math.floor(finalPosition);
        if (Number.isFinite(finalDuration) && finalDuration > 0) durationRef.current = Math.round(finalDuration);
        void saveProgressRef.current().catch(() => {});
      });

      player.on("time", ({ position, duration }: any) => {
        if (unmountedRef.current) return;
        progressoRef.current = Math.floor(position);
        if (position > 0) progressState.started.current = true;
        if (isFinite(duration) && duration > 0) durationRef.current = Math.round(duration);
        setPosition(position);
        if (isFinite(duration) && duration > 0) setDuration(duration);

        const url = nextUrlRef.current;
        if (!url || autoSkipDoneRef.current || !isFinite(duration) || duration <= 0) return;

        const remaining = duration - position;
        const credits = 30; // pula 30s antes do fim
        const triggerAt = credits + 20; // começa a mostrar 20s antes de navegar
        if (remaining <= triggerAt && duration > triggerAt + 30) {
          const secs = Math.max(0, Math.ceil(remaining - credits));
          setNextEpCountdown(secs);
          nextEpCountdownActiveRef.current = true;
          if (secs <= 0) {
            autoSkipDoneRef.current = true;
            setNextEpCountdown(null);
            nextEpCountdownActiveRef.current = false;
            navegarEpisodioRef.current(url);
          }
        } else if (nextEpCountdownActiveRef.current) {
          setNextEpCountdown(null);
          nextEpCountdownActiveRef.current = false;
        }
      });

      // ── Wrapper seguro para setCurrentAudioTrack ───────────────────────────
      // setCurrentAudioTrack() dispara "audioTracks" de forma síncrona dentro
      // da própria chamada — sem isChangingAudioTrackRef, o handler seria
      // re-entrado antes de retornar, causando recursão infinita (RangeError:
      // Maximum call stack size exceeded). O finally garante que a flag é
      // sempre liberada mesmo que setCurrentAudioTrack lance.
      function safeSetAudioTrack(desired: number) {
        if (isChangingAudioTrackRef.current) return; // re-entrada: o JW disparou o evento dentro de setCurrentAudioTrack — ignora
        if (player.getCurrentAudioTrack() === desired) return; // já está na faixa certa — não dispara o evento desnecessariamente
        isChangingAudioTrackRef.current = true;
        try {
          player.setCurrentAudioTrack(desired);
        } finally {
          isChangingAudioTrackRef.current = false;
        }
      }

      // ── Auto-seleciona áudio em português, exceto se o usuário já escolheu manualmente ──
      player.on("audioTracks", (event: { tracks?: AudioTrack[]; currentTrack?: number }) => {
        if (unmountedRef.current) return;
        const tracks: AudioTrack[] = event?.tracks ?? player.getAudioTracks() ?? [];
        const active = typeof event?.currentTrack === "number"
          ? event.currentTrack
          : player.getCurrentAudioTrack();
        setAudioTracks(tracks);
        setCurrentAudioTrack(Math.max(0, active));
        if (tracks.length <= 1) return;

        if (userAudioTrackRef.current !== null) {
          // Escolha manual já registrada — restaura sem sobrescrever.
          // Índice pode ser inválido se o novo stream tiver menos faixas (ex.: renovação
          // com playlist diferente); nesse caso mantém o que o player escolheu.
          if (userAudioTrackRef.current < tracks.length) {
            safeSetAudioTrack(userAudioTrackRef.current);
          }
          return;
        }

        // Sem escolha manual: auto-seleciona PT como padrão inicial do episódio.
        const ptIdx = tracks.findIndex((t: any) => {
          const n = (t.name || t.label || t.language || "").toLowerCase();
          return n.includes("pt") || n.includes("por") || n.includes("portugu");
        });
        if (ptIdx > 0) safeSetAudioTrack(ptIdx);
      });

      player.on("audioTrackChanged", (event: { tracks?: AudioTrack[]; currentTrack?: number }) => {
        if (unmountedRef.current) return;
        if (event?.tracks) setAudioTracks(event.tracks);
        const active = typeof event?.currentTrack === "number"
          ? event.currentTrack
          : player.getCurrentAudioTrack();
        setCurrentAudioTrack(Math.max(0, active));
      });

      // O manifesto HLS do Player 1 fornece Auto + 360p + 720p. Como os
      // controles nativos do JW estão ocultos, espelha a API no menu customizado.
      player.on("levels", (event: { levels?: QualityLevel[] }) => {
        if (unmountedRef.current) return;
        const levels: QualityLevel[] = event?.levels ?? player.getQualityLevels() ?? [];
        setQualityLevels(levels);
        const desired = userQualityRef.current;
        if (desired !== null && desired >= 0 && desired < levels.length) {
          player.setCurrentQuality(desired);
          setCurrentQuality(desired);
        } else {
          setCurrentQuality(Math.max(0, player.getCurrentQuality?.() ?? 0));
        }
      });

      player.on("levelsChanged", (event: { currentQuality?: number }) => {
        if (unmountedRef.current) return;
        const active = typeof event?.currentQuality === "number"
          ? event.currentQuality
          : player.getCurrentQuality?.();
        setCurrentQuality(Math.max(0, active ?? 0));
      });

      player.on("visualQuality", (event: { mode?: string; level?: QualityLevel }) => {
        if (unmountedRef.current) return;
        const rawLabel = event?.level?.label?.trim();
        const resolved = rawLabel && rawLabel.toLowerCase() !== "auto"
          ? rawLabel
          : event?.level?.height
            ? `${event.level.height}p`
            : "";
        setVisualQualityLabel(event?.mode === "auto" ? resolved : "");
      });

      // A lista sempre inclui o item 0 (legendas desligadas). Na primeira
      // carga, replica o EmbedMovies e ativa automaticamente a faixa portuguesa.
      player.on("captionsList", (event: { tracks?: CaptionTrack[]; track?: number }) => {
        if (unmountedRef.current) return;
        const captions: CaptionTrack[] = event?.tracks ?? player.getCaptionsList?.() ?? [];
        player.setCaptions?.(jwCaptionStyles(captionPreferencesRef.current));
        setCaptionTracks(captions);
        setCurrentCaption(Math.max(0, event?.track ?? player.getCurrentCaptions?.() ?? 0));
        if (captions.length <= 1) return;

        const desired = userCaptionRef.current;
        if (desired !== null && desired >= 0 && desired < captions.length) {
          player.setCurrentCaptions(desired);
          return;
        }

        const ptIdx = captions.findIndex((track) => {
          const name = `${track.label ?? ""} ${track.language ?? ""}`.toLowerCase();
          return name.includes("pt") || name.includes("por") || name.includes("portugu");
        });
        if (ptIdx > 0) player.setCurrentCaptions(ptIdx);
      });

      player.on("captionsChanged", (event: { tracks?: CaptionTrack[]; track?: number }) => {
        if (unmountedRef.current) return;
        if (event?.tracks) setCaptionTracks(event.tracks);
        setCurrentCaption(Math.max(0, event?.track ?? player.getCurrentCaptions?.() ?? 0));
      });

      player.on("volume", ({ volume: vol }: any) => {
        if (!unmountedRef.current) setVolume(vol / 100);
      });
      player.on("mute", ({ mute: m }: any) => {
        if (!unmountedRef.current) setMuted(m);
      });

      // Renova o token CDN (rola3/4 no Electron) de forma transparente: extrai uma nova
      // URL via IPC nativo e troca a fonte do player sem destruí-lo, preservando posição,
      // faixa de áudio e legenda. Protegida por debounce + lock + timeout de segurança.
      const REEXTRACT_BASE_DELAY_MS = 500;
      const REEXTRACT_MAX_DELAY_MS = 8000; // backoff exponencial: 500ms → 1s → 2s → 4s → 8s (cap)
      const REEXTRACT_SAFETY_TIMEOUT_MS = 30000; // SuperFlix percorre múltiplas páginas/redirects no dispositivo
      const REEXTRACT_MAX_CONSECUTIVE_FAILURES = 5;
      const REEXTRACT_MIN_COOLDOWN_MS = 5000; // erro tão pouco tempo após uma renovação bem-sucedida provavelmente não é token expirado

      // Delay antes da próxima tentativa, crescendo com o nº de falhas consecutivas já
      // ocorridas nesta sequência (reExtractCountRef ainda não foi incrementado p/ esta tentativa).
      function getReExtractDelay() {
        const failedAttempts = reExtractCountRef.current;
        return Math.min(REEXTRACT_BASE_DELAY_MS * 2 ** failedAttempts, REEXTRACT_MAX_DELAY_MS);
      }

      function runReExtract(fonteId: string, fi: number, len: number) {
        reExtractingRef.current = true;
        reExtractCountRef.current += 1;
        const attempt = reExtractCountRef.current;
        const pos = progressoRef.current;
        const sinceRenewal = lastReExtractSuccessAtRef.current > 0
          ? Date.now() - lastReExtractSuccessAtRef.current
          : -1;
        const desktop = (window as any).obaflixDesktop;
        const fonteAtual = allFontesRef.current.find((item) => item.id === fonteId)
          ?? allFontesRef.current[fi];
        const superflixLocal = fonteAtual?.superflixLocal;

        // Geração monotônica + referência ao player atual. Se o efeito for limpo durante
        // a extração (troca de fonte ou episódio), a resposta chega com geração/player
        // desatualizados e é descartada — nunca aplicada sobre conteúdo errado.
        const myGeneration = ++reExtractGenerationRef.current;
        const playerAtStart = jwRef.current;

        recoveryLog("log", "token-renewal", myGeneration, attempt, fi, len, pos, sinceRenewal,
          "extração iniciada");

        let settled = false;

        // Encapsula a decisão de fallback após falha: loga em [recovery] e aciona
        // source-switch ou tela de erro conforme o número de fontes restantes.
        const fail = (detail: string) => {
          if (unmountedRef.current) return;
          if (reExtractGenerationRef.current !== myGeneration) return;
          const next = fi < len - 1 ? fi + 1 : -1;
          recoveryLog("warn", "token-renewal-failed", myGeneration, attempt, fi, len, pos, sinceRenewal,
            `${detail} → ${next >= 0 ? `source-switch fi=${fi}→${next}` : "error"}`);
          if (next >= 0) switchFonteRef.current(next);
          else { setError("Erro no stream"); setStatus("error"); }
        };

        const safetyTimeoutMs = superflixLocal ? 180_000 : REEXTRACT_SAFETY_TIMEOUT_MS;
        const safetyTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reExtractingRef.current = false;
          fail(`renovação excedeu ${safetyTimeoutMs}ms sem resposta`);
        }, safetyTimeoutMs);

        // Fonte local Superflix renova dentro da sessão opaca e retoma a mesma
        // opção. As demais continuam usando o reextract tradicional por embed.
        const renewal = superflixLocal && desktop?.resolveSuperflix
          ? desktop.resolveSuperflix(superflixLocal.sessionId, superflixLocal.optionKey)
          : resolverUrlNativaRef.current(fonteId)
              .then((embedUrl: string) => desktop.extractStream(embedUrl));
        renewal
          .then((data: any) => {
            if (settled) return;
            settled = true;
            clearTimeout(safetyTimer);
            if (unmountedRef.current) return;

            // Resposta obsoleta: geração mais nova assumiu ou o player foi trocado
            // (fonte/episódio mudou durante o voo do IPC). Descarta sem aplicar.
            if (reExtractGenerationRef.current !== myGeneration || jwRef.current !== playerAtStart) {
              recoveryLog("log", "token-renewal-discarded", myGeneration, attempt, fi, len, pos, sinceRenewal,
                "player ou geração mudou durante a extração; resposta descartada");
              return;
            }

            // extractStream resolve sempre (nunca rejeita) — stream ausente = falha real.
            if (!data?.stream) {
              fail(data?.error || "stream vazio");
              return;
            }

            if (superflixLocal) {
              applyEffectiveSuperflixOption(
                superflixLocal.sessionId,
                superflixLocal.optionKey,
                data,
              );
            }

            const newUrl = buildElectronProxyUrl(data.stream, data.referer);
            const renewedType = data.tipo === "mp4" ? "mp4" : "hls";
            const renewedTracks = (data.subtitles ?? []).map((track: SubtitleTrack, index: number) => ({
              file: buildElectronProxyUrl(track.file, track.referer || data.referer),
              label: track.label || "Português",
              kind: "captions",
              default: track.default ?? index === 0,
            }));
            const newManifestDomain = diagDomain(data.stream);

            // [DIAG] Contexto da renovação — remover após confirmar causa dos 500 em .woff
            const prevItem = jwRef.current.getPlaylistItem?.();
            const prevRawUrl: string = prevItem?.file || prevItem?.sources?.[0]?.file || "";
            // Só arquivo e etiqueta de host: a URL do proxy carrega a do CDN
            // inteira no parâmetro `url`, com token e assinatura junto.
            console.log(`[diag/renewal] anterior: arquivo=${diagArquivo(prevRawUrl)} host=${diagDomain(prevRawUrl)}`);
            console.log(`[diag/renewal] nova:     arquivo=${diagArquivo(newUrl)} host=${newManifestDomain}`);

            recoveryLog("log", "token-renewal-success", myGeneration, attempt, fi, len, pos, sinceRenewal,
              `tipo=${renewedType}; domínio=${newManifestDomain}; load+${pos > 5 ? `seek(${pos}s)` : "play"}`);

            // Suprime "error" por 2s: hls.js pode emitir eventos atrasados da instância
            // anterior logo após load() trocar a fonte.
            suppressErrorUntilRef.current = Date.now() + 2000;
            lastReExtractSuccessAtRef.current = Date.now();
            // O novo token tem validade própria; sem isso o agendamento preventivo
            // continuaria mirando o horário do token que acabou de ser substituído.
            streamExpiresAtRef.current = data.expiresAt ?? null;
            lastLoadAtRef.current = Date.now(); // [DIAG]
            jwRef.current.load([{ file: newUrl, type: renewedType, tracks: renewedTracks }]);
            setSubtitleTracks(renewedTracks);
            if (pos > 5) {
              jwRef.current.once("firstFrame", () => {
                if (unmountedRef.current) return;
                if (!jwRef.current) return;
                // Alguns provedores retornam duração levemente diferente após renovar o token;
                // seek além da duração real gera comportamento inesperado no hls.js.
                const dur = jwRef.current.getDuration?.();
                const validDuration = typeof dur === "number" && isFinite(dur) && dur > 0;
                if (!validDuration || pos < dur) {
                  jwRef.current.seek(pos);
                } else {
                  recoveryLog("warn", "token-renewal-success", myGeneration, attempt, fi, len, pos, sinceRenewal,
                    `seek ignorado: pos=${pos}s >= dur=${dur}s`);
                }
              });
            }
            controlarMidia(() => jwRef.current?.play(), ambiente === "electron");
          })
          .catch((err: any) => {
            if (settled) return;
            settled = true;
            clearTimeout(safetyTimer);
            fail(`erro inesperado: ${err?.message ?? String(err)}`);
          })
          .finally(() => {
            reExtractingRef.current = false;
          });
      }

      // Renovação preventiva: o SuperFlix declara `exp` no token da cadeia. Renovar
      // pouco antes evita que o usuário veja o erro de token expirado no meio do
      // episódio. Só age dentro de uma janela plausível — um `exp` muito curto ou
      // muito longo provavelmente não descreve a validade da mídia, e nesse caso o
      // comportamento antigo (renovar ao falhar) continua valendo.
      const EXPIRY_RENEW_MARGIN_MS = 60_000;
      const EXPIRY_MIN_AHEAD_MS = 120_000;
      // Um page_token real do SuperFlix mediu 6h00m23s de validade. Com o teto em
      // exatamente 6h o agendamento era descartado por 23 segundos e nunca rodava.
      const EXPIRY_MAX_AHEAD_MS = 12 * 60 * 60 * 1000;

      if (expiryTimerRef.current) { clearTimeout(expiryTimerRef.current); expiryTimerRef.current = null; }
      const expiresAt = streamExpiresAtRef.current;
      const fonteIdForExpiry = fonte?.id;
      const aheadMs = expiresAt ? expiresAt - Date.now() : 0;
      if (
        expiresAt && fonteIdForExpiry &&
        aheadMs >= EXPIRY_MIN_AHEAD_MS && aheadMs <= EXPIRY_MAX_AHEAD_MS &&
        (window as any).obaflixDesktop
      ) {
        expiryTimerRef.current = setTimeout(() => {
          expiryTimerRef.current = null;
          if (unmountedRef.current || reExtractingRef.current) return;
          // Pausado ou já em erro: a renovação reativa cuida quando voltar a tocar.
          if (jwRef.current?.getState?.() !== "playing") return;
          recoveryLog("log", "token-expiry", null, reExtractCountRef.current + 1,
            fonteIdx, allFontes.length, progressoRef.current, -1,
            `token expira em ${Math.round(EXPIRY_RENEW_MARGIN_MS / 1000)}s; renovando antes`);
          runReExtract(fonteIdForExpiry, fonteIdx, allFontes.length);
        }, aheadMs - EXPIRY_RENEW_MARGIN_MS);
      }

      // [DIAG] Captura warnings do JW Player (333500/334001/330000) com URL do recurso que falhou
      // Ajuda a confirmar se .woff 500 são de fontes do manifesto HLS ou do skin do JW Player
      // Remover após confirmar causa raiz dos erros de renovação
      /**
       * Caminho unico de tratamento de falha: classifica, decide e age.
       * Devolve true apenas quando a acao e "reextrair" - ai o chamador segue
       * para a logica de renovacao ja existente. Todo o resto e resolvido aqui.
       */
      const avaliarFalha = (sinal: {
        http?: number;
        jwCode?: number | string;
        mensagem?: string;
        url?: string;
        epochErro: number;
        fi: number;
        len: number;
        fonteId: string;
      }): boolean => {
        const { veredito, motivo } = classificarFalha({
          http: sinal.http,
          jwCode: sinal.jwCode,
          mensagem: sinal.mensagem,
          url: sinal.url,
          epochErro: sinal.epochErro,
          epochAtual: sourceEpochRef.current,
        });

        const agoraMs = Date.now();
        extracoesRef.current = extracoesRef.current
          .filter((t) => agoraMs - t < LIMITES.JANELA_EXTRACAO_MS);

        const inElectronAgora = typeof window !== "undefined" && !!(window as any).obaflixDesktop;
        // Quem sabe se a fonte tem extrator nativo é o servidor; a resposta
        // vem como capacidade da fonte, não deduzida do host no cliente.
        const podeReextrair = (inElectronAgora && (allFontesRef.current[sinal.fi]?.nativo ?? false))
          || (streamTipo === "mp4" && !inElectronAgora);

        const { acao, detalhe } = decidirAcao(veredito, {
          retries: retriesRef.current,
          extracoesNaJanela: extracoesRef.current.length,
          failoversAposFirstFrame: failoverAposRef.current,
          failoversAntesFirstFrame: failoverAntesRef.current,
          houveFirstFrame: !initialLoadRef.current,
          temProximaFonte: sinal.fi < sinal.len - 1,
          escolhaManual: escolhaManualRef.current,
          podeReextrair,
        });

        const proxima = sinal.fi < sinal.len - 1 ? allFontes[sinal.fi + 1] : null;
        logFailover({
          servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
          provider: fonte?.provider ?? "-",
          sourceId: sourceIdRef.current,
          tentativa: retriesRef.current + 1,
          motivo: `${veredito}:${motivo}`,
          retries: retriesRef.current,
          acao,
          escolhido: acao === "failover" ? (proxima?.servidor ?? proxima?.rotulo ?? null) : null,
        });

        if (acao !== "ignorar") {
          logFonte("fonte_falhou", {
            servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
            motivo: `${veredito}:${motivo}`,
            http: sinal.http,
          });
        }

        if (acao === "ignorar") return false;

        if (acao === "retry") {
          // Recarrega a MESMA midia. Reextrair nao conserta 5xx de CDN e ainda
          // gastaria um slot de stream na Vercel.
          //
          // Excecao: no fluxo web de HLS a URL e /api/player/proxy?t=<token>, e
          // esse token e single-use (markUsed no Redis). Recarregar devolveria
          // "token ja consumido" e gastaria um ciclo a toa, entao o retry no
          // lugar nao existe nesse caso — o hls.js ja retenta segmento sozinho,
          // e o que sobra e escalar.
          const urlAtual = directStreamRef.current ?? "";
          if (/[?&]t=/.test(urlAtual) && urlAtual.startsWith("/api/player/proxy")) {
            retriesRef.current = LIMITES.RETRIES_POR_FONTE;
            const escalado = decidirAcao(veredito, {
              retries: LIMITES.RETRIES_POR_FONTE,
              extracoesNaJanela: extracoesRef.current.length,
              failoversAposFirstFrame: failoverAposRef.current,
              failoversAntesFirstFrame: failoverAntesRef.current,
              houveFirstFrame: !initialLoadRef.current,
              temProximaFonte: sinal.fi < sinal.len - 1,
              escolhaManual: escolhaManualRef.current,
              podeReextrair,
            });
            console.warn(`[diag/failover] token single-use, sem retry no lugar - ${escalado.detalhe}`);
            if (escalado.acao === "failover") {
              if (!initialLoadRef.current) failoverAposRef.current += 1;
              else failoverAntesRef.current += 1;
              switchFonteRef.current(sinal.fi + 1);
              return false;
            }
            if (escalado.acao === "erro") {
              setError(friendlyPlayerError(new Error(`${motivo} - ${escalado.detalhe}`), fonte?.rotulo ?? "Servidor", ambiente === "electron"));
              setStatus("error");
              return false;
            }
            if (escalado.acao === "reextrair") {
              extracoesRef.current.push(agoraMs);
              return true;
            }
            return false;
          }

          const espera = backoffMs(retriesRef.current);
          retriesRef.current += 1;
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (unmountedRef.current) return;
            if (sourceEpochRef.current !== sinal.epochErro) return;
            const alvo = directStreamRef.current;
            const playerAtual = jwRef.current;
            if (!alvo || !playerAtual) return;
            const retomar = Math.max(progressoRef.current, retomarEmRef.current);
            try {
              // Nova tentativa de carga: invalida o vigia e os callbacks da
              // anterior, que a época sozinha não distingue.
              tentativaIdRef.current += 1;
              playerAtual.load([{ file: alvo, type: streamTipo === "mp4" ? "mp4" : "hls" }]);
              suppressErrorUntilRef.current = Date.now() + 2000;
              if (retomar > 5) playerAtual.once("firstFrame", () => { playerAtual.seek(retomar); });
              controlarMidia(() => playerAtual.play(), ambiente === "electron");
            } catch { /* o proximo erro reentra aqui */ }
          }, espera);
          console.warn(`[diag/failover] retry em ${espera}ms - ${detalhe}`);
          return false;
        }

        if (acao === "failover") {
          if (!initialLoadRef.current) failoverAposRef.current += 1;
          else failoverAntesRef.current += 1;
          // switchFonte preserva progressoRef.current.
          switchFonteRef.current(sinal.fi + 1);
          return false;
        }

        if (acao === "erro") {
          setError(friendlyPlayerError(new Error(`${motivo} - ${detalhe}`), fonte?.rotulo ?? "Servidor", ambiente === "electron"));
          setStatus("error");
          return false;
        }

        extracoesRef.current.push(agoraMs);
        return true;
      };

      // Vigia do primeiro frame: sem frame nesse tempo, a fonte nao esta
      // entregando. Falhar aqui e barato - nenhum segmento foi baixado ainda.
      //
      // Lento nao e travado: o SuperFlix percorre desafio, redirects e um CDN
      // vagaroso antes do primeiro frame. Se o player ja tem buffer, ele esta
      // baixando, e o prazo e estendido uma vez em vez de derrubar a fonte.
      if (firstFrameTimerRef.current) clearTimeout(firstFrameTimerRef.current);
      let prorrogado = false;
      const tentativaNoSetup = tentativaIdRef.current;
      const vigiarPrimeiroFrame = () => {
        firstFrameTimerRef.current = null;
        if (unmountedRef.current || !initialLoadRef.current) return;
        if (sourceEpochRef.current !== epochNoSetup) return;
        // A época não vê retry dentro da mesma fonte: sem esta comparação, o
        // vigia armado na tentativa anterior derrubaria a carga em andamento.
        if (tentativaIdRef.current !== tentativaNoSetup) return;

        let buffer = 0;
        try { buffer = Number(jwRef.current?.getBuffer?.() ?? 0); } catch { buffer = 0; }
        // Buffer é prova de que a fonte está entregando bytes: aí o prazo curto
        // seria injusto, e ela ganha uma prorrogação (uma só).
        if (buffer > 0 && !prorrogado) {
          prorrogado = true;
          firstFrameTimerRef.current = setTimeout(vigiarPrimeiroFrame, LIMITES.T_FIRST_FRAME_MS);
          return;
        }

        avaliarFalha({
          mensagem: `sem primeiro frame em ${prorrogado ? LIMITES.T_FIRST_FRAME_MS * 2 : LIMITES.T_FIRST_FRAME_MS}ms`,
          epochErro: epochNoSetup,
          fi: fonteIdx,
          len: allFontes.length,
          fonteId: fonte?.id ?? "",
        });
      };
      firstFrameTimerRef.current = setTimeout(vigiarPrimeiroFrame, LIMITES.T_FIRST_FRAME_MS);

      // Vigia de stall: posicao parada com o player em buffering. Pausa e seek
      // nao contam - so travamento real.
      if (stallTimerRef.current) clearInterval(stallTimerRef.current);
      let posAnterior = -1;
      let paradoDesde = 0;
      stallTimerRef.current = setInterval(() => {
        if (unmountedRef.current || initialLoadRef.current) return;
        if (sourceEpochRef.current !== epochNoSetup) return;
        const p = jwRef.current;
        if (!p) return;
        let estadoJw = "";
        try { estadoJw = p.getState(); } catch { return; }
        if (estadoJw !== "buffering") { posAnterior = -1; paradoDesde = 0; return; }
        const atual = Math.floor(progressoRef.current);
        if (atual !== posAnterior) { posAnterior = atual; paradoDesde = Date.now(); return; }
        if (!paradoDesde) { paradoDesde = Date.now(); return; }
        if (Date.now() - paradoDesde < LIMITES.T_STALL_MS) return;
        paradoDesde = Date.now();
        const agora = Date.now();
        const segundoStall = stallUltimoRef.current > 0
          && agora - stallUltimoRef.current < LIMITES.STALL_JANELA_MS;
        stallUltimoRef.current = agora;
        // Um stall isolado e rede; dois na mesma janela e a fonte. O segundo
        // esgota o orcamento de uma vez para escalar ate o failover.
        if (segundoStall) retriesRef.current = LIMITES.RETRIES_POR_FONTE;
        avaliarFalha({
          mensagem: segundoStall ? "segundo stall na janela" : "stall",
          epochErro: epochNoSetup,
          fi: fonteIdx,
          len: allFontes.length,
          fonteId: fonte?.id ?? "",
        });
      }, 2000);

      // Erro no proprio elemento <video>, que o JW nem sempre traduz em "error".
      //
      // E o unico sinal quando o navegador recusa a midia sem emitir requisicao
      // — http em pagina https, CSP — porque ai nao existe erro de rede para o
      // JW reportar e so o vigia de 25s notava. Medido em producao: o <video>
      // dispara MediaError code 4 na hora.
      //
      // Fase de captura: erro de midia nao borbulha, mas e capturavel no
      // ancestral. Assim nao dependemos de quando o JW cria o elemento.
      const containerJw = ambiente === "electron" ? mountDoEfeito : document.getElementById("jw-player-container");
      const aoErroDeMidia = (ev: Event) => {
        const alvo = ev.target;
        if (unmountedRef.current || !(alvo instanceof HTMLMediaElement)) return;
        const code = alvo.error?.code;
        // ABORTED e a propria troca de fonte em curso, nao falha da fonte.
        if (code === 1) return;
        const rotulo = code === 4 ? "midia-recusada" : code === 3 ? "midia-decode" : "rede";
        console.warn(`[diag/error] <video> MediaError code=${code} (${rotulo}) — msg: ${alvo.error?.message ?? ""}`);
        avaliarFalha({
          mensagem: `${rotulo}: MediaError ${code} ${alvo.error?.message ?? ""}`,
          epochErro: epochNoSetup,
          fi: fonteIdx, len: allFontes.length, fonteId: fonte?.id ?? "",
        });
      };
      containerJw?.addEventListener("error", aoErroDeMidia, true);
      soltarErroMidiaRef.current = () => containerJw?.removeEventListener("error", aoErroDeMidia, true);

      player.on("warning", (e: any) => {
        if (unmountedRef.current) return;
        const msSinceLoad = lastLoadAtRef.current > 0 ? Date.now() - lastLoadAtRef.current : -1;
        const srcUrl: string = e?.sourceError?.url || e?.url || "";
        const domain = diagDomain(srcUrl);
        console.warn(`[diag/warning] JW ${e?.code} (+${msSinceLoad}ms pós-load) — domínio: ${domain} — msg: ${e?.message || ""}`);
      });

      // Falha ao montar o próprio player: não há mídia nem rede no caminho, e
      // repetir o mesmo setup dá o mesmo resultado.
      player.on("setupError", (e: any) => {
        if (unmountedRef.current) return;
        console.warn(`[diag/error] JW setupError ${e?.code ?? "?"} — msg: ${e?.message || ""}`);
        avaliarFalha({
          mensagem: `midia-recusada: setupError ${e?.message ?? ""}`,
          jwCode: e?.code,
          epochErro: epochNoSetup,
          fi: fonteIdx, len: allFontes.length, fonteId: fonte?.id ?? "",
        });
      });

      // play() rejeitado. Quase sempre é política de autoplay, que NAO é falha
      // de fonte — trocar de servidor ali puniria o usuário por não ter clicado.
      // Só escala quando a recusa não é por falta de gesto.
      player.on("playAttemptFailed", (e: any) => {
        if (unmountedRef.current) return;
        const msg = String(e?.message ?? "");
        const ehAutoplay = /gesture|autoplay|not allowed|interact|user activation/i.test(msg);
        console.warn(`[diag/error] JW playAttemptFailed autoplay=${ehAutoplay} — msg: ${msg}`);
        if (ehAutoplay) { setAutoPlayBlocked(true); return; }
        avaliarFalha({
          mensagem: `playAttemptFailed ${msg}`,
          jwCode: e?.code,
          epochErro: epochNoSetup,
          fi: fonteIdx, len: allFontes.length, fonteId: fonte?.id ?? "",
        });
      });

      player.on("error", (e: any) => {
        if (unmountedRef.current) return;
        // Epoch em que ESTE player foi montado. Um erro que chega depois de uma
        // troca pertence à fonte antiga e não pode derrubar a nova.
        const epochDoPlayer = epochNoSetup;

        // [DIAG] Timing e detalhe do erro — remover após confirmar causa raiz
        const msSinceLoad = lastLoadAtRef.current > 0 ? Date.now() - lastLoadAtRef.current : -1;
        const srcUrl: string = e?.sourceError?.url || e?.url || "";
        const httpStatus: number | undefined = e?.sourceError?.response?.status;
        const domain = diagDomain(srcUrl);
        const statusTag = httpStatus ? ` HTTP ${httpStatus}` : "";
        console.warn(`[diag/error] JW ${e?.code || "?"}${statusTag} (+${msSinceLoad}ms pós-load) — domínio: ${domain} — msg: ${e?.message || ""}`);
        logEtapa(
          rotuloDiag,
          classificarEtapa({ url: srcUrl, http: httpStatus, jwCode: e?.code, mensagem: e?.message }),
          // classificarEtapa precisa do caminho para saber a fase; o log leva
          // só o nome do arquivo, nunca o host nem a query.
          { url: diagArquivo(srcUrl), http: httpStatus, jwCode: e?.code, ms: msSinceLoad },
        );

        if (Date.now() < suppressErrorUntilRef.current) {
          console.log("[recovery] reason=suppressed — eco tardio da mídia anterior pós-load(); ignorando");
          return;
        }

        const fi = fonteIdx;
        const len = allFontes.length;
        const fonteId = fonte?.id ?? "";

        // Classificação e decisão centralizadas: o mesmo caminho usado pelos
        // vigias de primeiro frame e de stall.
        if (!avaliarFalha({
          http: httpStatus,
          jwCode: e?.code,
          mensagem: e?.message,
          url: srcUrl,
          epochErro: epochDoPlayer,
          fi, len, fonteId,
        })) return;
        const pos = progressoRef.current;
        const sinceRenewal = lastReExtractSuccessAtRef.current > 0
          ? Date.now() - lastReExtractSuccessAtRef.current
          : -1;

        // Tenta próxima fonte; se não houver, exibe erro. Usado em todos os caminhos
        // que não entram em token-renewal.
        const fallback = (reason: string, level: "log" | "warn", detail: string) => {
          recoveryLog(level, reason, null, null, fi, len, pos, sinceRenewal, detail);
          if (fi < len - 1) switchFonteRef.current(fi + 1);
          else { setError("Erro no stream"); setStatus("error"); }
        };

        const inElectron = typeof window !== "undefined" && !!(window as any).obaflixDesktop;

        // Web MP4: re-extrai link fresco do mesmo servidor antes de trocar de fonte.
        // Cobre expiração de cnvs_token (CDN Webcine assina URLs com TTL curto).
        // Só entra se o erro for de rede — 404/403, timeout JW (302xxx) ou sem status HTTP.
        // Erros de codec (JW >= 331000) ou arquivo corrompido vão direto para fallback.
        const isNetworkError =
          httpStatus === 404 || httpStatus === 403 ||
          (e?.code >= 302000 && e?.code < 310000) ||          // erros de carga JW
          (!httpStatus && (e?.code || 0) < 331000);            // erro sem status HTTP, não codec
        if (!inElectron && streamTipo === "mp4" && !initialLoadRef.current
            && pos > 0 && isNetworkError
            && reExtractCountRef.current < REEXTRACT_MAX_CONSECUTIVE_FAILURES) {
          if (reExtractingRef.current) return;

          // Cooldown: se a última tentativa neste servidor falhou, espera antes de tentar de novo
          if (Date.now() < mp4CooldownUntilRef.current) {
            const waitMs = mp4CooldownUntilRef.current - Date.now();
            recoveryLog("warn", "recover_cooldown", null, null, fi, len, pos, sinceRenewal,
              `cooldown ativo: ${Math.ceil(waitMs / 1000)}s restantes → fallback imediato`);
            fallback("source-switch", "warn",
              `cooldown → switches=${serverSwitchCountRef.current} fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
            return;
          }

          reExtractingRef.current = true;
          reExtractCountRef.current += 1;
          const attempt = reExtractCountRef.current;
          const myGeneration = ++reExtractGenerationRef.current;
          recoveryLog("log", "recover_start", myGeneration, attempt, fi, len, pos, sinceRenewal,
            `MP4 web re-extract (tentativa ${attempt}; http=${httpStatus ?? "n/a"}; jwCode=${e?.code ?? "n/a"})`);

          setRecovering(true);

          const abortCtrl = new AbortController();
          const safetyTimer = setTimeout(() => {
            abortCtrl.abort();
            reExtractingRef.current = false;
            setRecovering(false);
            if (unmountedRef.current || reExtractGenerationRef.current !== myGeneration) return;
            mp4CooldownUntilRef.current = Date.now() + 45000;
            recoveryLog("warn", "recover_failed", myGeneration, attempt, fi, len, pos, sinceRenewal,
              `timeout ${REEXTRACT_SAFETY_TIMEOUT_MS}ms; cooldown 45s; switches=${serverSwitchCountRef.current}`);
            fallback("source-switch", "warn",
              `timeout → fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
          }, REEXTRACT_SAFETY_TIMEOUT_MS);

          (async () => {
            try {
              const tokenRes = await fetch("/api/player/token", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ sessao: sessaoFontesRef.current, fonteId }),
                signal: abortCtrl.signal,
              });
              if (!tokenRes.ok) {
                // Sessão morta durante a renovação: cair no source-switch faria
                // o player percorrer a lista gerando um token por fonte, todos
                // condenados ao mesmo 410. Encerra aqui.
                const erroTk = await tokenRes.json().catch(() => ({}));
                if (erroTk?.codigo === "sessao_invalida") {
                  throw new Error("Sessão de reprodução expirada; recarregue a página");
                }
                throw new Error("Falha ao obter token");
              }
              const { playToken } = await tokenRes.json();

              const extractRes = await fetch(
                `/api/player/extract?sessao=${encodeURIComponent(sessaoFontesRef.current ?? "")}`
                + `&fonteId=${encodeURIComponent(fonteId)}&playToken=${encodeURIComponent(playToken)}`
                + parametroTentativaRef.current(fonteId),
                { signal: abortCtrl.signal },
              );
              const data = await extractRes.json();
              lembrarTentativaRef.current(fonteId, data);
              if (data?.codigo === "sessao_invalida") {
                throw new Error("Sessão de reprodução expirada; recarregue a página");
              }
              if (!extractRes.ok || (!data.streamToken && !data.stream)) throw new Error(data.error || "Stream vazio");

              clearTimeout(safetyTimer);
              reExtractingRef.current = false;
              setRecovering(false);
              if (unmountedRef.current || reExtractGenerationRef.current !== myGeneration) return;

              const newUrl = data.tipo === "mp4_direct"
                ? data.stream
                : (data.streamToken.startsWith("/")
                  ? data.streamToken
                  : `/api/player/proxy?t=${encodeURIComponent(data.streamToken)}`);

              // Atualiza cache de URL para que seeks futuros usem o link renovado
              directStreamRef.current = newUrl;

              recoveryLog("log", "recover_success", myGeneration, attempt, fi, len, pos, sinceRenewal,
                `novo link; seek(${pos}s); switches=${serverSwitchCountRef.current}`);
              suppressErrorUntilRef.current = Date.now() + 2000;
              lastReExtractSuccessAtRef.current = Date.now();
              lastLoadAtRef.current = Date.now();
              jwRef.current!.load([{ file: newUrl, type: "mp4" }]);
              if (pos > 5) {
                jwRef.current!.once("firstFrame", () => {
                  if (!jwRef.current) return;
                  const dur = jwRef.current.getDuration?.();
                  const validDuration = typeof dur === "number" && isFinite(dur) && dur > 0;
                  if (!validDuration || pos < dur) jwRef.current.seek(pos);
                });
              }
              controlarMidia(() => jwRef.current?.play(), ambiente === "electron");
            } catch (err: any) {
              clearTimeout(safetyTimer);
              reExtractingRef.current = false;
              setRecovering(false);
              if (err?.name === "AbortError" || unmountedRef.current) return;
              if (reExtractGenerationRef.current !== myGeneration) return;
              mp4CooldownUntilRef.current = Date.now() + 45000;
              recoveryLog("warn", "recover_failed", myGeneration, attempt, fi, len, pos, sinceRenewal,
                `${err?.message ?? String(err)}; cooldown 45s; switches=${serverSwitchCountRef.current}`);
              fallback("source-switch", "warn",
                `erro → fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
            }
          })();
          return;
        }

        // Renovação de token: apenas fontes com extração nativa em Electron/Android, com
        // tentativas restantes. Qualquer outro player vai direto para fallback.
        if (inElectron && (fonte?.nativo ?? false) && reExtractCountRef.current < REEXTRACT_MAX_CONSECUTIVE_FAILURES) {

          // Nenhum frame exibido ainda: fonte inválida para este episódio, não token expirado
          if (initialLoadRef.current) {
            fallback("initial-load-fallback", "log",
              `nenhum frame exibido → fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
            return;
          }

          // Erro logo após renovação: instabilidade de rede, não token expirado
          if (lastReExtractSuccessAtRef.current > 0 && sinceRenewal < REEXTRACT_MIN_COOLDOWN_MS) {
            fallback("cooldown-fallback", "warn",
              `${sinceRenewal}ms após renovação (<${REEXTRACT_MIN_COOLDOWN_MS}ms) → fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
            return;
          }

          // Token expirado mid-stream: debounce + re-extração
          if (reExtractDebounceRef.current) clearTimeout(reExtractDebounceRef.current);
          const delay = getReExtractDelay();
          recoveryLog("log", "token-renewal", null, reExtractCountRef.current + 1, fi, len, pos, sinceRenewal,
            `debounce ${delay}ms`);
          reExtractDebounceRef.current = setTimeout(() => {
            reExtractDebounceRef.current = null;
            if (unmountedRef.current || reExtractingRef.current) return;
            runReExtract(fonteId, fi, len);
          }, delay);
          return;
        }

        // Fallback direto: fonte sem extração nativa, não-Electron, ou max-retries atingido
        fallback("source-switch", "log",
          `${fonte?.nativo ? `max-retries=${reExtractCountRef.current}` : "non-native"} → fi=${fi}→${fi < len - 1 ? fi + 1 : "error"}`);
      });

    });

    return () => {
      cancelado = true;
      if (firstFrameTimerRef.current) { clearTimeout(firstFrameTimerRef.current); firstFrameTimerRef.current = null; }
      if (stallTimerRef.current) { clearInterval(stallTimerRef.current); stallTimerRef.current = null; }
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
      if (reExtractDebounceRef.current) { clearTimeout(reExtractDebounceRef.current); reExtractDebounceRef.current = null; }
      if (expiryTimerRef.current) { clearTimeout(expiryTimerRef.current); expiryTimerRef.current = null; }
      if (soltarErroMidiaRef.current) { soltarErroMidiaRef.current(); soltarErroMidiaRef.current = null; }
      if (ambiente === "electron") removerJWElectron(playerDoEfeito, mountDoEfeito);
      else if (jwRef.current) { try { jwRef.current.remove(); } catch {} jwRef.current = null; }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl, streamTipo, subtitleTracks]);

  // ── Native HLS (rola4 em Safari/iOS) ────────────────────────────────────────
  useEffect(() => {
    if (!streamUrl || !videoRef.current || streamTipo !== "native") return;
    const video = videoRef.current;

    const supportsNativeHls = video.canPlayType("application/vnd.apple.mpegurl") !== "";
    if (!supportsNativeHls) {
      const refUrl = streamRefererRef.current;
      // rola3: embed URL é página HTML funcional → iframe. rola4: embed retorna 404 → pula fonte.
      if (refUrl) { setStreamTipo("iframe"); setStreamUrl(refUrl); return; }
      if (fonteIdx < allFontes.length - 1) { switchFonte(fonteIdx + 1); return; }
      setError("Player não suportado neste browser"); setStatus("error");
      return;
    }

    video.src = streamUrl;
    const retomarEmNativo = Math.max(retomarEmRef.current, initialProgressoSeg);
    if (retomarEmNativo > 5) {
      video.addEventListener("loadedmetadata", () => { video.currentTime = retomarEmNativo; }, { once: true });
    }
    video.play().catch(() => setAutoPlayBlocked(true));

    // No caminho nativo não há JW para reportar nada: a prova de reprodução tem
    // de vir do próprio elemento. `playing` sozinho não basta — ele dispara
    // antes de o tempo andar. Só currentTime avançando prova playback.
    tentativaIdRef.current += 1;
    const tentativaNativa = tentativaIdRef.current;
    const partiuDe = video.currentTime;
    let confirmado = false;

    logFonte("fonte_iniciada", {
      servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
      n: fonteIdx + 1,
      total: allFontes.length,
    });

    const avancar = (motivo: string) => {
      if (confirmado || tentativaIdRef.current !== tentativaNativa) return;
      confirmado = true; // impede que erro e vigia disparem a troca duas vezes
      logFonte("fonte_falhou", { servidor: fonte?.servidor ?? fonte?.rotulo ?? "?", motivo });
      const refUrl = streamRefererRef.current;
      if (refUrl) { setStreamTipo("iframe"); setStreamUrl(refUrl); return; }
      if (fonteIdx < allFontes.length - 1) { switchFonte(fonteIdx + 1); return; }
      setError("Erro no stream"); setStatus("error");
    };

    const onNativeError = () => {
      const code = video.error?.code;
      if (code === 1) return; // ABORTED: troca em curso
      avancar(code === 4 ? "midia-recusada" : code === 3 ? "midia-decode" : "erro-midia");
    };

    // Prazo curto para playback real. Sem isso o caminho nativo ficava em
    // carregamento indefinido quando a fonte simplesmente não respondia.
    const vigia = setTimeout(() => avancar("sem-playback"), LIMITES.T_FIRST_FRAME_MS);

    const onTimeUpdate = () => {
      if (confirmado || video.currentTime <= partiuDe) return;
      confirmado = true;
      clearTimeout(vigia);
      logFonte("fonte_reproduzindo", {
        servidor: fonte?.servidor ?? fonte?.rotulo ?? "?",
        n: fonteIdx + 1,
        total: allFontes.length,
        apos: serverSwitchCountRef.current,
      });
    };

    video.addEventListener("error", onNativeError);
    video.addEventListener("timeupdate", onTimeUpdate);
    return () => {
      clearTimeout(vigia);
      video.removeEventListener("error", onNativeError);
      video.removeEventListener("timeupdate", onTimeUpdate);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl, streamTipo]);

  // ── Native video events ──────────────────────────────────────────────────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video || streamTipo !== "native") return;

    const onPlay = () => {
      setPlaying(true);
      setStatus("playing");
      setAutoPlayBlocked(false);
      resetControlsTimerRef.current();
    };
    const onPause = () => {
      if (Number.isFinite(video.currentTime)) progressoRef.current = Math.max(0, Math.floor(video.currentTime));
      setPlaying(false);
      setControlsVisible(true);
      if (controlsTimerRef.current) { clearTimeout(controlsTimerRef.current); controlsTimerRef.current = null; }
      saveProgress();
    };
    const onWaiting = () => setStatus("loading");
    const onEnded = () => {
      // Lê o tempo final, mesmo se o último timeupdate ainda não tiver chegado.
      progressoRef.current = Math.max(0, Math.floor(video.currentTime));
      if (isFinite(video.duration) && video.duration > 0) durationRef.current = Math.round(video.duration);
      void saveProgress();
    };
    const onCanPlay = () => setStatus("playing");
    const onVolumeChange = () => { setVolume(video.volume); setMuted(video.muted); };
    const onTimeUpdate = () => {
      const ct = video.currentTime;
      const dur = video.duration;
      progressoRef.current = Math.floor(ct);
      if (ct > 0) progressState.started.current = true;
      if (isFinite(dur)) durationRef.current = Math.round(dur);
      setPosition(ct);
      if (isFinite(dur) && dur > 0) setDuration(dur);

      const url = nextUrl;
      if (!url || autoSkipDoneRef.current || !isFinite(dur) || dur <= 0) return;
      const remaining = dur - ct;
      const credits = 30; // pula 30s antes do fim
      const triggerAt = credits + 20;
      if (remaining <= triggerAt && dur > triggerAt + 30) {
        const secs = Math.max(0, Math.ceil(remaining - credits));
        setNextEpCountdown(secs);
        nextEpCountdownActiveRef.current = true;
        if (secs <= 0) {
          autoSkipDoneRef.current = true;
          setNextEpCountdown(null);
          nextEpCountdownActiveRef.current = false;
          navegarEpisodioRef.current(url);
        }
      } else if (nextEpCountdownActiveRef.current) {
        setNextEpCountdown(null);
        nextEpCountdownActiveRef.current = false;
      }
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("ended", onEnded);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("canplay", onCanPlay);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("volumechange", onVolumeChange);

    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("volumechange", onVolumeChange);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamTipo, nextUrl, saveProgress]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || streamTipo !== "native") return;

    const available: CaptionTrack[] = [
      { id: "off", label: "Desativadas" },
      ...subtitleTracks.map((track, index) => ({
        id: `native-${index}`,
        label: track.label || "Português",
      })),
    ];
    setCaptionTracks(available);

    if (subtitleTracks.length === 0) {
      setCurrentCaption(0);
      return;
    }

    const requested = userCaptionRef.current;
    const active = requested !== null && requested >= 0 && requested < available.length
      ? requested
      : 1;
    Array.from(video.textTracks).forEach((track, index) => {
      track.mode = active === index + 1 ? "showing" : "disabled";
    });
    setCurrentCaption(active);
  }, [streamTipo, subtitleTracks]);

  const selectCaptionTrack = (index: number) => {
    userCaptionRef.current = index;
    if (jwRef.current?.setCurrentCaptions) {
      jwRef.current.setCurrentCaptions(index);
    }
    if (videoRef.current && streamTipo === "native") {
      Array.from(videoRef.current.textTracks).forEach((track, trackIndex) => {
        track.mode = index === trackIndex + 1 ? "showing" : "disabled";
      });
    }
    setCurrentCaption(index);
  };

  const btnCls = "flex-shrink-0 w-10 h-10 md:w-12 md:h-12 rounded-full flex items-center justify-center transition-all duration-200 bg-white/10 text-white hover:bg-white hover:text-black active:bg-white active:text-black";
  const pct = duration > 0 ? Math.min((position / duration) * 100, 100) : 0;
  const showCustomControls = streamTipo !== "iframe";
  const showOverlay = !playing || status !== "playing" || controlsVisible || showPlaybackSettings || showSources;
  const hasPlaybackSettings = qualityLevels.length > 1 || audioTracks.length > 1 || captionTracks.length > 1;

  const qualityName = (level: QualityLevel, index: number) => {
    if (index === 0) return visualQualityLabel ? `Automática (${visualQualityLabel})` : "Automática";
    return level.label || (level.height ? `${level.height}p` : `Qualidade ${index}`);
  };

  const languageName = (track: AudioTrack | CaptionTrack, fallback: string) => {
    const raw = ("name" in track ? track.name : undefined) || track.label || track.language || fallback;
    const normalized = raw.toLowerCase();
    if (normalized === "off" || normalized.includes("desativ")) return "Desativadas";
    if (normalized.includes("por") || normalized === "pt" || normalized.startsWith("pt-")) return "Português";
    if (normalized.includes("eng") || normalized === "en" || normalized.startsWith("en-")) return "Inglês";
    return raw;
  };

  const resolvedCaptionFontSize = captionFontSize(captionPreferences);
  const captionBackground = `rgba(16, 16, 20, ${captionPreferences.backgroundOpacity / 100})`;
  const captionColor = CAPTION_COLORS[captionPreferences.color].value;
  const captionShadow = captionTextShadow(captionPreferences.edgeStyle);
  const captionCss = `
    #jw-player-container .jw-text-track-container {
      bottom: clamp(4.75rem, 12vh, 8.5rem) !important;
    }
    #jw-player-container .jw-text-track-cue,
    #jw-player-container .jw-text-track-display span,
    #jw-player-container .jw-captions-text {
      color: ${captionColor} !important;
      font-family: Arial, Helvetica, sans-serif !important;
      font-size: ${resolvedCaptionFontSize}px !important;
      font-weight: 650 !important;
      line-height: 1.28 !important;
      letter-spacing: 0.005em !important;
      background: ${captionBackground} !important;
      padding: 0.08em 0.3em !important;
      border-radius: 0.12em !important;
      text-shadow: ${captionShadow} !important;
    }
    video[data-obaflix-player]::cue {
      color: ${captionColor};
      font-family: Arial, Helvetica, sans-serif;
      font-size: ${resolvedCaptionFontSize}px;
      font-weight: 650;
      line-height: 1.28;
      background-color: ${captionBackground};
      text-shadow: ${captionShadow};
    }
  `;

  // Qual overlay de estado cobre o player. Durante o carregamento inicial, erro
  // intermediário continua como carregamento; ver src/lib/playerCarregamento.ts.
  const tela = telaDoPlayer({
    carregamentoInicial,
    status,
    nativo: streamTipo === "native",
    autoPlayBlocked,
    totalDeFontes: allFontes.length,
    erroTerminal,
  });

  return (
    <>
    <ModalDeAnuncio
      estado={modalDeAnuncio}
      aoConfirmar={confirmarAnuncio}
      aoFechar={fecharAnuncio}
      aoAssinar={assinarPlano}
    />
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-black select-none touch-none"
      onMouseMove={() => { if (playing && status === "playing") resetControlsTimerRef.current(); }}
    >
      <style>{captionCss}</style>
      {navegandoEpisodio && (
        <div className="absolute inset-0 z-[9998] bg-black flex items-center justify-center" role="status" aria-label="Carregando próximo episódio">
          <BouncingDots />
        </div>
      )}
      {/* ── Video elements ── */}
      <div
        ref={ambiente === "electron" ? jwHostRef : undefined}
        id={ambiente === "electron" ? undefined : "jw-player-container"}
        className={`absolute inset-0 w-full h-full${
          streamTipo === "native" || (streamTipo === "iframe" && !!streamUrl) ? " hidden" : ""
        }`}
      />

      {streamTipo === "native" && (
        <video
          ref={videoRef}
          data-obaflix-player
          className="absolute inset-0 w-full h-full object-contain"
          playsInline
          preload="auto"
        >
          {subtitleTracks.map((track, index) => (
            <track
              key={`${track.file}-${index}`}
              src={track.file}
              kind="captions"
              srcLang={track.label?.toLowerCase().includes("ing") ? "en" : "pt-BR"}
              label={track.label || "Português"}
              default={track.default ?? index === 0}
            />
          ))}
        </video>
      )}

      {streamTipo === "iframe" && streamUrl && fonte?.iframeDesafio && status === "playing" && (
        <div className="absolute top-0 left-0 right-0 z-[9998] px-14 pt-4 pb-7 text-center pointer-events-none bg-gradient-to-b from-black/90 to-transparent">
          <p className="text-white text-[13px] md:text-sm leading-snug drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
            Escolha um servidor para assistir. Recomendamos o Servidor Alternativo, se estiver disponível.
          </p>
        </div>
      )}

      {streamTipo === "iframe" && streamUrl && (
        <iframe
          key={streamUrl}
          src={streamUrl}
          onLoad={() => {
            // Cross-origin não deixa ler o conteúdo, mas o evento de load chega.
            // É o sinal de que a tela de servidores já está desenhada e o
            // carregamento padrão pode sair.
            if (fonte?.iframeDesafio) setStatus("playing");
          }}
          className="absolute inset-0 w-full h-full border-0 touch-auto"
          allow={fonte?.iframeDesafio
            ? "autoplay *; encrypted-media *; picture-in-picture *; fullscreen *; clipboard-write *; accelerometer *; gyroscope *; web-share *"
            : "autoplay; fullscreen; picture-in-picture"}
          allowFullScreen
          referrerPolicy="origin-when-cross-origin"
          sandbox={fonte?.iframeDesafio
            ? undefined
            : "allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"}
          title={`${titulo} - player`}
        />
      )}

      {/* Mini spinner durante re-extração silenciosa de link MP4 */}
      {recovering && (
        <div className="absolute inset-0 z-[9997] flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-2 bg-black/40 backdrop-blur-sm rounded-2xl px-5 py-3">
            <div className="w-6 h-6 border-2 border-white/20 border-t-white rounded-full animate-spin" />
            <span className="text-white/70 text-[10px] font-medium tracking-wide">Reconectando</span>
          </div>
        </div>
      )}

      {/* Click-to-play zone (between video and controls overlay) */}
      {showCustomControls && (
        <div
          className="absolute inset-0 z-[9998]"
          onClick={() => {
            resetControlsTimerRef.current();
            if (jwRef.current) {
              const state = jwRef.current.getState?.();
              if (state === "playing") jwRef.current.pause();
              else jwRef.current.play();
            } else if (videoRef.current) {
              if (videoRef.current.paused) videoRef.current.play().catch(() => {});
              else videoRef.current.pause();
            }
          }}
        />
      )}

      {/* ── Main UI overlay ── */}
      <div
        className={`absolute inset-0 flex flex-col justify-between pointer-events-none z-[9999] transition-opacity duration-500 ${
          showOverlay ? "opacity-100" : "opacity-0"
        }`}
      >
        {/* ── Top bar ── */}
        <div className="pointer-events-auto px-3 pt-2 pb-6 bg-gradient-to-b from-black/80 via-black/30 to-transparent md:px-8 md:pt-4 md:pb-10 landscape:pb-3">
          <div className="flex items-center justify-between gap-2">

            {/* Left: back + title */}
            <div className="flex items-center min-w-0 gap-2 md:gap-3">
              <button
                title="Voltar"
                className={btnCls}
                onClick={async () => {
                  void saveProgress();
                  // Ao sair do player de propósito, encerra o fullscreen. Nas trocas de
                  // episódio, ele é preservado porque o documentElement não é desmontado.
                  if (document.fullscreenElement) {
                    await document.exitFullscreen?.().catch(() => {});
                  }
                  router.push(conteudoTipo === "filme" ? `/filme/${conteudoId}` : `/serie/${conteudoId}`);
                }}
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate md:text-base">{titulo}</p>
                {temporada && numeroEp && (
                  <p className="text-gray-400 text-[10px] md:text-xs truncate">
                    Temporada {temporadaRotulo} · Episódio {episodioRotulo}{nomeEpisodio ? ` — ${nomeEpisodio}` : ""}
                  </p>
                )}
              </div>
            </div>

            {/* Right: servidor, áudio, cast, prev, next, report */}
            <div className="flex items-center gap-1 md:gap-1.5 flex-shrink-0">

              {/*
                Baixar e Transmitir do aplicativo Android, para o que está
                tocando agora. Devolve null em qualquer outro ambiente.

                Nenhum dos dois passa pelo caminho de reprodução: não chamam
                extract, não mexem em status, não contam como intenção de
                assistir. A regra de anúncios não é tocada por aqui.
              */}
              <AndroidMediaActions
                pid={
                  conteudoTipo === "filme"
                    ? pidDeFilme(conteudoId)
                    : pidDeEpisodio(conteudoId, temporada ?? 1, numeroEp ?? 1)
                }
                titulo={nomeEpisodio ? `${titulo} - ${nomeEpisodio}` : titulo}
                tituloCurto={
                  conteudoTipo === "filme"
                    ? titulo
                    : rotuloDeEpisodio(titulo, temporada ?? 1, numeroEp ?? 1)
                }
                poster={thumbUrl ?? null}
                resolverFonte={resolverMidiaAndroid}
                expandirAlternativas={downloadAndroid.expandirAlternativas}
                reiniciarAcao={downloadAndroid.reiniciarAcao}
                variante="player"
              />

              {/* Servidor dropdown */}
              {allFontes.length > 0 && (
                <div className="relative">
                  <button
                    title="Selecionar servidor"
                    className={`h-10 md:h-12 px-3 md:px-4 rounded-full flex items-center gap-1.5 flex-shrink-0 transition-all duration-200 bg-white/10 text-white text-xs md:text-sm font-medium hover:bg-white hover:text-black active:bg-white active:text-black${showSources ? " !bg-white !text-black" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowPlaybackSettings(false);
                      setShowSources((s) => !s);
                    }}
                  >
                    Servidor
                    <ChevronRight className={`w-3 h-3 flex-shrink-0 transition-transform duration-200 ${showSources ? "rotate-90" : ""}`} />
                  </button>
                  {showSources && (
                    <div className="absolute right-0 top-full mt-2 bg-zinc-900/95 border border-white/10 rounded-xl overflow-hidden min-w-[140px] shadow-2xl">
                      {allFontes.map((f, i) => {
                        const falhou = servidoresFalhos[f.id] || (f.disponivel ? "" : (f.motivoIndisponivel || "indisponível"));
                        return (
                          <button
                            key={i}
                            onClick={() => { switchFonte(i, true); setShowSources(false); }}
                            className={`w-full text-left px-4 py-2.5 text-xs transition-all ${
                              fonteIdx === i
                                ? "bg-[#E50914] text-white font-semibold"
                                : falhou
                                  ? "text-white/30 hover:bg-white/10"
                                  : "text-white/70 hover:bg-white/10 hover:text-white"
                            }`}
                          >
                            {/* Nome real só aparece na resposta administrativa. */}
                            {f.servidor ? `${f.rotulo} · ${f.servidor}` : f.rotulo}
                            {f.idioma && (
                              <span className="text-white/40"> · {f.idioma === "dub" ? "Dublado" : "Legendado"}</span>
                            )}
                            {falhou && (
                              <span className="block text-[10px] text-white/30 mt-0.5">indisponível</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Download — só no app desktop (ver podeBaixar) */}
              {podeBaixar && (
                <div className="relative">
                  <button
                    title="Baixar mídia"
                    disabled={!!preparandoDownload}
                    className={`h-10 md:h-12 px-3 md:px-4 rounded-full flex items-center gap-1.5 flex-shrink-0 transition-all duration-200 bg-white/10 text-white text-xs md:text-sm font-medium hover:bg-white hover:text-black active:bg-white active:text-black${showDownload ? " !bg-white !text-black" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowPlaybackSettings(false);
                      setShowSources(false);
                      if (downloadProgresso) return; // já baixando: o clique abre o painel abaixo
                      setShowDownload((s) => !s);
                    }}
                  >
                    {downloadProgresso ? `Baixando ${downloadProgresso.pct}%` : "Baixar"}
                  </button>

                  {showDownload && !downloadProgresso && (
                    // Trecho e lote verificam somente a fonte que está tocando antes de abrir o editor.
                    <DownloadModal
                      titulo={titulo}
                      subtitulo={temporada && numeroEp ? [`T${temporadaRotulo} · E${episodioRotulo}`, nomeEpisodio].filter(Boolean).join(" — ") : undefined}
                      imagem={thumbUrl}
                      podeCompleto={podeBaixarPeloPlano}
                      anuncio={anuncioNoDownload}
                      podeIndividual={podeCortar}
                      podeLote={podeLote}
                      onCompleto={() => iniciarDownload("completo")}
                      onIndividual={() => abrirRecorte()}
                      onLote={() => abrirRecorte(true)}
                      onClose={fecharDownload}
                    />
                  )}

                  {preparandoDownload && (
                    <div role="status" className="absolute right-0 top-full mt-2 bg-zinc-900/95 rounded-xl p-3 text-xs text-white/80">
                      {preparandoDownload === "trecho" ? "Preparando editor…" : "Preparando download…"}
                      <span className="block text-xs text-white/50 mt-1">Verificando a fonte atual…</span>
                    </div>
                  )}
                  {downloadProgresso && (
                    <div className="absolute right-0 top-full mt-2 bg-zinc-900/95 border border-white/10 rounded-xl p-3 min-w-[220px] shadow-2xl">
                      <div className="flex items-center justify-between text-[11px] text-white/70 mb-2">
                        <span>
                          {downloadProgresso.total > 0
                            ? `${downloadProgresso.atual}/${downloadProgresso.total} partes`
                            : "preparando…"}
                        </span>
                        <span>{(downloadProgresso.bytes / 1048576).toFixed(1)} MB</span>
                      </div>
                      <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#E50914] transition-all duration-300"
                          style={{ width: `${downloadProgresso.pct}%` }}
                        />
                      </div>
                      <button
                        onClick={() => desktopBridge?.cancelDownload?.()}
                        className="mt-2.5 w-full text-center text-[11px] text-white/50 hover:text-white transition-colors"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}

                  {downloadResultado && !downloadProgresso && (
                    <div className="absolute right-0 top-full mt-2 bg-zinc-900/95 border border-white/10 rounded-xl p-3 min-w-[220px] shadow-2xl">
                      {downloadResultado.erro ? (
                        <p className="text-[11px] text-white/70 leading-snug">{downloadResultado.erro}</p>
                      ) : (
                        <>
                          <p className="text-[11px] text-white/80 mb-2 font-medium">Download concluído!</p>
                          <button
                            onClick={() => desktopBridge?.revealDownload?.(downloadResultado.caminho)}
                            className="w-full text-center text-[11px] text-white bg-white/10 hover:bg-white/20 rounded-lg py-1.5 transition-colors"
                          >
                            Ver na pasta
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => { retryDownloadRef.current = null; setDownloadResultado(null); }}
                        className="mt-2 w-full text-center text-[11px] text-white/40 hover:text-white/70 transition-colors"
                      >
                        Fechar
                      </button>
                      {downloadResultado.erro && retryDownloadRef.current && (
                        <button className="mt-2 text-xs text-white" onClick={() => {
                          const retry = retryDownloadRef.current;
                          if (retry) iniciarDownload(retry.operacao.modo, true);
                        }}>
                          Tentar novamente
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Chromecast */}
              {castAvailable && (
                <button
                  title={isCasting ? "Parar transmissão" : "Transmitir no Chromecast"}
                  className={`${btnCls}${isCasting ? " !bg-[#E50914] !text-white hover:!bg-red-600" : ""}`}
                  onClick={handleCast}
                >
                  <Cast className="w-5 h-5" />
                </button>
              )}

              {/* Episódio anterior */}
              {prevUrl && (
                <button
                  title="Episódio anterior"
                  className={btnCls}
                  onClick={() => navegarEpisodioRef.current(prevUrl)}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {/* Próximo episódio */}
              {nextUrl && (
                <button
                  title="Próximo episódio"
                  className={`${btnCls} !w-auto px-3 md:px-5 gap-1`}
                  onClick={() => navegarEpisodioRef.current(nextUrl)}
                >
                  <span className="hidden sm:inline text-xs md:text-sm font-medium">Próximo</span>
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}

              {/* Reportar */}
              <button title="Reportar problema" className={btnCls}>
                <Flag className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* ── Middle: logo + info ── */}
        {showCustomControls && <div className="self-start pointer-events-none px-3 sm:px-4 md:px-12 max-w-[240px] sm:max-w-sm md:max-w-3xl lg:max-w-4xl xl:max-w-5xl [@media(max-height:540px)]:max-w-[220px] [@media(max-height:540px)]:px-2.5">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={titulo}
              className="object-contain object-left mb-2 max-h-9 max-w-[180px] sm:max-h-14 sm:max-w-[260px] md:mb-5 md:max-h-36 md:max-w-[520px] lg:max-h-44 lg:max-w-[640px] xl:max-h-52 xl:max-w-[760px] drop-shadow-lg [@media(max-height:540px)]:max-h-9 [@media(max-height:540px)]:max-w-[165px] [@media(max-height:540px)]:mb-1"
            />
          ) : (
            <p className="text-white font-bold text-xl md:text-3xl mb-2 md:mb-4 drop-shadow-lg [@media(max-height:540px)]:text-base [@media(max-height:540px)]:mb-1">
              {titulo}
            </p>
          )}
          {temporada && numeroEp && (
            <p className="mb-1.5 text-xs font-medium text-[#E50914] sm:text-sm md:text-lg drop-shadow [@media(max-height:540px)]:text-[9px] [@media(max-height:540px)]:mb-0.5">
              Temporada {temporadaRotulo} · Episódio {episodioRotulo}{nomeEpisodio ? ` — ${nomeEpisodio}` : ""}
            </p>
          )}
          {sinopse && (
            <p className="text-xs leading-relaxed text-gray-200/90 line-clamp-3 sm:text-sm md:text-lg md:leading-relaxed [@media(max-height:540px)]:text-[8px] [@media(max-height:540px)]:leading-tight">
              {sinopse}
            </p>
          )}
          {/* Abaixo da descrição, acima dos controles. Só no app Windows; some em
              tela cheia e só aceita clique com o overlay visível. */}
          <BannerDesktop posicao="player" interativo={showOverlay} />
        </div>}

        {/* ── Bottom: controles customizados ── */}
        {showCustomControls ? (
          <div className="pointer-events-auto px-3 pt-4 pb-2 bg-gradient-to-t from-black/80 via-black/30 to-transparent md:px-8 md:pt-10 landscape:pt-2 md:pb-4">

            {/* Editor de trecho — abas Manual / Vários trechos. A seleção visual
                do modo Manual continua na própria linha do tempo abaixo. */}
            {(recorteAtivo || multiCenasAtivo) && (
              <div className="mb-2 px-1 pointer-events-auto rounded-lg bg-black/40 border border-white/10 max-w-full">
                {/* Abas */}
                <div className="flex items-center gap-1 border-b border-white/10 px-2 pt-1.5">
                  <button
                    onClick={irParaAbaManual}
                    disabled={!!loteProgresso}
                    className={`px-3 py-1.5 text-[11px] rounded-t-md transition-colors disabled:opacity-40 ${recorteAtivo ? "bg-white/10 text-white font-medium" : "text-white/50 hover:text-white"}`}
                  >
                    Manual
                  </button>
                  <button
                    onClick={irParaAbaVarios}
                    aria-disabled={!podeLote}
                    disabled={!!loteProgresso}
                    className={`px-3 py-1.5 text-[11px] rounded-t-md transition-colors disabled:opacity-40 ${multiCenasAtivo ? "bg-white/10 text-white font-medium" : "text-white/50 hover:text-white"}`}
                  >
                    Vários trechos{!podeLote && " · Requer plano com lote"}
                  </button>
                  {!loteProgresso && (
                    <button
                      onClick={fecharEditor}
                      title="Fechar"
                      className="ml-auto px-2 py-1 text-[12px] text-white/40 hover:text-white transition-colors"
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Aba Manual */}
                {recorteAtivo && (
                  <div className="flex flex-wrap items-center gap-2 p-2">
                    <span className="text-[10px] uppercase tracking-wide text-white/40">Recorte</span>
                    {(["inicio", "fim"] as const).map((qual) => (
                      <label key={qual} className="flex items-center gap-1.5">
                        <span className="text-[11px] text-white/50">
                          {qual === "inicio" ? "Início" : "Fim"}
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          onFocus={(e) => e.currentTarget.select()}
                          value={recorteTextos[qual]}
                          onBeforeInput={(e) => {
                            const input = e.currentTarget;
                            if (input.selectionStart === 0 && input.selectionEnd === input.value.length) formatoManualRef.current[qual] = false;
                          }}
                          onKeyDown={(e) => {
                            if (formatoManualRef.current[qual]) return;
                            const input = e.currentTarget;
                            const pos = input.selectionStart ?? 0;
                            if (pos !== input.selectionEnd) return;
                            if (e.key === "Backspace" && input.value[pos - 1] === ":") input.setSelectionRange(pos - 2, pos);
                            if (e.key === "Delete" && input.value[pos] === ":") input.setSelectionRange(pos, pos + 2);
                          }}
                          onChange={(e) => {
                            const input = e.currentTarget;
                            const bruto = input.value;
                            const evento = e.nativeEvent as InputEvent;
                            if (evento.data === ":" || evento.inputType === "insertFromPaste") formatoManualRef.current[qual] = bruto.includes(":");
                            if (!bruto) formatoManualRef.current[qual] = false;
                            const texto = formatoManualRef.current[qual] ? bruto.replace(/[^\d:]/g, "").slice(0, 8) : mascararTempo(bruto);
                            const cursor = formatoManualRef.current[qual] ? input.selectionStart ?? texto.length
                              : cursorDaMascara(bruto, input.selectionStart ?? bruto.length, texto);
                            setRecorteTextos((atual) => ({ ...atual, [qual]: texto }));
                            requestAnimationFrame(() => { if (document.activeElement === input) input.setSelectionRange(cursor, cursor); });
                            retryDownloadRef.current = null;
                            const seg = segundosDoTexto(texto);
                            if (seg === null || duration < 1) return;
                            const intervalo = ajustarIntervalo(qual, seg, recorteInicio, recorteFim, duration);
                            setRecorteInicio(intervalo.inicio);
                            setRecorteFim(intervalo.fim);
                            const outro = qual === "inicio" ? "fim" : "inicio";
                            setRecorteTextos((atual) => ({ ...atual, [outro]: textoDoTempo(intervalo[outro]) }));
                            if (jwRef.current) jwRef.current.seek(intervalo[qual]);
                            else if (videoRef.current) videoRef.current.currentTime = intervalo[qual];
                          }}
                          onBlur={() => setRecorteTextos((atual) => ({ ...atual, [qual]: textoDoTempo(qual === "inicio" ? recorteInicio : recorteFim) }))}
                          className="w-[74px] bg-white/10 border border-white/15 rounded px-2 py-1 text-[11px] text-white tabular-nums text-center focus:outline-none focus:border-white/40"
                          placeholder="00:00"
                        />
                      </label>
                    ))}
                    <span className="text-[11px] text-white/40 tabular-nums">
                      duração {formatTime(Math.max(0, recorteFim - recorteInicio))}
                    </span>
                    <button
                      onClick={previsualizarRecorte}
                      className="px-3 py-1 rounded-full bg-white/10 text-white text-[11px] hover:bg-white/20 transition-colors"
                    >
                      Pré-visualizar
                    </button>
                    <button
                      onClick={() => iniciarDownload("trecho")}
                      className="px-3 py-1 rounded-full bg-[#E50914] text-white text-[11px] font-medium hover:bg-red-600 transition-colors"
                    >
                      Baixar trecho
                    </button>
                  </div>
                )}

                {/* Aba Vários trechos */}
                {multiCenasAtivo && (
                  <div className="p-2">
                    {loteProgresso ? (
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-white/70 mb-1.5">
                          <span>Baixando trecho {loteProgresso.indice + 1} de {loteProgresso.total}</span>
                          <span>{downloadProgresso ? `${downloadProgresso.pct}%` : "preparando…"}</span>
                        </div>
                        <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                          <div className="h-full bg-[#E50914] transition-all duration-300" style={{ width: `${downloadProgresso?.pct ?? 0}%` }} />
                        </div>
                        <button
                          onClick={cancelarLote}
                          className="mt-2 w-full text-center text-[11px] text-white/50 hover:text-white transition-colors"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <>
                          <div className="mb-2">
                            <p className="mb-1 text-[11px] text-white/70">
                              Cortes AI{!podeUsarIA && " — bloqueado: requer permissão do plano Cortes AI (fora de venda)."}
                            </p>
                            <textarea
                              disabled={!podeUsarIA || pedindoIA}
                              value={pedidoIA}
                              onChange={(e) => setPedidoIA(e.target.value)}
                              maxLength={1000}
                              rows={2}
                              aria-label="Pedido ao Cortes AI"
                              placeholder="Cortes AI: descreva o roteiro ou os momentos que procura"
                              className="w-full bg-white/10 border border-white/15 rounded-md px-2.5 py-2 text-[12px] text-white placeholder:text-white/30 focus:outline-none focus:border-white/40 resize-y leading-relaxed"
                            />
                            <button
                              onClick={pedirCortesIA}
                              disabled={!podeUsarIA || pedindoIA || pedidoIA.trim().length < 3}
                              className="mt-1.5 px-2.5 py-1 rounded bg-[#E50914] text-white text-[11px] hover:bg-[#f6121d] disabled:opacity-40 transition-colors"
                            >
                              {pedindoIA ? "Analisando…" : "Sugerir cortes"}
                            </button>
                          </div>
                        <textarea
                          value={textoCenas}
                          onChange={(e) => setTextoCenas(e.target.value)}
                          rows={3}
                          placeholder={"Cole vários intervalos, ex.:\n10:50-11:00\n12:30-12:45"}
                          className="w-full bg-white/10 border border-white/15 rounded-md px-2.5 py-2 text-[12px] text-white placeholder:text-white/30 focus:outline-none focus:border-white/40 resize-y leading-relaxed"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <button
                            onClick={() => setMostrarTutorialCenas((v) => !v)}
                            className="px-2.5 py-1 rounded bg-white/5 text-white/70 text-[11px] hover:bg-white/15 hover:text-white transition-colors"
                          >
                            ? Tutorial
                          </button>
                          <button
                            onClick={importarTextoCenas}
                            className="px-2.5 py-1 rounded bg-white/10 text-white text-[11px] hover:bg-white/20 transition-colors"
                          >
                            Adicionar à lista
                          </button>
                          <button
                            onClick={adicionarSelecao}
                            className="px-2.5 py-1 rounded bg-white/10 text-white text-[11px] hover:bg-white/20 transition-colors"
                          >
                            + Adicionar seleção
                          </button>
                          <span className="text-[10px] text-white/45 tabular-nums ml-auto" title="Seleção marcada na linha do tempo">
                            seleção {textoDoTempo(recorteInicio)}–{textoDoTempo(recorteFim)}
                          </span>
                        </div>

                        {mostrarTutorialCenas && (
                          <div className="mt-2 text-[10px] text-white/60 bg-white/5 rounded-md p-2.5 leading-relaxed space-y-0.5">
                            <p className="text-white/70">Formatos aceitos pelo colar:</p>
                            <p>• Um intervalo por linha: <span className="text-white/80">10:50-11:00</span></p>
                            <p>• Vários na mesma linha, por vírgula: <span className="text-white/80">10:50-11:00, 12:30-12:45</span></p>
                            <p>• Par sem traço: <span className="text-white/80">10:50,11:00</span></p>
                            <p>• Com horas também vale: <span className="text-white/80">01:10:50-01:11:00</span></p>
                            <p className="text-white/40">Os espaços são opcionais. Horários inválidos ou fora da duração são ignorados.</p>
                          </div>
                        )}

                        {cenasAviso && <p className="text-[10px] text-white/50 mt-2">{cenasAviso}</p>}

                        {cenas.length > 0 && (
                          <div className="mt-2 max-h-36 overflow-y-auto flex flex-col divide-y divide-white/5">
                            {cenas.map((cena, i) => (
                              <div key={cena.id} className="py-1">
                              <div className="flex items-center gap-1.5 text-[11px]">
                                <div className="flex flex-col leading-none">
                                  <button onClick={() => moverCena(cena.id, -1)} disabled={i === 0} title="Subir" className="text-white/40 hover:text-white disabled:opacity-20 text-[9px] leading-none">▲</button>
                                  <button onClick={() => moverCena(cena.id, 1)} disabled={i === cenas.length - 1} title="Descer" className="text-white/40 hover:text-white disabled:opacity-20 text-[9px] leading-none">▼</button>
                                </div>
                                <span className="text-white/40 tabular-nums w-5 text-right">{i + 1}</span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  onFocus={(e) => e.currentTarget.select()}
                                  value={cena.tInicio}
                                  onChange={(e) => editarCenaTexto(cena.id, "inicio", e.currentTarget.value)}
                                  onBlur={() => comitarCena(cena.id, "inicio")}
                                  className="w-[64px] bg-white/10 border border-white/15 rounded px-1.5 py-1 text-[11px] text-white tabular-nums text-center focus:outline-none focus:border-white/40"
                                  placeholder="00:00"
                                />
                                <span className="text-white/30">–</span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  onFocus={(e) => e.currentTarget.select()}
                                  value={cena.tFim}
                                  onChange={(e) => editarCenaTexto(cena.id, "fim", e.currentTarget.value)}
                                  onBlur={() => comitarCena(cena.id, "fim")}
                                  className="w-[64px] bg-white/10 border border-white/15 rounded px-1.5 py-1 text-[11px] text-white tabular-nums text-center focus:outline-none focus:border-white/40"
                                  placeholder="00:00"
                                />
                                <span className="text-white/40 tabular-nums w-12 text-right">{formatTime(Math.max(0, cena.fim - cena.inicio))}</span>
                                <button
                                  onClick={() => previsualizarCena(cena)}
                                  className="ml-auto px-2 py-0.5 rounded-full bg-white/10 text-white/80 hover:bg-white/20 transition-colors"
                                >
                                  Ver
                                </button>
                                <button
                                  onClick={() => removerCena(cena.id)}
                                  title="Excluir"
                                  className="px-1.5 py-0.5 text-white/40 hover:text-white transition-colors"
                                >
                                  ✕
                                </button>
                              </div>
                              {cena.titulo !== undefined && (
                                <input
                                  type="text"
                                  value={cena.titulo}
                                  maxLength={60}
                                  onChange={(e) => editarTituloCena(cena.id, e.currentTarget.value)}
                                  aria-label={`Título do trecho ${i + 1}`}
                                  placeholder="Título do trecho"
                                  className="mt-1 ml-[46px] w-[calc(100%-46px)] bg-transparent border border-white/10 rounded px-1.5 py-0.5 text-[11px] text-white/80 placeholder:text-white/30 focus:outline-none focus:border-white/40"
                                />
                              )}
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <button
                            onClick={baixarCenas}
                            disabled={!cenas.length}
                            className="px-3 py-1.5 rounded-full bg-[#E50914] text-white text-[11px] font-medium hover:bg-red-600 transition-colors disabled:opacity-40 disabled:pointer-events-none"
                          >
                            Baixar {cenas.length} trecho{cenas.length === 1 ? "" : "s"}
                          </button>
                          {cenas.length > 0 && (
                            <button
                              onClick={() => { setCenas([]); setLoteResultado(null); setCenasAviso(null); }}
                              className="px-3 py-1.5 text-[11px] text-white/50 hover:text-white transition-colors"
                            >
                              Limpar lista
                            </button>
                          )}
                          {loteResultado && (
                            <div className="flex items-center gap-2 ml-auto">
                              <span className="text-[11px] text-white/80">
                                {loteResultado.concluidas === 0
                                  ? `Nenhum trecho baixado${loteResultado.falhas ? ` · ${loteResultado.falhas} falha(s)` : ""}`
                                  : loteResultado.falhas === 0
                                    ? `${loteResultado.concluidas} trecho${loteResultado.concluidas === 1 ? "" : "s"} baixado${loteResultado.concluidas === 1 ? "" : "s"} com sucesso!`
                                    : `${loteResultado.concluidas} de ${loteResultado.total} trechos baixados · ${loteResultado.falhas} falha(s)`}
                              </span>
                              {loteResultado.concluidas > 0 && loteResultado.caminho && (
                                <button
                                  onClick={() => desktopBridge?.revealDownload?.(loteResultado.caminho)}
                                  className="px-2 py-0.5 rounded-full bg-white/10 text-white text-[11px] hover:bg-white/20 transition-colors"
                                >
                                  Ver na pasta
                                </button>
                              )}
                              <button
                                onClick={() => setLoteResultado(null)}
                                title="Fechar"
                                className="px-1 text-[12px] text-white/40 hover:text-white transition-colors"
                              >
                                ✕
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Barra de progresso */}
            <div className="flex items-center gap-2 mb-2 md:gap-3 md:mb-3">
              <span className="text-white text-[10px] md:text-xs font-medium tabular-nums min-w-[32px] md:min-w-[42px] text-right">
                {formatTime(position)}
              </span>
              <div
                ref={seekBarRef}
                className="relative flex items-center flex-1 h-10 cursor-pointer group/seek md:h-6 touch-none"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setHoverFrac(frac);
                  if (arrastandoAlca) aplicarArrasteAlca(frac);
                }}
                onMouseLeave={() => setHoverFrac(null)}
                onClick={(e) => {
                  // Arrastar uma alça termina com um clique; não deve virar seek.
                  if (arrastandoAlca) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const newPos = frac * duration;
                  if (jwRef.current) jwRef.current.seek(newPos);
                  else if (videoRef.current) videoRef.current.currentTime = newPos;
                }}
              >
                <div className="absolute left-0 right-0 h-[3px] rounded-full bg-white/20 transition-all duration-200 group-hover/seek:h-[5px]">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-[#E50914]"
                    style={{ width: `${pct}%` }}
                  />
                  {/* Faixa selecionada para recorte (visível nas abas Manual e Vários trechos) */}
                  {(recorteAtivo || multiCenasAtivo) && duration > 0 && (
                    <div
                      className="absolute inset-y-0 bg-white/45 ring-1 ring-white/70"
                      style={{
                        left: `${(recorteInicio / duration) * 100}%`,
                        width: `${Math.max(0, ((recorteFim - recorteInicio) / duration) * 100)}%`,
                      }}
                    />
                  )}
                </div>

                {/* Alças de recorte: arrastar ajusta início e fim pela própria barra (ambas as abas) */}
                {(recorteAtivo || multiCenasAtivo) && duration > 0 && (["inicio", "fim"] as const).map((qual) => {
                  const valor = qual === "inicio" ? recorteInicio : recorteFim;
                  return (
                    <div
                      key={qual}
                      onMouseDown={(e) => { e.stopPropagation(); setArrastandoAlca(qual); }}
                      title={`${qual === "inicio" ? "Início" : "Fim"} do recorte: ${formatTime(valor)}`}
                      className="absolute top-1/2 -translate-y-1/2 w-3 h-6 rounded-sm bg-white ring-2 ring-black/40 shadow-lg cursor-ew-resize z-10"
                      style={{ left: `calc(${(valor / duration) * 100}% - 6px)` }}
                    />
                  );
                })}

                {/* Tempo sob o cursor */}
                {hoverFrac !== null && duration > 0 && (
                  <div
                    className="absolute -top-7 px-1.5 py-0.5 rounded bg-black/85 text-white text-[10px] font-medium tabular-nums pointer-events-none whitespace-nowrap -translate-x-1/2"
                    style={{ left: `${hoverFrac * 100}%` }}
                  >
                    {formatTime(hoverFrac * duration)}
                  </div>
                )}

                <div
                  className="absolute top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#E50914] ring-2 ring-white/30 shadow-lg transition-transform duration-200 scale-0 group-hover/seek:scale-100 pointer-events-none"
                  style={{ left: `calc(${pct}% - 8px)` }}
                />
              </div>
              <span className="text-white text-[10px] md:text-xs font-medium tabular-nums min-w-[32px] md:min-w-[42px]">
                {formatTime(duration)}
              </span>
            </div>

            {/* Botões de controle */}
            <div className="flex items-center justify-between">

              {/* Esquerda: reiniciar + volume */}
              <div className="flex items-center gap-1 md:gap-1.5">
                <button
                  title="Reiniciar"
                  className={btnCls}
                  onClick={() => {
                    if (jwRef.current) jwRef.current.seek(0);
                    else if (videoRef.current) videoRef.current.currentTime = 0;
                  }}
                >
                  <RotateCcw className="w-4 h-4 md:w-5 md:h-5" />
                </button>

                {/* Volume (desktop) */}
                <div className="hidden md:flex items-center gap-1 group/vol">
                  <button
                    title={muted || volume === 0 ? "Ativar som" : "Silenciar"}
                    className={btnCls}
                    onClick={() => {
                      const newMuted = !muted;
                      if (jwRef.current) jwRef.current.setMute(newMuted);
                      else if (videoRef.current) videoRef.current.muted = newMuted;
                      setMuted(newMuted);
                    }}
                  >
                    {muted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                  </button>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={muted ? 0 : volume}
                    className="w-0 overflow-hidden transition-all duration-300 cursor-pointer group-hover/vol:w-20 accent-[#E50914]"
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setVolume(v);
                      setMuted(v === 0);
                      if (jwRef.current) { jwRef.current.setVolume(v * 100); if (v > 0) jwRef.current.setMute(false); }
                      else if (videoRef.current) { videoRef.current.volume = v; videoRef.current.muted = v === 0; }
                    }}
                  />
                </div>
              </div>

              {/* Centro: -10s + play/pause + +10s */}
              <div className="flex items-center gap-2 md:gap-3">
                <button
                  title="-10 segundos"
                  className={btnCls}
                  onClick={() => {
                    const newPos = Math.max(0, progressoRef.current - 10);
                    if (jwRef.current) jwRef.current.seek(newPos);
                    else if (videoRef.current) videoRef.current.currentTime = newPos;
                  }}
                >
                  <span className="text-xs md:text-sm font-bold leading-none">-10s</span>
                </button>

                <button
                  title={playing ? "Pausar" : "Reproduzir"}
                  className="flex-shrink-0 w-12 h-12 md:w-14 md:h-14 rounded-full flex items-center justify-center transition-all duration-200 bg-white/15 text-white hover:bg-white hover:text-black hover:scale-105 active:scale-95"
                  onClick={() => {
                    if (jwRef.current) {
                      const state = jwRef.current.getState?.();
                      if (state === "playing") jwRef.current.pause();
                      else jwRef.current.play();
                    } else if (videoRef.current) {
                      if (videoRef.current.paused) videoRef.current.play().catch(() => {});
                      else videoRef.current.pause();
                    }
                  }}
                >
                  {playing
                    ? <Pause className="w-5 h-5 md:w-6 md:h-6" fill="currentColor" strokeWidth={0} />
                    : <Play className="w-5 h-5 md:w-6 md:h-6 ml-0.5" fill="currentColor" strokeWidth={0} />
                  }
                </button>

                <button
                  title="+10 segundos"
                  className={btnCls}
                  onClick={() => {
                    const newPos = progressoRef.current + 10;
                    if (jwRef.current) jwRef.current.seek(newPos);
                    else if (videoRef.current) videoRef.current.currentTime = Math.min(newPos, (videoRef.current.duration || Infinity) - 1);
                  }}
                >
                  <span className="text-xs md:text-sm font-bold leading-none">+10s</span>
                </button>
              </div>

              {/* Direita: ajustes + próximo ep + tela cheia */}
              <div className="flex items-center gap-1 md:gap-1.5">
                {hasPlaybackSettings && (
                  <div className="relative">
                    <button
                      title="Qualidade, áudio e legendas"
                      className={`${btnCls}${showPlaybackSettings ? " !bg-white !text-black" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        setShowSources(false);
                        setShowPlaybackSettings((visible) => !visible);
                        resetControlsTimerRef.current();
                      }}
                    >
                      <Settings2 className="w-5 h-5" />
                    </button>

                    {showPlaybackSettings && (
                      <div
                        className="absolute right-0 bottom-full mb-2 w-[min(21rem,calc(100vw-1rem))] max-h-[72dvh] overflow-y-auto overscroll-contain touch-auto rounded-2xl border border-white/10 bg-zinc-950 p-2 text-white shadow-2xl sm:max-h-[62vh]"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <p className="px-2 pb-2 pt-1 text-xs font-semibold text-white/90">Reprodução</p>

                        {qualityLevels.length > 1 && (
                          <div className="mb-2 border-t border-white/10 pt-2">
                            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/45">Qualidade</p>
                            {qualityLevels.map((level, index) => (
                              <button
                                key={`quality-${index}`}
                                className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-xs transition-colors ${currentQuality === index ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                                onClick={() => {
                                  userQualityRef.current = index === 0 ? null : index;
                                  jwRef.current?.setCurrentQuality?.(index);
                                  setCurrentQuality(index);
                                }}
                              >
                                <span>{qualityName(level, index)}</span>
                                {currentQuality === index && <Check className="h-4 w-4 text-[#E50914]" />}
                              </button>
                            ))}
                          </div>
                        )}

                        {audioTracks.length > 1 && (
                          <div className="mb-2 border-t border-white/10 pt-2">
                            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/45">Áudio</p>
                            {audioTracks.map((track, index) => (
                              <button
                                key={`audio-${index}`}
                                className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-xs transition-colors ${currentAudioTrack === index ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                                onClick={() => {
                                  userAudioTrackRef.current = index;
                                  jwRef.current?.setCurrentAudioTrack?.(index);
                                  setCurrentAudioTrack(index);
                                }}
                              >
                                <span>{languageName(track, `Faixa ${index + 1}`)}</span>
                                {currentAudioTrack === index && <Check className="h-4 w-4 text-[#E50914]" />}
                              </button>
                            ))}
                          </div>
                        )}

                        {captionTracks.length > 1 && (
                          <div className="border-t border-white/10 pt-2">
                            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/45">Legendas</p>
                            {captionTracks.map((track, index) => (
                              <button
                                key={`caption-${String(track.id ?? index)}`}
                                className={`flex w-full items-center justify-between rounded-lg px-2 py-2 text-left text-xs transition-colors ${currentCaption === index ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
                                onClick={() => selectCaptionTrack(index)}
                              >
                                <span>{index === 0 ? "Desativadas" : languageName(track, `Legenda ${index}`)}</span>
                                {currentCaption === index && <Check className="h-4 w-4 text-[#E50914]" />}
                              </button>
                            ))}

                            <button
                              className="mt-1 flex min-h-10 w-full items-center justify-between rounded-lg px-2 text-left text-xs font-semibold text-zinc-100/85 transition-colors hover:bg-zinc-100/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100/60"
                              aria-expanded={showCaptionAppearance}
                              onClick={() => setShowCaptionAppearance((visible) => !visible)}
                            >
                              <span>Personalizar legenda</span>
                              <ChevronRight className={`h-4 w-4 transition-transform duration-200 ${showCaptionAppearance ? "rotate-90" : ""}`} />
                            </button>

                            {showCaptionAppearance && (
                              <div className="px-2 pb-2 pt-1">
                                <div
                                  className="mb-4 flex min-h-16 items-center justify-center rounded-xl bg-zinc-900 px-3 py-3 text-center"
                                  aria-label="Prévia da legenda"
                                >
                                  <span
                                    style={{
                                      color: captionColor,
                                      backgroundColor: captionBackground,
                                      fontFamily: "Arial, Helvetica, sans-serif",
                                      fontSize: `${Math.min(22, resolvedCaptionFontSize)}px`,
                                      fontWeight: 650,
                                      lineHeight: 1.28,
                                      padding: "0.08em 0.3em",
                                      textShadow: captionShadow,
                                    }}
                                  >
                                    Exemplo de legenda
                                  </span>
                                </div>

                                <fieldset>
                                  <legend className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-white/45">Cor</legend>
                                  <div className="flex gap-2">
                                    {(Object.entries(CAPTION_COLORS) as [CaptionColor, { label: string; value: string }][]).map(([key, option]) => (
                                      <button
                                        key={key}
                                        title={option.label}
                                        aria-label={`Cor ${option.label}`}
                                        aria-pressed={captionPreferences.color === key}
                                        className={`h-10 flex-1 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100/70 ${captionPreferences.color === key ? "border-zinc-100/80 bg-zinc-100/10" : "border-zinc-100/10 hover:border-zinc-100/30"}`}
                                        onClick={() => setCaptionPreferences((current) => ({ ...current, color: key }))}
                                      >
                                        <span className="mx-auto block h-4 w-4 rounded-full border border-zinc-950/20" style={{ backgroundColor: option.value }} />
                                      </button>
                                    ))}
                                  </div>
                                </fieldset>

                                <fieldset className="mt-4">
                                  <legend className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-white/45">Tamanho</legend>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {(Object.entries(CAPTION_SIZES) as [CaptionSize, { label: string; scale: number }][]).map(([key, option]) => (
                                      <button
                                        key={key}
                                        aria-pressed={captionPreferences.size === key}
                                        className={`min-h-10 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100/70 ${captionPreferences.size === key ? "bg-zinc-100 text-zinc-950" : "bg-zinc-100/5 text-zinc-100/70 hover:bg-zinc-100/10 hover:text-zinc-100"}`}
                                        onClick={() => setCaptionPreferences((current) => ({ ...current, size: key }))}
                                      >
                                        {option.label}
                                      </button>
                                    ))}
                                  </div>
                                </fieldset>

                                <label className="mt-4 block">
                                  <span className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-white/45">
                                    <span>Fundo</span>
                                    <span>{captionPreferences.backgroundOpacity}%</span>
                                  </span>
                                  <input
                                    className="mt-2 h-10 w-full accent-red-600"
                                    type="range"
                                    min="0"
                                    max="100"
                                    step="10"
                                    value={captionPreferences.backgroundOpacity}
                                    onChange={(event) => setCaptionPreferences((current) => ({
                                      ...current,
                                      backgroundOpacity: Number(event.target.value),
                                    }))}
                                  />
                                </label>

                                <label className="mt-3 block text-[10px] font-semibold uppercase tracking-wider text-white/45">
                                  Contorno
                                  <select
                                    className="mt-2 min-h-10 w-full rounded-lg border border-zinc-100/10 bg-zinc-900 px-3 text-xs font-medium normal-case tracking-normal text-zinc-100 outline-none focus:border-zinc-100/40"
                                    value={captionPreferences.edgeStyle}
                                    onChange={(event) => setCaptionPreferences((current) => ({
                                      ...current,
                                      edgeStyle: event.target.value as CaptionEdgeStyle,
                                    }))}
                                  >
                                    <option value="uniform">Contorno forte</option>
                                    <option value="dropshadow">Sombra</option>
                                    <option value="none">Sem contorno</option>
                                  </select>
                                </label>

                                <div className="mt-4 flex items-center justify-between border-t border-zinc-100/10 pt-3">
                                  <span className="text-[10px] text-zinc-100/45">Salvo neste aparelho</span>
                                  <button
                                    className="min-h-9 rounded-lg px-2 text-[11px] font-semibold text-zinc-100/65 transition-colors hover:bg-zinc-100/10 hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-100/70"
                                    onClick={() => setCaptionPreferences(DEFAULT_CAPTION_PREFERENCES)}
                                  >
                                    Restaurar padrão
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {nextUrl && (
                  <button
                    title="Próximo episódio"
                    className={`${btnCls} !w-auto px-3 gap-1`}
                    onClick={() => {
                      autoSkipDoneRef.current = true;
                      setNextEpCountdown(null);
                      nextEpCountdownActiveRef.current = false;
                      navegarEpisodioRef.current(nextUrl);
                    }}
                  >
                    <span className="hidden sm:inline text-xs font-medium">Próximo</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
                {pipDisponivel && (
                  <button
                    title={isPiP ? "Sair da janela flutuante" : "Janela flutuante"}
                    aria-label={isPiP ? "Sair da janela flutuante" : "Assistir em janela flutuante"}
                    aria-pressed={isPiP}
                    className={btnCls}
                    onClick={togglePiP}
                  >
                    <PictureInPicture2 className="w-5 h-5" />
                  </button>
                )}
                <button
                  title={isFullscreen ? "Sair da tela cheia" : "Tela cheia"}
                  className={btnCls}
                  onClick={toggleFullscreen}
                >
                  {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="h-16 md:h-20 pointer-events-none" />
        )}
      </div>

      {/* ── Status overlays (z-[99999]) ── */}

      {/* Loading unificado: da montagem (autorização, anúncio, sessão) à extração,
          failover inicial e buffering inicial do JW */}
      {tela === "carregando" && (
        <div className="absolute inset-0 z-[99999] flex flex-col items-center justify-center">
          {thumbUrl && (
            <div className="absolute inset-0 bg-cover bg-center scale-105" style={{ backgroundImage: `url(${thumbUrl})` }} />
          )}
          <div className="absolute inset-0 bg-black/80" />
          <div className="relative z-10 flex flex-col items-center gap-5 text-center px-8">
            <div className="w-12 h-12 border-4 border-white/20 border-t-[#E50914] rounded-full animate-spin" />
            <div className="flex flex-col items-center gap-1">
              <p className="text-white font-semibold text-base md:text-lg leading-snug">{titulo}</p>
              {temporada && numeroEp && (
                <p className="text-white/50 text-sm">T{temporadaRotulo} EP{episodioRotulo}{nomeEpisodio ? ` · ${nomeEpisodio}` : ""}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Native buffering */}
      {tela === "buffer_nativo" && (
        <div className="absolute inset-0 z-[99999] flex items-center justify-center">
          <div className="w-10 h-10 border-4 border-white/20 border-t-[#E50914] rounded-full animate-spin" />
        </div>
      )}

      {/* Autoplay bloqueado (native) */}
      {autoPlayBlocked && streamTipo === "native" && (
        <div
          className="absolute inset-0 z-[99999] flex items-center justify-center cursor-pointer"
          onClick={() => { videoRef.current?.play().then(() => setAutoPlayBlocked(false)).catch(() => {}); }}
        >
          <div className="w-20 h-20 rounded-full bg-black/50 backdrop-blur-sm border border-white/20 flex items-center justify-center hover:bg-white/10 transition-colors">
            <Play size={38} fill="white" strokeWidth={0} className="ml-1" />
          </div>
        </div>
      )}

      {/* Diagnóstico técnico — administrador autenticado.
          A presença de `provider` é o sinal: usuário comum recebe a projeção
          pública, onde esse campo simplesmente não existe. Nada aqui é
          escondido por CSS; o dado nem chega ao navegador comum. */}
      {fonte?.provider && (
        <div className="absolute bottom-24 left-4 z-[99998] max-w-[min(92vw,26rem)]">
          <button
            onClick={() => setShowDiag((v) => !v)}
            className="rounded-full border border-white/20 bg-black/70 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/70 backdrop-blur transition hover:bg-black/90 hover:text-white"
          >
            {showDiag ? "Ocultar diagnóstico" : "Diagnóstico"}
          </button>
          {showDiag && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border border-white/15 bg-black/85 p-3 font-mono text-[10px] leading-relaxed text-white/80 backdrop-blur">
              <dt className="text-white/40">fonte</dt>
              <dd>{fonte.rotulo} ({fonteIdx + 1}/{allFontes.length})</dd>
              <dt className="text-white/40">provider</dt>
              <dd className="text-[#ffd900]">{fonte.provider}</dd>
              <dt className="text-white/40">servidor</dt>
              <dd className="break-all">{fonte.servidor ?? "-"}</dd>
              <dt className="text-white/40">host</dt>
              <dd className="break-all">{fonte.host ?? "-"}</dd>
              {fonte.videoId !== undefined && (<>
                <dt className="text-white/40">videoId</dt>
                <dd>{fonte.videoId}</dd>
              </>)}
              <dt className="text-white/40">sourceId</dt>
              <dd className="break-all">{fonte.id}</dd>
              <dt className="text-white/40">mídia</dt>
              <dd>{streamTipo}</dd>
              <dt className="text-white/40">rota</dt>
              <dd>
                {!streamUrl ? "-"
                  : streamUrl.startsWith("/api/player/proxy") ? "proxy Vercel"
                  : streamUrl.startsWith("/") ? "same-origin"
                  : "CDN direto"}
              </dd>
              <dt className="text-white/40">status</dt>
              <dd>{status}{recovering ? " · renovando" : ""}</dd>
              <dt className="text-white/40">nativo</dt>
              <dd>{fonte.nativo ? "sim" : "não"}</dd>
              <dt className="text-white/40">embed</dt>
              <dd className="break-all text-white/50">{fonte.embedUrl ?? "-"}</dd>
            </dl>
          )}
        </div>
      )}

      {/* Retry */}
      {showRetry && !carregamentoInicial && status !== "error" && status !== "extracting" && (
        <div className="absolute inset-0 z-[99999] flex items-center justify-center bg-black/50">
          <button
            onClick={() => {
              setShowRetry(false);
              if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
              extractRef.current(fonte?.id ?? "");
            }}
            className="flex flex-col items-center gap-3 text-white/70 hover:text-white transition-colors group"
          >
            <div className="w-16 h-16 rounded-full bg-white/10 border border-white/20 flex items-center justify-center group-hover:bg-white/20 transition-colors">
              <RotateCcw size={26} strokeWidth={1.5} />
            </div>
            <span className="text-sm font-medium">Tentar novamente</span>
          </button>
        </div>
      )}

      {/* Erro */}
      {tela === "erro" && (
        <div className="absolute inset-0 z-[99999] flex flex-col items-center justify-center bg-black/75 gap-5">
          <AlertCircle size={44} className="text-[#E50914]" strokeWidth={1.5} />
          <p className="text-white/80 text-sm max-w-xs text-center leading-relaxed">{error}</p>
          <div className="flex items-center gap-3">
            <button
              onClick={() => { void saveProgress(); router.push(conteudoTipo === "filme" ? `/filme/${conteudoId}` : `/serie/${conteudoId}`); }}
              className="flex items-center gap-2 border border-white/20 bg-white/10 text-white text-xs font-bold px-5 py-2.5 rounded-full hover:bg-white/20 transition"
            >
              <ArrowLeft size={15} /> Voltar
            </button>
            <button
              onClick={() => extract(fonte?.id ?? "")}
              className="bg-white text-black text-xs font-bold px-5 py-2.5 rounded-full hover:bg-zinc-200 transition"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      )}

      {/* Sem fontes */}
      {tela === "sem_fontes" && (
        <div className="absolute inset-0 z-[99999] flex flex-col gap-4 items-center justify-center">
          <p className="text-white/50 text-sm">Nenhuma fonte disponível</p>
          <button
            onClick={() => { void saveProgress(); router.push(conteudoTipo === "filme" ? `/filme/${conteudoId}` : `/serie/${conteudoId}`); }}
            className="flex items-center gap-2 border border-white/20 bg-white/10 text-white text-xs font-bold px-5 py-2.5 rounded-full"
          >
            <ArrowLeft size={15} /> Voltar
          </button>
        </div>
      )}

      {/* Auto-skip próximo episódio */}
      {nextEpCountdown !== null && nextUrl && (
        <div className="absolute bottom-28 right-4 z-[9999] md:bottom-32 md:right-6">
          <div className="flex items-center gap-4 bg-zinc-900/95 backdrop-blur-sm border border-white/10 rounded-2xl px-5 py-4 shadow-2xl">
            {/* Contador circular */}
            <div className="relative w-14 h-14 flex-shrink-0">
              <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                <circle cx="28" cy="28" r="22" fill="none" stroke="white" strokeOpacity="0.12" strokeWidth="3" />
                <circle
                  cx="28" cy="28" r="22" fill="none" stroke="#E50914" strokeWidth="3"
                  strokeDasharray={`${2 * Math.PI * 22}`}
                  strokeDashoffset={`${2 * Math.PI * 22 * (1 - nextEpCountdown / 30)}`}
                  strokeLinecap="round"
                  style={{ transition: "stroke-dashoffset 1s linear" }}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-white font-bold text-base tabular-nums">
                {nextEpCountdown}
              </span>
            </div>

            <div>
              <p className="text-white/40 text-[10px] uppercase tracking-wider leading-none mb-1.5">Próximo episódio</p>
              {temporada && numeroEp && (
                <p className="text-white font-semibold text-sm leading-tight mb-3">
                  T{temporada} EP{(numeroEp ?? 0) + 1}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    autoSkipDoneRef.current = true;
                    setNextEpCountdown(null);
                    nextEpCountdownActiveRef.current = false;
                    navegarEpisodioRef.current(nextUrl);
                  }}
                  className="flex items-center gap-1 bg-[#E50914] hover:bg-[#f00] text-white text-xs font-semibold px-3 py-1.5 rounded-full transition-all"
                >
                  Assistir <ChevronRight size={12} />
                </button>
                <button
                  onClick={() => {
                    autoSkipDoneRef.current = true;
                    setNextEpCountdown(null);
                    nextEpCountdownActiveRef.current = false;
                  }}
                  className="text-white/40 hover:text-white/70 text-xs transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  );
}
