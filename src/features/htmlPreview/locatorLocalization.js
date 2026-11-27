// Source: fixed main de52d6964f6fe4254d6d852ae4e07829a6ee6ac0, WebApp/src/html/locatorLocalization.js.
const ENGLISH = {
  menuAction: "Preview and code location",
  menuDescription: "Click a preview element to find its code, or highlight preview from the cursor",
};

const SIMPLIFIED_CHINESE = {
  menuAction: "预览与代码互相定位",
  menuDescription: "点击预览元素跳到代码，移动代码光标时高亮预览元素",
};

const TRADITIONAL_CHINESE = {
  menuAction: "預覽與程式碼互相定位",
  menuDescription: "點擊預覽元素跳到程式碼，移動程式碼游標時醒目提示預覽元素",
};

const LOCALIZATIONS = {
  de: {
    menuAction: "Vorschau und Code verknüpfen",
    menuDescription: "Vorschauelement anklicken, um den Code zu finden, oder das Vorschauelement am Cursor hervorheben",
  },
  es: {
    menuAction: "Vincular vista previa y código",
    menuDescription: "Haz clic en un elemento de la vista previa para encontrar su código o resáltalo desde el cursor",
  },
  fr: {
    menuAction: "Lier l’aperçu et le code",
    menuDescription: "Cliquer sur un élément de l’aperçu pour trouver son code ou le surligner depuis le curseur",
  },
  it: {
    menuAction: "Collega anteprima e codice",
    menuDescription: "Fai clic su un elemento dell’anteprima per trovare il codice o evidenzialo dal cursore",
  },
  ja: {
    menuAction: "プレビューとコードを相互に移動",
    menuDescription: "プレビュー要素からコードへ移動、またはカーソル位置の要素をプレビューで強調",
  },
  ko: {
    menuAction: "미리보기와 코드 연결",
    menuDescription: "미리보기 요소를 클릭해 코드를 찾거나 커서 위치의 요소를 미리보기에서 강조",
  },
  pt: {
    menuAction: "Vincular pré-visualização e código",
    menuDescription: "Clique em um elemento da pré-visualização para encontrar o código ou destaque-o pelo cursor",
  },
  ru: {
    menuAction: "Связать предпросмотр и код",
    menuDescription: "Нажмите элемент предпросмотра, чтобы найти код, или выделите элемент по позиции курсора",
  },
  sv: {
    menuAction: "Koppla förhandsgranskning och kod",
    menuDescription: "Klicka på ett element i förhandsgranskningen för att hitta koden eller markera elementet vid markören",
  },
};

export function resolveHTMLLocatorLocalization(languages = browserLanguages()) {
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
