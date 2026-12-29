export function validBranch(name){
  return typeof name==='string'&&name.length<=240&&!/^(?:-|HEAD$|codex\/knowledge$)/i.test(name)
    && name.split('/').every(piece=>/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(piece)
      && !piece.includes('..')&&!/(?:\.|\.lock)$/i.test(piece))
}
export function siteFor(url,provider){
  const match=provider==='github'&&/^(?:git@github\.com:|https:\/\/github\.com\/)([A-Za-z0-9][A-Za-z0-9-]{0,38})\/\1\.github\.io(?:\.git)?$/i.exec(url)
  return match?'https://'+match[1].toLowerCase()+'.github.io/hub/':''
}
