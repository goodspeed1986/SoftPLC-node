export function placeTreeContextMenu(menu, event) {
  menu.style.left = Math.max(6, Math.min(event.clientX, window.innerWidth - 220)) + 'px';
  menu.style.top = Math.max(6, Math.min(event.clientY, window.innerHeight - 260)) + 'px';
}
