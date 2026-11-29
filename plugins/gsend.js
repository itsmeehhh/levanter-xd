const { bot } = require('../lib/')
const { Message } = require('../lib/class')
const { randomBytes } = require('crypto')

const pending = new Map()
const PENDING_TTL = 120000
const ROWS_PER_SECTION = 10

function isOwner(message) {
  return message.fromMe || message.sudo
}

function buildFakeMessage(message, targetJid, fullInner) {
  const fakeCtx = {
    session: message.id,
    isGroup: true,
    key: {
      remoteJid: targetJid,
      fromMe: true,
      id: randomBytes(16).toString('hex').toUpperCase(),
      participant: message.client.user.jid
    },
    participant: message.client.user.jid,
    SUDO: true,
    text: fullInner,
    message: { conversation: fullInner },
    type: 'conversation',
    pushName: message.pushName || '',
    username: message.username || '',
    quoted: false,
    isForwarded: false,
    messageTimestamp: Math.floor(Date.now() / 1000),
    mentions: []
  }
  return new Message(message.client, fakeCtx, true, message.client)
}

function computeMatch(fullInner, pattern) {
  const m = fullInner.match(pattern)
  if (!m) return ''
  const v = m.length === 6 ? (m[3] === undefined ? m[4] : m[3]) : (m[2] === undefined ? m[3] : m[2])
  return v || ''
}

function findCommand(commands, fullInner) {
  for (const cmd of commands || []) {
    if (!cmd.pattern || cmd.active === false) continue
    if (cmd.fromMe === false) continue
    if (cmd.name === 'gsend' || cmd.name === 'gsendpick') continue
    if (cmd.pattern.test(fullInner)) return cmd
  }
  return null
}

function sweepExpired() {
  const now = Date.now()
  for (const [jid, entry] of pending) {
    if (now > entry.expiresAt) pending.delete(jid)
  }
}

async function sendGroupList(message, fullInner, groups) {
  const baileys = await import('baileys')
  const sections = []
  for (let i = 0; i < groups.length; i += ROWS_PER_SECTION) {
    const chunk = groups.slice(i, i + ROWS_PER_SECTION)
    const rows = []
    for (let j = 0; j < chunk.length; j++) {
      const n = i + j + 1
      rows.push({ title: chunk[j].subject, description: chunk[j].jid, id: '.gsendpick ' + n })
    }
    sections.push({ title: groups.length > ROWS_PER_SECTION ? 'Groups ' + (i + 1) + '-' + (i + chunk.length) : 'Groups', rows })
  }
  const content = {
    interactiveMessage: {
      header: { title: 'Choose a group' },
      body: { text: 'Run ' + fullInner + ' in a group' },
      footer: { text: groups.length + ' groups' },
      nativeFlowMessage: {
        buttons: [
          {
            name: 'single_select',
            buttonParamsJson: JSON.stringify({ title: 'Select group', sections })
          }
        ]
      }
    }
  }
  const userJid = (message.client.user && (message.client.user.id || message.client.user.jid)) || ''
  const msg = baileys.generateWAMessageFromContent(message.jid, content, { userJid, upload: message.client.waUploadToServer })
  await message.client.relayMessage(message.jid, msg.message, {
    messageId: msg.key.id,
    additionalNodes: [
      {
        tag: 'biz',
        attrs: {},
        content: [
          {
            tag: 'interactive',
            attrs: { type: 'native_flow', v: '1' },
            content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
          }
        ]
      }
    ]
  })
  return msg
}

async function runInGroup(message, pluginContext, entry, n) {
  const target = entry.groups[n - 1]
  try {
    const fakeMsg = buildFakeMessage(message, target.jid, entry.fullInner)
    const matchStr = computeMatch(entry.fullInner, entry.cmd.pattern)
    await entry.cmd.function(fakeMsg, matchStr, pluginContext)
    return await message.send('Done: ' + entry.fullInner + ' in ' + target.subject)
  } catch (e) {
    return await message.send('Failed: ' + (e && e.message ? e.message : e))
  }
}

bot(
  {
    pattern: 'gsend ?(.*)',
    desc: 'Run a command inside a chosen group (owner only)',
    type: 'misc',
  },
  async (message, match, pluginContext) => {
    if (!isOwner(message)) return
    const inner = (match || '').trim()
    if (!inner) {
      return await message.send('Usage: .gsend <command>')
    }
    const prefix = (pluginContext && pluginContext.PREFIX) || '.'
    const fullInner = inner.startsWith(prefix) ? inner : prefix + inner
    const commands = (pluginContext && pluginContext.commands) || []
    const cmd = findCommand(commands, fullInner)
    if (!cmd) {
      return await message.send('Unknown command: ' + fullInner)
    }
    const gids = await message.getGids()
    const groups = []
    for (const gid in gids) {
      groups.push({ jid: gid, subject: gids[gid].subject || gid })
    }
    if (!groups.length) {
      return await message.send('No groups found')
    }
    sweepExpired()
    pending.set(message.jid, { cmd, fullInner, groups, expiresAt: Date.now() + PENDING_TTL })
    try {
      return await sendGroupList(message, fullInner, groups)
    } catch (e) {
      let list = ''
      let i = 1
      for (const g of groups) {
        list += '*' + i + '. ' + g.subject + '*\n' + g.jid + '\n'
        i++
      }
      return await message.send(list.trim())
    }
  }
)

bot(
  {
    pattern: 'gsendpick ?(.*)',
    desc: 'Pick a group for .gsend (owner only)',
    type: 'misc',
    dontAddCommandList: true,
  },
  async (message, match, pluginContext) => {
    if (!isOwner(message)) return
    const entry = pending.get(message.jid)
    if (!entry) return
    if (Date.now() > entry.expiresAt) {
      pending.delete(message.jid)
      return await message.send('gsend expired, send .gsend again')
    }
    const n = parseInt((match || '').trim(), 10)
    if (!n || n < 1 || n > entry.groups.length) return
    pending.delete(message.jid)
    return await runInGroup(message, pluginContext, entry, n)
  }
)

bot(
  {
    on: 'text',
    fromMe: true,
    type: 'gsend',
    dontAddCommandList: true,
  },
  async (message, match, pluginContext) => {
    if (!isOwner(message)) return
    sweepExpired()
    const entry = pending.get(message.jid)
    if (!entry) return
    if (Date.now() > entry.expiresAt) {
      pending.delete(message.jid)
      return await message.send('gsend expired, send .gsend again')
    }
    const text = (message.text || '').trim()
    if (!/^\d+$/.test(text)) return
    const n = parseInt(text, 10)
    if (n < 1 || n > entry.groups.length) return
    pending.delete(message.jid)
    return await runInGroup(message, pluginContext, entry, n)
  }
)
