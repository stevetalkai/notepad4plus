// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/inspectionLocalization.js.
import { resolveInspectionLocalization } from "./inspectionBase/inspectionLocalization.js";

const ENGLISH_MESSAGES = {
  "unexpected-closing-tag": values => `Closing tag </${values.tag}> has no matching opening tag.`,
  "unterminated-tag": values => `Tag <${values.tag}> is missing its closing > character.`,
  "unclosed-tag": values => `Tag <${values.tag}> is not closed${values.before ? ` before </${values.before}>` : ""}.`,
  "duplicate-attribute": values => `Attribute “${values.attribute}” appears more than once on <${values.tag}>.`,
  "doctype-missing": () => "The document does not declare <!doctype html>.",
  "html-lang-missing": () => "The <html> element has no lang attribute.",
  "title-missing": () => "The document has no <title> element.",
  "charset-missing": () => "The document does not declare a character encoding.",
  "viewport-missing": () => "The document has no viewport setting for phones and tablets.",
  "image-alt-missing": () => "This image has no alt description.",
  "control-label-missing": values => `This <${values.tag}> form control has no associated label.`,
  "control-name-missing": values => `This <${values.tag}> form control has no name and will not be included in form data.`,
  "duplicate-id": values => `ID “${values.id}” duplicates the ID on line ${values.firstLine}.`,
  "fragment-target-missing": values => `No element matches the page target #${values.target}.`,
  "resource-invalid-url": values => `“${values.path}” is not a valid resource path.`,
  "resource-file-url": values => `“${values.path}” is an absolute file path. Use a path relative to the HTML file instead.`,
  "resource-home-shortcut": values => `“${values.path}” uses ~, which a web page cannot expand to the Home folder.`,
  "resource-backslash": values => `“${values.path}” uses backslashes. Use / between folders in HTML.`,
  "resource-outside-folder": values => `“${values.path}” points outside the HTML file's folder and cannot be read by local preview.`,
  "resource-base-unavailable": () => "Save the HTML file into a folder before checking its local resources.",
  "resource-missing": values => `The local file “${values.path}” does not exist.`,
  "resource-forbidden": values => `The local file “${values.path}” is outside the folder available to preview.`,
  "resource-unreadable": values => `The local file “${values.path}” could not be read.`,
};

const SIMPLIFIED_CHINESE_MESSAGES = {
  "unexpected-closing-tag": values => `结束标签 </${values.tag}> 没有对应的开始标签。`,
  "unterminated-tag": values => `标签 <${values.tag}> 缺少结尾的 > 符号。`,
  "unclosed-tag": values => `标签 <${values.tag}> 没有结束标签${values.before ? `，位置在 </${values.before}> 之前` : ""}。`,
  "duplicate-attribute": values => `<${values.tag}> 上的属性“${values.attribute}”重复了。`,
  "doctype-missing": () => "页面没有声明 <!doctype html>。",
  "html-lang-missing": () => "<html> 缺少 lang 语言属性。",
  "title-missing": () => "页面缺少 <title> 标题。",
  "charset-missing": () => "页面没有声明文字编码。",
  "viewport-missing": () => "页面缺少手机和平板所需的 viewport 设置。",
  "image-alt-missing": () => "这张图片缺少 alt 说明文字。",
  "control-label-missing": values => `这个 <${values.tag}> 表单输入项没有关联的文字说明。`,
  "control-name-missing": values => `这个 <${values.tag}> 表单输入项没有 name，提交表单时不会包含它。`,
  "duplicate-id": values => `ID“${values.id}”与第 ${values.firstLine} 行的 ID 重复。`,
  "fragment-target-missing": values => `页面中找不到链接目标 #${values.target}。`,
  "resource-invalid-url": values => `“${values.path}”不是有效的资源路径。`,
  "resource-file-url": values => `“${values.path}”是绝对文件路径，请改为相对于 HTML 文件的路径。`,
  "resource-home-shortcut": values => `“${values.path}”使用了 ~，网页不会把它展开为用户目录。`,
  "resource-backslash": values => `“${values.path}”使用了反斜杠，HTML 文件夹之间请使用 /。`,
  "resource-outside-folder": values => `“${values.path}”越过了 HTML 文件所在文件夹，本地预览无法读取。`,
  "resource-base-unavailable": () => "请先把 HTML 文件保存到一个文件夹，再检查本地资源。",
  "resource-missing": values => `本地文件“${values.path}”不存在。`,
  "resource-forbidden": values => `本地文件“${values.path}”不在预览可以读取的文件夹内。`,
  "resource-unreadable": values => `本地文件“${values.path}”无法读取。`,
};

