import { crc32 } from 'node:zlib'

const MiB = 1024 * 1024
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d) *(?:\.|$)/i
const privateName = /^(?:\.git|\.svn|\.hg|\.codex|\.ssh|\.aws|\.gnupg|\.env.*|\.npmrc|\.pypirc|(?:auth|credentials?|secrets?|passwords?|tokens?|id_rsa|id_ed25519)(?:\..+)?|.*\.(?:key|pfx|pem|p12|sqlite|db|log|jsonl))$/i

function checkName(name, paths) {
  if (typeof name !== 'string' || !name.isWellFormed() || Buffer.byteLength(name) > 240)
    throw new Error('ARCHIVE_PATH')
  const parts = name.split('/')
  let prefix = ''
  for (const [i, part] of parts.entries()) {
    const segment = part.normalize('NFKC')
    if (!segment || /[\p{Cc}\p{Cf}<>:"/\\|?*]|[. ]$|^ /u.test(segment) || reserved.test(segment))
      throw new Error('ARCHIVE_PATH')
    if (privateName.test(segment)) throw new Error('SENSITIVE_CONTENT')
    prefix = prefix ? prefix + '/' + part : part
    const key = prefix.normalize('NFKC').toUpperCase()
    const directory = i + 1 < parts.length
    // A single prefix must always identify the same directory or one file.
    if (paths.has(key) && (!directory || paths.get(key) !== prefix))
      throw new Error('ARCHIVE_CONFLICT')
    paths.set(key, directory ? prefix : null)
  }
}

// Defence in depth for the caller's explicit selection. This is a heuristic
// for common disclosures, not evidence that arbitrary text is safe to share.
const assignment = /(?:password|passwd|secret|api[-_ ]?key|authorization|cookie|token|密码|密钥|令牌)["'\s]*[:=]/i
const credential = /\bbearer\s+\S|-----BEGIN [\w ]*PRIVATE KEY|(?<![a-z0-9])(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[\w-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]{8,}\.[\w-]+\.[\w-]+|\/\/[^\s/@]+@/i
const contact = /(?<![\w.+-])[\w.+-]+@[\w.-]+\.\w+|\b1[3-9]\d{9}\b/
const machine = /(?<![a-z])[a-z]:[\\/]|file:[\\/]|\\\\[^\\\s]+\\|~[\\/]|%(?:USERPROFILE|APPDATA|LOCALAPPDATA)%|\$\{?(?:HOME|USERPROFILE|CODEX_HOME)\b/i
const absolute = /(?<![\w./])\/(?:home|users|mnt|private|root|var|etc|tmp|opt|volumes|windows|usr|srv|local)\/|(?:^|[\s("'=\x60])\/[\w.-]+\/[\w.-]/i

function scan(value) {
  const text = value.normalize('NFKC').replace(/\p{Cf}/gu, '')
    .replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replaceAll('\\/', '/')
  if (machine.test(text) || absolute.test(text)) throw new Error('LOCAL_PATH')
  if (assignment.test(text) || credential.test(text) || contact.test(text))
    throw new Error('SENSITIVE_CONTENT')
}

export function checkContent(files) {
  if (!(files instanceof Map) || !files.size || files.size > 512) throw new Error('ARCHIVE_LIMIT')
  const paths = new Map()
  let total = 0
  for (const [name, body] of files) {
    checkName(name, paths)
    if (typeof body !== 'string' || !body.isWellFormed() || body.includes('\0'))
      throw new Error('ARCHIVE_TEXT')
    const size = Buffer.byteLength(body)
    total += size
    if (size > MiB || total > 8 * MiB) throw new Error('ARCHIVE_LIMIT')
    scan(name)
    scan(body)
  }
}

// Classic ZIP, STORE, UTF-8 names, 1980-01-01 UTC-independent DOS date.
// The bounds above keep every count and offset below the ZIP64 thresholds.
export function archive(files) {
  checkContent(files)
  const records = [], directory = []
  let offset = 0
  for (const name of [...files.keys()].sort()) {
    const path = Buffer.from(name)
    const data = Buffer.from(files.get(name))
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(path.length, 26)
    records.push(local, path, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4)
    central.writeUInt32LE(offset, 42)
    directory.push(central, path)
    offset += local.length + path.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(directory.reduce((n, b) => n + b.length, 0), 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...records, ...directory, end])
}
