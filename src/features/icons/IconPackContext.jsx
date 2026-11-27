import { createContext, useContext } from 'react';
import { getIconPack } from './iconPacks.js';

const IconPackContext = createContext('builtin');

export function IconPackProvider({ id, children }) {
  return <IconPackContext.Provider value={getIconPack(id).id}>{children}</IconPackContext.Provider>;
}

export function useIconPackId() {
  return useContext(IconPackContext);
}