const TRADITIONAL_CHINESE_MESSAGES = {
  "unexpected-closing-tag": values => `結束標籤 </${values.tag}> 沒有對應的開始標籤。`,
  "unterminated-tag": values => `標籤 <${values.tag}> 缺少結尾的 > 符號。`,
  "unclosed-tag": values => `標籤 <${values.tag}> 沒有結束標籤${values.before ? `，位置在 </${values.before}> 之前` : ""}。`,
  "duplicate-attribute": values => `<${values.tag}> 上的屬性「${values.attribute}」重複了。`,
  "doctype-missing": () => "頁面沒有宣告 <!doctype html>。",
  "html-lang-missing": () => "<html> 缺少 lang 語言屬性。",
  "title-missing": () => "頁面缺少 <title> 標題。",
  "charset-missing": () => "頁面沒有宣告文字編碼。",
  "viewport-missing": () => "頁面缺少手機和平板所需的 viewport 設定。",
  "image-alt-missing": () => "這張圖片缺少 alt 說明文字。",
  "control-label-missing": values => `這個 <${values.tag}> 表單輸入項沒有關聯的文字說明。`,
  "control-name-missing": values => `這個 <${values.tag}> 表單輸入項沒有 name，送出表單時不會包含它。`,
  "duplicate-id": values => `ID「${values.id}」與第 ${values.firstLine} 行的 ID 重複。`,
  "fragment-target-missing": values => `頁面中找不到連結目標 #${values.target}。`,
  "resource-invalid-url": values => `「${values.path}」不是有效的資源路徑。`,
  "resource-file-url": values => `「${values.path}」是絕對檔案路徑，請改為相對於 HTML 檔案的路徑。`,
  "resource-home-shortcut": values => `「${values.path}」使用了 ~，網頁不會把它展開為使用者目錄。`,
  "resource-backslash": values => `「${values.path}」使用了反斜線，HTML 資料夾之間請使用 /。`,
  "resource-outside-folder": values => `「${values.path}」超出 HTML 檔案所在資料夾，本機預覽無法讀取。`,
  "resource-base-unavailable": () => "請先把 HTML 檔案儲存到一個資料夾，再檢查本機資源。",
  "resource-missing": values => `本機檔案「${values.path}」不存在。`,
  "resource-forbidden": values => `本機檔案「${values.path}」不在預覽可以讀取的資料夾內。`,
  "resource-unreadable": values => `本機檔案「${values.path}」無法讀取。`,
};

const ENGLISH = {
  title: "HTML inspection",
  noFindings: "No problems were found in the current HTML file.",
  toolsTitle: "HTML tools",
  toolsMenuLabel: "Open HTML tools",
  inspectAction: "Inspect HTML",
  inspectDescription: "Check tags, page settings, images, forms and page links",
  linkedTagAction: "Sync paired tags",
  linkedTagDescription: "Keep matching opening and closing tag names in sync while editing",
  resourceTitle: "Local resource inspection",
  resourceNoFindings: "All referenced local files are available and use supported paths.",
  resourceAction: "Inspect local resources",
  resourceDescription: "Find missing images, style sheets, scripts and unsupported local paths",
  resourceChecks: {
    resourcePaths: "Local path format",
    resourceAvailability: "Referenced files",
  },
  checks: {
    structure: "Tag structure",
    documentBasics: "Page settings",
    accessibility: "Images and forms",
    identifiers: "IDs and page links",
  },
};

