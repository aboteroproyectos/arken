// ARKEN PAY · puente entre el programa y el computador. Expone window.arkenPay; el programa no
// tiene acceso a Node ni al sistema: cada función pasa por el proceso principal.

const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((a) => a.startsWith('--arken-pay-version='));
const version = arg ? arg.slice('--arken-pay-version='.length) : '';

const plano = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
// Siempre { ok, valor } o { ok: false, error, codigo }: un Error perdería el código al cruzar el puente
const pedir = (canal, ...args) => ipcRenderer.invoke(canal, ...args.map(plano));

contextBridge.exposeInMainWorld('arkenPay', {
  version,
  escritorio: true,
  pedir: (canal, ...args) => (/^pay:[A-Za-z:]+$/.test(String(canal)) ? pedir(canal, ...args) : Promise.resolve({ ok: false, error: 'Función desconocida.' })),
  alBloquear: (fn) => ipcRenderer.on('pay:bloqueada', () => fn()),
});
