import { useDocuments } from './features/documents/useDocuments.js';
import { DocumentWorkspace } from './features/layout/DocumentWorkspace.jsx';
import { ScriptWindowApp } from './features/scriptWindow/ScriptWindowApp.jsx';

export default function App() {
  if (new URLSearchParams(globalThis.location?.search).get('view') === 'script') return <ScriptWindowApp />;
  return <MainWindowApp />;
}

function MainWindowApp() {
  const documents = useDocuments();
  return <DocumentWorkspace {...documents} />;
}