const OVERRIDES = {
  en: ENGLISH,
  zh: {
    title: "HTML 问题检查", noFindings: "当前 HTML 文件没有发现问题。", toolsTitle: "HTML 工具", toolsMenuLabel: "打开 HTML 工具",
    inspectAction: "HTML 问题检查", inspectDescription: "检查标签、页面设置、图片、表单和页内链接",
    linkedTagAction: "成对标签同步", linkedTagDescription: "修改开始或结束标签名称时，自动同步另一端",
    resourceTitle: "本地资源检查", resourceNoFindings: "引用的本地文件都存在，路径写法也可以正常使用。",
    resourceAction: "本地资源检查", resourceDescription: "查找缺失的图片、样式、脚本和不可用的本地路径",
    resourceChecks: { resourcePaths: "本地路径写法", resourceAvailability: "引用文件是否存在" },
    checks: { structure: "标签结构", documentBasics: "页面基础设置", accessibility: "图片和表单", identifiers: "ID 和页内链接" },
  },
  "zh-hant": {
    title: "HTML 問題檢查", noFindings: "目前 HTML 檔案沒有發現問題。", toolsTitle: "HTML 工具", toolsMenuLabel: "開啟 HTML 工具",
    inspectAction: "HTML 問題檢查", inspectDescription: "檢查標籤、頁面設定、圖片、表單和頁內連結",
    linkedTagAction: "成對標籤同步", linkedTagDescription: "修改開始或結束標籤名稱時，自動同步另一端",
    resourceTitle: "本機資源檢查", resourceNoFindings: "引用的本機檔案都存在，路徑寫法也可以正常使用。",
    resourceAction: "本機資源檢查", resourceDescription: "尋找缺少的圖片、樣式、腳本和無法使用的本機路徑",
    resourceChecks: { resourcePaths: "本機路徑寫法", resourceAvailability: "引用檔案是否存在" },
    checks: { structure: "標籤結構", documentBasics: "頁面基本設定", accessibility: "圖片和表單", identifiers: "ID 和頁內連結" },
  },
  de: {
    title: "HTML-Prüfung", noFindings: "In der aktuellen HTML-Datei wurden keine Probleme gefunden.", toolsTitle: "HTML-Werkzeuge", toolsMenuLabel: "HTML-Werkzeuge öffnen",
    inspectAction: "HTML prüfen", inspectDescription: "Tags, Seiteneinstellungen, Bilder, Formulare und Seitenlinks prüfen",
    linkedTagAction: "Tag-Paare synchronisieren", linkedTagDescription: "Namen passender Start- und End-Tags beim Bearbeiten synchron halten",
    resourceTitle: "Prüfung lokaler Ressourcen", resourceNoFindings: "Alle referenzierten lokalen Dateien sind verfügbar und verwenden unterstützte Pfade.",
    resourceAction: "Lokale Ressourcen prüfen", resourceDescription: "Fehlende Bilder, Stylesheets, Skripte und nicht unterstützte lokale Pfade finden",
    resourceChecks: { resourcePaths: "Format lokaler Pfade", resourceAvailability: "Referenzierte Dateien" },
    checks: { structure: "Tag-Struktur", documentBasics: "Seiteneinstellungen", accessibility: "Bilder und Formulare", identifiers: "IDs und Seitenlinks" },
  },
  es: {
    title: "Inspección de HTML", noFindings: "No se encontraron problemas en el archivo HTML actual.", toolsTitle: "Herramientas HTML", toolsMenuLabel: "Abrir herramientas HTML",
    inspectAction: "Inspeccionar HTML", inspectDescription: "Revisar etiquetas, ajustes, imágenes, formularios y enlaces internos",
    linkedTagAction: "Sincronizar etiquetas", linkedTagDescription: "Sincronizar los nombres de las etiquetas de apertura y cierre al editar",
    resourceTitle: "Inspección de recursos locales", resourceNoFindings: "Todos los archivos locales referenciados están disponibles y usan rutas compatibles.",
    resourceAction: "Inspeccionar recursos locales", resourceDescription: "Buscar imágenes, hojas de estilo, scripts y rutas locales no compatibles",
    resourceChecks: { resourcePaths: "Formato de rutas locales", resourceAvailability: "Archivos referenciados" },
    checks: { structure: "Estructura de etiquetas", documentBasics: "Ajustes de página", accessibility: "Imágenes y formularios", identifiers: "ID y enlaces internos" },
  },
  fr: {
    title: "Inspection HTML", noFindings: "Aucun problème trouvé dans le fichier HTML actuel.", toolsTitle: "Outils HTML", toolsMenuLabel: "Ouvrir les outils HTML",
    inspectAction: "Inspecter le HTML", inspectDescription: "Vérifier les balises, réglages, images, formulaires et liens internes",
    linkedTagAction: "Synchroniser les balises", linkedTagDescription: "Synchroniser les noms des balises ouvrante et fermante pendant la modification",
    resourceTitle: "Inspection des ressources locales", resourceNoFindings: "Tous les fichiers locaux référencés sont disponibles et utilisent des chemins pris en charge.",
    resourceAction: "Inspecter les ressources locales", resourceDescription: "Rechercher les images, feuilles de style, scripts manquants et les chemins locaux non pris en charge",
    resourceChecks: { resourcePaths: "Format des chemins locaux", resourceAvailability: "Fichiers référencés" },
    checks: { structure: "Structure des balises", documentBasics: "Réglages de page", accessibility: "Images et formulaires", identifiers: "ID et liens internes" },
  },
  it: {
    title: "Controllo HTML", noFindings: "Nessun problema trovato nel file HTML corrente.", toolsTitle: "Strumenti HTML", toolsMenuLabel: "Apri strumenti HTML",
    inspectAction: "Controlla HTML", inspectDescription: "Controlla tag, impostazioni, immagini, moduli e collegamenti interni",
    linkedTagAction: "Sincronizza tag abbinati", linkedTagDescription: "Sincronizza i nomi dei tag di apertura e chiusura durante la modifica",
    resourceTitle: "Controllo risorse locali", resourceNoFindings: "Tutti i file locali referenziati sono disponibili e usano percorsi supportati.",
    resourceAction: "Controlla risorse locali", resourceDescription: "Trova immagini, fogli di stile, script mancanti e percorsi locali non supportati",
    resourceChecks: { resourcePaths: "Formato percorsi locali", resourceAvailability: "File referenziati" },
    checks: { structure: "Struttura dei tag", documentBasics: "Impostazioni pagina", accessibility: "Immagini e moduli", identifiers: "ID e collegamenti interni" },
  },
  ja: {
    title: "HTML チェック", noFindings: "現在の HTML ファイルに問題は見つかりませんでした。", toolsTitle: "HTML ツール", toolsMenuLabel: "HTML ツールを開く",
    inspectAction: "HTML をチェック", inspectDescription: "タグ、ページ設定、画像、フォーム、ページ内リンクを確認",
    linkedTagAction: "対応タグを同期", linkedTagDescription: "開始タグまたは終了タグの名前を編集すると、もう一方も同期",
    resourceTitle: "ローカルリソースのチェック", resourceNoFindings: "参照されているローカルファイルはすべて利用可能で、対応するパスが使われています。",
    resourceAction: "ローカルリソースをチェック", resourceDescription: "見つからない画像、スタイルシート、スクリプト、未対応のローカルパスを確認",
    resourceChecks: { resourcePaths: "ローカルパス形式", resourceAvailability: "参照ファイル" },
    checks: { structure: "タグ構造", documentBasics: "ページ設定", accessibility: "画像とフォーム", identifiers: "ID とページ内リンク" },
  },
  ko: {
    title: "HTML 검사", noFindings: "현재 HTML 파일에서 문제를 찾지 못했습니다.", toolsTitle: "HTML 도구", toolsMenuLabel: "HTML 도구 열기",
    inspectAction: "HTML 검사", inspectDescription: "태그, 페이지 설정, 이미지, 양식과 내부 링크 검사",
    linkedTagAction: "짝 태그 동기화", linkedTagDescription: "시작 또는 종료 태그 이름을 편집할 때 반대쪽도 동기화",
    resourceTitle: "로컬 리소스 검사", resourceNoFindings: "참조된 모든 로컬 파일을 사용할 수 있으며 지원되는 경로를 사용합니다.",
    resourceAction: "로컬 리소스 검사", resourceDescription: "누락된 이미지, 스타일시트, 스크립트 및 지원되지 않는 로컬 경로 찾기",
    resourceChecks: { resourcePaths: "로컬 경로 형식", resourceAvailability: "참조된 파일" },
    checks: { structure: "태그 구조", documentBasics: "페이지 설정", accessibility: "이미지와 양식", identifiers: "ID와 내부 링크" },
  },
  pt: {
    title: "Inspeção de HTML", noFindings: "Nenhum problema foi encontrado no arquivo HTML atual.", toolsTitle: "Ferramentas HTML", toolsMenuLabel: "Abrir ferramentas HTML",
    inspectAction: "Inspecionar HTML", inspectDescription: "Verificar tags, definições, imagens, formulários e links internos",
    linkedTagAction: "Sincronizar tags", linkedTagDescription: "Sincronizar os nomes das tags de abertura e fechamento durante a edição",
    resourceTitle: "Inspeção de recursos locais", resourceNoFindings: "Todos os arquivos locais referenciados estão disponíveis e usam caminhos compatíveis.",
    resourceAction: "Inspecionar recursos locais", resourceDescription: "Encontrar imagens, folhas de estilo, scripts ausentes e caminhos locais incompatíveis",
    resourceChecks: { resourcePaths: "Formato de caminhos locais", resourceAvailability: "Arquivos referenciados" },
    checks: { structure: "Estrutura das tags", documentBasics: "Definições da página", accessibility: "Imagens e formulários", identifiers: "IDs e links internos" },
  },
  ru: {
    title: "Проверка HTML", noFindings: "В текущем файле HTML проблем не найдено.", toolsTitle: "Инструменты HTML", toolsMenuLabel: "Открыть инструменты HTML",
    inspectAction: "Проверить HTML", inspectDescription: "Проверить теги, настройки, изображения, формы и ссылки внутри страницы",
    linkedTagAction: "Синхронизировать парные теги", linkedTagDescription: "При изменении имени открывающего или закрывающего тега менять второе имя",
    resourceTitle: "Проверка локальных ресурсов", resourceNoFindings: "Все локальные файлы доступны и используют поддерживаемые пути.",
    resourceAction: "Проверить локальные ресурсы", resourceDescription: "Найти отсутствующие изображения, таблицы стилей, скрипты и неподдерживаемые локальные пути",
    resourceChecks: { resourcePaths: "Формат локальных путей", resourceAvailability: "Файлы по ссылкам" },
    checks: { structure: "Структура тегов", documentBasics: "Настройки страницы", accessibility: "Изображения и формы", identifiers: "ID и ссылки внутри страницы" },
  },
  sv: {
    title: "HTML-kontroll", noFindings: "Inga problem hittades i den aktuella HTML-filen.", toolsTitle: "HTML-verktyg", toolsMenuLabel: "Öppna HTML-verktyg",
    inspectAction: "Kontrollera HTML", inspectDescription: "Kontrollera taggar, sidinställningar, bilder, formulär och sidlänkar",
    linkedTagAction: "Synkronisera taggpar", linkedTagDescription: "Synkronisera namn på matchande start- och sluttaggar vid redigering",
    resourceTitle: "Kontroll av lokala resurser", resourceNoFindings: "Alla refererade lokala filer är tillgängliga och använder sökvägar som stöds.",
    resourceAction: "Kontrollera lokala resurser", resourceDescription: "Hitta saknade bilder, stilmallar, skript och lokala sökvägar som inte stöds",
    resourceChecks: { resourcePaths: "Format för lokala sökvägar", resourceAvailability: "Refererade filer" },
    checks: { structure: "Taggstruktur", documentBasics: "Sidinställningar", accessibility: "Bilder och formulär", identifiers: "ID:n och sidlänkar" },
  },
};

