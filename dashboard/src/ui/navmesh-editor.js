import { generateNavMesh, downloadNavMeshFile } from '../ar/navigation-mesh.js';
import { matterportSetViewMode } from '../ar/matterport-map.js';

export function mountNavmeshEditor({ prepare }) {
  if (document.getElementById('navmesh-editor')) return;
  const panel = document.createElement('section');
  panel.id = 'navmesh-editor';
  panel.setAttribute('aria-label', 'Navmesh editor');
  Object.assign(panel.style, { position:'fixed', right:'16px', top:'80px', zIndex:'1000', width:'300px', maxWidth:'90vw', padding:'18px', borderRadius:'16px', background:'var(--bg, #fff)', color:'var(--txt, #172033)', boxShadow:'0 8px 32px #0004' });
  panel.innerHTML = `<h2 style="margin-top:0">Navmesh editor</h2>
    <p>Wait for the selected project to load, then create its navigation mesh.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" data-mode="inside">Walkthrough</button>
      <button type="button" data-mode="dollhouse">Dollhouse</button>
      <button type="button" data-create>Create navmesh</button>
      <button type="button" data-export disabled>Download .navmesh</button>
      <button type="button" data-close>Close editor</button>
    </div><p role="status" aria-live="polite"></p>`;
  document.body.append(panel);
  const status = panel.querySelector('[role=status]');
  panel.querySelector('[data-close]').onclick = () => panel.remove();
  panel.querySelectorAll('[data-mode]').forEach(button => {
    button.onclick = async () => {
      try { await matterportSetViewMode(button.dataset.mode); }
      catch (error) { status.textContent = error.message; }
    };
  });
  panel.querySelector('[data-create]').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    panel.querySelector('[data-export]').disabled = true;
    status.textContent = 'Preparing project geometry…';
    try {
      const prepared = await prepare();
      if (!prepared.ok) throw new Error(prepared.error || 'Load the project mesh first.');
      status.textContent = 'Generating navigation mesh…';
      await new Promise(resolve => requestAnimationFrame(resolve));
      const result = await generateNavMesh({ visualize: true });
      if (!result.success) throw new Error(result.error || 'Mesh generation failed.');
      status.textContent = 'Mesh generated. Download it and use Upload .navmesh in Access to activate it.';
      panel.querySelector('[data-export]').disabled = false;
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  };
  panel.querySelector('[data-export]').onclick = () => {
    if (!downloadNavMeshFile()) status.textContent = 'Create a mesh first.';
  };
}
