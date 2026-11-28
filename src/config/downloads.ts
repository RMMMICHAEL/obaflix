/**
 * Endereços da Google Play e dos instaladores.
 *
 * Ponto único de alteração. Os instaladores diretos vivem no Cloudflare R2, servidos por
 * `app.obaflix.online` — nada é hospedado nem passa por proxy na Vercel.
 *
 * O padrão fica no código de propósito: é o link que está publicado hoje, e
 * uma variável esquecida no painel não pode derrubar o botão de download. As
 * variáveis de ambiente continuam vencendo quando presentes, para trocar de
 * versão sem deploy.
 *
 * Ao subir uma versão nova: mude a URL, a versão e o tamanho juntos. O tamanho
 * é o `Content-Length` real do arquivo — quem baixa em rede móvel decide por
 * ele.
 */
export type Instalador = {
  url: string;
  versao: string;
  tamanho: string;
};

const ou = (valor: string | undefined, padrao: string) => (valor ?? "").trim() || padrao;

/** Canal oficial do Android mobile; variaveis antigas de APK nao podem sobrescrever. */
export const GOOGLE_PLAY_ANDROID_URL = "https://play.google.com/store/apps/details?id=com.obaflix";

export const INSTALADORES = {
  android: {
    url: GOOGLE_PLAY_ANDROID_URL,
    versao: "Google Play",
    tamanho: "",
  },
  androidTv: {
    url: ou(process.env.NEXT_PUBLIC_DOWNLOAD_ANDROID_TV, "https://app.obaflix.online/Obaflix-TV-0.7.32.apk"),
    versao: ou(process.env.NEXT_PUBLIC_DOWNLOAD_ANDROID_TV_VERSAO, "Versão 0.7.32"),
    tamanho: ou(process.env.NEXT_PUBLIC_DOWNLOAD_ANDROID_TV_TAMANHO, "5,1 MB"),
  },
  windows: {
    url: ou(
      process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS,
      "https://app.obaflix.online/Obaflix-Setup-1.0.16.exe",
    ),
    versao: ou(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_VERSAO, "Versão 1.0.16"),
    tamanho: ou(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_TAMANHO, "116,4 MB"),
  },
  /**
   * Instalador Windows Cortes homologado; configuração compartilhada com o e-mail.
   */
  windowsCortes: {
    url: ou(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_CORTES, "https://app.obaflix.online/Obaflix-Setup-1.0.16.exe"),
    versao: ou(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_CORTES_VERSAO, "Versão 1.0.16"),
    tamanho: ou(process.env.NEXT_PUBLIC_DOWNLOAD_WINDOWS_CORTES_TAMANHO, ""),
  },
} satisfies Record<string, Instalador>;

/** Código do app na loja do Downloader (AFTV News), para Android TV / TV Box. */
export const CODIGO_DOWNLOADER = "9958977";
