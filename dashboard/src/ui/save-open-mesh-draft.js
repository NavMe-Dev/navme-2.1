// One-time migration for an editor tab opened with the previous bake worker.
// Use its existing Save handler so project, profile, ownership and draft stay intact.
export function saveOpenMeshDraft() {
  const button = document.querySelector('#navmesh-editor [data-save]');
  if (!button || button.disabled) throw Error('Open the tab containing the edited mesh.');
  const original = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (message, ...args) {
    if (message?.action !== 'save') return original.call(this, message, ...args);
    Worker.prototype.postMessage = original;
    if (!message.positions?.length) return original.call(this, message, ...args);
    const replacement = new Worker(new URL('./navmesh-bake-worker.js', import.meta.url), {type:'module'});
    replacement.onmessage = event => { replacement.terminate(); this.onmessage(event); };
    replacement.onerror = () => {
      replacement.terminate();
      this.onmessage({data:{id:message.id,error:'Could not start the updated mesh worker. Your draft is still open.'}});
    };
    original.call(replacement, message, ...args);
  };
  try { button.click(); } finally { Worker.prototype.postMessage = original; }
}
