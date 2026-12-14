export function updateRuntimeControls(running,paused){
  const badge=document.getElementById('rt-state-badge');
  if(badge){badge.textContent=!running?'STOPPED':paused?'PAUSED':'RUNNING';badge.className='rt-pill '+(!running?'rt-stopped':paused?'rt-paused':'rt-running')}
  const pause=document.getElementById('btn-rt-pause');if(pause)pause.disabled=!running||paused;
  const resume=document.getElementById('btn-rt-resume');if(resume)resume.disabled=running&&!paused;
  const stop=document.getElementById('btn-rt-stop');if(stop)stop.disabled=!running;
  const toggle=document.getElementById('btn-runtime-toggle');
  if(toggle){
    const shouldPause=running&&!paused;
    toggle.innerHTML=shouldPause?'<span class="runtime-toggle-icon" aria-hidden="true">‖</span>':'<span class="runtime-toggle-icon" aria-hidden="true">▶</span>';
    toggle.title=shouldPause?'Приостановить выполнение PLC':'Запустить / продолжить выполнение PLC';
    toggle.setAttribute('aria-label',toggle.title);
    toggle.dataset.action=shouldPause?'pause':'resume';
    toggle.classList.toggle('is-running',shouldPause);
  }
}
