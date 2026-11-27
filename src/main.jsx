import React from 'react';
import { createRoot } from 'react-dom/client';
import { initializeEditorLocale } from './features/editor/editorLocale.js';
import { t } from './i18n/zh-Hans.js';
import { contributions } from './extensions.js';
import { AppIcon } from './components/AppIcon.jsx';
import './styles/theme.css';
import './styles/shell.css';
import './styles/documentMenus.css';
import './styles/diskChanges.css';
import './styles/fileHistory.css';
import './styles/splitEditor.css';
import './styles/startup.css';

const root = createRoot(document.getElementById('root'));
function StartupMessage({ failed = false }) {
  return <div className="startup-message" role={failed ? 'alert' : 'status'}>
    <AppIcon size={62} /><p>{t(failed ? 'app.editor_startup_failed' : 'app.editor_startup_loading')}</p>
  </div>;
}
root.render(<StartupMessage />);
async function start() {
  try {
    await initializeEditorLocale();
    // Extensions add pages through `views: [{ id, load }]`, opened as ?view=<id>;
    // load() resolves to a module whose default export is the page component.
    const view = contributions('views').find(item => item.id === new URLSearchParams(location.search).get('view'));
    if (view) {
      const { default: Page } = await view.load();
      root.render(<Page />); return;
    }
    const { default: App } = await import('./App.jsx');
    root.render(<App />);
  } catch (error) {
    console.error('Editor startup failed', error);
    root.render(<StartupMessage failed />);
  }
}
void start();
