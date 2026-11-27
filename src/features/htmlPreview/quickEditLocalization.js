// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/quickEditLocalization.js.
const ENGLISH = {
  menuAction: "Quick edit",
  menuDescription: "Wrap selected text or insert common HTML code",
  title: "HTML quick edit",
  back: "Back to HTML tools",
  groups: {
    wrap: "Wrap selected text",
    insert: "Insert common code",
  },
  actions: {
    "wrap.div": "Container",
    "wrap.p": "Paragraph",
    "wrap.span": "Inline area",
    "wrap.strong": "Important text",
    "wrap.link": "Link",
    "wrap.comment": "Comment",
    "insert.image": "Image",
    "insert.stylesheet": "Style sheet",
    "insert.script": "Script",
    "insert.viewport": "Phone layout",
  },
};

const SIMPLIFIED_CHINESE = {
  menuAction: "HTML 快捷编辑",
  menuDescription: "包裹选中内容，或插入常用 HTML 代码",
  title: "HTML 快捷编辑",
  back: "返回 HTML 工具",
  groups: {
    wrap: "包裹选中内容",
    insert: "插入常用代码",
  },
  actions: {
    "wrap.div": "容器",
    "wrap.p": "段落",
    "wrap.span": "行内区域",
    "wrap.strong": "强调文字",
    "wrap.link": "链接",
    "wrap.comment": "注释",
    "insert.image": "图片",
    "insert.stylesheet": "样式表",
    "insert.script": "脚本",
    "insert.viewport": "手机适配",
  },
};

const TRADITIONAL_CHINESE = {
  menuAction: "HTML 快速編輯",
  menuDescription: "包裹選取內容，或插入常用 HTML 程式碼",
  title: "HTML 快速編輯",
  back: "返回 HTML 工具",
  groups: {
    wrap: "包裹選取內容",
    insert: "插入常用程式碼",
  },
  actions: {
    "wrap.div": "容器",
    "wrap.p": "段落",
    "wrap.span": "行內區域",
    "wrap.strong": "強調文字",
    "wrap.link": "連結",
    "wrap.comment": "註解",
    "insert.image": "圖片",
    "insert.stylesheet": "樣式表",
    "insert.script": "指令碼",
    "insert.viewport": "手機版面",
  },
};

