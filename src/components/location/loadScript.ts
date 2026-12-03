/** Loads a script tag once per page and resolves when it is ready (web only). */
export function loadScript(id: string, src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const found = document.getElementById(id) as HTMLScriptElement | null;
    if (found?.dataset.ready === '1') return resolve();
    if (found) {
      found.addEventListener('load', () => resolve());
      found.addEventListener('error', () => reject(new Error('map')));
      return;
    }
    const script = document.createElement('script');
    script.id = id;
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.ready = '1';
      resolve();
    };
    script.onerror = () => reject(new Error('map'));
    document.body.appendChild(script);
  });
}
