(() => {
  const params = new URLSearchParams(location.search);
  const model = params.get('model') || '';
  document.getElementById('project').textContent = params.get('project') || 'Select a project in Access';
  const status = document.getElementById('status');
  if (!/^[a-zA-Z0-9]{5,64}$/.test(model)) {
    status.textContent = 'No valid Matterport model selected. Open Navmesh editor from your project in Access.';
    document.querySelectorAll('[data-mode]').forEach(button => button.disabled = true);
    return;
  }
  const frame = document.createElement('iframe');
  frame.title = 'Selected project Matterport model';
  frame.allow = 'fullscreen; xr-spatial-tracking; accelerometer; gyroscope';
  frame.allowFullscreen = true;
  document.getElementById('model').append(frame);
  function open(mode) {
    const url = new URL('https://my.matterport.com/show/');
    url.searchParams.set('m', model);
    url.searchParams.set('play', '1');
    url.searchParams.set('qs', '1');
    url.searchParams.set('start', mode === 'dollhouse' ? '2' : '1');
    frame.src = url.href;
    status.textContent = 'Loading Matterport…';
    document.querySelectorAll('[data-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
  }
  frame.addEventListener('load', () => { status.textContent = 'Model ' + model; });
  document.querySelectorAll('[data-mode]').forEach(button => button.onclick = () => open(button.dataset.mode));
  open('inside');
})();
