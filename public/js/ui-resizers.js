const root = document.documentElement;
const body = document.body;

function beginDrag(element, onMove) {
  if (!element) return;
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    element.classList.add('dragging');
    element.setPointerCapture(event.pointerId);
    const move = e => onMove(e);
    const stop = () => {
      element.classList.remove('dragging');
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', stop);
      element.removeEventListener('pointercancel', stop);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', stop);
    element.addEventListener('pointercancel', stop);
  });
}

const tree = document.querySelector('.explorer-pane');
const main = document.querySelector('.main');
beginDrag(document.getElementById('tree-splitter'), event => {
  const rect = main.getBoundingClientRect();
  const width = Math.max(175, Math.min(520, event.clientX - rect.left - 8));
  root.style.setProperty('--tree-width', `${width}px`);
});

const stack = document.querySelector('.editor-stack');
beginDrag(document.getElementById('decl-splitter'), event => {
  const rect = stack.getBoundingClientRect();
  const height = Math.max(120, Math.min(rect.height - 150, event.clientY - rect.top));
  root.style.setProperty('--decl-height', `${height}px`);
});

const shell = document.querySelector('.editor-shell');
beginDrag(document.getElementById('console-splitter'), event => {
  const rect = shell.getBoundingClientRect();
  const height = Math.max(38, Math.min(rect.height * 0.55, rect.bottom - event.clientY));
  root.style.setProperty('--console-height', `${height}px`);
});

const themeButton = document.getElementById('theme-toggle');
function applyTheme() {
  const light = body.classList.contains('theme-light');
  if (themeButton) themeButton.textContent = light ? '☾ Тёмная' : '☼ Светлая';
  if (themeButton) themeButton.title = light ? 'Переключить на тёмную тему' : 'Переключить на светлую тему';
}
themeButton?.addEventListener('click', () => {
  body.classList.toggle('theme-light');
  applyTheme();
});
applyTheme();
