// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/markdown/actionLocalization.js.
// Original compatibility labels; the application UI resolves its own active locale.
const DEFAULT_LOCALIZATION = {
  lineLabel: "Line",
  codeLanguageLabelPrefix: "Set language to",
  actions: {
    "inline.bold": "Bold",
    "inline.italic": "Italic",
    "link.insert": "Insert Link...",
    "link.edit": "Edit Link...",
    "quote.toggle": "Toggle Quote",
    "list.unordered": "Make Unordered List",
    "list.ordered": "Make Ordered List",
    "list.task": "Make Task List",
    "table.insert": "Insert Table",
    "table.resize": "Resize Table...",
    "code.insertBlock": "Insert Code Block",
    "thematicBreak.insert": "Insert Divider",
    "image.insert": "Insert Image...",
    "image.insertHosted": "Insert Hosted Image Link...",
    "image.uploadLocal": "Upload and Replace Local Images via PicGo...",
    "image.restoreLocal": "Replace with Local Source Image",
    "image.edit": "Edit Image...",
    "ai.humanize": "Humanize...",
    "document.inspect": "Inspect Markdown...",
    "document.exportDocx": "Export as DOCX...",
    "image.cleanupUnused": "Clean Unused Images...",
    "heading.up": "Promote Heading",
    "heading.down": "Demote Heading",
    "task.toggle": "Toggle Task State",
    "table.format": "Format Table",
    "code.language.markdown": "Set language to markdown",
    "code.language.javascript": "Set language to javascript",
    "code.language.swift": "Set language to swift",
    "code.language.mermaid": "Set language to mermaid",
  },
};