const LOCALIZATIONS = {
  de: {
    menuAction: "HTML-Schnellbearbeitung",
    menuDescription: "Ausgewählten Text umschließen oder häufigen HTML-Code einfügen",
    title: "HTML-Schnellbearbeitung",
    back: "Zurück zu den HTML-Werkzeugen",
    groups: { wrap: "Ausgewählten Text umschließen", insert: "Häufigen Code einfügen" },
    actions: {
      "wrap.div": "Container", "wrap.p": "Absatz", "wrap.span": "Inline-Bereich",
      "wrap.strong": "Wichtiger Text", "wrap.link": "Link", "wrap.comment": "Kommentar",
      "insert.image": "Bild", "insert.stylesheet": "Stylesheet", "insert.script": "Skript",
      "insert.viewport": "Mobilansicht",
    },
  },
  es: {
    menuAction: "Edición rápida de HTML",
    menuDescription: "Envolver el texto seleccionado o insertar código HTML habitual",
    title: "Edición rápida de HTML",
    back: "Volver a las herramientas HTML",
    groups: { wrap: "Envolver texto seleccionado", insert: "Insertar código habitual" },
    actions: {
      "wrap.div": "Contenedor", "wrap.p": "Párrafo", "wrap.span": "Área en línea",
      "wrap.strong": "Texto importante", "wrap.link": "Enlace", "wrap.comment": "Comentario",
      "insert.image": "Imagen", "insert.stylesheet": "Hoja de estilos", "insert.script": "Script",
      "insert.viewport": "Diseño para móvil",
    },
  },
  fr: {
    menuAction: "Modification HTML rapide",
    menuDescription: "Encadrer le texte sélectionné ou insérer du code HTML courant",
    title: "Modification HTML rapide",
    back: "Retour aux outils HTML",
    groups: { wrap: "Encadrer le texte sélectionné", insert: "Insérer du code courant" },
    actions: {
      "wrap.div": "Conteneur", "wrap.p": "Paragraphe", "wrap.span": "Zone en ligne",
      "wrap.strong": "Texte important", "wrap.link": "Lien", "wrap.comment": "Commentaire",
      "insert.image": "Image", "insert.stylesheet": "Feuille de style", "insert.script": "Script",
      "insert.viewport": "Mise en page mobile",
    },
  },
  it: {
    menuAction: "Modifica HTML rapida",
    menuDescription: "Racchiudi il testo selezionato o inserisci codice HTML comune",
    title: "Modifica HTML rapida",
    back: "Torna agli strumenti HTML",
    groups: { wrap: "Racchiudi il testo selezionato", insert: "Inserisci codice comune" },
    actions: {
      "wrap.div": "Contenitore", "wrap.p": "Paragrafo", "wrap.span": "Area in linea",
      "wrap.strong": "Testo importante", "wrap.link": "Collegamento", "wrap.comment": "Commento",
      "insert.image": "Immagine", "insert.stylesheet": "Foglio di stile", "insert.script": "Script",
      "insert.viewport": "Layout per telefono",
    },
  },
  ja: {
    menuAction: "HTML クイック編集",
    menuDescription: "選択範囲を囲むか、よく使う HTML コードを挿入",
    title: "HTML クイック編集",
    back: "HTML ツールに戻る",
    groups: { wrap: "選択範囲を囲む", insert: "よく使うコードを挿入" },
    actions: {
      "wrap.div": "コンテナ", "wrap.p": "段落", "wrap.span": "インライン領域",
      "wrap.strong": "重要なテキスト", "wrap.link": "リンク", "wrap.comment": "コメント",
      "insert.image": "画像", "insert.stylesheet": "スタイルシート", "insert.script": "スクリプト",
      "insert.viewport": "モバイル表示",
    },
  },
  ko: {
    menuAction: "HTML 빠른 편집",
    menuDescription: "선택한 텍스트를 감싸거나 자주 쓰는 HTML 코드 삽입",
    title: "HTML 빠른 편집",
    back: "HTML 도구로 돌아가기",
    groups: { wrap: "선택한 텍스트 감싸기", insert: "자주 쓰는 코드 삽입" },
    actions: {
      "wrap.div": "컨테이너", "wrap.p": "문단", "wrap.span": "인라인 영역",
      "wrap.strong": "중요한 텍스트", "wrap.link": "링크", "wrap.comment": "주석",
      "insert.image": "이미지", "insert.stylesheet": "스타일시트", "insert.script": "스크립트",
      "insert.viewport": "모바일 레이아웃",
    },
  },
  pt: {
    menuAction: "Edição rápida de HTML",
    menuDescription: "Envolver o texto selecionado ou inserir código HTML comum",
    title: "Edição rápida de HTML",
    back: "Voltar às ferramentas HTML",
    groups: { wrap: "Envolver texto selecionado", insert: "Inserir código comum" },
    actions: {
      "wrap.div": "Contêiner", "wrap.p": "Parágrafo", "wrap.span": "Área em linha",
      "wrap.strong": "Texto importante", "wrap.link": "Link", "wrap.comment": "Comentário",
      "insert.image": "Imagem", "insert.stylesheet": "Folha de estilo", "insert.script": "Script",
      "insert.viewport": "Layout para celular",
    },
  },
  ru: {
    menuAction: "Быстрое редактирование HTML",
    menuDescription: "Обернуть выделенный текст или вставить часто используемый HTML-код",
    title: "Быстрое редактирование HTML",
    back: "Назад к инструментам HTML",
    groups: { wrap: "Обернуть выделенный текст", insert: "Вставить часто используемый код" },
    actions: {
      "wrap.div": "Контейнер", "wrap.p": "Абзац", "wrap.span": "Строчная область",
      "wrap.strong": "Важный текст", "wrap.link": "Ссылка", "wrap.comment": "Комментарий",
      "insert.image": "Изображение", "insert.stylesheet": "Таблица стилей", "insert.script": "Скрипт",
      "insert.viewport": "Мобильная разметка",
    },
  },
  sv: {
    menuAction: "Snabbredigera HTML",
    menuDescription: "Omslut markerad text eller infoga vanlig HTML-kod",
    title: "Snabbredigera HTML",
    back: "Tillbaka till HTML-verktyg",
    groups: { wrap: "Omslut markerad text", insert: "Infoga vanlig kod" },
    actions: {
      "wrap.div": "Behållare", "wrap.p": "Stycke", "wrap.span": "Textområde",
      "wrap.strong": "Viktig text", "wrap.link": "Länk", "wrap.comment": "Kommentar",
      "insert.image": "Bild", "insert.stylesheet": "Stilmall", "insert.script": "Skript",
      "insert.viewport": "Mobillayout",
    },
  },
};

export function resolveHTMLQuickEditLocalization(languages = browserLanguages()) {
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
