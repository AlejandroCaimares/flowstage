export function pendingFigmaScreen(ctx, screen) {
  if (!screen?.figmaImportTask) return false;
  return ctx.comments.all().find((comment) => comment.id === screen.figmaImportTask)?.task?.status !== 'done';
}

export function paintFigmaWaiting(ctx, screen, frame) {
  const current = frame.screen.querySelector('.figma-import-placeholder');
  if (!pendingFigmaScreen(ctx, screen)) { current?.remove(); return; }
  if (current) return;
  const label = document.createElement('div');
  label.className = 'figma-import-placeholder';
  label.setAttribute('role', 'status');
  label.textContent = 'Waiting for the agent';
  frame.screen.append(label);
}