const LOCALIZATIONS = {
  en: DEFAULT_LOCALIZATION,
  zh: {
    lineLabel: "行",
    codeLanguageLabelPrefix: "语言设为",
    actions: {
      "inline.bold": "加粗",
      "inline.italic": "斜体",
      "link.insert": "插入链接...",
      "link.edit": "编辑链接...",
      "quote.toggle": "切换引用",
      "list.unordered": "设为无序列表",
      "list.ordered": "设为有序列表",
      "list.task": "设为任务列表",
      "table.insert": "插入表格",
      "table.resize": "调整表格...",
      "code.insertBlock": "插入代码块",
      "thematicBreak.insert": "插入分割线",
      "image.insert": "插入图片...",
      "image.insertHosted": "插入图床链接...",
      "image.uploadLocal": "通过 PicGo 上传并替换本地图片...",
      "image.restoreLocal": "使用本地图片替换",
      "image.edit": "编辑图片...",
      "ai.humanize": "去 AI 化...",
      "document.inspect": "全面检查 Markdown...",
      "document.exportDocx": "导出知乎、小红书DOCX",
      "image.cleanupUnused": "清理未引用图片...",
      "heading.up": "标题升一级",
      "heading.down": "标题降一级",
      "task.toggle": "切换任务完成状态",
      "table.format": "格式化表格",
      "code.language.markdown": "语言设为 markdown",
      "code.language.javascript": "语言设为 javascript",
      "code.language.swift": "语言设为 swift",
      "code.language.mermaid": "语言设为 mermaid",
    },
  },
  "zh-hans": null,
  "zh-hant": {
    lineLabel: "行",
    codeLanguageLabelPrefix: "語言設為",
    actions: {
      "inline.bold": "粗體",
      "inline.italic": "斜體",
      "link.insert": "插入連結...",
      "link.edit": "編輯連結...",
      "quote.toggle": "切換引用",
      "list.unordered": "設為無序列表",
      "list.ordered": "設為有序列表",
      "list.task": "設為任務列表",
      "table.insert": "插入表格",
      "table.resize": "調整表格...",
      "code.insertBlock": "插入程式碼區塊",
      "thematicBreak.insert": "插入分隔線",
      "image.insert": "插入圖片...",
      "image.insertHosted": "插入圖床連結...",
      "image.uploadLocal": "透過 PicGo 上傳並替換本機圖片...",
      "image.restoreLocal": "使用本機圖片替換",
      "image.edit": "編輯圖片...",
      "ai.humanize": "去 AI 化...",
      "document.inspect": "全面檢查 Markdown...",
      "document.exportDocx": "匯出為 DOCX...",
      "image.cleanupUnused": "清理未引用圖片...",
      "heading.up": "標題升一級",
      "heading.down": "標題降一級",
      "task.toggle": "切換任務完成狀態",
      "table.format": "格式化表格",
      "code.language.markdown": "語言設為 markdown",
      "code.language.javascript": "語言設為 javascript",
      "code.language.swift": "語言設為 swift",
      "code.language.mermaid": "語言設為 mermaid",
    },
  },
  de: {
    lineLabel: "Zeile",
    codeLanguageLabelPrefix: "Sprache auf",
    codeLanguageLabelSuffix: " setzen",
    actions: {
      "inline.bold": "Fett",
      "inline.italic": "Kursiv",
      "quote.toggle": "Zitat umschalten",
      "list.unordered": "Als ungeordnete Liste",
      "list.ordered": "Als geordnete Liste",
      "list.task": "Als Aufgabenliste",
      "table.insert": "Tabelle einfügen",
      "table.resize": "Tabellengröße ändern...",
      "image.insert": "Bild einfügen...",
      "image.insertHosted": "Gehosteten Bildlink einfügen...",
      "image.uploadLocal": "Lokale Bilder per PicGo hochladen und ersetzen...",
      "ai.humanize": "Natürlich formulieren...",
      "document.inspect": "Markdown vollständig prüfen...",
      "document.exportDocx": "Als DOCX exportieren...",
      "image.cleanupUnused": "Nicht verwendete Bilder bereinigen...",
      "heading.up": "Überschrift höher stufen",
      "heading.down": "Überschrift tiefer stufen",
      "task.toggle": "Aufgabenstatus umschalten",
      "table.format": "Tabelle formatieren",
      "code.language.markdown": "Sprache auf markdown setzen",
      "code.language.javascript": "Sprache auf javascript setzen",
      "code.language.swift": "Sprache auf swift setzen",
      "code.language.mermaid": "Sprache auf mermaid setzen",
    },
  },
  es: {
    lineLabel: "Línea",
    codeLanguageLabelPrefix: "Cambiar lenguaje a",
    actions: {
      "inline.bold": "Negrita",
      "inline.italic": "Cursiva",
      "quote.toggle": "Alternar cita",
      "list.unordered": "Convertir en lista sin ordenar",
      "list.ordered": "Convertir en lista ordenada",
      "list.task": "Convertir en lista de tareas",
      "table.insert": "Insertar tabla",
      "table.resize": "Redimensionar tabla...",
      "image.insert": "Insertar imagen...",
      "image.insertHosted": "Insertar enlace de imagen alojada...",
      "image.uploadLocal": "Subir y reemplazar imágenes locales con PicGo...",
      "ai.humanize": "Humanizar...",
      "document.inspect": "Revisar Markdown...",
      "document.exportDocx": "Exportar como DOCX...",
      "image.cleanupUnused": "Limpiar imágenes no usadas...",
      "heading.up": "Subir nivel de título",
      "heading.down": "Bajar nivel de título",
      "task.toggle": "Alternar estado de tarea",
      "table.format": "Formatear tabla",
      "code.language.markdown": "Cambiar lenguaje a markdown",
      "code.language.javascript": "Cambiar lenguaje a javascript",
      "code.language.swift": "Cambiar lenguaje a swift",
      "code.language.mermaid": "Cambiar lenguaje a mermaid",
    },
  },
  fr: {
    lineLabel: "Ligne",
    codeLanguageLabelPrefix: "Définir le langage sur",
    actions: {
      "inline.bold": "Gras",
      "inline.italic": "Italique",
      "quote.toggle": "Basculer la citation",
      "list.unordered": "Convertir en liste non ordonnée",
      "list.ordered": "Convertir en liste ordonnée",
      "list.task": "Convertir en liste de tâches",
      "table.insert": "Insérer un tableau",
      "table.resize": "Redimensionner le tableau...",
      "image.insert": "Insérer une image...",
      "image.insertHosted": "Insérer un lien d’image hébergée...",
      "image.uploadLocal": "Téléverser et remplacer les images locales via PicGo...",
      "ai.humanize": "Humaniser...",
      "document.inspect": "Vérifier le Markdown...",
      "document.exportDocx": "Exporter en DOCX...",
      "image.cleanupUnused": "Nettoyer les images inutilisées...",
      "heading.up": "Promouvoir le titre",
      "heading.down": "Rétrograder le titre",
      "task.toggle": "Basculer l’état de la tâche",
      "table.format": "Formater le tableau",
      "code.language.markdown": "Définir le langage sur markdown",
      "code.language.javascript": "Définir le langage sur javascript",
      "code.language.swift": "Définir le langage sur swift",
      "code.language.mermaid": "Définir le langage sur mermaid",
    },
  },
  it: {
    lineLabel: "Riga",
    codeLanguageLabelPrefix: "Imposta linguaggio su",
    actions: {
      "inline.bold": "Grassetto",
      "inline.italic": "Corsivo",
      "quote.toggle": "Attiva/disattiva citazione",
      "list.unordered": "Converti in elenco puntato",
      "list.ordered": "Converti in elenco numerato",
      "list.task": "Converti in elenco attività",
      "table.insert": "Inserisci tabella",
      "table.resize": "Ridimensiona tabella...",
      "image.insert": "Inserisci immagine...",
      "image.insertHosted": "Inserisci link immagine ospitata...",
      "image.uploadLocal": "Carica e sostituisci immagini locali con PicGo...",
      "ai.humanize": "Umanizza...",
      "document.inspect": "Controlla Markdown...",
      "document.exportDocx": "Esporta come DOCX...",
      "image.cleanupUnused": "Pulisci immagini non usate...",
      "heading.up": "Aumenta livello titolo",
      "heading.down": "Riduci livello titolo",
      "task.toggle": "Attiva/disattiva stato attività",
      "table.format": "Formatta tabella",
      "code.language.markdown": "Imposta linguaggio su markdown",
      "code.language.javascript": "Imposta linguaggio su javascript",
      "code.language.swift": "Imposta linguaggio su swift",
      "code.language.mermaid": "Imposta linguaggio su mermaid",
    },
  },
  ja: {
    lineLabel: "行",
    codeLanguageLabelPrefix: "言語を",
    codeLanguageLabelSuffix: " に設定",
    actions: {
      "inline.bold": "太字",
      "inline.italic": "斜体",
      "quote.toggle": "引用を切り替え",
      "list.unordered": "箇条書きにする",
      "list.ordered": "番号付きリストにする",
      "list.task": "タスクリストにする",
      "table.insert": "表を挿入",
      "table.resize": "表のサイズを変更...",
      "image.insert": "画像を挿入...",
      "image.insertHosted": "ホスト画像リンクを挿入...",
      "image.uploadLocal": "PicGoでローカル画像をアップロードして置換...",
      "ai.humanize": "自然な文にする...",
      "document.inspect": "Markdownを全面チェック...",
      "document.exportDocx": "DOCXとしてエクスポート...",
      "image.cleanupUnused": "未使用画像を整理...",
      "heading.up": "見出しレベルを上げる",
      "heading.down": "見出しレベルを下げる",
      "task.toggle": "タスク状態を切り替え",
      "table.format": "表を整形",
      "code.language.markdown": "言語を markdown に設定",
      "code.language.javascript": "言語を javascript に設定",
      "code.language.swift": "言語を swift に設定",
      "code.language.mermaid": "言語を mermaid に設定",
    },
  },
  ko: {
    lineLabel: "줄",
    codeLanguageLabelPrefix: "언어를",
    codeLanguageLabelSuffix: "으로 설정",
    actions: {
      "inline.bold": "굵게",
      "inline.italic": "기울임",
      "quote.toggle": "인용 전환",
      "list.unordered": "글머리 기호 목록으로",
      "list.ordered": "번호 목록으로",
      "list.task": "작업 목록으로",
      "table.insert": "표 삽입",
      "table.resize": "표 크기 조정...",
      "image.insert": "이미지 삽입...",
      "image.insertHosted": "호스팅 이미지 링크 삽입...",
      "image.uploadLocal": "PicGo로 로컬 이미지 업로드 및 교체...",
      "ai.humanize": "자연스럽게 다듬기...",
      "document.inspect": "Markdown 전체 검사...",
      "document.exportDocx": "DOCX로 내보내기...",
      "image.cleanupUnused": "사용하지 않는 이미지 정리...",
      "heading.up": "제목 수준 올리기",
      "heading.down": "제목 수준 내리기",
      "task.toggle": "작업 상태 전환",
      "table.format": "표 서식 지정",
      "code.language.markdown": "언어를 markdown으로 설정",
      "code.language.javascript": "언어를 javascript로 설정",
      "code.language.swift": "언어를 swift로 설정",
      "code.language.mermaid": "언어를 mermaid로 설정",
    },
  },
  pt: {
    lineLabel: "Linha",
    codeLanguageLabelPrefix: "Definir linguagem como",
    actions: {
      "inline.bold": "Negrito",
      "inline.italic": "Itálico",
      "quote.toggle": "Alternar citação",
      "list.unordered": "Converter em lista não ordenada",
      "list.ordered": "Converter em lista ordenada",
      "list.task": "Converter em lista de tarefas",
      "table.insert": "Inserir tabela",
      "table.resize": "Redimensionar tabela...",
      "image.insert": "Inserir imagem...",
      "image.insertHosted": "Inserir link de imagem hospedada...",
      "image.uploadLocal": "Enviar e substituir imagens locais via PicGo...",
      "ai.humanize": "Humanizar...",
      "document.inspect": "Verificar Markdown...",
      "document.exportDocx": "Exportar como DOCX...",
      "image.cleanupUnused": "Limpar imagens não usadas...",
      "heading.up": "Promover título",
      "heading.down": "Rebaixar título",
      "task.toggle": "Alternar estado da tarefa",
      "table.format": "Formatar tabela",
      "code.language.markdown": "Definir linguagem como markdown",
      "code.language.javascript": "Definir linguagem como javascript",
      "code.language.swift": "Definir linguagem como swift",
      "code.language.mermaid": "Definir linguagem como mermaid",
    },
  },
  ru: {
    lineLabel: "Строка",
    codeLanguageLabelPrefix: "Установить язык",
    actions: {
      "inline.bold": "Полужирный",
      "inline.italic": "Курсив",
      "quote.toggle": "Переключить цитату",
      "list.unordered": "Сделать маркированным списком",
      "list.ordered": "Сделать нумерованным списком",
      "list.task": "Сделать списком задач",
      "table.insert": "Вставить таблицу",
      "table.resize": "Изменить размер таблицы...",
      "image.insert": "Вставить изображение...",
      "image.insertHosted": "Вставить ссылку на изображение...",
      "image.uploadLocal": "Загрузить и заменить локальные изображения через PicGo...",
      "ai.humanize": "Очеловечить...",
      "document.inspect": "Полностью проверить Markdown...",
      "document.exportDocx": "Экспортировать как DOCX...",
      "image.cleanupUnused": "Очистить неиспользуемые изображения...",
      "heading.up": "Повысить уровень заголовка",
      "heading.down": "Понизить уровень заголовка",
      "task.toggle": "Переключить состояние задачи",
      "table.format": "Форматировать таблицу",
      "code.language.markdown": "Установить язык markdown",
      "code.language.javascript": "Установить язык javascript",
      "code.language.swift": "Установить язык swift",
      "code.language.mermaid": "Установить язык mermaid",
    },
  },
  sv: {
    lineLabel: "Rad",
    codeLanguageLabelPrefix: "Ange språk som",
    actions: {
      "inline.bold": "Fet",
      "inline.italic": "Kursiv",
      "quote.toggle": "Växla citat",
      "list.unordered": "Gör till punktlista",
      "list.ordered": "Gör till numrerad lista",
      "list.task": "Gör till uppgiftslista",
      "table.insert": "Infoga tabell",
      "table.resize": "Ändra tabellstorlek...",
      "image.insert": "Infoga bild...",
      "image.insertHosted": "Infoga värdbildslänk...",
      "image.uploadLocal": "Ladda upp och ersätt lokala bilder via PicGo...",
      "ai.humanize": "Humanisera...",
      "document.inspect": "Kontrollera Markdown...",
      "document.exportDocx": "Exportera som DOCX...",
      "image.cleanupUnused": "Rensa oanvända bilder...",
      "heading.up": "Höj rubriknivå",
      "heading.down": "Sänk rubriknivå",
      "task.toggle": "Växla uppgiftsstatus",
      "table.format": "Formatera tabell",
      "code.language.markdown": "Ange språk som markdown",
      "code.language.javascript": "Ange språk som javascript",
      "code.language.swift": "Ange språk som swift",
      "code.language.mermaid": "Ange språk som mermaid",
    },
  },
};

