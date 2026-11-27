// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/outlineLocalization.js.
const ENGLISH = {
  menuAction: "HTML structure",
  menuDescription: "Browse page sections and jump to their opening tags",
  title: "HTML structure",
  close: "Close HTML structure",
  empty: "No structural elements were found in this HTML file.",
  line: value => `Line ${value}`,
};

const SIMPLIFIED_CHINESE = {
  menuAction: "HTML 结构目录",
  menuDescription: "查看页面层级，点击条目跳到对应开始标签",
  title: "HTML 结构",
  close: "关闭 HTML 结构目录",
  empty: "当前 HTML 文件中没有可显示的结构标签。",
  line: value => `第 ${value} 行`,
};

const TRADITIONAL_CHINESE = {
  menuAction: "HTML 結構目錄",
  menuDescription: "查看頁面層級，點擊項目跳到對應開始標籤",
  title: "HTML 結構",
  close: "關閉 HTML 結構目錄",
  empty: "目前 HTML 檔案中沒有可顯示的結構標籤。",
  line: value => `第 ${value} 行`,
};

const LOCALIZATIONS = {
  de: {
    menuAction: "HTML-Struktur",
    menuDescription: "Seitenbereiche durchsuchen und zu ihren Start-Tags springen",
    title: "HTML-Struktur",
    close: "HTML-Struktur schließen",
    empty: "In dieser HTML-Datei wurden keine Strukturelemente gefunden.",
    line: value => `Zeile ${value}`,
  },
  es: {
    menuAction: "Estructura HTML",
    menuDescription: "Explorar las secciones de la página y saltar a sus etiquetas de apertura",
    title: "Estructura HTML",
    close: "Cerrar estructura HTML",
    empty: "No se encontraron elementos estructurales en este archivo HTML.",
    line: value => `Línea ${value}`,
  },
  fr: {
    menuAction: "Structure HTML",
    menuDescription: "Parcourir les sections de la page et atteindre leurs balises ouvrantes",
    title: "Structure HTML",
    close: "Fermer la structure HTML",
    empty: "Aucun élément structurel n’a été trouvé dans ce fichier HTML.",
    line: value => `Ligne ${value}`,
  },
  it: {
    menuAction: "Struttura HTML",
    menuDescription: "Esplora le sezioni della pagina e vai ai rispettivi tag di apertura",
    title: "Struttura HTML",
    close: "Chiudi struttura HTML",
    empty: "Nessun elemento strutturale trovato in questo file HTML.",
    line: value => `Riga ${value}`,
  },
  ja: {
    menuAction: "HTML 構造",
    menuDescription: "ページ構造を確認し、開始タグへ移動",
    title: "HTML 構造",
    close: "HTML 構造を閉じる",
    empty: "この HTML ファイルには表示できる構造要素がありません。",
    line: value => `${value} 行目`,
  },
  ko: {
    menuAction: "HTML 구조",
    menuDescription: "페이지 구역을 살펴보고 시작 태그로 이동",
    title: "HTML 구조",
    close: "HTML 구조 닫기",
    empty: "이 HTML 파일에서 구조 요소를 찾지 못했습니다.",
    line: value => `${value}행`,
  },
  pt: {
    menuAction: "Estrutura HTML",
    menuDescription: "Explorar as seções da página e ir para as tags de abertura",
    title: "Estrutura HTML",
    close: "Fechar estrutura HTML",
    empty: "Nenhum elemento estrutural foi encontrado neste arquivo HTML.",
    line: value => `Linha ${value}`,
  },
  ru: {
    menuAction: "Структура HTML",
    menuDescription: "Просмотреть разделы страницы и перейти к открывающим тегам",
    title: "Структура HTML",
    close: "Закрыть структуру HTML",
    empty: "В этом HTML-файле не найдены структурные элементы.",
    line: value => `Строка ${value}`,
  },
  sv: {
    menuAction: "HTML-struktur",
    menuDescription: "Bläddra bland sidans avsnitt och gå till deras starttaggar",
    title: "HTML-struktur",
    close: "Stäng HTML-struktur",
    empty: "Inga strukturelement hittades i den här HTML-filen.",
    line: value => `Rad ${value}`,
  },
};

export function resolveHTMLOutlineLocalization(languages = browserLanguages()) {
  const values = Array.isArray(languages) ? languages : [languages];
  for (const value of values) {
    const normalized = String(value || "").trim().toLowerCase().replace(/_/gu, "-");
    if (normalized.startsWith("zh-tw") || normalized.startsWith("zh-hk") || normalized.startsWith("zh-mo") || normalized.startsWith("zh-hant")) {
      return TRADITIONAL_CHINESE;
    }
    if (normalized.startsWith("zh")) return SIMPLIFIED_CHINESE;
    const base = normalized.split("-")[0];
    if (LOCALIZATIONS[base]) return LOCALIZATIONS[base];
  }
  return ENGLISH;
}

function browserLanguages() {
  const nav = globalThis.navigator;
  return Array.isArray(nav?.languages) && nav.languages.length > 0
    ? nav.languages
    : nav?.language || "en";
}