export function resolveHTMLInspectionLocalization(languages = browserLanguages()) {
  const key = resolveLanguageKey(languages);
  const base = resolveInspectionLocalization(languages);
  const override = OVERRIDES[key] || ENGLISH;
  const messages = key === "zh"
    ? SIMPLIFIED_CHINESE_MESSAGES
    : key === "zh-hant"
      ? TRADITIONAL_CHINESE_MESSAGES
      : ENGLISH_MESSAGES;
  return {
    ...base,
    ...ENGLISH,
    ...override,
    checks: { ...ENGLISH.checks, ...override.checks },
    resourceChecks: { ...ENGLISH.resourceChecks, ...override.resourceChecks },
    issueMessages: messages,
  };
}

export function htmlInspectionIssueMessage(issue, localization) {
  const formatter = localization.issueMessages?.[issue.code] || ENGLISH_MESSAGES[issue.code];
  return typeof formatter === "function" ? formatter(issue.values || {}) : issue.code;
}

function browserLanguages() {
  const nav = globalThis.navigator;
  return Array.isArray(nav?.languages) && nav.languages.length > 0
    ? nav.languages
    : nav?.language || "en";
}

function resolveLanguageKey(languages) {
  const values = Array.isArray(languages) ? languages : [languages];
  for (const value of values) {
    const normalized = String(value || "").trim().toLowerCase().replace(/_/gu, "-");
    if (!normalized) continue;
    if (normalized.startsWith("zh-tw") || normalized.startsWith("zh-hk") || normalized.startsWith("zh-mo") || normalized.startsWith("zh-hant")) {
      return "zh-hant";
    }
    if (normalized.startsWith("zh")) return "zh";
    const base = normalized.split("-")[0];
    if (OVERRIDES[normalized]) return normalized;
    if (OVERRIDES[base]) return base;
  }
  return "en";
}
