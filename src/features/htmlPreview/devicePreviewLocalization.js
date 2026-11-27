// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/devicePreviewLocalization.js.
const ENGLISH = {
  previewDevice: "Preview device",
  responsive: "Responsive",
  desktop: "Desktop",
  commonSizes: "Common resolutions",
  custom: "Custom",
  width: "Width",
  height: "Height",
  rotate: "Switch portrait and landscape",
  followsPane: "Follows preview pane",
  zoom: value => `${value}%`,
};

function localized(overrides) {
  return { ...ENGLISH, ...overrides };
}

const LOCALIZATIONS = {
  en: ENGLISH,
  zh: localized({
    previewDevice: "预览设备",
    responsive: "自适应",
    desktop: "桌面",
    commonSizes: "常见分辨率",
    custom: "自定义",
    width: "宽度",
    height: "高度",
    rotate: "切换横屏和竖屏",
    followsPane: "跟随预览区",
  }),
  "zh-hant": localized({
    previewDevice: "預覽裝置",
    responsive: "自動適應",
    desktop: "桌面",
    commonSizes: "常見解析度",
    custom: "自訂",
    width: "寬度",
    height: "高度",
    rotate: "切換橫向和直向",
    followsPane: "跟隨預覽區",
  }),
  de: localized({
    previewDevice: "Vorschaugerät",
    responsive: "Responsiv",
    desktop: "Desktop",
    commonSizes: "Gängige Auflösungen",
    custom: "Benutzerdefiniert",
    width: "Breite",
    height: "Höhe",
    rotate: "Hoch- und Querformat wechseln",
    followsPane: "Folgt dem Vorschaubereich",
  }),
  es: localized({
    previewDevice: "Dispositivo de vista previa",
    responsive: "Adaptable",
    desktop: "Escritorio",
    commonSizes: "Resoluciones comunes",
    custom: "Personalizado",
    width: "Ancho",
    height: "Alto",
    rotate: "Cambiar orientación",
    followsPane: "Se ajusta al panel de vista previa",
  }),
  fr: localized({
    previewDevice: "Appareil d’aperçu",
    responsive: "Adaptatif",
    desktop: "Ordinateur",
    commonSizes: "Résolutions courantes",
    custom: "Personnalisé",
    width: "Largeur",
    height: "Hauteur",
    rotate: "Basculer portrait et paysage",
    followsPane: "Suit la zone d’aperçu",
  }),
  it: localized({
    previewDevice: "Dispositivo di anteprima",
    responsive: "Adattivo",
    commonSizes: "Risoluzioni comuni",
    custom: "Personalizzata",
    width: "Larghezza",
    height: "Altezza",
    rotate: "Cambia orientamento",
    followsPane: "Segue l’area di anteprima",
  }),
  ja: localized({
    previewDevice: "プレビュー端末",
    responsive: "自動調整",
    desktop: "デスクトップ",
    commonSizes: "一般的な解像度",
    custom: "カスタム",
    width: "幅",
    height: "高さ",
    rotate: "縦向きと横向きを切り替え",
    followsPane: "プレビュー領域に合わせる",
  }),
  ko: localized({
    previewDevice: "미리보기 기기",
    responsive: "반응형",
    desktop: "데스크톱",
    commonSizes: "일반 해상도",
    custom: "사용자 지정",
    width: "너비",
    height: "높이",
    rotate: "가로 및 세로 전환",
    followsPane: "미리보기 영역에 맞춤",
  }),
  pt: localized({
    previewDevice: "Dispositivo de pré-visualização",
    responsive: "Responsivo",
    desktop: "Computador",
    commonSizes: "Resoluções comuns",
    custom: "Personalizado",
    width: "Largura",
    height: "Altura",
    rotate: "Alternar retrato e paisagem",
    followsPane: "Acompanha o painel de pré-visualização",
  }),
  ru: localized({
    previewDevice: "Устройство предпросмотра",
    responsive: "Адаптивный",
    desktop: "Компьютер",
    commonSizes: "Популярные разрешения",
    custom: "Свой размер",
    width: "Ширина",
    height: "Высота",
    rotate: "Сменить ориентацию",
    followsPane: "По размеру области просмотра",
  }),
  sv: localized({
    previewDevice: "Förhandsgranskningsenhet",
    responsive: "Anpassad",
    desktop: "Dator",
    commonSizes: "Vanliga upplösningar",
    custom: "Egen storlek",
    width: "Bredd",
    height: "Höjd",
    rotate: "Växla stående och liggande",
    followsPane: "Följer förhandsgranskningsytan",
  }),
};

// Name of a device group added by an extension: `labels` maps the same
// language keys as above (en, zh, zh-hant, de, ...) to text.
export function resolveHTMLDeviceLabel(labels, languages = browserLanguages()) {
  for (const candidate of languageCandidates(languages)) {
    if (labels[candidate]) {
      return labels[candidate];
    }
  }
  return labels.en;
}

export function resolveHTMLDevicePreviewLocalization(languages = browserLanguages()) {
  for (const candidate of languageCandidates(languages)) {
    if (LOCALIZATIONS[candidate]) {
      return LOCALIZATIONS[candidate];
    }
  }
  return ENGLISH;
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
    if (
      normalized.startsWith("zh-tw")
      || normalized.startsWith("zh-hk")
      || normalized.startsWith("zh-mo")
      || normalized.startsWith("zh-hant")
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
