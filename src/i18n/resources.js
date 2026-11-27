import zhHans from './locales/zh-Hans.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import de from './locales/de.json' with { type: 'json' };
import es from './locales/es.json' with { type: 'json' };
import fr from './locales/fr.json' with { type: 'json' };
import it from './locales/it.json' with { type: 'json' };
import ja from './locales/ja.json' with { type: 'json' };
import ko from './locales/ko.json' with { type: 'json' };
import ptBR from './locales/pt-BR.json' with { type: 'json' };
import ru from './locales/ru.json' with { type: 'json' };
import sv from './locales/sv.json' with { type: 'json' };

export const LOCALE_RESOURCES = Object.freeze(Object.fromEntries(Object.entries({
  'zh-Hans': zhHans, en, de, es, fr, it, ja, ko, 'pt-BR': ptBR, ru, sv,
}).map(([id, strings]) => [id, Object.freeze(strings)])));
