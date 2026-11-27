// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/errorPanelLocalization.js.
const ENGLISH = {
  menuAction: "Preview errors",
  menuDescription: "Show script errors and resources that failed to load",
  title: "Preview errors",
  close: "Close preview errors",
  clear: "Clear",
  empty: "No preview errors have been captured.",
  repeated: count => `${count} times`,
  location: (line, column) => column ? `Line ${line}, column ${column}` : `Line ${line}`,
  kinds: {
    runtime: "Script",
    promise: "Promise",
    resource: "Resource",
  },
};

const SIMPLIFIED_CHINESE = {
  menuAction: "预览错误面板",
  menuDescription: "显示页面脚本错误和加载失败的图片、样式、脚本",
  title: "预览错误",
  close: "关闭预览错误面板",
  clear: "清空",
  empty: "暂未捕获到预览错误。",
  repeated: count => `出现 ${count} 次`,
  location: (line, column) => column ? `第 ${line} 行，第 ${column} 列` : `第 ${line} 行`,
  kinds: {
    runtime: "脚本",
    promise: "Promise",
    resource: "资源",
  },
};

const TRADITIONAL_CHINESE = {
  menuAction: "預覽錯誤面板",
  menuDescription: "顯示頁面指令碼錯誤和載入失敗的圖片、樣式、指令碼",
  title: "預覽錯誤",
  close: "關閉預覽錯誤面板",
  clear: "清除",
  empty: "尚未擷取到預覽錯誤。",
  repeated: count => `出現 ${count} 次`,
  location: (line, column) => column ? `第 ${line} 行，第 ${column} 欄` : `第 ${line} 行`,
  kinds: {
    runtime: "指令碼",
    promise: "Promise",
    resource: "資源",
  },
};

const LOCALIZATIONS = {
  de: {
    menuAction: "Vorschaufehler",
    menuDescription: "Skriptfehler und nicht geladene Ressourcen anzeigen",
    title: "Vorschaufehler",
    close: "Vorschaufehler schließen",
    clear: "Leeren",
    empty: "Es wurden keine Vorschaufehler erfasst.",
    repeated: count => `${count}-mal`,
    location: (line, column) => column ? `Zeile ${line}, Spalte ${column}` : `Zeile ${line}`,
    kinds: { runtime: "Skript", promise: "Promise", resource: "Ressource" },
  },
  es: {
    menuAction: "Errores de vista previa",
    menuDescription: "Mostrar errores de scripts y recursos que no se pudieron cargar",
    title: "Errores de vista previa",
    close: "Cerrar errores de vista previa",
    clear: "Borrar",
    empty: "No se han capturado errores de vista previa.",
    repeated: count => `${count} veces`,
    location: (line, column) => column ? `Línea ${line}, columna ${column}` : `Línea ${line}`,
    kinds: { runtime: "Script", promise: "Promesa", resource: "Recurso" },
  },
  fr: {
    menuAction: "Erreurs d’aperçu",
    menuDescription: "Afficher les erreurs de script et les ressources non chargées",
    title: "Erreurs d’aperçu",
    close: "Fermer les erreurs d’aperçu",
    clear: "Effacer",
    empty: "Aucune erreur d’aperçu n’a été détectée.",
    repeated: count => `${count} fois`,
    location: (line, column) => column ? `Ligne ${line}, colonne ${column}` : `Ligne ${line}`,
    kinds: { runtime: "Script", promise: "Promesse", resource: "Ressource" },
  },
  it: {
    menuAction: "Errori di anteprima",
    menuDescription: "Mostra gli errori degli script e le risorse che non sono state caricate",
    title: "Errori di anteprima",
    close: "Chiudi errori di anteprima",
    clear: "Cancella",
    empty: "Non sono stati rilevati errori di anteprima.",
    repeated: count => `${count} volte`,
    location: (line, column) => column ? `Riga ${line}, colonna ${column}` : `Riga ${line}`,
    kinds: { runtime: "Script", promise: "Promise", resource: "Risorsa" },
  },
  ja: {
    menuAction: "プレビューエラー",
    menuDescription: "スクリプトエラーと読み込みに失敗したリソースを表示",
    title: "プレビューエラー",
    close: "プレビューエラーを閉じる",
    clear: "消去",
    empty: "プレビューエラーは検出されていません。",
    repeated: count => `${count} 回`,
    location: (line, column) => column ? `${line} 行 ${column} 列` : `${line} 行`,
    kinds: { runtime: "スクリプト", promise: "Promise", resource: "リソース" },
  },
  ko: {
    menuAction: "미리보기 오류",
    menuDescription: "스크립트 오류와 불러오지 못한 리소스 표시",
    title: "미리보기 오류",
    close: "미리보기 오류 닫기",
    clear: "지우기",
    empty: "감지된 미리보기 오류가 없습니다.",
    repeated: count => `${count}회`,
    location: (line, column) => column ? `${line}행 ${column}열` : `${line}행`,
    kinds: { runtime: "스크립트", promise: "Promise", resource: "리소스" },
  },
  pt: {
    menuAction: "Erros da pré-visualização",
    menuDescription: "Mostrar erros de scripts e recursos que não foram carregados",
    title: "Erros da pré-visualização",
    close: "Fechar erros da pré-visualização",
    clear: "Limpar",
    empty: "Nenhum erro de pré-visualização foi capturado.",
    repeated: count => `${count} vezes`,
    location: (line, column) => column ? `Linha ${line}, coluna ${column}` : `Linha ${line}`,
    kinds: { runtime: "Script", promise: "Promessa", resource: "Recurso" },
  },
  ru: {
    menuAction: "Ошибки предпросмотра",
    menuDescription: "Показать ошибки скриптов и ресурсы, которые не удалось загрузить",
    title: "Ошибки предпросмотра",
    close: "Закрыть ошибки предпросмотра",
    clear: "Очистить",
    empty: "Ошибки предпросмотра не обнаружены.",
    repeated: count => `${count} раз`,
    location: (line, column) => column ? `Строка ${line}, столбец ${column}` : `Строка ${line}`,
    kinds: { runtime: "Скрипт", promise: "Promise", resource: "Ресурс" },
  },
  sv: {
    menuAction: "Förhandsgranskningsfel",
    menuDescription: "Visa skriptfel och resurser som inte kunde läsas in",
    title: "Förhandsgranskningsfel",
    close: "Stäng förhandsgranskningsfel",
    clear: "Rensa",
    empty: "Inga förhandsgranskningsfel har registrerats.",
    repeated: count => `${count} gånger`,
    location: (line, column) => column ? `Rad ${line}, kolumn ${column}` : `Rad ${line}`,
    kinds: { runtime: "Skript", promise: "Promise", resource: "Resurs" },
  },
};

export function resolveHTMLErrorPanelLocalization(languages = browserLanguages()) {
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
