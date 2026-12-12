export function gitRemote(value) {
  if (typeof value !== 'string' || !value || /^-/.test(value) || /[\s\x00-\x1f\\]/.test(value)) return null;
  if (/^[\w.-]+\/[\w.-]+$/.test(value) && !value.split('/').some((part) => /^\.+$/.test(part))) {
    value = `https://github.com/${value.replace(/\.git$/, '')}.git`;
  }
  const scp = value.match(/^(?:[\w.-]+@)?[\w.-]+:([\w./~@+-]+)$/);
  let repoPath;
  if (scp && !value.includes('://') && !/^(?:file|ext|https?|ssh|git|ftp):/i.test(value)) repoPath = scp[1];
  else {
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!['https:', 'ssh:'].includes(url.protocol) || !url.hostname || url.password ||
      (url.protocol === 'https:' && url.username) || url.hash || url.search) return null;
    repoPath = url.pathname;
  }
  const name = repoPath.replace(/\/+$/, '').split('/').at(-1).replace(/\.git$/, '');
  if (!/^[\w][\w.-]*$/.test(name)) return null;
  return { url: value, name };
}

