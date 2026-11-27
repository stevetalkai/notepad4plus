import {
  Bookmark, Code2, Columns2, Command, FilePlus2, FolderOpen, History, Info, ListTree,
  Map, PanelLeft, PanelRight, PanelsTopLeft, Pin, Plus, Save, SaveAll, Search, Settings, Sparkles, TextSelect,
} from 'lucide-react';
import { PackIcon } from '../icons/PackIcon.jsx';

const symbols = {
  sidebar: PanelLeft, 'mode-switch': PanelsTopLeft, 'open-file': FolderOpen, save: Save,
  'save-as': SaveAll, 'new-tab': Plus, search: Search, bookmarks: Bookmark, symbols: ListTree,
  minimap: Map, 'column-select': TextSelect, snippets: FilePlus2, 'md-preview': PanelRight,
  history: History, diff: Columns2, ai: Sparkles, terminal: Code2, pin: Pin,
  'command-palette': Command, settings: Settings, about: Info,
};

export function ToolbarItemIcon({ iconKey, size, symbolSize }) {
  return <PackIcon iconKey={iconKey} Fallback={symbols[iconKey]} size={size} symbolSize={symbolSize} />;
}