LOCALIZATIONS["zh-hans"] = LOCALIZATIONS.zh;


export function localizeMarkdownActions(actions, languages = browserLanguages()) {
  const localization = resolveMarkdownActionLocalization(languages);
  return actions.map((action) => ({
    ...action,
    label: markdownActionLabel(action.id, localization.actions[action.id] || action.label, localization),
  }));
}

function markdownActionLabel(actionID, label, localization) {
  if (actionID.startsWith("code.language.") && !localization.actions[actionID]) {
    const languageID = actionID.slice("code.language.".length);
    if (languageID) {
      const prefix = localization.codeLanguageLabelPrefix || DEFAULT_LOCALIZATION.codeLanguageLabelPrefix;
      const suffix = localization.codeLanguageLabelSuffix || "";
      return `${prefix} ${languageID}${suffix}`;
    }
  }
  return label;
}

export function resolveMarkdownActionLocalization(languages = browserLanguages()) {
  for (const candidate of languageCandidates(languages)) {
    const localization = LOCALIZATIONS[candidate];
    if (localization) {
      return localization;
    }
  }
  return DEFAULT_LOCALIZATION;
}

function browserLanguages() {
  const nav = globalThis.navigator;
  if (Array.isArray(nav?.languages) && nav.languages.length > 0) {
    return nav.languages;
  }
  return nav?.language || "en";
}

function languageCandidates(languages) {
  const values = Array.isArray(languages) ? languages : [languages];
  const candidates = [];

  for (const value of values) {
    const normalized = String(value || "").trim().toLowerCase().replace(/_/gu, "-");
    if (!normalized) {
      continue;
    }

    candidates.push(normalized);

    if (normalized.startsWith("zh-cn") || normalized.startsWith("zh-sg")) {
      candidates.push("zh-hans");
    } else if (
      normalized.startsWith("zh-tw") ||
      normalized.startsWith("zh-hk") ||
      normalized.startsWith("zh-mo")
    ) {
      candidates.push("zh-hant");
    }

    const base = normalized.split("-")[0];
    if (base && base !== normalized) {
      candidates.push(base);
    }
  }

  return candidates;
}
