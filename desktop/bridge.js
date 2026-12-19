// The Electron preload exposes the same API. Tauri uses native Rust commands.
if (!window.camera && window.__TAURI__) {
  const { core, event } = window.__TAURI__;
  async function invoke(command, args) {
    try { return await core.invoke(command, args); }
    catch (error) { throw new Error(typeof error === 'string' ? error : error.message); }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Could not load the PDF renderer.'));
      document.head.append(script);
    });
  }

  let pdfReady;
  const loadPdf = () => pdfReady ??= Promise.all([loadScript('pdf-lib.min.js'), loadScript('fontkit.umd.min.js')])
    .then(() => loadScript('native-pdf.js'))
    .catch(error => { pdfReady = undefined; throw error; });

  window.camera = {
    discover: () => invoke('native_discover'),
    history: () => invoke('native_history'),
    inspect: host => invoke('native_inspect', { host }),
    save: () => invoke('native_save_text'),
    savePdf: async includeOwner => {
      const data = await invoke('native_pdf_data', { includeOwner });
      await loadPdf();
      const bytes = await window.createNativePdf(data);
      return invoke('native_save_pdf', { checkedAt: data.document.checkedAt, bytes: Array.from(bytes) });
    },
    showFile: () => invoke('native_show_file'),
    openProject: () => invoke('native_project'),
    onPairing: callback => event.listen('camera-pairing', () => callback()).catch(() => {}),
  };
}
