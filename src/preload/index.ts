import { contextBridge, ipcRenderer } from 'electron'

const api = {
  listProviders: () => ipcRenderer.invoke('providers:list'),
  saveProviders: (providers: unknown[]) => ipcRenderer.invoke('providers:save', providers),
  connectProvider: (id: string) => ipcRenderer.invoke('providers:connect', id),
  syncProvider: (id: string, range: unknown) => ipcRenderer.invoke('providers:sync', id, range),
  importBankFile: (range?: unknown) => ipcRenderer.invoke('bank:import-file', range),
  getData: () => ipcRenderer.invoke('data:get'),
  reconcile: () => ipcRenderer.invoke('data:reconcile'),
  clasificar: (ids: string[], fiscal: unknown) =>
    ipcRenderer.invoke('data:clasificar', ids, fiscal),
  decidirRepetido: (ids: string[], decision: 'mismo' | 'distinto' | null) =>
    ipcRenderer.invoke('data:decidir-repetido', ids, decision),
  listPerfiles: () => ipcRenderer.invoke('perfiles:list'),
  savePerfil: (perfil: unknown) => ipcRenderer.invoke('perfiles:save', perfil),
  getSummary: (range: unknown) => ipcRenderer.invoke('report:summary', range),
  generateReport: (range: unknown, format: 'pdf' | 'csv' | 'xlsx') =>
    ipcRenderer.invoke('report:generate', range, format),
  onStatus: (cb: (message: string) => void) => {
    const listener = (_e: unknown, message: string): void => cb(message)
    ipcRenderer.on('status', listener)
    return () => ipcRenderer.removeListener('status', listener)
  }
}

contextBridge.exposeInMainWorld('taxhound', api)

export type TaxhoundApi = typeof api
